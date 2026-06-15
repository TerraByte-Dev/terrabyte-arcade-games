# Byte Casino — node-ws, no build step (plain ESM). Server binds 0.0.0.0:3000 and
# serves both the static client (public/) and the WebSocket endpoint at /ws.
# Final image ~80 MB.

FROM node:20-alpine
WORKDIR /app

# Install production deps only (just `ws`).
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Server + pure game lib + static client + drop-in art (PNGs only; the .md specs
# are .dockerignored — see art/SPRITE-SPEC.md. The folder may be empty until art
# is generated, which is fine).
COPY server.js ./server.js
COPY lib ./lib
COPY public ./public
COPY art ./art

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000
CMD ["node", "server.js"]
