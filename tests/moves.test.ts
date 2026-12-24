// THE WORLD'S MOVES AND WHAT HOLDS A STATION (found in review): a move's time from its distance, one move
// at a time, its time running from when it is first served, a background job holding only while nothing else is in hand
// and not idle past the grace, and a running call holding its turn until its result.
import { describe, expect, it } from "vitest";
import type { AgentRecord, AgentState, Doing } from "../src/server/agents";
import { newWorldMemory, step, transform, withVoice, type Served, type World } from "../src/server/world";

const T = 1584774000;
const rec = (r: Partial<AgentRecord>): AgentRecord => ({ lane: "worker-a", up: true, lead: null, leads: false, activity: "working", since: T - 100, doing: null, recent: [], voice: null, briefing: null, jobs: [], ...r });
const edit = (file: string, t: number, open = false): Doing => ({ tool: "Edit", target: `D:/work/shop/${file}`, repo: "shop", note: null, command: null, sub: null, op: "write", t, open });
const station = (w: World, lane = "worker-a") => { const at = w.agents.find((a) => a.lane === lane)!.at; return typeof at === "object" && "station" in at ? at.station : at; };
const agent = (w: World, lane = "worker-a") => w.agents.find((a) => a.lane === lane)!;

describe("a move takes the time its distance does, by the world's own measure", () => {
  // a floor of eight files, each touched once long ago by worker-b so they stand in that order; worker-a then edits f0, then
  // f1 (the next station, the other wing of the ladder) or f6 (four stations out on f0's own wing)
  const files = Array.from({ length: 8 }, (_, i) => `f${i}.ts`);
  const furnish = (t: number): AgentRecord => rec({ lane: "worker-b", activity: "idle", since: T - 500, recent: files.map((f, i) => edit(f, T - 50 + i)).reverse() });
  const run = (to: string) => transform([{ t: T, agents: [rec({ recent: [edit("f0.ts", T - 5)] }), furnish(T)] },
    { t: T + 10, agents: [rec({ recent: [edit(to, T + 9.5), edit("f0.ts", T - 5)] }), furnish(T + 10)] }]);
  it("the stations stand as first seen, newest first, a wing each side in turn: f0 (where it is), then f7, f6, ...", () => {
    expect(run("f1.ts")[0].floors[0].stations.map((s) => s.label)).toEqual(["f0.ts", "f7.ts", "f6.ts", "f5.ts", "f4.ts", "f3.ts", "f2.ts", "f1.ts"]);
  });
  it("a near station is a short move, a far one a long move: 1/6 s and 0.25 s a station's width, halved on the way to work (JJ: walk fast whenever needed)", () => {
    // first seen in that order, they take slots out from the ladder a wing each in turn (the building's rule, kept as they
    // stay): the right wing f0, f6, f4, f2, the left f7, f5, f3, f1. From f0 (right, 1 out): f6 is 1 width along its own
    // wing; f1 is 4 out on the other, 1 + 4 widths across the ladder
    const near = run("f6.ts")[1], far = run("f1.ts")[1];
    expect(station(near)).toBe("shop|o|f6.ts");
    expect(agent(near).arrive - agent(near).since).toBeCloseTo((1 / 6 + 0.25 * 1) / 2, 5);
    expect(agent(far).arrive - agent(far).since).toBeCloseTo((1 / 6 + 0.25 * 5) / 2, 5);
  });
});

