/**
 * End-to-end slice verification over the REAL WebSocket wire.
 *
 * Boots the server on an ephemeral port and drives clients through the full
 * multi-table flow: hello → LOBBY → join a table → bet → deal → play → settle →
 * persist → reconnect-to-table → anti-cheat. Then it asserts the multi-table
 * guarantees: one table's state never reaches a player at another table, and the
 * cross-table bankroll follows you when you switch tables. Exits non-zero on any
 * failure.
 *
 * Run: `npm run verify`  (no deps beyond `ws`).
 */

import { spawn } from "node:child_process";
import { WebSocket } from "ws";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PORT = 39518;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function connect(email) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, {
    headers: { "cf-access-authenticated-user-email": email },
  });
  const msgs = [];
  ws.on("message", (raw) => msgs.push(JSON.parse(raw.toString())));
  const lastOf = (t) => [...msgs].reverse().find((m) => m.t === t);
  return { ws, msgs, lastState: () => lastOf("state"), lastLobby: () => lastOf("lobby"), email };
}

const open = (c) => new Promise((r) => c.ws.on("open", r));
const sendJ = (c, obj) => c.ws.send(JSON.stringify(obj));

const waitFor = async (pred, label, timeout = 8000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const v = pred();
    if (v) return v;
    await sleep(40);
  }
  throw new Error(`timeout waiting for: ${label}`);
};

