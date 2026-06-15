import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NetClient } from "../../src/net/client";

/**
 * Guards the HELD-KEY HEARTBEAT in NetClient.field() — the fix for the
 * "outfielder only moves if you TAP the keys" regression. The bug: the client
 * deduped field sends (change-only), so a held direction was sent ONCE and the
 * server's input-freshness window expired ~350 ms later, stopping the fielder.
 * The fix re-sends an unchanged NON-ZERO direction on a 120 ms heartbeat while
 * sending any CHANGE (incl. release → 0,0) immediately. This is the ONLY place
 * that logic lives, and it can't be exercised by the sim tests (they call
 * setFieldDir directly), so it gets its own coverage here.
 *
 * `nowMs()` in client.ts reads `performance.now()`, so we drive virtual time by
 * spying on it; `send()` is stubbed to capture the wire messages.
 */
describe("NetClient field input — held-key heartbeat (anti tap-to-move)", () => {
  let client: NetClient;
  let sent: Array<{ t: string; input?: { g: string; t: string; dirX?: number; dirY?: number } }>;
  let t = 0;

  // Field inputs now ride the generic {t:"input"} envelope; the heartbeat/dedup
  // logic lives in sendInput (see NetClient.sendInput).
  const field = (dirX: number, dirY: number) => client.sendInput({ g: "baseball", t: "field", dirX, dirY });
  const fieldMsgs = () => sent.filter((m) => m.t === "input" && m.input?.t === "field").map((m) => m.input!);

  beforeEach(() => {
    t = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => t);
    client = new NetClient("tester", {} as never, () => {});
    sent = [];
    vi.spyOn(client as unknown as { send: (m: unknown) => void }, "send").mockImplementation((m) =>
      sent.push(m as { t: string })
    );
  });

  afterEach(() => vi.restoreAllMocks());

  it("sends once on the initial non-zero press", () => {
    field(0, 1);
    expect(fieldMsgs()).toHaveLength(1);
    expect(fieldMsgs()[0]).toMatchObject({ t: "field", dirX: 0, dirY: 1 });
  });

  it("does NOT re-send an unchanged held dir before the heartbeat elapses", () => {
    field(0, 1); // send #1 @ t=1000
    t = 1000 + 119; // one ms short of the 120 ms heartbeat
    field(0, 1); // suppressed
    expect(fieldMsgs()).toHaveLength(1);
  });

  it("RE-sends an unchanged held dir once the heartbeat elapses (keeps the fielder moving)", () => {
    field(0, 1); // send #1 @ t=1000
    t = 1000 + 120; // heartbeat reached
    field(0, 1); // send #2 — this is what prevents tap-to-move
    t = 1000 + 240;
    field(0, 1); // send #3
    expect(fieldMsgs()).toHaveLength(3);
  });

  it("sends a direction CHANGE immediately, regardless of the heartbeat", () => {
    field(0, 1); // send #1
    t = 1000 + 5; // well under the heartbeat
    field(1, 0); // immediate — direction changed
    expect(fieldMsgs()).toHaveLength(2);
    expect(fieldMsgs()[1]).toMatchObject({ dirX: 1, dirY: 0 });
  });

  it("sends the STOP (0,0) immediately on release", () => {
    field(0, 1); // moving
    t = 1000 + 5; // under the heartbeat
    field(0, 0); // release → instant stop send
    expect(fieldMsgs()).toHaveLength(2);
    expect(fieldMsgs()[1]).toMatchObject({ dirX: 0, dirY: 0 });
  });

  it("never re-sends a held ZERO (no idle wire spam while standing still)", () => {
    field(0, 0); // first zero sends once (changed from the initial state)
    const after = fieldMsgs().length;
    t = 1000 + 5000; // far past any heartbeat
    field(0, 0);
    field(0, 0);
    expect(fieldMsgs().length).toBe(after); // no further sends
  });
});