describe("one move at a time", () => {
  // (CHANGED ASSERT, the late-call change: b.ts started 5 s after the world's last look, so though it was
  // first seen 5 s late it is news and plays as a call, callIsNews; c.ts, started 2 s before the look that missed it, is
  // seen as its newest place. Before the change every late call was a place only, so c.ts showed at T+11.5)
  it("a new place while it is still on its way waits until it is there: c.ts, half way to b.ts", () => {
    // a.ts, then b.ts, 1/3 s away, the other wing's first station; a quarter of a second on c.ts
    const docs = (...ts: number[]) => ts.map((t) => ({ t, agents: [rec({ leads: true, recent: t < T + 10.25 ? [edit("b.ts", T + 5), edit("a.ts", T - 5)] : [edit("c.ts", T + 8), edit("b.ts", T + 5), edit("a.ts", T - 5)] })] }));
    const w = transform([{ t: T, agents: [rec({ leads: true, recent: [edit("a.ts", T - 5)] })] }, ...docs(T + 10, T + 10.25, T + 11.5, T + 14.5)]);
    expect(agent(w[1]).arrive).toBeCloseTo(T + 10 + 1 / 3, 6);
    // (b.ts's call: there at T+10⅓, its 3 s there to T+13⅓; c.ts after it)
    expect(w.map((x) => station(x))).toEqual(["shop|o|a.ts", "shop|o|b.ts", "shop|o|b.ts", "shop|o|b.ts", "shop|o|c.ts"]);
  });
  it("a call that started after the world's last look, first seen late, plays as a call: its 3 s at its station", () => {
    // (b.ts first seen at T+10, 5 s late; c.ts at T+10.8, seen on time. As a call, b.ts plays its 3 s there, from her
    // arrival at T+10⅓ to T+13⅓, and c.ts waits behind it; as a place only, c.ts would follow as soon as she got there)
    const b = edit("b.ts", T + 5), a = edit("a.ts", T - 5), c = edit("c.ts", T + 10.8);
    const w = transform([{ t: T, agents: [rec({ leads: true, recent: [a] })] }, { t: T + 10, agents: [rec({ leads: true, recent: [b, a] })] },
      ...[T + 11, T + 12, T + 13, T + 14.5].map((t) => ({ t, agents: [rec({ leads: true, recent: [c, b, a] })] }))]);
    expect(agent(w[1]).arrive).toBeCloseTo(T + 10 + 1 / 3, 6);
    expect(w.map((x) => station(x))).toEqual(["shop|o|a.ts", "shop|o|b.ts", "shop|o|b.ts", "shop|o|b.ts", "shop|o|b.ts", "shop|o|c.ts"]);
  });
  it("a call that started well before the world's last look, first seen late, is old work: drawn as its place, never queued", () => {
    // (b.ts, started at T+2, first shows at T+12, 10 s late and 8 s before T+10's look: a replay, as a first look read in
    // slices gives; c.ts, started at T+11.5, is seen on time. Queued, b.ts would go first, being older; old work, it isn't,
    // and she goes straight to c.ts's call)
    const w = transform([{ t: T, agents: [rec({ leads: true, recent: [edit("a.ts", T - 5)] })] },
      { t: T + 10, agents: [rec({ leads: true, recent: [edit("a.ts", T - 5)] })] },
      { t: T + 12, agents: [rec({ leads: true, recent: [edit("c.ts", T + 11.5), edit("b.ts", T + 2), edit("a.ts", T - 5)] })] }]);
    expect(w.map((x) => station(x))).toEqual(["shop|o|a.ts", "shop|o|a.ts", "shop|o|c.ts"]);
  });
  it("a lead's watch is no new place: it stays where it is, even half way to b.ts", () => {
    const watch = { tool: "PowerShell", target: null, repo: null, note: null, command: "command-bridge", sub: "watch", op: null, t: T + 10.4, open: true };
    const w = transform([{ t: T, agents: [rec({ leads: true, recent: [edit("a.ts", T - 5)] })] },
      { t: T + 10, agents: [rec({ leads: true, recent: [edit("b.ts", T + 5), edit("a.ts", T - 5)] })] },
      { t: T + 11.5, agents: [rec({ leads: true, recent: [watch, edit("b.ts", T + 5), edit("a.ts", T - 5)] })] }]);
    expect(w.map((x) => station(x))).toEqual(["shop|o|a.ts", "shop|o|b.ts", "shop|o|b.ts"]);
  });
});

describe("a move's time runs from when it is first served", () => {
  it("a document answered 0.8 s late moves its arrival 0.8 s on: the page never gets one already past", () => {
    const mem = newWorldMemory();
    step(mem, { t: T, agents: [rec({ recent: [edit("a.ts", T - 5)] })] });
    const w = step(mem, { t: T + 10, agents: [rec({ recent: [edit("b.ts", T + 9.6), edit("a.ts", T - 5)] })] });
    const served: Served = new Map();
    const first = agent(withVoice(w, mem, null, T + 10.8, new Map(), served)), again = agent(withVoice(w, mem, null, T + 11.3, new Map(), served));
    expect(first.arrive).toBe(agent(w).arrive + 0.8);
    expect(again.arrive).toBe(first.arrive);
    expect(first.arrive).toBeGreaterThan(T + 10.8);
  });
});

