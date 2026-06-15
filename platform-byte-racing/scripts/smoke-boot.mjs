/**
 * Platform Byte Racing — STEP 0 headless smoke check.
 *
 * Proves the compiled server build is sound and DOM-free before we ship it:
 *   - the server entry actually emitted,
 *   - shared/protocol constants compiled to real runtime values,
 *   - the Room logic loads and reports presence headlessly (no browser, no
 *     socket) — the seed of the determinism + golden-replay harness that gates
 *     ghosts/replays in STEP 1.
 *
 * `npm run check` builds the server first (tsconfig.server.json — a Node-only
 * lib set, so any stray DOM reference is a compile error), then runs this.
 * Exits non-zero on any failure so it can gate CI later.
 */

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { existsSync, statSync } from "node:fs";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ds = (p) => path.join(root, "dist-server", p);

let failures = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const bad = (m) => {
  console.error(`  ✗ ${m}`);
  failures += 1;
};

// 1) server entry emitted and non-empty
{
  const entry = ds("server/index.js");
  if (existsSync(entry) && statSync(entry).size > 0) ok("server entry compiled (dist-server/server/index.js)");
  else bad("server entry missing or empty — did build:server run?");
}

// 2) shared protocol constants are real runtime values
try {
  const proto = require(ds("shared/protocol.js"));
  proto.TICK_RATE === 60 ? ok(`TICK_RATE = ${proto.TICK_RATE} Hz`) : bad(`TICK_RATE wrong: ${proto.TICK_RATE}`);
  proto.MAX_PLAYERS === 4 ? ok(`MAX_PLAYERS = ${proto.MAX_PLAYERS}`) : bad(`MAX_PLAYERS wrong: ${proto.MAX_PLAYERS}`);
} catch (e) {
  bad(`shared/protocol.js failed to load: ${e.message}`);
}

// 3) GAME_ID is the canonical id
try {
  const { GAME_ID } = require(ds("server/meta.js"));
  GAME_ID === "platform-byte-racing" ? ok(`GAME_ID = ${GAME_ID}`) : bad(`GAME_ID wrong: ${GAME_ID}`);
} catch (e) {
  bad(`server/meta.js failed to load: ${e.message}`);
}

// 4) Room loads headless and reports presence (no DOM, no socket)
try {
  const { Room } = require(ds("server/room.js"));
  const room = new Room();
  const sent = [];
  const conn = { clientId: "test-a", send: (m) => sent.push(m) };
  const before = room.presence();
  room.connect(conn, "tester");
  const after = room.presence();
  const gotWelcome = sent.some((m) => m.t === "welcome" && m.tickRate === 60);
  if (
    before.game === "platform-byte-racing" &&
    before.max === 4 &&
    before.players === 0 &&
    after.players === 1 &&
    gotWelcome
  ) {
    ok("Room: presence 0→1 on connect + welcome sent (headless)");
  } else {
    bad(`Room behaved unexpectedly: ${JSON.stringify({ before, after, gotWelcome })}`);
  }
  room.leave("test-a");
  room.presence().players === 0 ? ok("Room: presence 1→0 on leave") : bad("Room.leave did not drop the player");
} catch (e) {
  bad(`server/room.js failed: ${e.message}`);
}

console.log("");
if (failures > 0) {
  console.error(`smoke-boot: ${failures} failure(s)`);
  process.exit(1);
}
console.log("smoke-boot: scaffold is headless-sound ✓");
