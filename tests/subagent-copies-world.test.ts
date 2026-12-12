// SUB-AGENTS AS SMALLER COPIES OF THEIR PARENT (the owner's ruling): each live sub-agent is drawn as a copy of its parent's
// character at about half size, at the station its own call maps to, appearing when it starts and leaving when it ends.
// Where it stands and how big it is are the world's to say (the page only draws), so both are in the world document: the
// copy's place by the same mapping as any agent's call (`touchOf`), its size as data (`copy.scale`), whose copy it is
// (`copy.of`) so the page draws the parent's character and hue, and its tool (`copy.tool`), the one thing a copy shows
// over its head in place of a name. And the parent shows only what its own main session does (ruling 1): no more standing
// at the `sub-agents` station while its copies work; idle on its own, it goes for coffee after the normal grace.
import { describe, expect, it } from "vitest";
import type { AgentRecord, Doing } from "../src/server/agents";
import { transform, type World, type WorldAgent } from "../src/server/world";
import type { Cast } from "../src/server/faces";
import { characterOf } from "../src/web/world";

const T = 1584774000;
const rec = (r: Partial<AgentRecord>): AgentRecord => ({ lane: "vega", up: true, lead: null, leads: false, activity: "working", since: T - 20, doing: null, recent: [], voice: null, briefing: null, jobs: [], ...r });
const edit = (file: string, t: number): Doing => ({ tool: "Edit", target: `D:/work/shop/src/${file}`, repo: "shop", note: null, command: null, sub: null, op: "write", t });
const sub = (id: string, doing: Doing | null, started = T - 5) => ({ id, started, doing, recent: doing ? [doing] : [] });
/** One lane over time: [t, its record] pairs. */
const run = (...steps: [number, Partial<AgentRecord>][]): World[] => transform(steps.map(([t, r]) => ({ t, agents: [rec(r)] })));
const parentOf = (w: World) => w.agents.find((a) => a.lane === "vega")!;
const copiesOf = (w: World) => w.agents.filter((a) => (a as WorldAgent & { copy?: { of: string } }).copy?.of === "vega") as (WorldAgent & { copy: { of: string; id: string; scale: number; tool: string | null; pinned: boolean; follow: string } })[];
const at = (file: string, pose = "vwrite") => ({ floor: "shop", station: `shop|o|src/${file}`, pose });
// (the parent delegating by the lane state, its own session idle: the shape every case below starts from)
const delegating = (subs: ReturnType<typeof sub>[], ownSince = T - 2) => ({ activity: "delegating" as const, own: { activity: "idle" as const, since: ownSince }, subs });

