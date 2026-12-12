// OVERLAY 8, SPEND POWER IN THE WORLD'S STATIONS (power.ts; JJ "let us begin implementation of eight"): the one
// attribution's stations, as the world draws them (a command with no floor of its own sums on `$ commands`, world.ts
// drawnAt's rule), each floor its stations' sum, what nothing draws `elsewhere`; the socket card's last hour by 5 minutes;
// and the wiring main.ts runs: the stream feeds the count and the attribution alike, settling at each event's time, and
// /world settles to now only once the stream is caught up.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Attribution, SETTLE_S } from "../src/server/attribution";
import type { ContractEvent } from "../src/server/builder";
import { liveFeeds } from "../src/server/counts";
import { drawnKey, powered, powerOf, seriesOf } from "../src/server/power";
import type { World } from "../src/server/world";

const T = 1584774000;
const files = (p: string) => (p.startsWith("D:/w/shop/") ? { repo: "shop", note: null, rel: p.slice("D:/w/shop/".length) } : { repo: null, note: null });
let seq = 0;
const tok = (input: number) => ({ input, output: 0, cache_read: 0, cache_write_5m: 0, cache_write_1h: 0 });
const spend = (t: number, msg: string, agent = "S1"): ContractEvent => ({ seq: ++seq, t, agent, name: agent === "S1" ? "vega" : "rigel", parent: null, kind: "spend", msg, model: "claude-opus-5-5", tokens: tok(1_000_000) });
const git = (t: number, msg: string, sub: string, agent = "S1"): ContractEvent =>
  ({ seq: ++seq, t, agent, name: agent === "S1" ? "vega" : "rigel", parent: null, kind: "call", tool: "Bash", op: "run", path: null, cmd: "git", sub, runs: [["git", sub]], call: `g${seq + 1}`, msg });
const read = (t: number, msg: string, file: string): ContractEvent =>
  ({ seq: ++seq, t, agent: "S1", name: "vega", parent: null, kind: "call", tool: "Read", op: "read", path: `D:/w/shop/${file}`, runs: [], call: `r${seq + 1}`, msg });
const station = (key: string) => ({ key, art: "", label: "", lit: true, touching: [], shares: {} });
// (a world drawing shop's a.ts, and git on `$ commands`: git has no floor of its own)
const WORLD = { floors: [{ key: "shop", label: "shop", stations: [station("shop|o|src/a.ts")] }, { key: "$ commands", label: "commands", stations: [station("$ commands|m|git")] }] } as unknown as Pick<World, "floors">;

