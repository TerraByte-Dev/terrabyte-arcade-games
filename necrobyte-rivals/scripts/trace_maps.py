#!/usr/bin/env python
"""
Trace the baked chroma-green guide line in each forged map backdrop into a lane-space
`path` polyline for content/maps.ts.

Pipeline per map (sprites/maps/<key>.png, 1080x1440):
  1. mask the bright #00FF00 line (+ the green START orb).
  2. START S = distance-transform peak of the green mask (the solid orb = largest inscribed disc).
  3. END E = the dark-red orb centroid (searched near the per-map end hint, so lava/red rock
     in emberfall/chasm doesn't fool it); fall back to the green stroke's far tip.
  4. skeletonize the green mask, then MARCH from S to E along the skeleton following stroke
     continuity (straightest turn at junctions) so self-crossings (crossbones) and spirals
     (frostmaw) trace correctly.
  5. Ramer-Douglas-Peucker simplify, then divide image px by 2 -> lane (540x720) coords.

Outputs: prints each map's TS `path` array, and writes debug overlays to scripts/_trace_debug/.
Mapping is exact: backdrop draws centered at 0.5*cam.s, aspect 0.75 == lane, so (px,py)->(px/2,py/2).
"""
import os, sys, math
import numpy as np
from PIL import Image, ImageDraw
from skimage.morphology import skeletonize
from scipy import ndimage
from scipy.spatial import cKDTree

# Trace from the GREEN-baked originals (forge output), backed up locally by clean_maps.py.
# The workshop art/sprites/maps PNGs are the CLEANED (green-removed) deploy copies — do NOT trace those.
ART = os.path.join(os.path.dirname(__file__), "_green_backup")
DBG = os.path.join(os.path.dirname(__file__), "_trace_debug")
os.makedirs(DBG, exist_ok=True)

MAPS = ["serpentine", "crossbones", "emberfall", "frostmaw", "toxmire", "cathedral", "chasm", "catacomb"]

# Normalized (x,y) hint for the END (red) orb corner — only used to disambiguate the red blob.
END_HINT = {
    "serpentine": (0.12, 0.95), "crossbones": (0.12, 0.90), "emberfall": (0.12, 0.92),
    "frostmaw":   (0.50, 0.55), "toxmire":    (0.50, 0.95), "cathedral":  (0.50, 0.95),
    "chasm":      (0.92, 0.93), "catacomb":   (0.12, 0.93),
}

STEP = 16.0  # march step (px in the 1080x1440 image)

# per-map overrides: bigger step + more heading inertia helps the crossbones self-crossing
TUNE = {}

# crossbones is a stylized self-crossing double-bolt; no automatic ordering nails it, so this
# map's path is hand-authored (lane coords) by reading the green ribbon + verified by overlay.
MANUAL = {
    "crossbones": [(40, 45), (108, 175), (185, 112), (485, 515), (450, 445), (300, 350), (40, 650)],
}


def green_mask(rgb):
    R, G, Bc = rgb[..., 0].astype(int), rgb[..., 1].astype(int), rgb[..., 2].astype(int)
    return (G > 120) & (G - R > 35) & (G - Bc > 35)


def red_orb_center(rgb, hint_xy, shape):
    R, G, Bc = rgb[..., 0].astype(int), rgb[..., 1].astype(int), rgb[..., 2].astype(int)
    # dark crimson orb (#8a0a14-ish): moderate R, very low G, low B — excludes bright orange lava (G high)
    red = (R > 80) & (R < 210) & (G < 60) & (Bc < 80) & (R - G > 60) & (R - Bc > 45)
    lab, n = ndimage.label(red)
    if n == 0:
        return None
    hx, hy = hint_xy[0] * shape[1], hint_xy[1] * shape[0]
    best, bestscore = None, -1e18
    for i in range(1, n + 1):
        ys, xs = np.where(lab == i)
        area = len(xs)
        if area < 80:
            continue
        cx, cy = xs.mean(), ys.mean()
        d = math.hypot(cx - hx, cy - hy)
        score = area - d * 8.0  # prefer a big blob near the hint corner
        if score > bestscore:
            bestscore, best = score, (cx, cy)
    return best


def march(skel_pts, tree, S, heading0, step, inertia):
    visited = np.zeros(len(skel_pts), bool)
    pos = np.array(S, float)
    heading = np.array(heading0, float)
    heading /= (np.linalg.norm(heading) + 1e-9)
    path = [pos.copy()]
    for _ in range(8000):
        idxs = tree.query_ball_point(pos, step * 1.7)
        best, bestscore = None, -1e18
        for i in idxs:
            if visited[i]:
                continue
            v = skel_pts[i] - pos
            d = math.hypot(v[0], v[1])
            if d < step * 0.45:
                continue
            dirv = v / d
            score = float(dirv @ heading) - 0.012 * abs(d - step)
            if score > bestscore:
                bestscore, best = score, i
        if best is None or bestscore < -0.2:
            # sharp corner / small gap: jump to the nearest unvisited skeleton pt within a wider radius
            wid = tree.query_ball_point(pos, step * 4.5)
            cand = [(np.linalg.norm(skel_pts[i] - pos), i) for i in wid if not visited[i]]
            cand = [c for c in cand if c[0] > step * 0.45]
            if not cand:
                break
            _, best = min(cand)
        newpos = skel_pts[best].astype(float)
        # mark a small disc visited so we keep moving forward (small radius preserves crossings)
        for j in tree.query_ball_point(newpos, step * 0.7):
            visited[j] = True
        step_vec = newpos - pos
        nv = np.linalg.norm(step_vec)
        if nv > 1e-6:
            heading = inertia * heading + (1 - inertia) * (step_vec / nv)
            heading /= (np.linalg.norm(heading) + 1e-9)
        pos = newpos
        path.append(pos.copy())
    return np.array(path)