describe("a sub-agent is a copy at its own call's station", () => {
  // (ii) the copy's station is its own call's, by the one mapping every agent's call goes through; half size and the
  // parent's character come from the world as data, so the page decides neither
  it("stands at the station its call maps to, in that call's pose, half size, as its parent's character", () => {
    const [w] = run([T, delegating([sub("a1", edit("cart.ts", T - 1))])]);
    const [c] = copiesOf(w);
    expect(c.at).toEqual(at("cart.ts"));
    // (its tool shown always, not on a hover as a name is: the owner's goal is transparency, and the world says so; a click on
    // it follows its parent, since the roster has no copies and a copy is gone when it ends: the world says that too)
    expect(c.copy).toEqual({ of: "vega", id: "a1", scale: 0.5, tool: "Edit", pinned: true, follow: "vega" });
    expect(c.lane).not.toBe("vega");
    // (its hue is its parent's: the copy is that character, smaller)
    expect(c.color).toBe(parentOf(w).color);
    // (the floor has the station: the page refuses a world placing anyone at a station that isn't in it)
    expect(w.floors.flatMap((f) => f.stations.map((s) => s.key))).toContain("shop|o|src/cart.ts");
  });
  // (ii) ruling 3: no cap and no "+n" badge, every live sub-agent drawn however many; a copy has no bed either, it only
  // exists while it works. (A hundred at four files: the stations are the files their work touches, as before copies)
  it("draws every live sub-agent, a hundred of them, each at its own call's station, and adds no bed", () => {
    const subs = Array.from({ length: 100 }, (_, i) => sub(`a${i}`, edit(`f${i % 4}.ts`, T - 1)));
    const [w] = run([T, delegating(subs)]);
    const [none] = run([T, delegating([])]);
    const copies = copiesOf(w);
    expect(copies).toHaveLength(100);
    expect(new Set(copies.map((c) => c.lane)).size).toBe(100);
    for (const c of copies) expect(c.at).toEqual(at(`f${Number(c.copy.id.slice(1)) % 4}.ts`));
    expect(w.beds).toBe(none.beds);
  });
  // the same mapping as any call's, the shared command floor too: a command with no floor of its own is one station on
  // `$ commands`, where its copy stands, as its parent would
  it("a command's copy stands at that command's station on the shared floor", () => {
    const npm: Doing = { tool: "Bash", target: null, repo: null, note: null, command: "npm", sub: "test", op: null, t: T - 1 };
    const [w] = run([T, delegating([sub("a1", npm)])]);
    expect(copiesOf(w).map((c) => c.at)).toEqual([{ floor: "$ commands", station: "$ commands|m|npm", pose: expect.any(String) }]);
  });
  // A COPY CHANGES WHERE WORK IS DRAWN, NEVER WHAT IS COUNTED (the ruling): a station a copy works at keeps the count
  // and shares it has with no copy there, as the station counter keeps them (counts.ts counts a sub-agent's foreground call
  // never), so no overlay number moves
  it("leaves the count and shares of a station a copy works at as they are with no copy", () => {
    const own = { doing: edit("cart.ts", T - 2), recent: [edit("cart.ts", T - 2)], own: { activity: "working" as const, since: T - 20 } };
    const shares = (w: World) => w.floors.flatMap((f) => f.stations).find((s) => s.key === "shop|o|src/cart.ts")?.shares;
    const [none] = run([T, own]), [one] = run([T, { ...own, subs: [sub("a1", edit("cart.ts", T - 1))] }]);
    expect(shares(none)).toEqual({ vega: 1 });
    expect(shares(one)).toEqual(shares(none));
    // (a station only a copy works at is drawn, its copy standing there, with nothing counted at it)
    const [alone] = run([T, delegating([sub("a1", edit("pay.ts", T - 1))])]);
    expect(alone.floors.flatMap((f) => f.stations).find((s) => s.key === "shop|o|src/pay.ts")?.shares).toEqual({});
  });
  // a copy is a worker at its station and nothing more: no radio, no meeting, no hand up, no thinking bubble over it
  it("carries no action, radio, hand up or thinking", () => {
    const [c] = copiesOf(run([T, { ...delegating([sub("a1", edit("cart.ts", T - 1))]), leads: true, voice: "held" }])[0]);
    expect([c.action, c.hold, c.waiting, c.thinking]).toEqual([null, false, false, false]);
  });
  // with nothing current, a copy stands where it last really was (the agents' rule), never at a station it didn't touch
  it("with no call of the moment, stays where its last call put it, standing", () => {
    const w = run([T, delegating([sub("a1", edit("cart.ts", T - 1))])], [T + 70, delegating([{ id: "a1", started: T - 5, doing: null, recent: [] }])]);
    expect(copiesOf(w[1]).map((c) => c.at)).toEqual([at("cart.ts", "stand")]);
  });
  // SUB-AGENTS LIVE AS LONG AS THEIR LOGS (the owner's rule 7): a sub-agent's log begins with its own prompt, and its first
  // call comes seconds later. Before that call it stands at its parent's station, the place the work was handed over from
  it("before its first call with a place, stands at its parent's station", () => {
    const grep: Doing = { tool: "Grep", target: null, repo: null, note: null, command: null, sub: null, op: null, t: T - 1 };
    // (the parent's newest call is Command Bridge's, its loop and never a place of work: its station is its edit's)
    const status: Doing = { tool: "Bash", target: null, repo: null, note: null, command: "command-bridge", sub: "status", op: null, t: T - 2 };
    const parent = { doing: status, recent: [status, edit("cart.ts", T - 3)], own: { activity: "working" as const, since: T - 20 } };
    // (its log begun, no call yet; then a call with no place: both stand it at the parent's station)
    for (const first of [null, grep]) expect(copiesOf(run([T, { ...parent, subs: [sub("a1", first)] }])[0]).map((c) => c.at)).toEqual([at("cart.ts", expect.any(String))]);
    // (once its own call has a place, it is there; and with no call of the moment after that, it stays where it last really
    // was, never back at the parent's station)
    const w = run([T, { ...parent, subs: [sub("a1", null)] }], [T + 3, { ...parent, subs: [sub("a1", edit("pay.ts", T + 2))] }],
      [T + 70, { ...parent, subs: [sub("a1", null)] }]);
    expect(copiesOf(w[1]).map((c) => c.at)).toEqual([at("pay.ts")]);
    expect(copiesOf(w[2]).map((c) => c.at)).toEqual([at("pay.ts", "stand")]);
  });
  // a sub-agent with no call of its own and a parent with no station of its own has nowhere to stand: it isn't drawn (never the cafe)
  it("is not drawn while neither it nor its parent has a station", () => {
    const grep: Doing = { tool: "Grep", target: null, repo: null, note: null, command: null, sub: null, op: null, t: T - 1 };
    expect(copiesOf(run([T, delegating([sub("a1", grep)])])[0])).toEqual([]);
    expect(copiesOf(run([T, delegating([sub("a1", null)])])[0])).toEqual([]);
  });
});