describe("a background job holds its station only with nothing else in hand, and not idle past the grace", () => {
  const job = { tool: "Bash", command: "npm", sub: "test", t: T - 600 };
  const one = (r: Partial<AgentRecord>) => transform([{ t: T, agents: [rec({ jobs: [job], ...r })] }])[0];
  it("working on its job alone: at the job's station", () => expect(station(one({}))).toBe("$ commands|m|npm"));
  it("with a call of its own in the foreground: at that call's station, not the job's", () =>
    // (its Edit 10 s old and done: no call of its queue, its newest place, still its work)
    expect(station(one({ recent: [edit("a.ts", T - 10)], doing: edit("a.ts", T - 10) }))).toBe("shop|o|a.ts"));
  it("idle inside the grace: still at the job's station", () => expect(station(one({ activity: "idle", since: T - 10 }))).toBe("$ commands|m|npm"));
  it("idle past the grace: in the cafe, as before", () => expect(station(one({ activity: "idle", since: T - 40 }))).toBe("cafe"));
});

describe("a running call holds its turn until its result", () => {
  it("two calls running side by side: the first drawn until its result, then the second", () => {
    // a.ts from T+0.5 to T+10 and b.ts from T+1 to T+30, both open, a document a second
    const docs: AgentState[] = [];
    for (let s = 1; s <= 16; s++) docs.push({ t: T + s, agents: [rec({ recent: [edit("b.ts", T + 1, s < 30), edit("a.ts", T + 0.5, s < 10)] })] });
    const shown = transform(docs).map((w) => station(w));
    expect(shown.slice(0, 9).every((s) => s === "shop|o|a.ts"), JSON.stringify(shown)).toBe(true);
    expect(shown.slice(12).every((s) => s === "shop|o|b.ts"), JSON.stringify(shown)).toBe(true);
  });
});

// JJ: "I've seen you run all the way to the end of the floor to see the most recent picture or render of the
// chart ... we could reduce running if we put the most recent things closest to the ladder." Ten charts already on the
// floor, then a new one read: by first free slot it went to the far end; by frecency it stands in the band.
describe("the newest render stands near the ladder", () => {
  const charts = Array.from({ length: 10 }, (_, i) => `out/c${i}.png`);
  const read = (file: string, t: number): Doing => ({ ...edit(file, t), tool: "Read", op: "read" });
  it("the walk to it is one or two stations' widths, not ten", () => {
    const before = rec({ recent: charts.map((f, i) => read(f, T - 100 + i * 5)).reverse() });
    const w = transform([{ t: T, agents: [before] }, { t: T + 10, agents: [rec({ recent: [read("out/new.png", T + 9.5)] })] }])[1];
    const a = agent(w);
    expect(station(w)).toBe("shop|o|out/new.png");
    // from c9, where it stood (the newest of the ten, in the band), to the new one, also in the band
    expect(a.arrive - a.since).toBeLessThanOrEqual(1 / 6 + 0.25 * 3 + 1e-4);
  });
});

// Found: dropping the score's update (`th.f = touched(th, t)`) passed every test. The order the world gives a
// floor's stations comes from each touch's own age, not the count times the newest touch's
describe("a floor's stations, most wanted first, by each touch's age", () => {
  const order = (calls: Doing[]) => transform([{ t: T, agents: [rec({ activity: "idle", recent: [...calls].sort((a, b) => b.t - a.t) })] }])[0]
    .floors[0].stations.map((s) => s.label);
  it("forty touches over the last hour beat one just now", () => {
    expect(order([...Array.from({ length: 40 }, (_, i) => edit("busy.ts", T - 3600 + i * 90)), edit("once.ts", T - 1)])).toEqual(["busy.ts", "once.ts"]);
  });
  it("old touches fade: ten three hours ago and one lately rank below three in the last two minutes", () => {
    const old = [...Array.from({ length: 10 }, (_, i) => edit("old.ts", T - 3 * 3600 + i)), edit("old.ts", T - 300)];
    expect(order([...old, edit("new.ts", T - 120), edit("new.ts", T - 90), edit("new.ts", T - 60)])).toEqual(["new.ts", "old.ts"]);
  });
});
