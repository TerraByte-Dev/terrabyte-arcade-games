/**
 * Byte Casino — authoritative game server (slice 1: Blackjack).
 *
 * A plain node:http server that:
 *   1. serves the static client from ./public (index.html no-cache so redeploys
 *      + the shared /__arcade/home.js overlay land immediately).
 *   2. serves GET /presence — the live PresenceInfo the hub polls for its badge.
 *   3. accepts a WebSocket upgrade ONLY at /ws and dispatches player intents into
 *      the BlackjackTable.
 *
 * Identity for the shared bankroll comes from the trusted Cloudflare Access
 * header the proxy injects (Cf-Access-Authenticated-User-Email); the client's
 * self-reported email is only a local-dev fallback. State is in memory only.
 *
 * Run: `node server.js` (PORT defaults to 3000, binds 0.0.0.0).
 */

import http from "node:http";
import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { WebSocketServer } from "ws";

import { Casino } from "./lib/casino.js";

const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";
const WS_PATH = "/ws";
const PRESENCE_PATH = "/presence";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "public");
const INDEX_HTML = path.join(PUBLIC_DIR, "index.html");
// Drop-in art lives outside public/ — served read-only at /sprites/<file>.
// (See art/SPRITE-SPEC.md; the folder may be empty until PNGs are generated.)
const SPRITES_DIR = path.resolve(__dirname, "art", "sprites");

const casino = new Casino({ seed: false }); // no premade tables — players create them

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};
const contentType = (p) => CONTENT_TYPES[path.extname(p).toLowerCase()] || "application/octet-stream";

function resolveStatic(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  const resolved = path.resolve(PUBLIC_DIR, decoded.replace(/^\/+/, ""));
  if (resolved !== PUBLIC_DIR && !resolved.startsWith(PUBLIC_DIR + path.sep)) return null;
  return resolved;
}

/** Resolve a `/sprites/<file>` URL under art/sprites/ (its own traversal guard). */
function resolveSprite(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath.slice("/sprites/".length));
  } catch {
    return null;
  }
  const resolved = path.resolve(SPRITES_DIR, decoded.replace(/^\/+/, ""));
  if (!resolved.startsWith(SPRITES_DIR + path.sep)) return null;
  return resolved;
}

async function serveFile(res, filePath) {
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) return false;
    res.writeHead(200, {
      "Content-Type": contentType(filePath),
      "Content-Length": stat.size,
      "Cache-Control": "no-cache",
    });
    await new Promise((resolve, reject) => {
      const stream = createReadStream(filePath);
      stream.on("error", reject);
      stream.on("end", resolve);
      stream.pipe(res);
    });
    return true;
  } catch {
    return false;
  }
}

async function serveIndex(res) {
  if (!(await serveFile(res, INDEX_HTML))) {
    res.writeHead(500, { "Content-Type": "text/plain" });
    res.end("byte-casino: public/index.html not found");
  }
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    console.error("[byte-casino] request error:", err);
    if (!res.headersSent) res.writeHead(500, { "Content-Type": "text/plain" });
    res.end("internal server error");
  });
});

async function handle(req, res) {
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
    const body = JSON.stringify(casino.presence());
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": Buffer.byteLength(body),
      "Cache-Control": "no-cache",
    });
    res.end(req.method === "HEAD" ? undefined : body);
    return;
  }
  if (pathname === "/" || pathname === "/index.html") {
    await serveIndex(res);
    return;
  }
  if (pathname.startsWith("/sprites/")) {
    // Drop-in art. A missing PNG 404s cleanly (the client falls back to the
    // procedural draw) — never soft-falls back to index.html.
    const spritePath = resolveSprite(pathname);
    if (spritePath && (await serveFile(res, spritePath))) return;
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("not found");
    return;
  }
  const filePath = resolveStatic(pathname);
  if (filePath && (await serveFile(res, filePath))) return;
  await serveIndex(res); // soft fallback
}

// ---------------------------------------------------------------------------
// WebSocket
// ---------------------------------------------------------------------------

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

wss.on("connection", (ws, req) => {
  const connId = randomUUID();
  // Trusted identity from the Access proxy; client email is a dev-only fallback.
  const trustedEmail =
    req.headers["cf-access-authenticated-user-email"] ||
    req.headers["x-arcade-user"] ||
    null;
  let joined = false;

  const send = (msg) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  };

  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return send({ t: "error", code: "bad_json" });
    }
    if (!msg || typeof msg.t !== "string") return send({ t: "error", code: "bad_msg" });

    if (msg.t === "hello") {
      if (joined) return;
      const email = trustedEmail || (typeof msg.email === "string" ? msg.email : null);
      const r = casino.hello(connId, send, {
        name: msg.name, email, chips: msg.chips, spins: msg.spins, loan: msg.loan, borrowed: msg.borrowed,
        // forward the loan interest/lockout state so it survives a restart (without
        // these, a redeploy would unlock every defaulter + reset the 1-week clock)
        loanAt: msg.loanAt, borrowedSince: msg.borrowedSince, locked: msg.locked,
      });
      if (r.error) return send({ t: "error", code: r.error });
      joined = true;
      // Resume where you were: at a table (reconnect mid-session) or in the lobby.
      const tb = casino.tableOf(r.account);
      send(tb ? tb.stateFor(r.account) : casino.lobbyState(r.account));
      send(casino.spinsMessage(r.account)); // current spin/reward availability
      send(casino.lenderMessage(r.account)); // your loan + the Hall of Debt
      return;
    }
    if (!joined) return send({ t: "error", code: "not_joined" });

    // Lobby-level intents (move between the browser and tables).
    let r;
    switch (msg.t) {
      case "createTable": r = casino.createTable(connId, { game: msg.game, name: msg.name, stake: msg.stake, dealer: msg.dealer }); break;
      case "joinTable": r = casino.joinTable(connId, String(msg.id || ""), msg.seat == null ? -1 : msg.seat | 0); break;
      case "leaveTable": case "leaveSeat": r = casino.leaveTable(connId); break;
      case "closeTable": r = casino.closeTable(connId, String(msg.id || "")); break;
      case "lobby": {
        const acc = casino.byConn.get(connId);
        if (acc) send(casino.lobbyState(acc));
        r = { ok: true };
        break;
      }
      case "spin": r = casino.spin(connId, String(msg.kind || "")); break;
      case "sudokuStart": r = casino.sudokuStart(connId, typeof msg.level === "string" ? msg.level : undefined, !!msg.unlock); break;
      case "sudokuSolve": r = casino.sudokuSolve(connId, Array.isArray(msg.grid) ? msg.grid : []); break;
      case "borrow": r = casino.borrow(connId); break;
      case "repay": r = casino.repay(connId, msg.amount); break;
      case "repayOther": r = casino.repayOther(connId, String(msg.pid || ""), msg.amount); break;
      case "lender": r = casino.sendLender(connId); break;
      // Anything else is an in-table gameplay intent → the room's own handler
      // (game-agnostic: blackjack / uno / craps each implement `handle`).
      default: r = casino.tableIntent(connId, msg); break;
    }
    if (r && r.error) send({ t: "error", code: r.error });
  });

  const cleanup = () => {
    if (joined) casino.disconnect(connId);
  };
  ws.on("close", cleanup);
  ws.on("error", cleanup);
});

setInterval(() => {
  try {
    casino.tick();
  } catch (err) {
    console.error("[byte-casino] tick error:", err);
  }
}, 250);

server.listen(PORT, HOST, () => {
  console.log(`[byte-casino] listening on http://${HOST}:${PORT} (ws ${WS_PATH})`);
});
