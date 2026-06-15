import { defineConfig } from "vite";

// art/ is the public dir: drop-in art (svg/png tower & creep sprites) lands in
// art/ and is served at the dist root with no code change. Until art exists the
// game renders pure geometric tokens (see src/render/shapes.ts), so art/ holding
// only a .gitkeep is expected and fine.
export default defineConfig({
  publicDir: "art",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2020"
  }
});