def rdp(points, eps):
    if len(points) < 3:
        return points
    start, end = points[0], points[-1]
    d = end - start
    L = np.hypot(d[0], d[1]) + 1e-9
    # perpendicular distance of each point to the start-end line
    dist = np.abs((points[:, 0] - start[0]) * (end[1] - start[1]) -
                  (points[:, 1] - start[1]) * (end[0] - start[0])) / L
    idx = int(np.argmax(dist))
    if dist[idx] > eps:
        left = rdp(points[:idx + 1], eps)
        right = rdp(points[idx:], eps)
        return np.vstack([left[:-1], right])
    return np.vstack([start, end])


def trace_one(key):
    img = Image.open(os.path.join(ART, key + ".png")).convert("RGB")

    if key in MANUAL:
        out = np.array(MANUAL[key], float)
        ov = img.copy()
        d = ImageDraw.Draw(ov)
        poly = [(float(p[0] * 2), float(p[1] * 2)) for p in out]
        d.line(poly, fill=(255, 0, 255), width=6)
        for i, (x, y) in enumerate(poly):
            r = 10
            col = (0, 255, 255) if i == 0 else (255, 170, 0) if i == len(poly) - 1 else (255, 0, 255)
            d.ellipse([x - r, y - r, x + r, y + r], outline=col, width=3)
        ov.save(os.path.join(DBG, key + "_trace.png"))
        return out

    rgb = np.asarray(img)
    H, W = rgb.shape[0], rgb.shape[1]
    gm = green_mask(rgb)
    dt = ndimage.distance_transform_edt(gm)
    S_yx = np.unravel_index(int(np.argmax(dt)), dt.shape)
    S = (float(S_yx[1]), float(S_yx[0]))  # (x,y)
    orb_r = float(dt[S_yx])

    E = red_orb_center(rgb, END_HINT[key], (H, W))

    skel = skeletonize(gm)
    sy, sx = np.nonzero(skel)
    pts = np.column_stack([sx, sy]).astype(float)
    tree = cKDTree(pts)

    # initial heading: from the orb center toward skeleton pts just outside the orb
    ring = tree.query_ball_point(S, orb_r + STEP * 2.5)
    near = [i for i in ring if np.linalg.norm(pts[i] - S) > orb_r * 0.8]
    if near:
        v = pts[near].mean(axis=0) - np.array(S)
    else:
        v = np.array([0.0, 1.0])
    # snap S onto the skeleton start (where the line leaves the orb)
    if near:
        Sline = pts[min(near, key=lambda i: abs(np.linalg.norm(pts[i] - S) - (orb_r + STEP)))]
    else:
        Sline = np.array(S)

    tune = TUNE.get(key, {})
    step = tune.get("step", STEP)
    inertia = tune.get("inertia", 0.55)
    eps = tune.get("eps", 10.0)

    # March the FULL green stroke to exhaustion (never early-stop on a possibly-false red blob).
    raw = march(pts, tree, Sline, v, step, inertia)
    terminus = raw[-1]

    # The route END = the red orb center if it sits right on the stroke tip, else the stroke terminus
    # (guards emberfall lava / chasm red-rock false positives in the red mask).
    if E is not None and np.linalg.norm(np.array(E) - terminus) < 150:
        Efinal = np.array(E, float)
    else:
        Efinal = np.array(terminus, float)

    # prepend the true orb center S as path[0]; append Efinal as path[last]
    full = [np.array(S, float)] + [p for p in raw]
    if np.linalg.norm(Efinal - full[-1]) > 3:
        full.append(Efinal)
    full = np.array(full)
    simp = rdp(full, eps=eps)

    lane = simp / 2.0
    lane = np.round(lane, 1)
    # de-dup consecutive
    out = [lane[0]]
    for p in lane[1:]:
        if np.hypot(p[0] - out[-1][0], p[1] - out[-1][1]) > 2.0:
            out.append(p)
    out = np.array(out)

    # ---- debug overlay (full image) ----
    ov = img.copy()
    d = ImageDraw.Draw(ov)
    poly = [(float(p[0] * 2), float(p[1] * 2)) for p in out]
    d.line(poly, fill=(255, 0, 255), width=5)
    for i, (x, y) in enumerate(poly):
        r = 9
        col = (0, 255, 255) if i == 0 else (255, 255, 0) if i == len(poly) - 1 else (255, 0, 255)
        d.ellipse([x - r, y - r, x + r, y + r], outline=col, width=3)
    d.ellipse([S[0]-6, S[1]-6, S[0]+6, S[1]+6], fill=(0, 200, 255))
    if E is not None:
        d.ellipse([E[0]-6, E[1]-6, E[0]+6, E[1]+6], fill=(255, 80, 80))
    ov.save(os.path.join(DBG, key + "_trace.png"))

    return out


def fmt(arr):
    parts = []
    for x, y in arr:
        xs = str(int(x)) if float(x).is_integer() else str(x)
        ys = str(int(y)) if float(y).is_integer() else str(y)
        parts.append(f"V({xs}, {ys})")
    # wrap ~6 per line
    lines, cur = [], []
    for i, p in enumerate(parts):
        cur.append(p)
        if len(cur) == 6:
            lines.append("    " + ", ".join(cur) + ",")
            cur = []
    if cur:
        lines.append("    " + ", ".join(cur))
    return "\n".join(lines)


if __name__ == "__main__":
    only = sys.argv[1:] or MAPS
    for key in only:
        arr = trace_one(key)
        print(f"\n// ===== {key}  ({len(arr)} pts) =====")
        print("  path: [")
        print(fmt(arr))
        print("  ],")
