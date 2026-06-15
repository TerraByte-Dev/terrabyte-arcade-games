#!/usr/bin/env python
"""
Path-first map backdrops via GENERATE + COMPOSITE.

This is the working realisation of feedback #15 in this environment. The IDEAL flow is img2img:
author the path -> render a green guide (render_path_ref.py) -> GPT edits a biome AROUND the fixed
line -> key the green out (clean_maps.py). But this box's MCP `edit_image` mis-tags its upload as
octet-stream (OpenAI 400), so img2img is unavailable. We get the SAME result a more deterministic
way: generate a themed biome TERRAIN plate (text->image, no road), then composite the AUTHORED road
(scripts/_paths.json, path×2) onto it ourselves. The painted road is then EXACTLY the creep lane,
and the in-game procedural track draws from the same `path` on top -> perfect alignment by
construction. No tracing, no green to clean — we own the geometry.

Input : scripts/_gpt_maps/<key>_terrain.png   (the generate_image output, any size/aspect)
Output: art/sprites/maps/<key>.png             (exactly 1080x1440, aligned road composited on)
Usage : python scripts/compose_maps.py [key ...]   (default: all 8)
"""
import os
import sys
import json
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(__file__)
SRC = os.path.join(HERE, "_gpt_maps")
WS = os.path.join(HERE, "..", "art", "sprites", "maps")
PATHS = os.path.join(HERE, "_paths.json")
SIZE = (1080, 1440)  # lane 540x720 ×2 — matches the manifest/backdrop contract
os.makedirs(WS, exist_ok=True)
with open(PATHS, encoding="utf-8") as f:
    DATA = json.load(f)

# Per-biome worn-road tints. The road is CARVED into the terrain (not painted on): a wide channel is
# darkened toward `edge`, then a narrower worn surface is lightened toward `bed`, both via soft masks
# so the terrain texture shows through and it reads as a real trail. The bright themed in-game track
# (drawn on top from the SAME path) then sits centered in this carved road. (bed surface, edge shadow).
ROAD = {
    "serpentine": ((96, 92, 74), (16, 20, 14)),
    "crossbones": ((84, 74, 96), (14, 11, 20)),
    "emberfall":  ((78, 50, 34), (14, 7, 4)),
    "frostmaw":   ((172, 196, 214), (26, 42, 58)),
    "toxmire":    ((92, 100, 60), (18, 24, 12)),
    "cathedral":  ((116, 102, 70), (20, 17, 11)),
    "chasm":      ((86, 62, 60), (14, 8, 10)),
    "catacomb":   ((116, 100, 74), (18, 14, 10)),
}
CHANNEL_W, SURFACE_W, BLUR = 52, 30, 7
A_EDGE, A_BED = 0.55, 0.62  # how strongly the channel darkens / the surface lightens toward the tints


def _mask(path2, width):
    m = Image.new("L", SIZE, 0)
    d = ImageDraw.Draw(m)
    d.line(path2, fill=255, width=width, joint="curve")
    r = width / 2
    for x, y in path2:
        d.ellipse([x - r, y - r, x + r, y + r], fill=255)
    return np.asarray(m.filter(ImageFilter.GaussianBlur(BLUR))).astype(np.float32) / 255.0


def compose(key):
    terr = Image.open(os.path.join(SRC, key + "_terrain.png")).convert("RGB").resize(SIZE)
    arr = np.asarray(terr).astype(np.float32)
    path2 = [(x * 2.0, y * 2.0) for x, y in DATA[key]["path"]]
    bed, edge = ROAD.get(key, ((104, 96, 78), (18, 15, 11)))
    mw = _mask(path2, CHANNEL_W)[..., None]   # wide carved channel
    mc = _mask(path2, SURFACE_W)[..., None]   # worn surface down the middle
    edge_rgb = np.array(edge, np.float32)
    bed_rgb = np.array(bed, np.float32)
    arr = arr * (1 - A_EDGE * mw) + edge_rgb * (A_EDGE * mw)   # recess/darken the channel into the terrain
    arr = arr * (1 - A_BED * mc) + bed_rgb * (A_BED * mc)      # worn, walkable surface down the centre
    Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8)).save(os.path.join(WS, key + ".png"))
    print(f"composed {key:11s} -> art/sprites/maps/{key}.png")


if __name__ == "__main__":
    for k in (sys.argv[1:] or list(DATA.keys())):
        compose(k)
