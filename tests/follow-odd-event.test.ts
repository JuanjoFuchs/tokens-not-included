// ONE ODD EVENT NEVER TAKES TNI DOWN, LIVE EITHER (after finding H1): an event folded as it comes (the
// stream's data handler, `fold`) that the builder throws on was an uncaught exception, and TNI down. It is logged with its
// seq and passed; the events after it are folded.
import { describe, expect, it } from "vitest";
import { Follower } from "../src/server/follow";

const T = Math.floor(Date.now() / 1000);
const who = { harness: "claude-code", schema: 1, agent: "s1", name: "vega", parent: null };
const call = (seq: number, t: number, extra: object = {}) =>
  ({ ...who, seq, t, kind: "call", tool: "Read", op: "read", path: "D:\\x\\a.ts", cmd: null, sub: null, runs: [], chars: 1, call: `c${seq}`, bg: false, ...extra });

describe("a live event the builder throws on", () => {
  it("is logged with its seq and passed; the next is folded", () => {
    const f = new Follower("http://unused"), logs: string[] = [];
    f.log = (s) => logs.push(s);
    const priv = f as unknown as { st: { ready: boolean }; message: (ev: string, data: string) => void };
    priv.st.ready = true;                                              // (live: caught up)
    priv.message("message", JSON.stringify(call(1, T)));
    // (runs not a list: the builder's `parksBy` throws on it)
    expect(() => priv.message("message", JSON.stringify(call(2, T + 1, { runs: "oops" })))).not.toThrow();
    priv.message("message", JSON.stringify(call(3, T + 2)));
    expect(logs.join()).toMatch(/seq 2/);
    expect(f.status().seq).toBe(3);
    expect(f.mem.minds.get("s1")?.calls.map((c) => c.id)).toEqual(["c1", "c3"]);
  });
});
