#!/usr/bin/env python
"""
Render the AUTHORED lane path (scripts/_paths.json) as a bright #00FF00 guide line on a
neutral canvas — the INPUT to the path-first map-art pipeline (feedback #15). GPT themes a
biome AROUND this fixed line (keeping it exactly in place); clean_maps.py then keys the green
out. Because the code `path` is the single source of truth, the procedural in-game track
matches the painted road BY CONSTRUCTION — no tracing, no drift.

Output: scripts/_path_ref/<key>.png at 1080x1440 (lane 540x720 ×2). The line is drawn at
path×2, the same mapping the renderer uses (backdrop drawn centered at max(LANE)*cam.s).

Run after: node scripts/export_paths.mjs
Usage:     python scripts/render_path_ref.py [key ...]   (default: all 8)
"""
import os
import sys
import json
from PIL import Image, ImageDraw

HERE = os.path.dirname(__file__)
PATHS = os.path.join(HERE, "_paths.json")
OUT = os.path.join(HERE, "_path_ref")
os.makedirs(OUT, exist_ok=True)

W, H = 1080, 1440        # lane (540x720) ×2 — matches the deployed backdrop / manifest size
BG = (14, 14, 20)        # neutral dark canvas (#0e0e14); GPT repaints it entirely as biome
CASING = (10, 58, 24)    # dark-green outline (read as a road edge; neutralised by clean's band)
CORE = (0, 255, 0)       # pure #00FF00 — the keyable guide line
START = (0, 255, 0)      # green spawn orb (keyed out; render_ingame redraws the spawn dot)
END = (138, 10, 20)      # #8a0a14 dark-crimson exit orb (KEPT; coincides with in-game red exit)
CASING_W, CORE_W = 30, 18
ORB_R = 22


def render(key, data):
    pts = [(x * 2.0, y * 2.0) for x, y in data["path"]]
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    # dark casing, then bright core; round joints + caps so the line hugs every bend cleanly
    d.line(pts, fill=CASING, width=CASING_W, joint="curve")
    for x, y in pts:
        r = CASING_W / 2
        d.ellipse([x - r, y - r, x + r, y + r], fill=CASING)
    d.line(pts, fill=CORE, width=CORE_W, joint="curve")
    for x, y in pts:
        r = CORE_W / 2
        d.ellipse([x - r, y - r, x + r, y + r], fill=CORE)
    # start orb (green) / end orb (dark crimson w/ thin bright outline so it reads on red biomes)
    sx, sy = pts[0]
    ex, ey = pts[-1]
    d.ellipse([sx - ORB_R, sy - ORB_R, sx + ORB_R, sy + ORB_R], fill=START)
    d.ellipse([ex - ORB_R, ey - ORB_R, ex + ORB_R, ey + ORB_R], fill=END, outline=(255, 120, 120), width=3)
    img.save(os.path.join(OUT, key + ".png"))
    return len(pts)


if __name__ == "__main__":
    with open(PATHS, encoding="utf-8") as f:
        data = json.load(f)
    keys = sys.argv[1:] or list(data.keys())
    for k in keys:
        n = render(k, data[k])
        print(f"rendered {k:11s} ({n} pts) -> _path_ref/{k}.png")
