// A CHAIN'S CLOCK COUNTS FROM ITS CALL'S START AT EVERY STAGE (JJ: "timers count from the log's
// start"). One call can run a chain of several git commands, and its clock must not start again at each.
// A call's log has one start; nothing in it starts at a stage. Replayed here on the world's own clock, a second a document,
// for as long as the call is open: the clock of whichever station the agent stands at reads the call's start, every time.
import { describe, expect, it } from "vitest";
import type { AgentRecord, AgentState, Doing } from "../src/server/agents";
import { newWorldMemory, step, type World } from "../src/server/world";

const T = 1584774000;

const chainCall = (chain: { command: string; sub: string | null }[]): Doing => ({ tool: "Bash", target: null, repo: null, note: null,
  command: chain[0].command, sub: chain[0].sub, op: null, t: T, open: true, chain });
const agent = (d: Doing): AgentRecord => ({ lane: "vega", up: true, lead: null, leads: false, activity: "working", since: T, doing: d, recent: [d],
  voice: null, briefing: null, jobs: [] });

/** Each second from the call's start for `secs`: [world time, the station vega stands at, that station's clock since]. The
 *  call's result comes at `closes` seconds in, if given (its record then idle, as a turn's reply ends it). */
function replay(d: Doing, secs: number, closes?: number): [number, string, number | null][] {
  const mem = newWorldMemory(), out: [number, string, number | null][] = [];
  for (let t = T; t <= T + secs; t++) {
    const done = closes !== undefined && t - T >= closes, now = done ? { ...d, open: false } : d;
    const rec = done ? { ...agent(now), activity: "idle" as const, since: T + closes! } : agent(now);
    const w: World = step(mem, { t, agents: [rec] } as AgentState);
    const a = w.agents.find((x) => x.lane === "vega")!;
    const key = typeof a.at === "object" && "station" in a.at ? a.at.station : String(a.at);
    const st = w.floors.flatMap((f) => f.stations).find((s) => s.key === key);
    out.push([t - T, key, st?.clock?.since ?? null]);
  }
  return out;
}

describe("a chain's station clock reads its call's start at every stage", () => {
  it("git, then npm: whichever station the agent stands at counts from the call's start while the call is open", () => {
    const seen = replay(chainCall([{ command: "git", sub: "status" }, { command: "npm", sub: "test" }]), 20);
    expect(new Set(seen.map(([, key]) => key.split("|").pop())).size, JSON.stringify(seen)).toBe(2);
    const off = seen.filter(([, , since]) => since !== null && since !== T);
    expect(off, "samples whose clock is not the call's start: [seconds in, station, since - T]").toEqual([]);
  });
  it("two stages at one station, as the live case's two pushes: the clock never restarts between them", () => {
    const seen = replay(chainCall([{ command: "git", sub: "commit-tree" }, { command: "git", sub: "push" }, { command: "git", sub: "push" }]), 20);
    const off = seen.filter(([, , since]) => since !== null && since !== T).map(([s, key, since]) => [s, key.split("|").pop(), since! - T]);
    expect(off).toEqual([]);
  });
  it("once its result is in, the station shows no clock rather than one started anew", () => {
    const seen = replay(chainCall([{ command: "git", sub: "commit-tree" }, { command: "git", sub: "push" }, { command: "git", sub: "push" }]), 24, 14);
    expect(seen.filter(([s]) => s < 14).every(([, , since]) => since === T)).toBe(true);
    expect(seen.filter(([s]) => s >= 14).map(([, , since]) => since)).toEqual(seen.filter(([s]) => s >= 14).map(() => null));
  });
});
