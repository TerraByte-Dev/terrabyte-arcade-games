#!/usr/bin/env python
"""Composite the in-game lane view: cleaned backdrop + the procedural track + endpoint dots, exactly
as drawLane draws it (casing 22 @ trackEdge, surface 15 @ track, green start / red end). The path is
the AUTHORED polyline from scripts/_paths.json (content/maps.ts) — the SAME one the renderer uses — so
this is the ALIGNMENT GATE for the path-first pipeline (#15): the track must lie dead-on the painted
road. No tracing. Run after: node scripts/export_paths.mjs (+ clean_maps.py for the cleaned backdrop)."""
import os
import sys
import json
from PIL import Image, ImageDraw

THEME = {  # (track, trackEdge) from content/maps.ts
    "serpentine": ("#3a4a3f", "#16201a"), "crossbones": ("#2e2740", "#120e1c"),
    "emberfall": ("#ff5a1f", "#1a0a04"), "frostmaw": ("#bfe9ff", "#2a4458"),
    "toxmire": ("#4a5a2a", "#1f2810"), "cathedral": ("#5a4a2a", "#241c10"),
    "chasm": ("#3a1f24", "#180a0c"), "catacomb": ("#4a3a2a", "#1c150e"),
}
HERE = os.path.dirname(__file__)
DBG = os.path.join(HERE, "_trace_debug")
WS = os.path.join(HERE, "..", "art", "sprites", "maps")  # cleaned deploy backdrops
PATHS = os.path.join(HERE, "_paths.json")
os.makedirs(DBG, exist_ok=True)
with open(PATHS, encoding="utf-8") as f:
    _DATA = json.load(f)


def render(key):
    bg = Image.open(os.path.join(WS, key + ".png")).convert("RGB").resize((540, 720))
    d = ImageDraw.Draw(bg, "RGBA")
    path = [(float(x), float(y)) for x, y in _DATA[key]["path"]]
    track, edge = THEME[key]
    d.line(path, fill=edge, width=22, joint="curve")
    d.line(path, fill=track, width=15, joint="curve")
    for (x, y) in path:  # round caps
        d.ellipse([x - 7.5, y - 7.5, x + 7.5, y + 7.5], fill=track)
    sx, sy = path[0]
    ex, ey = path[-1]
    d.ellipse([sx - 8, sy - 8, sx + 8, sy + 8], fill="#37e07a")   # green spawn
    d.ellipse([ex - 8, ey - 8, ex + 8, ey + 8], fill="#ff4d6d")   # red exit
    bg.save(os.path.join(DBG, key + "_ingame.png"))


if __name__ == "__main__":
    for k in (sys.argv[1:] or list(_DATA.keys())):
        render(k)
        print("rendered", k)
