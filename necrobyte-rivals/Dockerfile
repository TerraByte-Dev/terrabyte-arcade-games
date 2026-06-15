# Multi-stage Dockerfile for necrobyte-rivals (node-ws shape).
#
# Adapted from BP/templates/Dockerfile.node-ws — the bare template assumes a
# single server.js + public/; a real TS client+server game needs a build step,
# so this is the proven three-stage four-ponq / gauntlet shape:
#   build   — node:20-alpine: npm ci, then `npm run build` produces BOTH the
#             client bundle (dist/, vite) AND the compiled CommonJS server
#             (dist-server/, with a {"type":"commonjs"} marker so Node runs the
#             CJS output even though the package is "type":"module").
#   deps    — node:20-alpine: production-only node_modules (npm ci --omit=dev),
#             so the runtime carries `ws` but not vite/typescript.
#   runtime — node:20-alpine (NOT nginx): runs the compiled server, which binds
#             0.0.0.0:3000, serves dist/ for non-/ws routes, and upgrades /ws.
#
# Cache-Control parity is the SERVER's job (server/index.ts): index.html
# "no-cache"; hashed /assets/* "public, max-age=31536000, immutable".

# ---------- Stage 1: build (client bundle + compiled server) ----------
FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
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
COPY --from=deps   /app/node_modules ./node_modules
COPY --from=build  /app/dist-server  ./dist-server
COPY --from=build  /app/dist         ./dist
COPY package.json ./
EXPOSE 3000
CMD ["node", "dist-server/server/index.js"]
