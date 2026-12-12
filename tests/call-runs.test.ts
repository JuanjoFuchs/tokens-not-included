// HOW LONG ITS CALL HAS RUN, AS DATA (the design-free piece of the clock on the machine, JJ "whenever a script is
// running I would like to show how long it is running for", and the long-running overlay): each agent standing at the
// station of a call of its own still running carries that call's start, `run.since`, in /world, and whether it is a background job. The page only counts from it; how it shows is
// JJ's call, so nothing here draws.
import { describe, expect, it } from "vitest";
import type { AgentRecord, Doing } from "../src/server/agents";
import { transform, type World } from "../src/server/world";

const T = 1584774000;
const rec = (r: Partial<AgentRecord>): AgentRecord => ({ lane: "worker-a", up: true, lead: null, leads: false, activity: "working", since: T - 20, doing: null, recent: [], voice: null, briefing: null, jobs: [], ...r });
const npm = (t: number, open: boolean): Doing => ({ tool: "Bash", target: null, repo: null, note: null, command: "npm", sub: "test", op: null, t, open });
const run = (...steps: [number, Partial<AgentRecord>][]): World[] => transform(steps.map(([t, r]) => ({ t, agents: [rec(r)] })));
const station = (w: World) => { const at = w.agents[0].at; return typeof at === "object" && "station" in at ? at.station : null; };

describe("a call's run in /world", () => {
  it("is its own call's start while it stands at that call's station, the same start in every document it runs", () => {
    const worlds = run([T, { doing: npm(T - 5, true) }], [T + 30, { doing: npm(T - 5, true) }], [T + 400, { doing: npm(T - 5, true) }]);
    for (const w of worlds) {
      expect(station(w)).toMatch(/npm/);
      expect(w.agents[0].run).toEqual({ since: T - 5, job: false });
    }
  });
  it("is null once the call has ended, though it is still shown at the station", () => {
    const [w] = run([T, { doing: npm(T - 2, false) }]);
    expect(station(w)).toMatch(/npm/);
    expect(w.agents[0].run).toBeNull();
  });
  it("is a background job's start, marked a job, while the job is all it has to show", () => {
    const [w] = run([T, { jobs: [{ tool: "Bash", command: "npm", sub: "test", t: T - 90 }] }]);
    expect(station(w)).toMatch(/npm/);
    expect(w.agents[0].run).toEqual({ since: T - 90, job: true });
  });
  // (talking is its own action and nothing moves while it plays, talk-climb.test.ts: the lead stays at its last place while a
  // call of its own runs somewhere else, and that call's run must not show at the station it stands at)
  it("is null while its place is held away from the running call's station, and that call's once it gets there", () => {
    const edit = (file: string, t: number, open: boolean): Doing => ({ tool: "Edit", target: `D:/work/board/${file}`, repo: "board", note: null, command: null, sub: null, op: "write", t, open });
    const lead = (t: number, recent: Doing[], voice: "speaking" | null) => ({ t, agents: [rec({ leads: true, recent, voice })] });
    const at = (w: World) => station(w)?.split("|").at(-1);
    const worlds = transform([lead(T, [edit("a.md", T, true)], null), lead(T + 1, [edit("a.md", T, false)], "speaking"),
      lead(T + 3, [edit("b.md", T + 2, true), edit("a.md", T, false)], "speaking"), lead(T + 5, [edit("b.md", T + 2, true)], null),
      lead(T + 8, [edit("b.md", T + 2, true)], null)]);
    expect(worlds.map((w) => [at(w), w.agents[0].run])).toEqual([
      ["a.md", { since: T, job: false }], ["a.md", null], ["a.md", null], ["a.md", null], ["b.md", { since: T + 2, job: false }]]);
  });
  it("is null for an agent in the cafe or asleep", () => {
    const [idle] = run([T, { activity: "idle", since: T - 1000 }]);
    const [down] = run([T, { up: false, activity: "idle" }]);
    expect([idle.agents[0].run, down.agents[0].run]).toEqual([null, null]);
  });
});

