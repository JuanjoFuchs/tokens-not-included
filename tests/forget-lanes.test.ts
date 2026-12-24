// A LANE GONE FROM THE DOCUMENTS IS FORGOTTEN (src/server/world.ts forgetLanes): the world's memory kept an entry a lane in
// a dozen maps and gave none back, so a server held every lane it had ever seen until its next restart. A lane is kept
// RETAIN_S past the first document it is missing from, so one missing document changes nothing, and then it is gone from
// every map at once.
import { describe, expect, it } from "vitest";
import type { AgentRecord } from "../src/server/agents";
import { ACTIVE_S, RETAIN_S } from "../src/server/kinds";
import { forgetLanes, newWorldMemory, step, type World, type WorldMemory } from "../src/server/world";

const T = 1584774000;
const rec = (r: Partial<AgentRecord>): AgentRecord => ({ lane: "stayer", up: true, lead: null, leads: false, activity: "working", since: T - 20, doing: null, recent: [], voice: null, briefing: null, jobs: [], ...r });
const edit = (file: string, t: number) => ({ tool: "Edit", target: `D:/work/shop/src/${file}`, repo: "shop", note: null, command: null, sub: null, op: "write", t });
const bridge = (sub: string, t: number) => ({ tool: "Bash", target: null, repo: null, note: null, command: "command-bridge", sub, op: null, t });
const stayer = (t: number) => rec({ lane: "stayer", doing: edit("stay.ts", t - 1) as AgentRecord["doing"], recent: [edit("stay.ts", t - 1)] as AgentRecord["recent"] });
/** A lead, so the maps only a lead fills have it too: its own work, a Command Bridge call, and a brief to the stayer. */
const goer = (t: number) => rec({ lane: "goer", leads: true, doing: edit("go.ts", t - 1) as AgentRecord["doing"],
  recent: [edit("go.ts", t - 1), bridge("watch", t - 3)] as AgentRecord["recent"] });
const at = (w: World, lane: string) => w.agents.find((a) => a.lane === lane);

/** EVERY Map anywhere in the memory, by its path: found by walking it, so a map added later is walked too. The floors'
 * own history is left out by name: who touched a station is the share bar's data, kept as long as the station is. */
function maps(x: unknown, path = "mem", out: [string, Map<unknown, unknown>][] = [], seen = new Set<unknown>()): [string, Map<unknown, unknown>][] {
  if (!x || typeof x !== "object" || seen.has(x)) return out;
  seen.add(x);
  if (x instanceof Map) {
    out.push([path, x]);
    for (const [k, v] of x) maps(v, `${path}[${String(k)}]`, out, seen);
  } else if (x instanceof Set || Array.isArray(x)) for (const v of x) maps(v, `${path}[]`, out, seen);
  else for (const [k, v] of Object.entries(x)) maps(v, `${path}.${k}`, out, seen);
  return out;
}
const HISTORY = /^mem\.(counts|model\.floors)\b/;
/** NOT ONLY A KEY THAT IS THE LANE: a map keyed "lane|start|tool", or one whose values name a lane (whom a walker walked
 * to), holds it as surely, and a walk that asked `has(lane)` alone went past both. A string names the lane when the lane is
 * one of its parts, cut at anything that is not a letter, a digit, `_` or `-`; a value is searched all the way down. */
const names = (x: unknown, lane: string, seen = new Set<unknown>()): boolean => {
  if (typeof x === "string") return x.split(/[^A-Za-z0-9_-]+/).includes(lane);
  if (!x || typeof x !== "object" || seen.has(x)) return false;
  seen.add(x);
  if (x instanceof Map) return [...x].some(([k, v]) => names(k, lane, seen) || names(v, lane, seen));
  if (x instanceof Set || Array.isArray(x)) return [...x].some((v) => names(v, lane, seen));
  return Object.entries(x).some(([k, v]) => names(k, lane, seen) || names(v, lane, seen));
};
/** THE ONE MAP ALLOWED TO NAME A GONE LANE: `counted`, each call already counted, keyed by lane, start and tool, which
 * forgets by its own window (ACTIVE_S, world.ts forget) and must not be emptied sooner, or a call still listed is counted
 * twice. */
const ALLOWED = /^mem\.counted$/;
const holding = (mem: WorldMemory, lane: string, allow: RegExp | null = ALLOWED) =>
  maps(mem).filter(([path, m]) => !HISTORY.test(path) && !(allow && allow.test(path)) && names(m, lane)).map(([path]) => path).sort();

/** The lead before its first own call here: at another station, so its next is a walk to work, which the memory dates (`quick`). */
const before = (t: number) => rec({ lane: "goer", leads: true, recent: [edit("first.ts", t - 30)] as AgentRecord["recent"] });

/** Both at work for three documents, then the stayer alone from `gap0`, a document every `every` s, for `gap` s. */
function run(gap: number, every = 60, walks = false) {
  const mem = newWorldMemory(), worlds: World[] = [];
  if (walks) step(mem, { t: T - 1, agents: [stayer(T - 1), before(T - 1)] });
  for (let s = 0; s <= 2; s++) worlds.push(step(mem, { t: T + s, agents: [stayer(T + s), goer(T + s)] }));
  const held = holding(mem, "goer");
  for (let s = every; s <= gap; s += every) worlds.push(step(mem, { t: T + 2 + s, agents: [stayer(T + 2 + s)] }));
  return { mem, worlds, held, end: T + 2 + gap };
}