describe("a copy appears when its sub-agent starts and leaves when it ends", () => {
  // the world owns every move's time: a copy first seen is there at once (no walk to time), a later move is timed as any
  it("appears at its station with no walk, then walks to its next station on the world's time", () => {
    const w = run([T, delegating([sub("a1", edit("cart.ts", T - 1))])], [T + 5, delegating([sub("a1", edit("pay.ts", T + 5))])]);
    const [first] = copiesOf(w[0]), [second] = copiesOf(w[1]);
    expect(first.arrive).toBe(first.since);
    expect(second.at).toEqual(at("pay.ts"));
    expect(second.since).toBe(T + 5);
    expect(second.arrive).toBeGreaterThan(T + 5);
  });
  // (iii) ended, it is no longer listed, and it leaves the world at once: it has no bed or cafe to go to
  it("leaves the world once its sub-agent ends", () => {
    const w = run([T, delegating([sub("a1", edit("cart.ts", T - 1)), sub("a2", edit("pay.ts", T - 1))])], [T + 5, delegating([sub("a2", edit("pay.ts", T - 1))])]);
    expect(copiesOf(w[0]).map((c) => c.copy.id).sort()).toEqual(["a1", "a2"]);
    expect(copiesOf(w[1]).map((c) => c.copy.id)).toEqual(["a2"]);
  });
  // (iii) ruling 2: a background sub-agent that outlives its parent's turn still shows, until it ends, its parent gone for
  // coffee meanwhile
  it("a background sub-agent past its parent's turn stays drawn while its parent is in the cafe", () => {
    const idleTurn = { activity: "working" as const, own: { activity: "idle" as const, since: T - 100 } };
    const w = run([T, { ...idleTurn, subs: [sub("a1", edit("cart.ts", T - 1))] }], [T + 40, { ...idleTurn, subs: [sub("a1", edit("pay.ts", T + 40))] }],
      [T + 45, { ...idleTurn, subs: [] }]);
    expect(w.slice(0, 2).map((x) => parentOf(x).at)).toEqual(["cafe", "cafe"]);
    expect(copiesOf(w[1]).map((c) => c.at)).toEqual([at("pay.ts")]);
    expect(copiesOf(w[2])).toEqual([]);
  });
});