describe("spend power in the world's stations", () => {
  it("a command with no floor of its own is drawn on $ commands; a station nothing draws is null", () => {
    const drawn = new Set(["shop|o|src/a.ts", "$ commands|m|git", "$ herdr|m|pane"]);
    expect(drawnKey("shop|o|src/a.ts", drawn)).toBe("shop|o|src/a.ts");
    expect(drawnKey("$ git|m|log", drawn)).toBe("$ commands|m|git");
    expect(drawnKey("$ herdr|m|pane", drawn)).toBe("$ herdr|m|pane");
    expect(drawnKey("shop|o|src/b.ts", drawn)).toBeNull();
    expect(drawnKey("$ tools|m|Write", drawn)).toBeNull();
  });

  it("each drawn station's power, its floor's sum, its lanes; what nothing draws is elsewhere, never dropped", () => {
    const a = new Attribution(files);
    a.fed(spend(T, "m1")); a.fed(git(T, "m1", "log")); a.fed(git(T, "m1", "status"));
    a.fed(spend(T + 1, "m2", "S2")); a.fed(git(T + 1, "m2", "log", "S2"));
    a.fed(spend(T + 2, "m3")); a.fed(read(T + 2, "m3", "src/a.ts")); a.fed(read(T + 2, "m3", "src/b.ts"));
    a.settle(T + 2 + SETTLE_S + 1);
    const p = powerOf(WORLD, a, T + 60);
    expect(p.window_s).toBe(900);
    expect(p.stations["$ commands|m|git"].usd).toBeCloseTo(8);
    expect(p.stations["$ commands|m|git"].calls).toBe(3);
    expect(p.stations["$ commands|m|git"].by).toEqual({ vega: 4, rigel: 4 });
    expect(p.stations["shop|o|src/a.ts"].usd).toBeCloseTo(2);
    expect(p.floors).toEqual({ "$ commands": 8, shop: 2 });
    expect(p.elsewhere_usd).toBeCloseTo(2);
    expect(p.unplaced_usd).toBe(0);
  });

  it("the socket card: a station's last hour by 5 minutes, oldest first, with its calls and cost a call", () => {
    const a = new Attribution(files);
    a.fed(spend(T - 1000, "m1")); a.fed(git(T - 1000, "m1", "log"));
    a.fed(spend(T - 10, "m2")); a.fed(git(T - 10, "m2", "log"));
    a.settle(T + SETTLE_S);
    const s = seriesOf(WORLD, a, "$ commands|m|git", T);
    expect(s.usd).toHaveLength(12);
    expect(s.usd[11]).toBeCloseTo(4);
    expect(s.usd[8]).toBeCloseTo(4);      // (1000 s back: the fourth 5 minutes from the end)
    expect([s.calls, s.usd_total, s.per_call]).toEqual([2, 8, 4]);
  });

  it("/world settles the attribution to now only once the stream has caught up", () => {
    const a = new Attribution(files);
    a.fed(spend(T, "m1")); a.fed(git(T, "m1", "log"));
    expect(powered(WORLD, a, T + 60, false).power.stations["$ commands|m|git"]).toBeUndefined();
    expect(powered(WORLD, a, T + 60, true).power.stations["$ commands|m|git"].usd).toBeCloseTo(4);
  });

  it("main.ts feeds the attribution from the stream, serves /world with its power once caught up, and the socket card", () => {
    const src = readFileSync(join(__dirname, "..", "src", "server", "main.ts"), "utf8");
    expect(src).toMatch(/countFollowed\(follower, \{ event: \(e\) => \{ spend\.fed\(e\); trail\.fed\(e\); tallies\.behind\(e\.seq\); \}, snapshot: \(s\) => spend\.snapshot\(s\) \}\)/);
    expect(src).toMatch(/powered\(world, spend, world\.t, follower\.status\(\)\.ready && !feeding\.pending\(\)\)/);
    expect(src).toMatch(/seriesOf\(lane\.last, spend, station, /);
  });

  it("the stream feeds the count and the attribution alike, and one's throw never keeps an event from the other", () => {
    const a = new Attribution(files), counted: number[] = [], logged: string[] = [];
    const feed = liveFeeds({ event: (e) => { counted.push(e.seq); }, snapshot: () => {} }, a, (s) => logged.push(s));
    feed.snapshot({ seq: 0, agents: [{ id: "S1", name: "vega", parent: null }] } as never);
    feed.event(spend(T, "m1")); feed.event(git(T, "m1", "log"));
    feed.event(spend(T + SETTLE_S + 1, "m2"));     // (settled at the event's own time, no wall clock)
    expect(counted).toHaveLength(3);
    expect(a.window(T + 60, 900).stations.get("$ git|m|log")?.by.get("vega")).toBeCloseTo(4);
    // (and the other way: an event the count throws on still feeds the attribution)
    const a2 = new Attribution(files);
    const countThrows = liveFeeds({ event: () => { throw new Error("count odd"); }, snapshot: () => {} }, a2, (s) => logged.push(s));
    expect(() => countThrows.event(spend(T, "n1"))).toThrow("count odd");
    expect(() => countThrows.event(git(T, "n1", "log"))).toThrow("count odd");
    expect(() => countThrows.event(spend(T + 1, "n2"))).toThrow("count odd");
    expect(a2.window(T + 60, 900).stations.get("$ git|m|log")?.usd).toBeCloseTo(4);
    // (an odd event the attribution can't take is logged, and the count still has it)
    const bad = liveFeeds({ event: (e) => { counted.push(e.seq); }, snapshot: () => {} }, { fed: () => { throw new Error("odd"); }, snapshot: () => {} }, (s) => logged.push(s));
    bad.event(spend(T + 20, "m3"));
    expect(counted).toHaveLength(4);
    expect(logged.some((l) => l.includes("odd"))).toBe(true);
  });
});
