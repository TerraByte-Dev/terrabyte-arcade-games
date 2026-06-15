/**
 * Platform Byte Racing — friends best-times board aggregation check.
 *
 * Exercises the in-memory leaderboard the Room builds from gossiped `bests`:
 *   - per-(map,clientId) dedupe keeps only the BETTER time
 *   - top-N rows sorted ascending across players
 *   - malformed / out-of-range payloads rejected; stats clamped 0-100
 *   - a disconnect purges that player from the board (presence-scoped)
 *
 * The board broadcast is coalesced on a ~120ms timer, so each assertion awaits a
 * short tick. Imports the COMPILED room (dist-server) like smoke-boot.mjs.
 */

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { Room } = require(path.join(root, "dist-server", "server", "room.js"));

let failures = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const bad = (m) => {
  console.error(`  ✗ ${m}`);
  failures += 1;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function mkConn(id) {
  const sent = [];
  return { clientId: id, send: (m) => sent.push(m), sent, lastBoard: () => [...sent].reverse().find((m) => m.t === "board")?.boards ?? {} };
}

const room = new Room();
const a = mkConn("cid-A");
const b = mkConn("cid-B");
room.connect(a, "Alice", "#1fe0ff");
room.connect(b, "Bob", "#ff2bd6");

// 1) dedupe: slower-after-faster is ignored; faster-after-slower wins
room.recordBests("cid-A", [{ mapKey: "sprint", time: 10, stats: { speed: 90, accel: 70, jump: 55 } }]);
room.recordBests("cid-A", [{ mapKey: "sprint", time: 9, stats: { speed: 90, accel: 70, jump: 55 } }]); // faster → wins
room.recordBests("cid-A", [{ mapKey: "sprint", time: 12, stats: { speed: 90, accel: 70, jump: 55 } }]); // slower → ignored
room.recordBests("cid-B", [{ mapKey: "sprint", time: 8.5, stats: { speed: 80, accel: 80, jump: 60 } }]);
await wait(160);
{
  const sprint = a.lastBoard().sprint ?? [];
  const alice = sprint.filter((r) => r.name === "Alice");
  const okOrder = sprint.length === 2 && sprint[0].name === "Bob" && sprint[1].name === "Alice";
  const okDedupe = alice.length === 1 && alice[0].time === 9;
  okOrder ? ok("top-N sorted ascending across players (Bob 8.5 < Alice 9)") : bad(`order wrong: ${JSON.stringify(sprint)}`);
  okDedupe ? ok("per-player dedupe keeps the best time (Alice = 9, one row)") : bad(`dedupe wrong: ${JSON.stringify(alice)}`);
}

// 2) malformed / out-of-range rejected; stats clamped
room.recordBests("cid-A", [
  { mapKey: "BAD KEY!", time: 5, stats: {} }, // invalid key
  { mapKey: "neg", time: -1, stats: {} }, // non-positive time
  { mapKey: "nan", time: Number.NaN, stats: {} }, // NaN time
  { mapKey: "clamp", time: 5, stats: { speed: 999, accel: -5, jump: "x" } } // clamp 0-100
]);
await wait(160);
{
  const boards = a.lastBoard();
  const rejected = !boards["BAD KEY!"] && !boards["bad-key"] && !boards.neg && !boards.nan;
  const clampRow = (boards.clamp ?? [])[0];
  const clamped = clampRow && clampRow.stats.speed === 100 && clampRow.stats.accel === 0 && clampRow.stats.jump === 0;
  rejected ? ok("malformed key / non-positive / NaN times rejected") : bad(`bad payloads leaked: ${JSON.stringify(Object.keys(boards))}`);
  clamped ? ok("stats clamped to 0-100 (999→100, -5→0, 'x'→0)") : bad(`clamp wrong: ${JSON.stringify(clampRow)}`);
}

// 3) disconnect purges the player from the board
room.leave("cid-A");
await wait(160);
{
  const sprint = b.lastBoard().sprint ?? [];
  const noAlice = !sprint.some((r) => r.name === "Alice");
  const stillBob = sprint.some((r) => r.name === "Bob" && r.time === 8.5);
  noAlice && stillBob ? ok("disconnect purges that player (Alice gone, Bob remains)") : bad(`purge wrong: ${JSON.stringify(sprint)}`);
}

// 4) the BOARD_MAX_MAPS budget is reclaimed when a key's last player leaves
{
  const r2 = new Room();
  const hog = mkConn("cid-hog");
  const fresh = mkConn("cid-fresh");
  r2.connect(hog, "Hog", "#1fe0ff");
  r2.connect(fresh, "Fresh", "#40ffa6");
  // fill all 128 outer slots with valid junk keys (2 messages of 64), then leave
  const batch = (p) => Array.from({ length: 64 }, (_, i) => ({ mapKey: `${p}${String(i).padStart(2, "0")}`, time: 5, stats: {} }));
  r2.recordBests("cid-hog", batch("aaaaaa"));
  r2.recordBests("cid-hog", batch("bbbbbb"));
  await wait(160);
  r2.leave("cid-hog"); // should drop all 128 now-empty keys, freeing the budget
  await wait(160);
  r2.recordBests("cid-fresh", [{ mapKey: "sprint", time: 9, stats: { speed: 50, accel: 50, jump: 50 } }]);
  await wait(160);
  const sprint = fresh.lastBoard().sprint ?? [];
  sprint.length === 1 && sprint[0].name === "Fresh"
    ? ok("emptied map keys reclaimed on last-player-leave (new key records at cap)")
    : bad(`budget not reclaimed — 'sprint' missing after cap+leave: ${JSON.stringify(fresh.lastBoard())}`);
}

// 5) hub catalog: a gossiped custom map appears as a room, with play counts driving order
{
  const r3 = new Room();
  const c = mkConn("cid-cat");
  r3.connect(c, "Cat", "#1fe0ff");
  r3.recordHubData("cid-cat", "pid-1", [{ name: "My Cool Map", ascii: ["#####", "#   #", "#####"] }], { sprint: 5, "ugc-my-cool-map": 9 });
  await wait(160);
  const lobby = [...c.sent].reverse().find((m) => m.t === "lobby");
  const rooms = lobby ? lobby.rooms : [];
  const names = rooms.map((r) => r.name);
  const custom = rooms.find((r) => r.name === "My Cool Map");
  const idxCustom = names.indexOf("My Cool Map");
  const idxSprint = rooms.findIndex((r) => r.id === "sprint");
  custom && custom.custom === true ? ok("gossiped custom map appears as a room (flagged custom)") : bad(`custom map missing: ${JSON.stringify(names)}`);
  custom && custom.plays === 9 ? ok("custom map play count aggregated (9)") : bad(`custom plays wrong: ${custom && custom.plays}`);
  idxCustom >= 0 && idxSprint >= 0 && idxCustom < idxSprint ? ok("grid ordered by plays (custom 9 before sprint 5 before 0-play built-ins)") : bad(`order wrong: ${JSON.stringify(names)}`);
  // reconnect with the SAME pid must not double-count
  r3.recordHubData("cid-cat", "pid-1", [], { "ugc-my-cool-map": 9 });
  await wait(160);
  const lobby2 = [...c.sent].reverse().find((m) => m.t === "lobby");
  const c2 = (lobby2.rooms.find((r) => r.name === "My Cool Map") || {}).plays;
  c2 === 9 ? ok("same-pid re-gossip does not double-count plays (still 9)") : bad(`double-count: ${c2}`);
}

console.log("");
if (failures > 0) {
  console.error(`board-check: ${failures} failure(s)`);
  process.exit(1);
}
console.log("board-check: friends-board + hub-catalog sound ✓");
