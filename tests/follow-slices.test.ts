// THE FOLLOWER'S CATCH-UP NEVER HOLDS THE LOOP PAST A SLICE. An isolated first start on main's build (some
// hundred thousand kept events) answered /follow at worst 4.2 s late: catching up folded the warm-up's events and built and stepped
// a document for each of its seconds (up to 600), all in one turn. Now in slices of at most `sliceMs`, yielding between,
// with the same seconds, in the same order, and ready only once all are done.
import { describe, expect, it } from "vitest";
import { build } from "../src/server/builder";
import { Follower } from "../src/server/follow";

const T = Math.floor(Date.now() / 1000) - 150;      // (the catch-up runs its seconds on to now)
const who = (agent: string) => ({ harness: "claude-code", schema: 1, agent, name: agent, parent: null });
const call = (agent: string, seq: number, t: number) =>
  ({ ...who(agent), seq, t, kind: "call", tool: "Read", op: "read", path: "D:\\x\\a.ts", cmd: null, sub: null, runs: [], chars: 1, call: `c${seq}`, bg: false });
// (two agents, one read after the other's whole run, as the gatherer sends a log at a time: 120 s of warm-up)
const EVENTS = [...Array.from({ length: 30 }, (_, i) => call("castor", i + 1, T + i * 4)), ...Array.from({ length: 30 }, (_, i) => call("vega", 31 + i, T + 2 + i * 4))];

/** A follower fed the warm-up's events by hand (no network), its clock 1 ms a second built, then told it is caught up. */
function warming(sliceMs: number) {
  const seconds: number[] = [];
  let clock = 0;
  const docs: string[] = [];
  const f: Follower = new Follower("http://unused", (s) => {
    clock += 1; seconds.push(s);
    docs.push(JSON.stringify(build(f.mem, { now: s, bridge: null, prev: null }).agents.map((a) => [a.lane, a.activity, a.doing?.t ?? null])));
  });
  const priv = f as unknown as { warmFrom: number; message: (ev: string, data: string) => void; caughtUp: () => void };
  priv.warmFrom = T - 1;
  f.sliceMs = sliceMs; f.clock = () => clock;
  for (const e of EVENTS) priv.message("message", JSON.stringify(e));
  return { f, seconds, docs, catchUp: () => priv.caughtUp() };
}
const settle = async (f: Follower) => { for (let i = 0; i < 10_000 && !f.status().ready; i++) await new Promise((ok) => setImmediate(ok)); };

describe("the follower's catch-up is sliced", () => {
  it("each turn builds at most a slice's seconds; ready only once all are built", async () => {
    const w = warming(20);
    w.catchUp();
    expect(w.seconds.length).toBeLessThanOrEqual(21);                      // (the first slice, in the caller's turn)
    expect(w.f.status().ready).toBe(false);
    await settle(w.f);
    expect(w.f.status().ready).toBe(true);
    expect(w.seconds.length).toBeGreaterThan(100);
  });
  // (a hook's fast tier: the sliced run built one second more than the whole one: both ran on to the wall clock,
  // and the sliced one, finishing turns later, crossed into the next second. "Now" is the follower's `now`, pinned here)
  it("the catch-up runs on to the follower's own now, not the wall clock's", async () => {
    const w = warming(20);
    w.f.now = () => T + 100;
    w.catchUp();
    await settle(w.f);
    expect(w.seconds[w.seconds.length - 1]).toBe(T + 100);
  });
  it("the same seconds, in the same order, with the same documents as all at once", async () => {
    const sliced = warming(20), whole = warming(Infinity);
    sliced.f.now = whole.f.now = () => T + 140;
    sliced.catchUp(); whole.catchUp();
    await settle(sliced.f);
    expect(whole.f.status().ready).toBe(true);
    expect(sliced.seconds).toEqual(whole.seconds);
    expect(sliced.docs).toEqual(whole.docs);
  });
  // H1: a step throwing in a slice run from setImmediate was an uncaught exception, and the
  // follower never ready, at every start
  it("a second whose document throws is logged and passed; the catch-up goes on to ready", async () => {
    const w = warming(20), logs: string[] = [];
    w.f.log = (s) => logs.push(s);
    const at = w.seconds.length;
    let thrown = false;
    const priv = w.f as unknown as { onSecond: (s: number) => void };
    const real = priv.onSecond;
    priv.onSecond = (s) => { if (!thrown && w.seconds.length > at + 5) { thrown = true; throw new Error("odd document"); } real(s); };
    w.catchUp();
    await settle(w.f);
    expect(w.f.status().ready).toBe(true);
    expect(logs.join()).toMatch(/odd document/);
  });
  // P3: the catch-up's own apply (warmFold) had its guard with nothing red without it
  it("a warm-up event the builder throws on is logged with its seq and passed; the rest are folded and it gets to ready", async () => {
    const logs: string[] = [];
    const f = new Follower("http://unused", () => {});
    f.log = (s) => logs.push(s);
    const priv = f as unknown as { warmFrom: number; message: (ev: string, data: string) => void; caughtUp: () => void };
    priv.warmFrom = T - 1;
    // (runs not a list: the builder's `parksBy` throws on it; the stream's next seq, timed mid-warm-up so it folds among them)
    for (const e of [...EVENTS, { ...call("castor", 61, T + 41), runs: "oops" }]) priv.message("message", JSON.stringify(e));
    priv.caughtUp();
    await settle(f);
    expect(f.status().ready).toBe(true);
    expect(logs.join()).toMatch(/seq 61/);
    // (every event taken, the odd one passed among them; the stream's newest seq is the follower's)
    expect(f.status().applied).toBe(61);
    expect(f.status().seq).toBe(61);
  });
  it("an event that comes while it catches up is folded once, after the warm-up's", async () => {
    const w = warming(20);
    w.catchUp();
    (w.f as unknown as { message: (ev: string, d: string) => void }).message("message", JSON.stringify(call("castor", 61, T + 200)));
    await settle(w.f);
    expect(w.f.status().seq).toBe(61);
    expect(w.f.status().applied).toBe(61);
    expect(w.f.status().repeats).toBe(0);
  });
});
