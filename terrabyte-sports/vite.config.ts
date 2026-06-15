import { defineConfig, type Plugin } from "vite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ART_SPRITES = path.resolve(here, "art/sprites");

const MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif"
};

/**
 * Sprite drop-in pipeline. `art/sprites/` is the Codex forge's output dir (see
 * art/SPRITE-SPEC.md). Audio already owns the default `public/` publicDir, so a
 * second static root can't be the publicDir — instead this plugin:
 *   • dev   — serves `art/sprites/<file>` at `/sprites/<file>` (live, no rebuild);
 *   • build — copies `art/sprites/` → `dist/sprites/` in `closeBundle`.
 * The Node server (server/index.ts) serves `dist/` statically, so `/sprites/*`
 * resolves in prod too. Dropping a PNG in needs zero code change.
 */
function spriteDropIn(): Plugin {
  return {
    name: "terrabyte-sprite-dropin",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url;
        if (!url || !url.startsWith("/sprites/")) return next();
        const rel = decodeURIComponent(url.split("?")[0].slice("/sprites/".length));
        const file = path.join(ART_SPRITES, rel);
        if (!file.startsWith(ART_SPRITES) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
          return next();
        }
        res.setHeader("Content-Type", MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream");
        res.setHeader("Cache-Control", "no-cache");
        fs.createReadStream(file).pipe(res);
      });
    },
    closeBundle() {
      if (fs.existsSync(ART_SPRITES)) copyDir(ART_SPRITES, path.resolve(here, "dist/sprites"));
    }
  };
}

function copyDir(src: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === ".gitkeep") continue;
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(from, to);
    else if (entry.isFile()) fs.copyFileSync(from, to);
  }
}

// Static client build. Hashed assets land in dist/assets/ so the Node server's
// "public, max-age=31536000, immutable" cache rule applies to them, while
// dist/index.html stays no-cache. The server (server/index.ts) serves dist/.
export default defineConfig({
  plugins: [spriteDropIn()],
  build: {
    target: "es2020",
    assetsDir: "assets",
    // Phaser is large; a slightly higher warn limit keeps the build quiet.
    chunkSizeWarningLimit: 1500
  },
  server: {
    host: "127.0.0.1",
    port: 5173
  }
});
