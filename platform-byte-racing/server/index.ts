/**
 * Platform Byte Racing — networked-multiplayer SERVER entry.
 *
 * A plain node:http server that:
 *   1. Serves the built client bundle from ./dist (cwd is /app in the container)
 *      for every route EXCEPT /ws + /presence:
 *        - index.html            -> Cache-Control "no-cache" (always revalidate)
 *        - /assets/* (hashed)    -> "public, max-age=31536000, immutable"
 *        - other static files    -> "no-cache"
 *        - unknown non-asset     -> SPA fallback to index.html
 *   2. Serves GET /presence — the live PresenceInfo JSON the hub polls for the
 *      channel badge. Always no-cache.
 *   3. Attaches a `ws` server that accepts the HTTP upgrade ONLY at /ws.
 *
 * Contract: binds 0.0.0.0:3000. The wss URL is derived client-side from
 * location (never hardcoded), so this same process is reached transparently
 * through Caddy + the Cloudflare tunnel.
 */

import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import { URL } from "node:url";
import { randomUUID } from "node:crypto";
import { WebSocketServer, type WebSocket } from "ws";

import type { ClientMsg } from "../shared/protocol";
import { GAME_ID } from "./meta";
import { Room, type Connection } from "./room";

const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";

const DIST_DIR = path.resolve(process.cwd(), "dist");
const INDEX_HTML = path.join(DIST_DIR, "index.html");

const WS_PATH = "/ws";
const PRESENCE_PATH = "/presence";

const room = new Room();

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".map": "application/json; charset=utf-8"
};

function contentTypeFor(filePath: string): string {
  return CONTENT_TYPES[path.extname(filePath).toLowerCase()] ?? "application/octet-stream";
}

function resolveStatic(urlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  const rel = decoded.replace(/^\/+/, "");
  const resolved = path.resolve(DIST_DIR, rel);
  if (resolved !== DIST_DIR && !resolved.startsWith(DIST_DIR + path.sep)) {
    return null; // traversal attempt
  }
  return resolved;
}

async function serveFile(
  res: ServerResponse,
  filePath: string,
  cacheControl: string,
  headOnly: boolean
): Promise<boolean> {
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) {
      return false;
    }
    res.writeHead(200, {
      "Content-Type": contentTypeFor(filePath),
      "Content-Length": stat.size,
      "Cache-Control": cacheControl
    });
    if (headOnly) {
      res.end();
      return true;
    }
    await new Promise<void>((resolve, reject) => {
      const stream = createReadStream(filePath);
      stream.on("error", reject);
      stream.on("end", () => resolve());
      stream.pipe(res);
    });
    return true;
  } catch {
    return false;
  }
}

async function serveIndex(res: ServerResponse, headOnly: boolean): Promise<void> {
  const ok = await serveFile(res, INDEX_HTML, "no-cache", headOnly);
  if (!ok) {
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    res.end(`${GAME_ID}: client bundle (dist/index.html) not found`);
  }
}

async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!req.url) {
    res.writeHead(400);
    res.end();
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" });
    res.end();
    return;
  }
  const headOnly = req.method === "HEAD";
  const url = new URL(req.url, `http://${req.headers.host ?? "localhost"}`);
  const pathname = url.pathname;

  if (pathname === PRESENCE_PATH) {
    const body = JSON.stringify(room.presence());
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": Buffer.byteLength(body),
      "Cache-Control": "no-cache"
    });
    res.end(headOnly ? undefined : body);
    return;
  }

  if (pathname === "/" || pathname === "/index.html") {
    await serveIndex(res, headOnly);
    return;
  }

  const filePath = resolveStatic(pathname);
  if (filePath) {
    const isAsset = pathname.startsWith("/assets/");
    const cacheControl = isAsset ? "public, max-age=31536000, immutable" : "no-cache";
    if (await serveFile(res, filePath, cacheControl, headOnly)) {
      return;
    }
    // A missing file that LOOKS like a static asset (has an extension) is a hard
    // 404 — never SPA-fallback a .png/.js/.css path into index.html. Only
    // extensionless routes fall through to the SPA shell below.
    if (isAsset || path.extname(pathname) !== "") {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("not found");
      return;
    }
  }

  await serveIndex(res, headOnly);
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((err) => {
    console.error(`[${GAME_ID}] request error:`, err);
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    }
    res.end("internal server error");
  });
});