// THE CLOCK BELOW EACH STATION IN USE (JJ: "whenever a station is interacted with, I wanna display a live clock
// of the duration of that interaction" · "we could also show the running time of backgrounded commands, which would be
// stations, right? ... Maybe a dot of the color that has that command backgrounded" · "if many agents have a command
// background that we show many dots next to the number"): each station carries its clock, the start of the longest call
// running there and every lane running one, a background job's whether or not its agent stands there. The page counts
// from `since` and draws one dot per background job's lane (ruled: "The presence of the dot
// means backgrounded ... if it's a foreground process, the agent is working on that station").
describe("a station's clock in /world", () => {
  const stations = (w: World) => w.floors.flatMap((f) => f.stations);
  const at = (w: World, re: RegExp) => stations(w).find((s) => re.test(s.key));
  const job = (command: string, sub: string, t: number) => ({ tool: "Bash", command, sub, t });
  const edit = (file: string, t: number, open: boolean): Doing => ({ tool: "Edit", target: `D:/work/shop/${file}`, repo: "shop", note: null, command: null, sub: null, op: "write", t, open });
  // (an agent the world sees for the first time: its call's own start, a fact of the call; never the age of its record,
  // `arrive` here, which is time nobody saw worked, tests/station-clock.test.ts)
  it("is its agent's running call while it stands there, from the call's start, with no dot", () => {
    const [w] = run([T, { doing: npm(T - 5, true) }]);
    expect(w.agents[0].arrive).toBeLessThan(T - 5);
    expect(at(w, /npm/)?.clock).toEqual({ since: T - 5, jobs: [] });
  });
  it("is null at every station nobody stands at and nothing runs at", () => {
    const [w] = run([T, { doing: npm(T - 2, false) }]);
    expect(stations(w).filter((s) => !/npm/.test(s.key)).map((s) => s.clock)).toEqual(stations(w).filter((s) => !/npm/.test(s.key)).map(() => null));
  });
  // READING 2, THE WHOLE STAY (JJ, choosing it over a clock of the call alone: "Oh, perfect. Yes, I love two."): a
  // file's Read or Edit lasts under a second, so a clock of the call alone almost never showed at a file; the station's clock
  // also counts how long an agent has stood at it, from when it got there, between its calls too, with no dot. An agent
  // already there when the world first sees it: from that document, the first the world saw it work in
  it("counts an agent's whole stay at its station from when the world first saw it there, between its calls too, with no dot", () => {
    const worlds = run([T, { doing: edit("cart.ts", T - 1, false) }], [T + 60, { doing: edit("cart.ts", T + 59, false) }],
      [T + 130, { doing: edit("cart.ts", T + 129, false) }]);
    // (a stay never predates the world that saw it begin: its arrival here is its record's age, from before the first document)
    const since = Math.max(worlds[0].agents[0].arrive, worlds[0].t);
    expect(since).toBe(worlds[0].t);
    for (const w of worlds) {
      expect(station(w)).toMatch(/cart\.ts/);
      expect(at(w, /cart\.ts/)?.clock).toEqual({ since, jobs: [] });
    }
  });
  it("starts a stay when the agent gets to the station, not when it sets off, and ends it at the station it left", () => {
    const worlds = run([T, { doing: edit("cart.ts", T - 1, false) }], [T + 60, { doing: edit("cart.ts", T + 59, false) }],
      [T + 61, { doing: edit("shop.ts", T + 61, false) }], [T + 62, { doing: edit("shop.ts", T + 61, false) }],
      [T + 90, { doing: edit("shop.ts", T + 89, false) }], [T + 120, { doing: edit("shop.ts", T + 119, false) }]);
    const moved = worlds.filter((w) => station(w)?.endsWith("shop.ts"));
    expect(moved.length).toBe(4);
    for (const w of moved) {
      const a = w.agents[0];
      expect(at(w, /cart\.ts/)?.clock ?? null, `${w.t - T}s`).toBeNull();
      expect(at(w, /shop\.ts/)?.clock, `${w.t - T}s`).toEqual(a.arrive > w.t ? null : { since: a.arrive, jobs: [] });
    }
    expect(moved.at(-1)!.agents[0].arrive).toBeLessThanOrEqual(moved.at(-1)!.t);
  });
  // (past RETAIN_S, kinds.ts, 900 s: a station nobody stood at nor touched since then is no longer drawn, unless its job runs)
  it("shows a background job at its station while its agent works at another, and keeps that station drawn", () => {
    const worlds = run([T, { doing: edit("cart.ts", T - 1, false), jobs: [job("npm", "test", T - 90)] }],
      [T + 400, { doing: edit("cart.ts", T + 399, false), jobs: [job("npm", "test", T - 90)] }],
      [T + 3600, { doing: edit("cart.ts", T + 3599, false), jobs: [job("npm", "test", T - 90)] }]);
    for (const w of worlds) {
      expect(station(w)).toMatch(/cart\.ts/);
      expect(at(w, /npm/)?.clock).toEqual({ since: T - 90, jobs: ["worker-a"] });
      // (and cart.ts its stay: reading 2)
      expect(at(w, /cart\.ts/)?.clock).toEqual({ since: Math.max(worlds[0].agents[0].arrive, worlds[0].t), jobs: [] });
    }
  });
  it("is one clock for several agents' jobs at one station: the oldest start, a dot each, oldest first", () => {
    const [w] = transform([{ t: T, agents: [
      rec({ lane: "worker-a", doing: edit("a.ts", T - 1, false), jobs: [job("npm", "test", T - 30)] }),
      rec({ lane: "worker-b", doing: edit("b.ts", T - 1, false), jobs: [job("npm", "test", T - 200)] }),
    ] }]);
    expect(at(w, /npm/)?.clock).toEqual({ since: T - 200, jobs: ["worker-b", "worker-a"] });
  });
  it("counts a foreground call and another agent's job at one station from the older, a dot for the job only", () => {
    const [w] = transform([{ t: T, agents: [
      rec({ lane: "worker-a", doing: npm(T - 10, true) }),
      rec({ lane: "worker-b", doing: edit("b.ts", T - 1, false), jobs: [job("npm", "test", T - 60)] }),
    ] }]);
    expect(at(w, /npm/)?.clock).toEqual({ since: T - 60, jobs: ["worker-b"] });
  });
  // (a dot is an agent with a command backgrounded there, JJ: "The presence of the dot means backgrounded")
  it("is one dot for one agent, however many of its jobs run at the station, from its oldest", () => {
    const [w] = run([T, { doing: edit("a.ts", T - 1, false), jobs: [job("npm", "test", T - 30), job("npm", "test", T - 90)] }]);
    expect(at(w, /npm/)?.clock).toEqual({ since: T - 90, jobs: ["worker-a"] });
  });
  it("has no job of an agent that is down", () => {
    const [w] = run([T, { up: false, activity: "idle", jobs: [job("npm", "test", T - 90)] }]);
    expect(stations(w).every((s) => s.clock === null)).toBe(true);
  });
});