describe("the parent shows only its own session (ruling 1)", () => {
  // (iv) its copies show its sub-agents' work, so the parent no longer stands for it at a station of its own
  it("is never at the sub-agents station, nor is that station on any floor, while its sub-agents work", () => {
    const w = run([T, { doing: edit("cart.ts", T - 1), own: { activity: "working", since: T - 20 } }], [T + 5, delegating([sub("a1", edit("pay.ts", T + 4))], T + 2)]);
    for (const x of w) {
      expect(JSON.stringify(parentOf(x).at)).not.toContain("sub-agents");
      expect(x.floors.flatMap((f) => f.stations.map((s) => s.key)).some((k) => k.includes("sub-agents"))).toBe(false);
    }
  });
  // (iv) idle on its own, it waits out the normal 30 s grace where it last really was, then goes for coffee, its copies
  // working on; never thinking meanwhile, since its own session is doing nothing
  it("idle on its own with sub-agents working: the grace where it was, then the cafe", () => {
    const busy = (t: number) => delegating([sub("a1", edit("pay.ts", t))], T + 2);
    const w = run([T, { doing: edit("cart.ts", T - 1), own: { activity: "working", since: T - 20 } }], [T + 5, busy(T + 5)], [T + 31, busy(T + 31)], [T + 33, busy(T + 33)]);
    expect(w.map((x) => parentOf(x).at)).toEqual([at("cart.ts"), at("cart.ts", "stand"), at("cart.ts", "stand"), "cafe"]);
    expect(w.slice(1).map((x) => parentOf(x).thinking)).toEqual([false, false, false]);
    expect(w.slice(1).map((x) => copiesOf(x).length)).toEqual([1, 1, 1]);
  });
  // (iv) A PARENT BLOCKED ON AN OPEN FOREGROUND SUB-AGENT CALL IS DOING NOTHING ITSELF (the ruling): the
  // Agent call has no station and its copy shows the work, so the parent takes the normal idle grace, then the cafe
  it("blocked on its open foreground launch: the grace where it was, then the cafe, its copy working", () => {
    const launch: Doing = { tool: "Agent", target: null, repo: null, note: null, command: null, sub: null, op: null, t: T + 1, open: true };
    const blocked = (t: number) => ({ activity: "delegating" as const, doing: launch, recent: [launch], own: { activity: "idle" as const, since: T + 1 }, subs: [sub("a1", edit("pay.ts", t))] });
    const w = run([T, { doing: edit("cart.ts", T - 1), own: { activity: "working", since: T - 20 } }], [T + 5, blocked(T + 5)], [T + 30, blocked(T + 30)], [T + 32, blocked(T + 32)]);
    expect(w.map((x) => parentOf(x).at)).toEqual([at("cart.ts"), at("cart.ts", "stand"), at("cart.ts", "stand"), "cafe"]);
    expect(copiesOf(w[3]).map((c) => c.at)).toEqual([at("pay.ts")]);
  });
  // its own call still places it as any agent's, its copies beside the point
  it("working on its own call while its sub-agents work: at its own call's station", () => {
    const [w] = run([T, { activity: "working", doing: edit("cart.ts", T - 1), own: { activity: "working", since: T - 20 }, subs: [sub("a1", edit("pay.ts", T - 1))] }]);
    expect(parentOf(w).at).toEqual(at("cart.ts"));
    expect(copiesOf(w).map((c) => c.at)).toEqual([at("pay.ts")]);
  });
});

describe("a copy of a parent drawn as a cast character wears that character too", () => {
  // (faces, ../src/server/faces.ts: a lane named for no character is drawn as a cast character it is given; its copies are
  // that same character, smaller, never a face of their own nor a generic worker)
  const CAST: Cast = { names: ["altair", "deneb"], hd: [] };
  it("the world gives each copy its parent's face, and takes no face for the copy", () => {
    const [w] = transform([{ t: T, agents: [rec({ lane: "zeta", ...delegating([sub("a1", edit("cart.ts", T - 1)), sub("a2", edit("pay.ts", T - 1))]) })] }], [], CAST);
    const parent = w.agents.find((a) => a.lane === "zeta")!;
    const copies = w.agents.filter((a) => a.copy?.of === "zeta");
    expect(parent.face).toBeDefined();
    expect(copies).toHaveLength(2);
    for (const c of copies) expect(c.face).toBe(parent.face);
    // (two copies took no faces: the other cast character is still free for the next lane)
    const [w2] = transform([{ t: T, agents: [rec({ lane: "zeta", ...delegating([sub("a1", edit("cart.ts", T - 1)), sub("a2", edit("pay.ts", T - 1))]) }), rec({ lane: "yara" })] }], [], CAST);
    expect(new Set(w2.agents.filter((a) => !a.copy).map((a) => a.face))).toEqual(new Set(["altair", "deneb"]));
  });
  it("the page draws a copy as its parent's face, or else as its parent", () => {
    expect(characterOf({ lane: "zeta:a1", face: "altair", copy: { of: "zeta" } })).toBe("altair");
    expect(characterOf({ lane: "vega:a1", copy: { of: "vega" } })).toBe("vega");
    expect(characterOf({ lane: "zeta", face: "altair" })).toBe("altair");
    expect(characterOf({ lane: "vega" })).toBe("vega");
  });
});
