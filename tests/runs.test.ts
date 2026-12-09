// HOW LONG EACH STATION'S CALLS RUN, OVER A WINDOW (runs.ts, overlay 6's data; JJ: "the historical and accumulated
// way so that I can spot scripts that run long"): each finished call's duration at its stations, placed by the one rule the
// spend uses and drawn where the world draws them, its seconds split into the five bands (src/web/run-bands.ts); waits and
// launches are no run; the window is a parameter; and main.ts's stream feeds it beside the others.
import { describe, expect, it } from "vitest";
import type { ContractEvent } from "../src/server/builder";
import { withOverlays } from "../src/server/contract-fixture";
import { withFeed } from "../src/server/counts";
import { ran, Runs, RUNS_WINDOW_S, runsOf } from "../src/server/runs";
import type { World } from "../src/server/world";

const T = 1793740000;
const files = (p: string) => (p.startsWith("D:/w/shop/") ? { repo: "shop", note: null, rel: p.slice("D:/w/shop/".length) } : { repo: null, note: null });
let seq = 0;
const base = (t: number, agent = "S1") => ({ seq: ++seq, t, agent, name: agent === "S1" ? "vega" : null, parent: agent === "S1" ? null : "S1" });
const npm = (t: number, id: string, sub = "test", x: Partial<ContractEvent> = {}): ContractEvent =>
  ({ ...base(t), kind: "call", tool: "Bash", op: "run", path: null, cmd: "npm", sub, runs: [["npm", sub]], call: id, ...x } as ContractEvent);
const read = (t: number, id: string, file: string): ContractEvent =>
  ({ ...base(t), kind: "call", tool: "Read", op: "read", path: `D:/w/shop/${file}`, runs: [], call: id } as ContractEvent);
const done = (t: number, id: string, s: number, x: Partial<ContractEvent> = {}): ContractEvent =>
  ({ ...base(t), kind: "result", call: id, chars: 10, duration_s: s, outcome: "ok", ...x } as ContractEvent);
const station = (key: string) => ({ key, art: "", label: "", lit: true, touching: null, shares: {} });
// (a world drawing shop's a.ts, and npm on `$ commands`: npm has no floor of its own)
const WORLD = { floors: [{ key: "shop", label: "shop", stations: [station("shop|o|src/a.ts")] }, { key: "$ commands", label: "commands", stations: [station("$ commands|m|npm")] }] } as unknown as Pick<World, "floors">;
const fed = (...es: ContractEvent[]) => { const r = new Runs(files); for (const e of es) r.event(e); return r; };

