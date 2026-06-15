import { defineConfig } from "vite";

// art/ is the public dir: externally-generated sprites (the Codex sprite forge)
// drop into art/sprites/ and are served at /sprites/<file> with no code change.
// SPRITE-SPEC.md (also in art/) is the human/forge-facing source of truth.
export default defineConfig({
  publicDir: "art",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2020"
  }
});