async function main() {
  const server = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT) },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise((resolve, reject) => {
    server.stdout.on("data", (d) => String(d).includes("listening") && resolve());
    server.on("exit", (c) => reject(new Error(`server exited early (${c})`)));
    setTimeout(() => reject(new Error("server never reported listening")), 5000);
  });

  try {
    // --- presence endpoint (now aggregated across tables) ------------------
    const pres = await (await fetch(`http://127.0.0.1:${PORT}/presence`)).json();
    assert.equal(pres.game, "byte-casino");
    assert.equal(pres.tables, 0, "production starts with NO premade tables (players create them)");
    console.log(`✓ /presence: casino starts empty (no premade tables)`);

    // --- hello lands in an EMPTY lobby ------------------------------------
    const c1 = connect("verify@terrabyte.vip");
    await open(c1);
    sendJ(c1, { t: "hello", name: "Verifier", chips: 1000 });
    const lobby = await waitFor(() => c1.lastLobby(), "lobby");
    assert.equal(lobby.tables.length, 0, "lobby starts empty");
    assert.equal(lobby.you.chips, 1000, "adopted client chips on first hello");
    console.log("✓ hello → empty lobby (chips adopted: 1000)");

    // --- CREATE a blackjack table → seated --------------------------------
    sendJ(c1, { t: "createTable", game: "blackjack", stake: 25, name: "Verify Table" });
    const s0 = await waitFor(() => (c1.lastState()?.you.seatIdx >= 0 ? c1.lastState() : null), "seated");
    const targetTable = s0.table.id;
    const seat = s0.you.seatIdx;
    console.log(`✓ createTable(blackjack) → seated at '${targetTable}' seat ${seat}`);

    // --- bet → deal → play → settle ---------------------------------------
    sendJ(c1, { t: "bet", amount: 50 });
    await waitFor(() => (c1.lastState()?.view.seats[seat]?.bet === 50 ? true : null), "bet placed");
    assert.equal(c1.lastState().you.chips, 950, "chips debited on bet");
    console.log("✓ bet 50 → chips debited to 950");

    sendJ(c1, { t: "deal" });
    const dealt = await waitFor(
      () => (["insurance", "player", "settle"].includes(c1.lastState()?.view.phase) ? c1.lastState() : null),
      "dealt"
    );
    if (dealt.view.phase !== "settle") {
      assert.equal(dealt.view.dealer.cards[1]?.down, true, "hole card hidden in play");
    }
    assert.equal(dealt.view.shoe.serverSeed, null, "shoe seed withheld during play");
    assert.equal("cards" in dealt.view.shoe, false, "raw shoe order never sent");
    console.log("✓ deal → hole card + shoe order stay hidden");

    if (dealt.view.phase === "insurance") sendJ(c1, { t: "insurance", take: false });
    let guard = 0;
    while (true) {
      const s = c1.lastState();
      if (s?.view.phase === "settle") break;
      if (s?.view.phase === "player" && s.view.toAct?.seat === seat) {
        const legal = s.view.legal || [];
        sendJ(c1, { t: "action", move: legal.includes("stand") ? "stand" : legal[0] });
      }
      if (++guard > 200) throw new Error("hand never settled");
      await sleep(60);
    }
    const settled = c1.lastState();
    assert.ok(settled.view.results, "results present at settle");
    assert.equal(settled.view.dealer.reveal, true, "dealer revealed at settle");
    const netChips = settled.you.chips;
    assert.ok(Number.isInteger(netChips) && netChips >= 0, "coherent bankroll after settle");
    console.log(`✓ full hand settled → bankroll ${netChips} (results broadcast, dealer revealed)`);

    // --- reconnect resumes you AT THE TABLE + authoritative bankroll -------
    c1.ws.close();
    await sleep(150);
    const c2 = connect("verify@terrabyte.vip");
    await open(c2);
    sendJ(c2, { t: "hello", name: "Verifier", chips: 999999 }); // lie about chips
    const re = await waitFor(() => (c2.lastState()?.you.seatIdx >= 0 ? c2.lastState() : null), "reconnected");
    assert.equal(re.table.id, targetTable, "resumed at the same table");
    assert.equal(re.you.seatIdx, seat, "reclaimed the same seat");
    assert.equal(re.you.chips, netChips, "server kept authoritative chips (ignored client claim)");
    console.log("✓ reconnect resumed table + seat + authoritative bankroll (anti-cheat held)");

    // --- cross-table bankroll: switch tables, chips persist ----------------
    await waitFor(() => (c2.lastState()?.view.phase === "betting" ? true : null), "back to betting");
    const helper = connect("helper@terrabyte.vip");
    await open(helper);
    sendJ(helper, { t: "hello", name: "Helper" });
    await waitFor(() => helper.lastLobby(), "helper lobby");
    sendJ(helper, { t: "createTable", game: "blackjack", stake: 25 }); // a 2nd persistent table
    const otherTable = (await waitFor(() => helper.lastState(), "helper table")).table.id;
    sendJ(c2, { t: "joinTable", id: otherTable });
    const moved = await waitFor(
      () => (c2.lastState()?.table.id === otherTable ? c2.lastState() : null),
      "switched tables"
    );
    assert.equal(moved.you.chips, netChips, "bankroll followed across tables (no mint/loss)");
    console.log(`✓ switched '${targetTable}' → '${otherTable}', bankroll intact (${moved.you.chips})`);
    c2.ws.close();
    helper.ws.close();
    await sleep(150);

    // --- one-live-session-per-identity ------------------------------------
    const a = connect("dupe@terrabyte.vip");
    await open(a);
    sendJ(a, { t: "hello", name: "A", chips: 500 });
    await waitFor(() => a.lastLobby(), "A in lobby");
    const b = connect("dupe@terrabyte.vip");
    await open(b);
    const bErr = await new Promise((resolve) => {
      b.ws.on("message", (raw) => {
        const m = JSON.parse(raw.toString());
        if (m.t === "error") resolve(m.code);
      });
      sendJ(b, { t: "hello", name: "B" });
      setTimeout(() => resolve("no_error"), 2000);
    });
    assert.equal(bErr, "account_in_use", "second live session for same identity rejected");
    console.log("✓ duplicate live session rejected (account_in_use)");
    a.ws.close();
    b.ws.close();

    // --- ISOLATION: one table's state never reaches another table's player -
    const px = connect("alice@terrabyte.vip");
    const py = connect("bob@terrabyte.vip");
    await Promise.all([open(px), open(py)]);
    sendJ(px, { t: "hello", name: "Alice", chips: 1000 });
    sendJ(py, { t: "hello", name: "Bob", chips: 1000 });
    await waitFor(() => px.lastLobby(), "alice lobby");
    await waitFor(() => py.lastLobby(), "bob lobby");
    sendJ(px, { t: "createTable", game: "blackjack", stake: 25 }); // each creates their own table
    sendJ(py, { t: "createTable", game: "blackjack", stake: 25 });
    const tA = (await waitFor(() => px.lastState(), "alice table")).table.id;
    const tB = (await waitFor(() => py.lastState(), "bob table")).table.id;
    await waitFor(() => (px.lastState()?.table.id === tA ? true : null), "alice seated A");
    await waitFor(() => (py.lastState()?.table.id === tB ? true : null), "bob seated B");
    py.msgs.length = 0; // clear, then make noise on table A
    sendJ(px, { t: "bet", amount: 25 });
    sendJ(px, { t: "deal" });
    await sleep(500);
    const leaked = py.msgs.some((m) => m.t === "state" && m.table.id === tA);
    assert.equal(leaked, false, "Bob (table B) never received any table-A state");
    console.log(`✓ table isolation held — '${tA}' state never leaked to a '${tB}' player`);
    px.ws.close();
    py.ws.close();

    console.log("\nALL SLICE CHECKS PASSED ✅");
  } finally {
    server.kill();
  }
}

main().catch((err) => {
  console.error("\nSLICE VERIFY FAILED ❌\n", err);
  process.exit(1);
});
