/**
 * Terrabyte Sports — server entry (node:http + ws). Serves the static client
 * bundle from ./dist for every route except /ws + /presence, exposes the live
 * PresenceInfo the hub polls for its channel badge, and accepts the WS upgrade
 * only at /ws. Binds 0.0.0.0:3000 (Caddy reaches it over the internal network).
 *
 * Build: `npm run build:server` (tsc -p tsconfig.server.json → dist-server/ +
 * a {"type":"commonjs"} marker). Run: `npm start`.
 */

import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import { URL } from "node:url";
import { randomUUID } from "node:crypto";
import { WebSocketServer, type WebSocket } from "ws";

import type { ClientMsg } from "../shared/protocol";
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
  ".map": "application/json; charset=utf-8"
};

const contentTypeFor = (filePath: string): string =>
  CONTENT_TYPES[path.extname(filePath).toLowerCase()] ?? "application/octet-stream";

function resolveStatic(urlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  const rel = decoded.replace(/^\/+/, "");
  const resolved = path.resolve(DIST_DIR, rel);
  if (resolved !== DIST_DIR && !resolved.startsWith(DIST_DIR + path.sep)) return null;
  return resolved;
}

async function serveFile(res: ServerResponse, filePath: string, cacheControl: string): Promise<boolean> {
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) return false;
    res.writeHead(200, {
      "Content-Type": contentTypeFor(filePath),
      "Content-Length": stat.size,
      "Cache-Control": cacheControl
    });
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

async function serveIndex(res: ServerResponse): Promise<void> {
  const ok = await serveFile(res, INDEX_HTML, "no-cache");
  if (!ok) {
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("terrabyte-sports: client bundle (dist/index.html) not found");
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

  const url = new URL(req.url, `http://${req.headers.host ?? "localhost"}`);
  const pathname = url.pathname;

  if (pathname === PRESENCE_PATH) {
    const body = JSON.stringify(room.presence());
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": Buffer.byteLength(body),
      "Cache-Control": "no-cache"
    });
    res.end(req.method === "HEAD" ? undefined : body);
    return;
  }

  if (pathname === "/" || pathname === "/index.html") {
    await serveIndex(res);
    return;
  }

  const filePath = resolveStatic(pathname);
  if (filePath) {
    const isAsset = pathname.startsWith("/assets/");
    const cacheControl = isAsset ? "public, max-age=31536000, immutable" : "no-cache";
    if (await serveFile(res, filePath, cacheControl)) return;
    if (isAsset) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("not found");
      return;
    }
  }

  await serveIndex(res);
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((err) => {
    // eslint-disable-next-line no-console
    console.error("[terrabyte-sports] request error:", err);
    if (!res.headersSent) res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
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
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
});

wss.on("connection", (ws: WebSocket) => {
  const clientId = randomUUID();
  let joined = false;

  const conn: Connection = {
    clientId,
    send(msg) {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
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
        if (joined) return;
        joined = true;
        room.connect(conn, typeof msg.name === "string" ? msg.name : "", msg.avatar);
        break;
      case "setName":
        if (joined) room.setName(clientId, typeof msg.name === "string" ? msg.name : "");
        break;
      case "setAvatar":
        if (joined) room.setAvatar(clientId, msg.avatar);
        break;
      case "ready":
        if (joined) room.ready(clientId, !!msg.on);
        break;
      case "start":
        if (joined) room.ready(clientId, true);
        break;
      case "join":
        if (joined) room.requestSeat(clientId);
        break;
      case "setBots":
        if (joined) room.setBots(!!msg.on);
        break;
      case "setDifficulty":
        if (joined) room.setDifficulty(msg.difficulty);
        break;
      case "setSetting":
        if (joined) room.setSetting(Number(msg.value));
        break;
      case "setSport":
        if (joined && (msg.sport === "baseball" || msg.sport === "tennis")) room.setSport(msg.sport);
        break;
      case "record":
        if (joined) room.setRecord(clientId, num(msg.wins), num(msg.losses));
        break;
      case "input":
        // A sport-tagged gameplay input. The sim seat-gates + clamps; the room only
        // forwards while a match is live, so a malformed/stale input is harmless.
        if (joined && msg.input && typeof msg.input === "object") room.input(clientId, msg.input);
        break;
      default:
        conn.send({ t: "error", code: "unknown_type", message: "unknown message type" });
    }
  });

  const cleanup = () => {
    if (joined) room.leave(clientId);
  };
  ws.on("close", cleanup);
  ws.on("error", cleanup);
});

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

server.listen(PORT, HOST, () => {
  // eslint-disable-next-line no-console
  console.log(`[terrabyte-sports] listening on http://${HOST}:${PORT} (ws ${WS_PATH})`);
  // eslint-disable-next-line no-console
  console.log(`[terrabyte-sports] serving client from ${DIST_DIR}`);
});

// Graceful shutdown: stop the room's tick loop and close the server cleanly.
for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
    room.dispose();
    server.close(() => process.exit(0));
  });
}
