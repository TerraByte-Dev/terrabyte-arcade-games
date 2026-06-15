# Multi-stage Dockerfile for terrabyte-sports (networked multiplayer, node-ws shape).
#
#   build   — node:20-alpine: npm ci, then `npm run build` produces BOTH the
#             client SPA bundle (dist/, with synthesized audio under
#             public/audio baked in by Vite) AND the compiled CommonJS server
#             (dist-server/, with a {"type":"commonjs"} marker so Node runs the
#             CJS output even though the package is "type":"module").
#   deps    — node:20-alpine: production-only node_modules (npm ci --omit=dev),
#             so the runtime image carries `ws` but not vite/phaser/typescript.
#   runtime — node:20-alpine: runs `node` on the compiled server.
#
# The server listens on 0.0.0.0:3000, serves the static client bundle from
# ./dist for all non-/ws routes, and handles the WebSocket upgrade at /ws.
# Cache-Control parity is the SERVER's job (server/index.ts): index.html ->
# "no-cache"; hashed /assets/* -> "public, max-age=31536000, immutable".

# ---------- Stage 1: build (client bundle + compiled server) ----------
FROM node:20-alpine AS build
WORKDIR /app

# Install ALL deps (incl. vite/phaser/typescript) — cached unless package*.json change.
COPY package*.json ./
RUN npm ci

# Build: gen:audio -> build:client (tsc && vite build -> dist/) -> build:server
# (tsc -p tsconfig.server.json -> dist-server/ + CJS marker).
COPY . .
RUN npm run build

# ---------- Stage 2: production deps only ----------
FROM node:20-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

# ---------- Stage 3: runtime (node, NOT nginx) ----------
FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

# Production node_modules (carries `ws`; no build toolchain).
COPY --from=deps   /app/node_modules ./node_modules
# Compiled CommonJS server (+ its dist-server/package.json CJS marker).
COPY --from=build  /app/dist-server  ./dist-server
# Static client bundle the server serves for all non-/ws routes.
COPY --from=build  /app/dist         ./dist
# Manifest (for `npm start` resolution and metadata).
COPY package.json ./

EXPOSE 3000
CMD ["node", "dist-server/server/index.js"]
