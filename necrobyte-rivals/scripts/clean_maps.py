#!/usr/bin/env python
"""
Chroma-key the baked #00FF00 guide line (+ the green START orb) out of a themed map backdrop,
so the clean biome art shows with the procedural track (drawn from the SAME authored path) on top.

INVERTED (path-first) pipeline (feedback #15): the green line is AUTHORED from content/maps.ts
(scripts/render_path_ref.py) and GPT themes the biome AROUND it. This script keys that green
out — there is NO tracing (the code `path` already matches the painted road by construction).
The RED end orb is intentionally LEFT in (it coincides with the in-game red exit dot at path[last]).

Source = the GPT-edit outputs (scripts/_gpt_maps by default; override with --src DIR). Writes the
CLEANED, exactly-1080x1440 PNGs into the workshop deploy folder (art/sprites/maps) and backs up the
green-baked inputs to scripts/_green_backup/.

Usage: python scripts/clean_maps.py [--src DIR] [key ...]   (default src=_gpt_maps, all 8 maps)
"""
import os
import sys
import numpy as np
import cv2
from PIL import Image
from scipy import ndimage

MAPS = ["serpentine", "crossbones", "emberfall", "frostmaw", "toxmire", "cathedral", "chasm", "catacomb"]
HERE = os.path.dirname(__file__)
DEFAULT_SRC = os.path.join(HERE, "_gpt_maps")              # the GPT-edit outputs (green-baked)
WS = os.path.join(HERE, "..", "art", "sprites", "maps")    # cleaned deploy backdrops
BACKUP = os.path.join(HERE, "_green_backup")               # keep the green-baked inputs (re-runnable)
SIZE = (1080, 1440)  # final backdrop size (lane 540x720 ×2) — MUST match the manifest aspect or the road shifts
os.makedirs(BACKUP, exist_ok=True)
os.makedirs(WS, exist_ok=True)


def clean(key, src):
    img = Image.open(os.path.join(src, key + ".png")).convert("RGBA")
    if img.size != SIZE:
        img = img.resize(SIZE)  # force exact 1080x1440 so the painted road lands on path×2
    img.save(os.path.join(BACKUP, key + ".png"))  # keep the green-baked input (re-cleanable)
    rgba = np.asarray(img).copy()
    R, G, B = rgba[..., 0].astype(int), rgba[..., 1].astype(int), rgba[..., 2].astype(int)
    # bright core of the line/orb (the big connected component)
    core = (G > 110) & (G - R > 30) & (G - B > 30)
    lab, n = ndimage.label(core)
    keep = np.zeros_like(core)
    for i in range(1, n + 1):
        if int((lab == i).sum()) > 800:
            keep |= (lab == i)
    # BAND = everything within ~46px of the core = the line + its full soft glow halo.
    band = ndimage.binary_dilation(keep, iterations=46)

    out = rgba.copy()
    # 1) DE-GREEN the whole band per-pixel: cap G at max(R,B) so the emissive glow neutralises to the
    #    underlying biome luminance (no smear). Outside the band the biome — incl. olive greens — is untouched.
    cap = np.maximum(R, B)
    newG = np.where(band & (G > cap), cap, G)
    out[..., 1] = newG.astype(np.uint8)
    # 2) The bright CORE had no biome under it (pure green -> now near-black); inpaint just that thin
    #    strip from the now-degreened neighbours so it reads as biome (it sits under the track anyway).
    coremask = ndimage.binary_dilation(keep, iterations=4).astype(np.uint8)
    bgr = cv2.cvtColor(out[..., :3], cv2.COLOR_RGB2BGR)
    fixed = cv2.inpaint(bgr, coremask, 5, cv2.INPAINT_TELEA)
    out[..., :3] = cv2.cvtColor(fixed, cv2.COLOR_BGR2RGB)
    out[..., 3] = 255
    Image.fromarray(out).save(os.path.join(WS, key + ".png"))
    return int(band.sum())


if __name__ == "__main__":
    args = sys.argv[1:]
    src = DEFAULT_SRC
    if "--src" in args:
        i = args.index("--src")
        src = args[i + 1]
        del args[i:i + 2]
    keys = args or MAPS
    for k in keys:
        px = clean(k, src)
        print(f"{k:11s} cleaned ({px} px keyed out)  src={src}")