describe("a lane gone from the documents (forgetLanes)", () => {
  it("while it is there, the memory holds it in many maps: the premise", () => {
    const { held } = run(0);
    expect(held).toEqual(expect.arrayContaining(["mem.places", "mem.arrive", "mem.seen", "mem.last", "mem.own", "mem.bridge", "mem.shownFrom", "mem.model.runs"]));
    expect(held.length).toBeGreaterThanOrEqual(8);
  });
  it("gone longer than RETAIN_S: no map of the memory holds it, walked one by one; the lane still there is untouched", () => {
    const { mem } = run(RETAIN_S + 120);
    expect(holding(mem, "goer")).toEqual([]);
    expect(holding(mem, "stayer")).toEqual(expect.arrayContaining(["mem.places", "mem.arrive", "mem.seen"]));
  });
  it("nor the walk to work it had made (`quick`)", () => {
    const { mem, held } = run(RETAIN_S + 120, 60, true);
    expect(held).toContain("mem.quick");
    expect(holding(mem, "goer")).toEqual([]);
  });
  // THE ONE MAP THE WALK ALLOWS IS HELD TO ITS OWN WINDOW: `counted` may name a gone lane past RETAIN_S, since it forgets
  // by ACTIVE_S (world.ts forget); with nothing asking, a `forget` that stopped pruning it would keep every call of every
  // lane for ever, and the allowance would hide exactly that
  it("counted still names it past RETAIN_S, and no longer once ACTIVE_S has passed: then no map at all, none allowed", () => {
    const soon = run(RETAIN_S + 120);
    expect(holding(soon.mem, "goer", null)).toEqual(["mem.counted"]);
    const late = run(ACTIVE_S + 1200, 600);
    expect(holding(late.mem, "goer", null)).toEqual([]);
  });
  it("gone, but not yet RETAIN_S: still held, and marked gone since the first document without it", () => {
    const { mem } = run(RETAIN_S - 60);
    expect(holding(mem, "goer")).toEqual(expect.arrayContaining(["mem.places", "mem.arrive", "mem.seen", "mem.gone"]));
    expect(mem.gone.get("goer")).toBe(T + 2 + 60);
    expect(mem.gone.has("stayer")).toBe(false);
  });
  // (one missing document must change nothing: seen for the first time again, it would arrive anew and its clock start over)
  it("back within RETAIN_S: the same place and the same arrival as before it went, and no longer marked gone", () => {
    const { mem, worlds, end } = run(120);
    const before = at(worlds[2], "goer")!;
    const back = at(step(mem, { t: end + 1, agents: [stayer(end + 1), goer(T + 2)] }), "goer")!;
    expect(back.at).toEqual(before.at);
    expect(back.arrive).toBe(before.arrive);
    expect(mem.seen.get("goer")).toBe(T);
    expect(mem.gone.has("goer")).toBe(false);
  });
  it("back after RETAIN_S: seen for the first time again, in that document", () => {
    const { mem, end } = run(RETAIN_S + 120);
    const t = end + 1;
    step(mem, { t, agents: [stayer(t), goer(t)] });
    expect(mem.seen.get("goer")).toBe(t);
    expect(mem.seen.get("stayer")).toBe(T);
  });
  it("a roster's lane is never forgotten, document or not: it has its bed", () => {
    const mem = newWorldMemory();
    for (let s = 0; s <= RETAIN_S + 180; s += 60) step(mem, { t: T + s, agents: [stayer(T + s)] }, ["sleeper"]);
    expect(holding(mem, "sleeper")).toEqual(expect.arrayContaining(["mem.places"]));
    expect(mem.gone.has("sleeper")).toBe(false);
  });
  // (the walk asked `has(lane)` alone at first, and a map keyed "lane|start|tool" or naming the lane in a value went past it)
  it("the walk itself: it finds a lane that is the key, part of a key, or in a value however deep; a longer name is another lane", () => {
    const mem = newWorldMemory();
    expect(holding(mem, "goer", null)).toEqual([]);
    mem.counted.set("goer|1584774000|Edit", T);
    mem.walkedTo.set("stayer", "goer");
    mem.own.set("stayer", { at: { floor: "shop", object: "by-goer.ts", op: "write", file: "notes for goer" } as never, t: T });
    mem.places.set("goer2", { key: "\"cafe\"", t: T });
    mem.arrive.set("the-goer", T);
    expect(holding(mem, "goer", null)).toEqual(["mem.counted", "mem.own", "mem.walkedTo"]);
    // (`counted` alone may: it forgets by its own window, and emptied sooner a call still listed would be counted twice)
    expect(holding(mem, "goer")).toEqual(["mem.own", "mem.walkedTo"]);
    expect(holding(mem, "goer2", null)).toEqual(["mem.places"]);
  });
  it("forgetLanes alone: marks at the first miss, keeps to RETAIN_S, forgets past it, and drops a mark with nothing behind it", () => {
    const mem = newWorldMemory();
    mem.places.set("a", { key: "\"cafe\"", t: T }); mem.arrive.set("a", T); mem.model.runs.set("a", { idle: false, t: T });
    forgetLanes(mem, new Set(), T + 10);
    expect(mem.gone.get("a")).toBe(T + 10);
    forgetLanes(mem, new Set(), T + 10 + RETAIN_S);
    expect([mem.places.has("a"), mem.gone.get("a")]).toEqual([true, T + 10]);
    forgetLanes(mem, new Set(), T + 11 + RETAIN_S);
    expect([mem.places.has("a"), mem.arrive.has("a"), mem.model.runs.has("a"), mem.gone.has("a")]).toEqual([false, false, false, false]);
    mem.gone.set("ghost", T);
    forgetLanes(mem, new Set(), T + 20);
    expect(mem.gone.has("ghost")).toBe(false);
  });
});