const wss = new WebSocketServer({ noServer: true });

server.on("upgrade", (req, socket, head) => {
  let pathname = "/";
  try {
    pathname = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`).pathname;
  } catch {
    socket.destroy();
    return;
  }
  if (pathname !== WS_PATH) {
    socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit("connection", ws, req);
  });
});

wss.on("connection", (ws: WebSocket) => {
  const clientId = randomUUID();
  let joined = false;

  const conn: Connection = {
    clientId,
    send(msg) {
      if (ws.readyState === ws.OPEN) {
        ws.send(JSON.stringify(msg));
      }
    }
  };

  ws.on("message", (raw) => {
    let msg: ClientMsg;
    try {
      msg = JSON.parse(raw.toString()) as ClientMsg;
    } catch {
      conn.send({ t: "error", code: "bad_json", message: "malformed message" });
      return;
    }
    if (!msg || typeof msg !== "object" || typeof (msg as { t?: unknown }).t !== "string") {
      conn.send({ t: "error", code: "bad_msg", message: "missing message type" });
      return;
    }

    switch (msg.t) {
      case "hello":
        if (joined) {
          return;
        }
        joined = true;
        room.connect(conn, typeof msg.name === "string" ? msg.name : "", typeof msg.color === "string" ? msg.color : "");
        break;
      case "joinMap":
        if (!joined) return;
        room.joinMap(clientId, typeof msg.roomId === "string" ? msg.roomId : "");
        break;
      case "leaveMap":
        if (!joined) return;
        room.leaveMap(clientId);
        break;
      case "ready":
        if (!joined) return;
        room.setReady(clientId, !!msg.on);
        break;
      case "pickCustom":
        if (!joined) return;
        room.pickCustom(clientId, typeof msg.name === "string" ? msg.name : "", Array.isArray(msg.ascii) ? msg.ascii : []);
        break;
      case "setLook":
        if (!joined) return;
        room.setLook(clientId, typeof msg.name === "string" ? msg.name : undefined, typeof msg.color === "string" ? msg.color : undefined);
        break;
      case "pos":
        if (!joined) return;
        room.pos(clientId, {
          x: Number(msg.x) || 0,
          y: Number(msg.y) || 0,
          vx: Number(msg.vx) || 0,
          vy: Number(msg.vy) || 0,
          facing: Number(msg.facing) || 1,
          flags: Number(msg.flags) || 0
        });
        break;
      case "finished":
        if (!joined) return;
        room.finished(clientId, Number(msg.finishTick) || 0);
        break;
      case "bests":
        if (!joined) return;
        room.recordBests(clientId, Array.isArray(msg.items) ? msg.items : []);
        break;
      case "hubData":
        if (!joined) return;
        room.recordHubData(clientId, msg.pid, msg.maps, msg.plays);
        break;
      case "ping":
        if (!joined) return;
        room.ping(clientId, Number(msg.ts) || 0);
        break;
      default:
        conn.send({ t: "error", code: "unknown_type", message: "unknown message type" });
    }
  });

  const cleanup = () => {
    if (joined) {
      room.leave(clientId);
    }
  };
  ws.on("close", cleanup);
  ws.on("error", cleanup);
});

server.listen(PORT, HOST, () => {
  console.log(`[${GAME_ID}] listening on http://${HOST}:${PORT} (ws ${WS_PATH})`);
  console.log(`[${GAME_ID}] serving static client from ${DIST_DIR}`);
});
