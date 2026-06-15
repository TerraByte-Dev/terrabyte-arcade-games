#!/usr/bin/env node
/**
 * Export each map's AUTHORED lane path to scripts/_paths.json so the Python art tools
 * (render_path_ref.py, render_ingame.py) read the SAME polyline the renderer draws.
 *
 * This is the spine of the INVERTED (path-first) map-art pipeline: the code `path` in
 * src/sim/content/maps.ts is the single source of truth. We generate the green guide line
 * FROM it, GPT themes the art AROUND that line, then we key the green out — no tracing.
 *
 * Run AFTER `npm run build:server` (reads the compiled CJS sim). Writes:
 *   { "<key>": { "name": "...", "path": [[x,y], ...] }, ... }
 */
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { writeFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const { MAP_LIST } = require(join(here, "..", "dist-server", "src", "sim", "content", "maps.js"));

const out = {};
for (const m of MAP_LIST) {
  out[m.key] = { name: m.name, path: m.path.map((p) => [p.x, p.y]) };
}

const dest = join(here, "_paths.json");
writeFileSync(dest, JSON.stringify(out, null, 2));
console.log(`exported ${MAP_LIST.length} maps -> ${dest}`);
for (const m of MAP_LIST) console.log(`  ${m.key.padEnd(11)} ${m.path.length} pts`);