describe("each station's runs", () => {
  it("counts each finished call at its station: how many, the seconds in all, the median, 9 in 10 and the longest", () => {
    const durations = [1, 2, 3, 4, 5, 6, 7, 8, 9, 100];
    const r = fed(...durations.flatMap((s, i) => [npm(T + i * 200, `n${i}`, i % 2 ? "test" : "run"), done(T + i * 200 + s, `n${i}`, s)]),
      read(T, "r1", "src/a.ts"), done(T + 0.2, "r1", 0.2));
    const w = runsOf(WORLD, r, T + 3000);
    // (bands: 1 to 9 s are 1-10 s, 45 s in all, and 100 s is 1-10 min; the 0.2 s read is under 1 s)
    expect(w).toEqual({ window_s: RUNS_WINDOW_S, edges_s: [1, 10, 60, 600], stations: {
      "$ commands|m|npm": { n: 10, total_s: 145, p50_s: 5, p90_s: 9, max_s: 100, bands_s: [0, 45, 0, 100, 0] },
      "shop|o|src/a.ts": { n: 1, total_s: 0.2, p50_s: 0.2, p90_s: 0.2, max_s: 0.2, bands_s: [0.2, 0, 0, 0, 0] } } });
  });
  it("a call still running, a wait, a sub-agent's launch and a job's receipt are no run; a sub-agent's own call is", () => {
    const r = fed(npm(T, "open"),
      npm(T, "watch", "test", { waits: "other", bg: true }), done(T + 600, "watch", 600),
      { ...base(T), kind: "call", tool: "Agent", call: "launch", runs: [] } as ContractEvent, done(T + 900, "launch", 900),
      npm(T, "job", "start", { bg: true }), done(T + 1, "job", undefined as unknown as number, { job: "started", duration_s: undefined }),
      { ...npm(T, "sub", "test"), ...base(T, "S2") } as ContractEvent, { ...done(T + 40, "sub", 40), ...base(T + 40, "S2") } as ContractEvent);
    expect(runsOf(WORLD, r, T + 1000).stations).toEqual({ "$ commands|m|npm": { n: 1, total_s: 40, p50_s: 40, p90_s: 40, max_s: 40, bands_s: [0, 0, 40, 0, 0] } });
    // (and nowhere else, drawn or not: a launch would be placed on `$ tools`, which no world draws)
    expect([...r.window(T + 1000, 86400).values()].flat()).toEqual([{ t: T, s: 40 }]);
    // (the job's own end, later, is its run)
    r.event(done(T + 300, "job", 300, { job: "ended" }));
    expect(runsOf(WORLD, r, T + 1000).stations["$ commands|m|npm"].n).toBe(2);
  });
  it("a call a person let through runs only for its time after their answer, the wait being what was seen", () => {
    // (a 1603 s rm behind a dialog: the state stream saw its agent pending a person from T+1 to T+1600, so 4 s ran; a second
    // such call with its agent seen pending for all of it was all wait, no run; a third with no stretch seen, from the log
    // alone, ran its whole 45 s, no wait having been measured)
    const state = (t: number, s: string): ContractEvent => ({ ...base(t), kind: "state", state: s } as ContractEvent);
    const r = fed(npm(T, "rm"), state(T + 1, "waiting_person"), state(T + 1600, "working"), done(T + 1603, "rm", 1603, { permission: "person" }),
      npm(T + 2000, "rm2"), state(T + 1999, "waiting_person"), state(T + 2600, "working"), done(T + 2500, "rm2", 500, { permission: "person" }),
      npm(T + 3000, "rm3"), done(T + 3045, "rm3", 45, { permission: "person" }));
    expect(runsOf(WORLD, r, T + 4000).stations).toEqual({ "$ commands|m|npm": { n: 2, total_s: 49, p50_s: 4, p90_s: 45, max_s: 45, bands_s: [0, 4, 45, 0, 0] } });
  });
  it("a pending stretch is its own agent's: another agent waiting on a person makes no wait of this one's call", () => {
    const other = (t: number, s: string): ContractEvent => ({ ...base(t, "S2"), kind: "state", state: s } as ContractEvent);
    const r = fed(npm(T, "rm"), other(T + 1, "waiting_person"), other(T + 90, "working"), done(T + 100, "rm", 100, { permission: "person" }));
    // (its own agent never seen pending: all of it ran)
    expect(runsOf(WORLD, r, T + 200).stations["$ commands|m|npm"]).toMatchObject({ n: 1, total_s: 100 });
  });
  it("a run is a call that ended ok, in error or interrupted, for the time it ran; an abandoned call is none", () => {
    // (an abandoned call's end was never written: its time is a guess, and a 3 h one would paint the station red for a week)
    const r = fed(npm(T, "ok"), done(T + 2, "ok", 2), npm(T, "err"), done(T + 20, "err", 20, { outcome: "error" }),
      npm(T, "int"), done(T + 200, "int", 200, { outcome: "interrupted" }),
      npm(T, "gone"), done(T + 10800, "gone", 10800, { outcome: "abandoned" }));
    expect(runsOf(WORLD, r, T + 20000).stations).toEqual({ "$ commands|m|npm": { n: 3, total_s: 222, p50_s: 20, p90_s: 200, max_s: 200, bands_s: [0, 2, 20, 200, 0] } });
  });
  it("counts runs begun in the window only, the window a parameter, and a station the world draws nowhere has none", () => {
    const r = fed(npm(T - 3 * 86400, "old"), done(T - 3 * 86400 + 5, "old", 5), npm(T - 60, "new"), done(T - 50, "new", 10),
      read(T - 60, "b", "src/b.ts"), done(T - 59, "b", 1));
    expect(runsOf(WORLD, r, T).stations["$ commands|m|npm"].n).toBe(2);
    // (an edge belongs to the band above: 10 s is in 10 s-1 min)
    expect(runsOf(WORLD, r, T, 86400).stations).toEqual({ "$ commands|m|npm": { n: 1, total_s: 10, p50_s: 10, p90_s: 10, max_s: 10, bands_s: [0, 0, 10, 0, 0] } });
    expect(ran({ ...WORLD, t: T }, r, T).runs.window_s).toBe(RUNS_WINDOW_S);
  });
  it("lets go of runs older than the longest window it keeps", () => {
    const r = new Runs(files, 3600);
    r.event(npm(T, "a")); r.event(done(T + 1, "a", 1));
    r.event(npm(T + 7200, "b")); r.event(done(T + 7201, "b", 1));
    expect(runsOf(WORLD, r, T + 7300, 10 * 86400).stations["$ commands|m|npm"].n).toBe(1);
  });
});

describe("a staged scene's runs (contract-fixture.ts withOverlays), as live counts them", () => {
  it("each world gets the runs ended by its own time, from the scene's own stream", () => {
    const w = (t: number) => ({ t, floors: (WORLD.floors as unknown as World["floors"]), agents: [], beds: 0 }) as unknown as World;
    const fx = { events: [npm(T, "a"), done(T + 30, "a", 30)], entities: null, files, commits: new Map() };
    const [before, after] = withOverlays([w(T + 10), w(T + 40)], fx as unknown as Parameters<typeof withOverlays>[1]);
    expect(before.runs.stations).toEqual({});
    expect(after.runs.stations["$ commands|m|npm"]).toMatchObject({ n: 1, total_s: 30, bands_s: [0, 0, 30, 0, 0] });
  });
});

describe("fed from the stream beside the others", () => {
  it("each event to the first feed, then to the runs; a throw in either never keeps it from the other, and is logged", () => {
    const logged: string[] = [], firsts: number[] = [], r = new Runs(files);
    const feed = withFeed({ event: (e) => { firsts.push(e.seq); if (e.kind === "result") throw new Error("count odd"); }, snapshot: () => {} }, r, "call runs", (s) => logged.push(s));
    const call = npm(T, "x"), end = done(T + 3, "x", 3);
    feed.event(call);
    expect(() => feed.event(end)).toThrow("count odd");
    expect(firsts).toEqual([call.seq, end.seq]);
    expect(runsOf(WORLD, r, T + 10).stations["$ commands|m|npm"].n).toBe(1);
    const odd = withFeed({ event: () => {}, snapshot: () => {} }, { event: () => { throw new Error("odd"); }, snapshot: () => {} }, "call runs", (s) => logged.push(s));
    odd.event(call);
    expect(logged).toEqual([`tni: call runs passed event seq ${call.seq}: odd`]);
  });
});
