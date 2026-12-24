// The transform's one seam (spec 002 AC4-AC6): a timed sequence of agent-state documents in, the world after each out.
// The expected worlds in web/fixtures/world/ were worked out by hand from today's rules before the transform existed.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentRecord, AgentState } from "../src/server/agents";
import { scratchId } from "../src/server/kinds";
import { CALL_AGE_S } from "../src/server/queue";
import type { Voice } from "../src/server/reader";
import { newWorldMemory, step, transform, withVoice, workingAt, type World, type WorldAgent } from "../src/server/world";

const FIXTURES = join(__dirname, "..", "web", "fixtures");
const load = <T>(layer: string, name: string): T => JSON.parse(readFileSync(join(FIXTURES, layer, `${name}.json`), "utf8"));
const NAMES = readdirSync(join(FIXTURES, "agents")).map((f) => f.replace(/\.json$/, "")).sort();
/** A fixture's roster, when it has one (`web/fixtures/roster/<name>.json`). */
const rosterOf = (name: string): string[] => (existsSync(join(FIXTURES, "roster", `${name}.json`)) ? load<string[]>("roster", name) : []);
const worldsOf = (name: string) => transform(load<AgentState[]>("agents", name), rosterOf(name));
const T = 1584781200;

const rec = (r: Partial<AgentRecord>): AgentRecord => ({ lane: "worker-a", up: true, lead: null, leads: false, activity: "working", since: T - 20, doing: null, recent: [], voice: null, briefing: null, jobs: [], ...r });
const edit = (file: string, t: number) => ({ tool: "Edit", target: `D:/work/shop/src/${file}`, repo: "shop", note: null, command: null, sub: null, op: "write" as const, t });
/** One agent over time: [t, its record] pairs. */
const run = (...steps: [number, Partial<AgentRecord>][]): World[] => transform(steps.map(([t, r]) => ({ t, agents: [rec(r)] })));
const where = (w: World) => w.agents[0].at;
/** An agent's radio as it is drawn: to its mouth, to its ear, held, or none. */
const radioOfAgent = (a: World["agents"][number]) => (a.action?.kind === "talk" || a.action?.kind === "listen" ? a.action.kind : a.hold ? "hold" : null);

describe("the transform (AC4): each agent-state fixture gives its expected world fixture, exactly", () => {
  it("has the nine FR8 cases, the lead's watch loop, spec 003's three, main's roster and command fixtures, spec 004's life bars, the lead editing with its watch in the background its short edit between two watches its talk right after a climb, a long command holding its station, a brief between two standing agents and the cafe queue stepping aside for a meeting held there (the long stretch's documents), the cold boot's cast (scripts/cold_boot.py, the sheet-ready card), the running clocks, every machine at work (each machine with a loop worked at once, loops_check), and the labels at work (a worker, a bystander beside it, one walking in), and the stations with loops at work (shot and status worked at on Command Bridge's own floor, loops_check), at both layers", () => {
    expect(NAMES).toHaveLength(27);
    expect(readdirSync(join(FIXTURES, "world")).map((f) => f.replace(/\.json$/, "")).sort()).toEqual(NAMES);
  });
  for (const name of NAMES) it(name, () => {
    expect(worldsOf(name)).toEqual(load<World[]>("world", name));
  });
});

describe("the world's shape: a missing or extra field fails", () => {
  const SHAPE = { world: ["agents", "beds", "floors", "t"], floor: ["key", "label", "stations"], station: ["art", "clock", "key", "label", "lit", "shares", "touching", "workedBy", "working"],
                  agent: ["action", "arrive", "at", "color", "context", "hold", "lane", "run", "since", "thinking", "waiting", "working"] };
  const shapeOf = (w: World) => [
    Object.keys(w).sort(), ...w.floors.flatMap((f) => [Object.keys(f).sort(), ...f.stations.map((s) => Object.keys(s).sort())]), ...w.agents.map((a) => Object.keys(a).sort()),
  ];
  // (a sub-agent's copy carries `copy` besides: whose it is, its size and its tool)
  const expected = (w: World) => [SHAPE.world, ...w.floors.flatMap((f) => [SHAPE.floor, ...f.stations.map(() => SHAPE.station)]), ...w.agents.map((a) => (a.copy ? [...SHAPE.agent, "copy"].sort() : SHAPE.agent))];
  for (const name of NAMES) it(name, () => {
    for (const w of [...load<World[]>("world", name), ...transform(load<AgentState[]>("agents", name))]) {
      expect(shapeOf(w)).toEqual(expected(w));
      for (const a of w.agents) {
        expect(a.at === "cafe" || (typeof a.at === "object" && (Object.keys(a.at).join() === "bed" || Object.keys(a.at).sort().join() === "floor,pose,station"))).toBe(true);
        if (a.action) expect(Object.keys(a.action).sort()).toEqual(a.action.kind === "meeting" ? ["kind", "side", "since", "talks", "with"] : ["kind"]);
      }
    }
  });
});

describe("today's rules, moved (AC5, FR4)", () => {
  it("waits out the 30 s idle grace where it was, then goes for coffee", () => {
    // (30 s from its record's since, T+5, the next test's rule)
    const w = run([T, { doing: edit("cart.ts", T - 1) }], [T + 10, { activity: "idle", since: T + 5 }], [T + 34, { activity: "idle", since: T + 5 }], [T + 35, { activity: "idle", since: T + 5 }]);
    // (idle there it stands, no work pose, as its station's loop and clock stop: JJ)
    expect(w.map(where)).toEqual([{ floor: "shop", station: "shop|o|src/cart.ts", pose: "vwrite" }, ...Array(2).fill({ floor: "shop", station: "shop|o|src/cart.ts", pose: "stand" }), "cafe"]);
  });
  // THE GRACE RUNS FROM THE RECORD'S SINCE, NOT FROM WHEN THE WORLD FIRST SAW IT IDLE (AC11 chunk 1):
  // the contract reads a reply idle at once, the file 20 s later (FR9), both idle since the same moment; a world dating the
  // grace by its own first sight sent the agent to the cafe 20 s sooner on the contract's side, a difference with equal records
  it("dates the idle grace by the record's since, so two worlds that saw idle 20 s apart agree once their records do", () => {
    const working = { doing: edit("cart.ts", T - 1) }, idle = { activity: "idle" as const, since: T + 5 };
    const soon = run([T, working], [T + 6, idle], [T + 34, idle], [T + 35, idle]);
    const late = run([T, working], [T + 6, working], [T + 26, idle], [T + 34, idle], [T + 35, idle]);
    expect(soon.slice(-2).map(where)).toEqual([{ floor: "shop", station: "shop|o|src/cart.ts", pose: "stand" }, "cafe"]);
    expect(late.slice(-2).map(where)).toEqual(soon.slice(-2).map(where));
  });
  it("goes back to work 2 s after work calls it, however briefly it had coffee", () => {
    const idle = { activity: "idle" as const, since: T - 100 };
    const w = run([T, idle], [T + 1, { doing: edit("cart.ts", T + 1) }], [T + 2, { doing: edit("cart.ts", T + 1) }], [T + 3, { doing: edit("cart.ts", T + 1) }]);
    expect(w.map(where)).toEqual(["cafe", "cafe", "cafe", { floor: "shop", station: "shop|o|src/cart.ts", pose: "vwrite" }]);
  });
  it("holds a meeting's two where they were when it began, and the work that followed it waits for their time together (spec 003's queue)", () => {
    const docs = load<AgentState[]>("agents", "briefing-at-one-station");
    const [, second, third] = transform(docs);
    // the meeting keeps the start of worker-a's brief, at api.ts, where worker-a was when it began
    expect(second.agents.find((a) => a.lane === "worker-a")).toMatchObject({ at: { station: "shop|o|src/api.ts" }, action: { kind: "meeting", with: "worker-b", side: 0, since: T + 4 } });
    // 5 s later, worker-a's Edit of db.ts (T+8) has followed it, but the pair has been together 4.3 s of its 4.8 (worker-a
    // there at T+5⅔, two stations' widths and a start at the world's pace): the meeting holds (JJ); a document
    // 2 s on, the Edit plays
    const third_a = third.agents.find((a) => a.lane === "worker-a")!;
    expect(third_a).toMatchObject({ at: { station: "shop|o|src/api.ts" }, action: { kind: "meeting", with: "worker-b" } });
    expect(third_a.arrive).toBeCloseTo(T + 5 + 2 / 3, 5);
    const later = transform([...docs, { ...docs[2], t: T + 12 }])[3];
    expect(later.agents.find((a) => a.lane === "worker-a")).toMatchObject({ at: { station: "shop|o|src/db.ts", pose: "vwrite" }, action: null });
    // (most wanted first: cart.ts, three touches, ahead of db.ts's one)
    expect(later.floors[0].stations.find((s) => s.key === "shop|o|src/db.ts")).toMatchObject({ touching: "db.ts" });
  });
  it("keeps a floor 120 s after its last file goes out of view, then lets it go", () => {
    const w = transform(load<AgentState[]>("agents", "file-out-of-view-while-walking"));
    expect(w.map((x) => x.floors.map((f) => f.key))).toEqual([["shop"], ["shop"], ["shop"], ["shop"], []]);
    const gone = run([T, { doing: edit("cart.ts", T - 1) }], [T + 880, { activity: "idle", since: T + 870 }], [T + 1000, { activity: "idle", since: T + 870 }], [T + 1001, { activity: "idle", since: T + 870 }]);
    expect(gone.map((x) => x.floors.length)).toEqual([1, 1, 1, 0]);
  });
  const docOf = (t: number, ...agents: Partial<AgentRecord>[]): AgentState => ({ t, agents: agents.map(rec) });
  const lane = (w: World, l: string) => w.agents.find((a) => a.lane === l)!;
  const CART = { floor: "shop", station: "shop|o|src/cart.ts" };
  it("holds the briefed one where it was when the meeting began, until the pair has been together 4.8 s, and then lets its newer work play", () => {
    const b = (t: number, file: string, dt: number) => ({ lane: "worker-b", doing: edit(file, t - dt), briefing: { with: "worker-a", dir: "from" as const, t: T + 4 } });
    const docs = (dbAt: number) => [docOf(T, { doing: edit("api.ts", T - 1) }, { lane: "worker-b", doing: edit("cart.ts", T - 1) }),
      docOf(T + 5, { doing: edit("api.ts", T - 1), briefing: { with: "worker-b", dir: "to", t: T + 4 } }, b(T + 5, "cart.ts", 6)),
      docOf(dbAt, { doing: edit("api.ts", T - 1), briefing: { with: "worker-b", dir: "to", t: T + 4 } }, b(dbAt, "db.ts", 1))];
    // its db.ts Edit 2 s and 5 s into the meeting (current from T+5, the walker there from its `arrive`): the meeting holds
    // it at cart.ts, the pair not yet together 4.8 s (JJ); 9 s in, past it, the Edit plays
    const [, met] = transform(docs(T + 7));
    expect(lane(met, "worker-a").arrive).toBeGreaterThan(T + 5);
    for (const dbAt of [T + 7, T + 10]) expect(lane(transform(docs(dbAt))[2], "worker-b"), `${dbAt - T}`).toMatchObject({ at: { ...CART, pose: "vwrite" }, action: { kind: "meeting", with: "worker-a", side: 1 } });
    expect(lane(transform(docs(T + 14))[2], "worker-b")).toMatchObject({ at: { floor: "shop", station: "shop|o|src/db.ts", pose: "vwrite" }, action: null });
  });
  it("lets a briefed one's work at the station the meeting holds it at go on under the meeting", () => {
    const w = transform([docOf(T, { doing: edit("api.ts", T - 1) }, { lane: "worker-b", doing: edit("cart.ts", T - 1) }),
      ...[5, 10, 15].map((s) => docOf(T + s, { doing: edit("api.ts", T - 1), briefing: { with: "worker-b", dir: "to", t: T + 4 } },
        { lane: "worker-b", doing: edit("cart.ts", T + s - 1), briefing: { with: "worker-a", dir: "from" as const, t: T + 4 } }))]);
    for (const x of w.slice(1)) expect(lane(x, "worker-b")).toMatchObject({ at: { ...CART, pose: "vwrite" }, action: { kind: "meeting", with: "worker-a", side: 1 } });
  });
  // THE WALKER GATE, AT THE UNIT SEAM (option A: it holds the queue JJ asked for, where B
  // would pass the very bug the change is about; spec 003, JJ "The animations should queue up"): a brief that
  // lands while the host's newer call is still queued (its walk to the call's station and its minimum there not yet
  // played) makes a meeting only after that call has played, at the call's station, never cutting in ahead of it
  it("a brief while the host's newer call is still queued: the meeting comes after that call has played, at its station", () => {
    const brief = { with: "worker-b", dir: "to" as const, t: T + 5.5 }, from = { with: "worker-a", dir: "from" as const, t: T + 5.5 };
    const DB = { floor: "shop", station: "shop|o|src/db.ts" };
    const docs = [docOf(T, { doing: edit("api.ts", T - 1) }, { lane: "worker-b", doing: edit("cart.ts", T - 1) }),
      // (her new call, db.ts, at T+5; the brief half a second after, while she is still on her way there)
      docOf(T + 5, { doing: edit("db.ts", T + 5) }, { lane: "worker-b", doing: edit("cart.ts", T - 1) }),
      ...[6, 7, 8, 9, 10, 12, 14, 16].map((s) => docOf(T + s, { doing: edit("db.ts", T + 5), briefing: brief }, { lane: "worker-b", doing: edit("cart.ts", T - 1), briefing: from }))];
    const w = transform(docs);
    const first = w.findIndex((x) => lane(x, "worker-a").action?.kind === "meeting");
    expect(first, "a meeting is made at all").toBeGreaterThan(0);
    // (every document before it has her at db.ts's call or on her way, never in a meeting at api.ts)
    for (const x of w.slice(1, first)) expect(lane(x, "worker-a").action?.kind ?? null).not.toBe("meeting");
    expect(lane(w[first], "worker-a")).toMatchObject({ at: { ...DB }, action: { kind: "meeting", with: "worker-b", side: 0 } });
    // (and not in the first document after the brief: the call's walk and minimum come first)
    expect(w[first].t).toBeGreaterThan(T + 6);
  });
  // THE CHANGE'S OWN CASE: an agent's Read first seen 2.5 s after it started (CALL_LATE_S
  // is 2), at the cafe, idle; another's brief 1 s after the Read started; her Read ran on 6 s. Her real work must show, the meeting
  // after it or at it, never the meeting at the cafe holding her through it
  // (and its control: the same Read first seen 1 s after it started goes through the queue as any call)
  it.each([["over 2 s late (2.5 s)", 2.5], ["1 s late (the control)", 4]])("the card's case, a call first seen %s, then a brief: her real work shows, not a meeting at the cafe", (_, started) => {
    const read = { ...edit("db.ts", T + started), tool: "Read", op: "read" as const };
    const brief = { with: "worker-b", dir: "to" as const, t: T + started + 1 }, from = { with: "worker-a", dir: "from" as const, t: T + started + 1 };
    const docs = [docOf(T, { activity: "idle", since: T - 100 }, { lane: "worker-b", doing: edit("cart.ts", T - 1) }),
      ...[5, 6, 7, 8, 9, 10, 12, 14].map((s) => docOf(T + s, { doing: read, briefing: brief }, { lane: "worker-b", doing: edit("cart.ts", T - 1), briefing: from }))];
    const w = transform(docs);
    const at = w.map((x) => lane(x, "worker-a")), trace = JSON.stringify(at.map((a) => [a.at, a.action?.kind ?? null]));
    const first = at.findIndex((a, i) => i > 0 && typeof a.at === "object" && "station" in a.at && a.at.station === "shop|o|src/db.ts");
    expect(first, trace).toBeGreaterThan(0);
    // (reaching it at any document passed with the meeting at the cafe first. From the Read on, no document
    // before her first at db.ts has her in a meeting, and she leaves the cafe on the rule that brings an idle agent back,
    // 2 s after work calls it, JJ's: so her first document at db.ts is no later than 2 s after the Read was first seen, T+5)
    for (const a of at.slice(1, first)) expect(a.action?.kind ?? null, trace).not.toBe("meeting");
    expect(w[first].t, trace).toBeLessThanOrEqual(T + 5 + 2);
  });
  // A STALL'S BACKLOG IS BOUNDED (a review of the late-call fix): calls started after the last
  // look are news however late, so a 40 s gatherer stall hands the queue all of them at once. Each plays at least a second
  // and walks between stations, so the tail of 30 would play past a minute old; CALL_AGE_S (60 s) drops a call still
  // waiting that long, and her newest place, f29, is where she ends up
  it("after a 40 s stall of 30 short calls, no call waiting over CALL_AGE_S plays: her stations are all under a minute old", () => {
    const calls = Array.from({ length: 30 }, (_, i) => ({ ...edit(`f${i}.ts`, T + 1 + i * 1.3), op: "write" as const }));
    const recent = [...calls].reverse();
    const docs = [docOf(T, { doing: edit("api.ts", T - 1) }),
      ...Array.from({ length: 81 }, (_, k) => docOf(T + 40 + k, { doing: calls[29], recent }))];
    const w = transform(docs);
    const t0Of = (station: string) => calls.find((c) => station.endsWith(`/${c.target.split("/").pop()}`))?.t;
    const stations = w.slice(1).map((x) => { const a = lane(x, "worker-a").at; return [x.t, typeof a === "object" && "station" in a ? a.station : String(a)] as const; });
    // (the bound is on a call that is still waiting: one that began at 59 s plays out its second or so. So each station's
    // first document, when its call began, a document a second apart, is at most CALL_AGE_S + 1 after its call started)
    const firstAt = new Map<string, number>();
    for (const [t, s] of stations) if (!firstAt.has(s)) firstAt.set(s, t);
    const ages = [...firstAt].filter(([s]) => s !== "shop|o|src/f29.ts" && t0Of(s) !== undefined).map(([s, t]) => [s, Math.round((t - t0Of(s)!) * 10) / 10] as const);
    expect(ages.filter(([, age]) => age > CALL_AGE_S + 1), JSON.stringify(ages)).toEqual([]);
    expect(stations.at(-1)![1]).toBe("shop|o|src/f29.ts");
    // (and the backlog did play: more than one of them was drawn as a call before the bound)
    expect(new Set(stations.map(([, s]) => s)).size).toBeGreaterThan(5);
  });
  it("puts an agent in one meeting at a time: a second brief to it waits", () => {
    const [w] = transform([docOf(T, { doing: edit("api.ts", T - 1), briefing: { with: "worker-b", dir: "to", t: T - 2 } },
      { lane: "worker-b", doing: edit("cart.ts", T - 1), briefing: { with: "worker-a", dir: "from", t: T - 2 } },
      { lane: "worker-c", doing: edit("db.ts", T - 1), briefing: { with: "worker-a", dir: "to", t: T - 1 } })]);
    const mt = (l: string) => { const a = lane(w, l).action; return a?.kind === "meeting" ? a.with : a; };
    expect([mt("worker-a"), mt("worker-b"), mt("worker-c")]).toEqual(["worker-b", "worker-a", null]);
  });
  it("never sends a working agent to a station it never touched", () => {
    const grep = { tool: "Grep", target: null, repo: null, note: null, command: null, sub: null, op: null, t: T - 1 };
    const [w] = transform([docOf(T, { doing: grep }, { lane: "worker-b", doing: edit("cart.ts", T - 1) })]);
    expect(lane(w, "worker-a").at).toBe("cafe");
  });
  it("keeps six repo floors, the one an agent works on always among them", () => {
    const repo = (i: number) => ({ ...edit("x.ts", T - 9 + i), target: `D:/work/repo-${i}/x.ts`, repo: `repo-${i}` });
    const lanes = Array.from({ length: 8 }, (_, i) => `worker-${"abcdefgh"[i]}`);
    const at = (t: number, working: (i: number) => boolean) => ({ t, agents: lanes.map((l, i) => rec({ lane: l, ...(working(i) ? { doing: repo(i) } : { activity: "idle", since: T + 2 }) })) });
    // (the floors are chosen before this document's places: the idle seven still stand at theirs on the one they leave)
    const w = transform([at(T, () => true), at(T + 5, (i) => i === 0), at(T + 40, (i) => i === 0), at(T + 41, (i) => i === 0)]);
    expect([w[0].floors.length, w[3].floors.length, w[3].floors.map((f) => f.key)]).toEqual([8, 6, expect.arrayContaining(["repo-0"])]);
  });
  // A FLOOR'S STATIONS FOLLOW ITS AGENTS (kinds.ts MIN_STATIONS, STATIONS_PER_AGENT): at least eight, three more for each
  // agent on it, and the room an agent made is kept until the floor empties
  const stationsOn = (w: World, key: string) => w.floors.find((f) => f.key === key)?.stations.length ?? 0;
  const crowd = (lanes: number, files: number) => Array.from({ length: files }, (_, k) => docOf(T + 2 * k,
    ...Array.from({ length: lanes }, (_, i) => ({ lane: `worker-${i}`, doing: edit(`f${i}-${k}.ts`, T + 2 * k - 1) }))));
  it("shows a floor with one agent on it at its minimum of eight stations, however many files it touched", () => {
    expect(stationsOn(transform(crowd(1, 12)).at(-1)!, "shop")).toBe(8);
  });
  it("gives a floor three stations for each agent on it, past the minimum", () => {
    expect(stationsOn(transform(crowd(5, 4)).at(-1)!, "shop")).toBe(15);
  });
  it("counts a running sub-agent's copy on a floor as one of its agents (the owner: \"Or even sub-agents\")", () => {
    const docs = Array.from({ length: 5 }, (_, k) => docOf(T + 2 * k, { doing: edit(`p${k}.ts`, T + 2 * k - 1),
      subs: [1, 2, 3].map((i) => ({ id: `s${i}`, started: T - 5, doing: edit(`s${i}-${k}.ts`, T + 2 * k - 1), recent: [edit(`s${i}-${k}.ts`, T + 2 * k - 1)] })) }));
    // (one agent and its three copies: four on the floor, twelve stations, where the agent alone would get the minimum)
    expect(stationsOn(transform(docs).at(-1)!, "shop")).toBe(12);
  });
  it("keeps a crowded floor's room while anyone is still on it, and drops to the minimum once it empties, its dropped stations not lingering past that", () => {
    const busy = crowd(5, 4), t = T + 8;
    const one = (at: number, last: Partial<AgentRecord>) => docOf(at, last, ...[1, 2, 3, 4].map((i) => ({ lane: `worker-${i}`, activity: "idle" as const, since: t })));
    const working = { lane: "worker-0", doing: edit("f0-4.ts", t + 1) };
    const w = transform([...busy, one(t + 2, working), one(t + 45, working), one(t + 50, { lane: "worker-0", activity: "idle", since: t + 46 }), one(t + 90, { lane: "worker-0", activity: "idle", since: t + 46 })]);
    // (the four idle ones in the cafe by t+45, the last still working: the five's room held)
    expect(w.slice(-3).map((x) => stationsOn(x, "shop"))).toEqual([15, 15, 8]);
  });
  it("gives the six busiest commands their floors, and the one in use, and no more", () => {
    const docs: AgentState[] = [];
    let t = T;
    for (let k = 1; k <= 8; k++) for (const sub of ["x", "y", "z"]) {
      t += 2;
      docs.push(docOf(t, { doing: { tool: "Bash", target: null, repo: null, note: null, command: `tool${k}`, sub, op: null, t: t - 1 } }));
    }
    docs.push({ ...docs.at(-1)!, t: t + 200 });     // its last call still open: tool8 in use; what was cut has stopped lingering
    const floors = transform(docs).at(-1)!.floors.map((f) => f.key);
    expect(floors).toEqual(["$ tool1", "$ tool2", "$ tool3", "$ tool4", "$ tool5", "$ tool6", "$ tool8"]);
  });
  it("never takes an agent to the say or watch station: its radio talks wherever it is", () => {
    for (const sub of ["say", "watch"]) {
      const cb = { tool: "Bash", target: null, repo: null, note: null, command: "command-bridge", sub, op: null, t: T + 4 };
      const w = transform([docOf(T, { doing: edit("cart.ts", T - 5) }), docOf(T + 5, { doing: cb })]);
      expect(where(w[1])).toEqual({ ...CART, pose: "vwrite" });
    }
  });
  it("has any lane Command Bridge calls speaking talk, the live one listen while the user speaks, and every other up lead hold its radio", () => {
    const [w] = transform([docOf(T, { voice: "speaking" }, { lane: "worker-b", voice: "listening" }, { lane: "worker-c", leads: true },
      { lane: "worker-d", leads: true, up: false }, { lane: "worker-e" })]);
    expect(w.agents.map(radioOfAgent)).toEqual(["talk", "listen", "hold", null, null]);
  });
  // JJ: "it shouldn't be types, it should be file names ... we shouldn't have any special handling for the
  // notes repo": `note` stays a fact in the agent state, and no floor reads it
  it("gives a vault's notes a station each, by file name and file type, as any repo's files", () => {
    const note = (file: string, n: string | null, t: number) => ({ ...edit(file, t), target: `D:/notes/vault/${file}`, repo: "vault", note: n, op: "read" as const });
    const w = transform([docOf(T, { doing: note("Style Guide.md", "guide", T - 2) }), docOf(T + 1, { doing: note("Setup Guide.md", "guide", T) })]);
    expect(w[1].floors[0].stations.map((s) => [s.key, s.art, s.label])).toEqual([
      ["vault|o|Setup Guide.md", "vstation:guide", "Setup Guide.md"], ["vault|o|Style Guide.md", "vstation:guide", "Style Guide.md"]]);
  });
  // JJ: "Because I see you go back to the cafeteria whenever you're watching." · "it doesn't make
  // sense that the agents have to go to the watch station just to listen to me" · "wherever they are."
  describe("a lead in its watch loop", () => {
    const cb = (sub: string, t: number) => ({ tool: "Bash", target: null, repo: null, note: null, command: "command-bridge", sub, op: null, t });
    const worked = (leads: boolean): Parameters<typeof run> => [[T, { leads, doing: edit("cart.ts", T - 1) }], [T + 10, { leads, activity: "idle", recent: [cb("watch", T + 8)] }], [T + 3000, { leads, activity: "idle" }]];
    it("stays where it last worked, past the idle grace, holding its radio", () => {
      const w = run(...worked(true));
      expect(w[1].agents[0]).toMatchObject({ at: { station: "shop|o|src/cart.ts", pose: "stand" }, hold: true });
      expect(w[2].agents[0]).toMatchObject({ at: { station: "shop|o|src/cart.ts", pose: "stand" }, hold: true });
    });
    it("never furnishes a station for listening", () => {
      expect(run(...worked(true))[2].floors.flatMap((f) => f.stations.map((s) => s.key))).not.toContain("$ command-bridge|m|watch");
    });
    it("is a lead's rule only: anyone else idle in a watch goes for coffee", () => {
      expect(where(run(...worked(false))[2])).toBe("cafe");
    });
    it("goes to its work when it works, and stays there with its next watch", () => {
      const w = run([T, { leads: true, doing: edit("pay.py", T - 1) }], [T + 10, { leads: true, doing: edit("cart.ts", T + 9) }],
                    [T + 20, { leads: true, activity: "idle", recent: [cb("watch", T + 15)] }]);
      expect(w.map((x) => (where(x) as { station: string }).station)).toEqual(["shop|o|src/pay.py", "shop|o|src/cart.ts", "shop|o|src/cart.ts"]);
    });
    // (reverting `!listening` in `delegating` left the suite green)
    it("delegating while it listens, stays where it is, not at the sub-agents station", () => {
      const w = run([T, { leads: true, doing: edit("cart.ts", T - 1) }], [T + 10, { leads: true, activity: "delegating", recent: [cb("watch", T + 8)] }]);
      expect(w[1].agents[0]).toMatchObject({ at: { station: "shop|o|src/cart.ts", pose: "stand" }, hold: true });
      expect(w[1].floors.flatMap((f) => f.stations.map((s) => s.key)).some((k) => k.endsWith("|m|delegate") || k.includes("sub-agents"))).toBe(false);
    });
    it("in the cafe when its loop starts, stays in the cafe", () => {
      const w = run([T, { leads: true, activity: "idle" }], [T + 600, { leads: true, activity: "idle", recent: [cb("watch", T + 599)] }]);
      expect(where(w[1])).toBe("cafe");
    });
  });
  it("raises its hand while its turn waits for JJ", () => {
    expect(run([T, { activity: "waiting", doing: edit("cart.ts", T - 1) }])[0].agents[0]).toMatchObject({ waiting: true, at: { pose: "vwrite" } });
  });
  it("is thinking after 8 s of working with nothing touched, not while a job runs", () => {
    const read = (file: string, t: number) => ({ ...edit(file, t), tool: "Read", op: "read" as const });
    expect(run([T, { doing: read("cart.ts", T - 9) }])[0].agents[0].thinking).toBe(true);
    expect(run([T, { doing: read("cart.ts", T - 8) }])[0].agents[0].thinking).toBe(false);
    expect(run([T, { doing: read("cart.ts", T - 9), jobs: [{ tool: "Bash", command: "npm", sub: "test", t: T - 30 }] }])[0].agents[0].thinking).toBe(false);
  });
  // AT A FILE IT LAST EDITED OR WROTE, IT WORKS ON THROUGH 30 QUIET SECONDS (JJ: "while you were editing the file, I saw you
  // had your thinking pose"): the model writing its next edit's text logs nothing until the call is whole, so an editing run
  // read as thinking in the gaps between its edits. A read, a run or any other place still turns thinking after 8 s
  it("at a file it last edited, is still working 29 s after with nothing touched, and thinking past 30 s", () => {
    expect(run([T, { doing: edit("cart.ts", T - 9) }])[0].agents[0].thinking).toBe(false);
    expect(run([T, { doing: edit("cart.ts", T - 29) }])[0].agents[0].thinking).toBe(false);
    expect(run([T, { doing: edit("cart.ts", T - 31) }])[0].agents[0].thinking).toBe(true);
    // (a voice call after the edit doesn't take it from the file, and its 30 s run from the newest call)
    const say = { tool: "Bash", target: null, repo: null, note: null, command: "command-bridge", sub: "say", op: null, t: T - 12 };
    expect(run([T, { doing: say, recent: [edit("cart.ts", T - 14)] }])[0].agents[0].thinking).toBe(false);
  });
  // The gatherer drops an Agent call's `open` at CALL_MAX_S (600 s), and leads here delegate for longer, so a
  // lead whose sub-agent ran past 10 min was drawn thinking. Delegating is the gatherer's word that its sub-agents work
  it("is never thinking while it delegates, however old its Agent call", () => {
    const agent = { tool: "Agent", target: null, repo: null, note: null, command: null, sub: null, op: null, t: T - 700 };
    expect(run([T, { leads: true, activity: "delegating", since: T - 700, doing: agent }])[0].agents[0].thinking).toBe(false);
    expect(run([T, { leads: true, activity: "working", since: T - 700, doing: agent }])[0].agents[0].thinking).toBe(true);
  });
  // e2e, stage 4: an edit and another call in the same second, the server just started. Its `doing` alone (a call with no
  // place, here a file by a relative path) gave no floor and sent it to the cafe; its `recent` has the edit
  it("takes every call in `recent`: an edit made with a call that has no place furnishes its floor and is where the agent is", () => {
    const nowhere = { ...edit("note.py", T - 1), target: "notes/note.py", repo: null };
    const [w] = run([T, { doing: nowhere, recent: [nowhere, edit("pay.py", T - 1)] }]);
    expect([w.floors.map((f) => f.key), where(w)]).toEqual([["shop"], { floor: "shop", station: "shop|o|src/pay.py", pose: "vwrite" }]);
  });
  it("furnishes each of calls made together, however alike", () => {
    const read = (file: string) => ({ ...edit(file, T - 2), tool: "Read", op: "read" as const });
    const [w] = run([T, { doing: read("a.ts"), recent: [read("a.ts"), read("b.ts"), read("c.ts")] }]);
    expect(w.floors[0].stations.map((s) => s.key).sort()).toEqual(["shop|o|src/a.ts", "shop|o|src/b.ts", "shop|o|src/c.ts"]);
  });
  // (the scratch floor's own rules, its pile and its width: tests/scratch-floor.test.ts)
  it("puts an agent at a file outside every repo on the scratch floor, at that file's box, never back where it last was", () => {
    const scratch = { ...edit("x.ts", T + 69), target: "C:/tmp/x.ts", repo: null };
    const w = run([T, { doing: edit("cart.ts", T - 1) }], [T + 70, { doing: scratch }]);
    expect(where(w[1])).toEqual({ floor: "~ scratch", station: `~ scratch|o|${scratchId("C:/tmp/x.ts")}`, pose: "vwrite" });
  });
  it("a file by a relative path is no place: it stands where it last really was", () => {
    const nowhere = { ...edit("x.ts", T + 69), target: "tmp/x.ts", repo: null };
    const w = run([T, { doing: edit("cart.ts", T - 1) }], [T + 70, { doing: nowhere }]);
    expect(where(w[1])).toEqual({ floor: "shop", station: "shop|o|src/cart.ts", pose: "stand" });
  });
});

// AC7's time, measured on the transform itself rather than on a cached body: 100 documents of nineteen agents each, every
// one a fresh step on a growing memory
it("steps a nineteen-agent document in under 50 ms, over 100 documents (AC7)", () => {
  const base = load<AgentState[]>("agents", "nineteen-floors"), mem = newWorldMemory(), times: number[] = [], paces: number[] = [];
  // ...AND SCALED BY THIS RUN'S OWN PACE (still 61.8 ms on a loaded fast tier at 76% CPU, every thread of
  // the machine busy, so the least of three was busy too): beside each step, a fixed piece of work of the same kind (a
  // nineteen-agent document serialized and parsed, warmed first), its least of three; its fastest in this run is the run's
  // own reference, and a step measured while the machine ran slower is allowed that much more. No constant of any machine
  const yard = () => { let least = Infinity; for (let k = 0; k < 3; k++) { const t0 = performance.now(); JSON.parse(JSON.stringify(base)); least = Math.min(least, performance.now() - t0); } return least; };
  for (let k = 0; k < 5; k++) yard();
  // THE STEP'S OWN COST: 60 ms on the wall with six agents' checks at 99% CPU; then, timed in `process.cpuUsage`,
  // over 50 ms again with the whole fast tier at once, since that counts every thread of the process and vitest runs other
  // files on its threads. Now each step's least wall time over three runs, each on a copy of the same memory: whatever
  // else the machine or the process does can only add time, so the least of three is the step's own
  for (let i = 0; i < 100; i++) {
    const doc = { ...base[i % 3], t: base[i % 3].t + i * 3 };
    let least = Infinity;
    const before = yard();
    for (let k = 0; k < 3; k++) {
      const copy = structuredClone(mem), t0 = performance.now();
      step(copy, doc);
      least = Math.min(least, performance.now() - t0);
    }
    step(mem, doc);
    times.push(least);
    paces.push(Math.max(before, yard()));
  }
  const ref = Math.min(...paces), allowed = times.map((_, i) => 50 * Math.max(1, paces[i] / ref));
  const over = times.map((t, i) => [i, t, allowed[i]] as const).slice(1).filter(([, t, a]) => t >= a);
  console.log(`AC7: step max ${Math.max(...times).toFixed(2)} ms, mean ${(times.reduce((a, b) => a + b) / 100).toFixed(2)} ms (each the least of three) over 100 documents; pace up to ${(Math.max(...paces) / ref).toFixed(2)}x its fastest`);
  expect(over).toEqual([]);
});

// STAGE 4: the page keeps no radio rule. The server redoes each radio, and the thinking it allows, from Command Bridge's voice
// of the moment as it answers /world, by the transform's own rule
describe("the live world's radios, from the voice of the moment (withVoice)", () => {
  const V = (v: Partial<Voice>): Voice => ({ live: null, speakers: [], heSpeaks: false, leads: [], ...v });
  const look = (w: World) => w.agents.map((a) => [a.lane, radioOfAgent(a), a.thinking]);
  // worker-a: a lead in its watch loop, working with nothing touched for 30 s (thinking); worker-b: up, no lead; worker-c: a
  // lead whose pane is down. (In its loop, not at a file: a lead at its own call doesn't hold, below)
  const inLoop = (t: number) => [{ tool: "Bash", target: null, repo: null, note: null, command: "command-bridge", sub: "watch", op: null, t }];
  const lone = () => {
    const mem = newWorldMemory();
    const w = step(mem, { t: T, agents: [rec({ leads: true, recent: inLoop(T - 30) }), rec({ lane: "worker-b", activity: "idle" }), rec({ lane: "worker-c", leads: true, up: false })] });
    return { mem, w };
  };

  it("leaves the world as it is with no voice", () => {
    const { mem, w } = lone();
    expect(withVoice(w, mem, null)).toBe(w);
  });

  it("a clip the document saw playing has ended: the lead holds again, and thinks again", () => {
    // (the world a second old has it talking, so not thinking; the thought it had underneath comes back)
    const mem = newWorldMemory();
    const w = step(mem, { t: T, agents: [rec({ leads: true, voice: "speaking", recent: inLoop(T - 30) })] });
    expect(look(w)).toEqual([["worker-a", "talk", false]]);
    expect(look(withVoice(w, mem, V({ leads: ["worker-a"] })))).toEqual([["worker-a", "hold", true]]);
  });

  it("talks while its clip plays and stops thinking; the user speaks to another, it listens; an asleep lead gets none", () => {
    const { mem, w } = lone();
    expect(look(w)).toEqual([["worker-a", "hold", true], ["worker-b", null, false], ["worker-c", null, false]]);
    expect(look(withVoice(w, mem, V({ speakers: ["worker-a"], leads: ["worker-a", "worker-c"] }))))
      .toEqual([["worker-a", "talk", false], ["worker-b", null, false], ["worker-c", null, false]]);
    expect(look(withVoice(w, mem, V({ live: "worker-b", heSpeaks: true, leads: ["worker-a", "worker-c"] }))))
      .toEqual([["worker-a", "hold", true], ["worker-b", "listen", false], ["worker-c", null, false]]);
    expect(look(withVoice(w, mem, V({ live: "worker-b" })))).toEqual([["worker-a", null, true], ["worker-b", null, false], ["worker-c", null, false]]);
  });

  it("changes nothing but radios and thinking, and leaves the world it was given alone", () => {
    const { mem, w } = lone(), before = structuredClone(w), after = withVoice(w, mem, V({ speakers: ["worker-b"] }));
    const strip = (x: World) => ({ ...x, agents: x.agents.map((a) => ({ ...a, action: null, hold: false, thinking: false })) });
    expect(strip(after)).toEqual(strip(before));
    expect(w).toEqual(before);
  });

  it("agrees with the transform on every fixture: each document's own voice gives back the world step made", () => {
    // if the fold and the transform held two radio rules, the same voice would move a radio or a thought here
    for (const name of NAMES) {
      const mem = newWorldMemory();
      load<AgentState[]>("agents", name).forEach((d, i) => {
        const w = step(mem, d), live = d.agents.find((a) => a.voice === "listening")?.lane ?? null;
        const v = V({ live, heSpeaks: live !== null, speakers: d.agents.filter((a) => a.voice === "speaking").map((a) => a.lane), leads: d.agents.filter((a) => a.leads).map((a) => a.lane) });
        expect(withVoice(w, mem, v), `${name} document ${i}`).toEqual(w);
      });
    }
  });
});

describe("the same sequence, the same world (AC6, FR3)", () => {
  afterEach(() => { vi.useRealTimers(); });
  it("gives the same worlds run twice", () => {
    for (const name of NAMES) expect(worldsOf(name)).toEqual(worldsOf(name));
  });
  // a transform reading the clock would differ between these two runs, and from the fixtures, whose times are a year off it
  it("never reads the clock: the same worlds with the clock set months apart", () => {
    const at = (iso: string) => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(iso)); const w = NAMES.map(worldsOf); vi.useRealTimers(); return w; };
    // (two Saturdays of the fixtures' 2020 weekend clock, nine months apart)
    const early = at("2020-03-21T07:00:00Z"), late = at("2020-12-26T09:00:00Z");
    expect(early).toEqual(late);
    expect(early).toEqual(NAMES.map((n) => load<World[]>("world", n)));
  });
});

// JJ: "why are all the agents up? Where are the rest of the agents, the agents that are asleep?" Before spec 002
// the page gave the engine its private roster; the transform was given none, so an agent the gatherer doesn't list was
// nowhere. Its roster: worker-a to worker-d. worker-c and worker-d are in no document; worker-b's pane closes in the second;
// 4f1c2e9a, an unnamed old session that is down, is not on it
describe("an agent at work now, as its record says (the agent bar's status)", () => {
  it("is working while its record works or delegates, not while idle or waiting on the user, and a sub-agent's copy never is", () => {
    for (const [activity, working] of [["working", true], ["delegating", true], ["waiting", false], ["idle", false]] as const)
      expect(run([T, { activity }]).at(-1)!.agents[0].working, activity).toBe(working);
    const [w] = worldsOf("lead-delegating");
    expect(w.agents.map((a) => [a.lane, a.working])).toEqual([["worker-a", true], ["worker-a/a0000000000000001", false]]);
  });
});

describe("every roster agent is in the world; one that isn't up sleeps in its own bed", () => {
  const [first, second] = worldsOf("roster-sleepers");
  const at = (w: World, lane: string) => w.agents.find((a) => a.lane === lane)?.at;

  it("lists the whole roster, and no down session that isn't on it", () =>
    expect(second.agents.map((a) => a.lane).sort()).toEqual(["worker-a", "worker-b", "worker-c", "worker-d"]));
  it("puts each one the documents never name in its own bed, by name", () => {
    expect(at(first, "worker-c")).toEqual({ bed: 2 });
    expect(at(first, "worker-d")).toEqual({ bed: 3 });
    expect(second.beds).toBeGreaterThanOrEqual(4);
  });
  it("sends an agent whose pane closes from its station to its bed", () => {
    expect(at(first, "worker-b")).toEqual({ floor: "shop", station: "shop|o|src/api.ts", pose: "vread" });
    expect(at(second, "worker-b")).toEqual({ bed: 1 });
  });
  it("with no roster, as before: only the documents' agents", () =>
    expect(transform(load<AgentState[]>("agents", "roster-sleepers"))[1].agents.map((a) => a.lane).sort()).toEqual(["4f1c2e9a", "worker-a", "worker-b"]));
});

// JJ: "I just saw you [the lead] run uncontrollably from the command-bridge floor through the commands floor
// multiple times ... If we promote something to its own floor, we should remove the station from the generic command floor,
// right?" Live, TNI had restarted, so command-bridge had one subcommand showing (a station on `$ commands`) until a
// second gave it a floor; its old station lingered, and a brief begun there held the lead to it
describe("a command promoted to its own floor leaves the shared floor", () => {
  const worlds = transform(load<AgentState[]>("agents", "command-bridge-promoted"));
  const PROMOTED = 1;   // the document whose `say` is command-bridge's second subcommand
  const shared = (w: World) => w.floors.find((f) => f.key === "$ commands")?.stations.map((s) => s.label) ?? [];
  const magnus = (w: World) => w.agents.find((a) => a.lane === "magnus")!;

  it("is a station on `$ commands` while it has one subcommand showing", () => {
    expect(shared(worlds[0])).toContain("command-bridge");
    expect(worlds[0].floors.map((f) => f.key)).not.toContain("$ command-bridge");
  });
  it("from the document that gives it a floor, is never also a station on `$ commands`", () => {
    for (const w of worlds.slice(PROMOTED)) {
      expect(w.floors.map((f) => f.key)).toContain("$ command-bridge");
      expect(shared(w)).not.toContain("command-bridge");
    }
  });
  it("never walks the lead looping watch, brief and say to the watch station", () => {
    for (const w of worlds.slice(PROMOTED)) expect(magnus(w).at).not.toMatchObject({ station: "$ command-bridge|m|watch" });
  });
});

// THE FLOORS IN THE BUILDING'S ORDER, THE PAGE'S (as the page measured it): the page keeps each floor where it is and puts a new
// one below; the world put every repo's floor above the command floors, so a repo floor that came after `$ commands` sat
// above it in the world's count and below it on the page, and a climb the page laid out as three floors the world timed as
// one (a briefer's walk back to its watch, 0.74 s late). Here `$ commands` comes first, then shop, then zoo
describe("the world's floors keep their order, and a climb is timed by it", () => {
  const edit = (repo: string, t: number) => ({ tool: "Edit", target: `D:/work/${repo}/src/a.ts`, repo, note: null, command: null, sub: null, op: "write" as const, t });
  const git = (t: number) => ({ tool: "Bash", target: null, repo: null, note: null, command: "git", sub: "status", op: null, t });
  const at = (lane: string, d: ReturnType<typeof edit> | ReturnType<typeof git>) => rec({ lane, doing: d, recent: [d] });
  const worlds = transform([
    { t: T, agents: [at("worker-a", git(T)), at("worker-b", git(T))] },
    { t: T + 10, agents: [at("worker-a", edit("shop", T + 10)), at("worker-b", git(T))] },
    { t: T + 20, agents: [at("worker-a", edit("zoo", T + 20)), at("worker-b", git(T + 20))] },
    { t: T + 30, agents: [at("worker-a", edit("zoo", T + 20)), at("worker-b", edit("zoo", T + 30))] },
  ]);
  it("puts a new floor below the others, a repo's below a command's that came first", () => {
    expect(worlds[2].floors.map((f) => f.key)).toEqual(["$ commands", "shop", "zoo"]);
  });
  it("times a move by the floors between in that order: `$ commands` to zoo is two floors", () => {
    const w = worlds[3].agents.find((x) => x.lane === "worker-b")!;
    // a start, a station's width out to the ladder at each end, two floors (world.ts `moveS`), halved: it goes to work
    expect(w.arrive - w.since).toBeCloseTo((1 / 6 + 0.25 * 2 + (2 * 1) / 3) / 2, 6);
  });
});

// A STATION WORKS WHILE AN AGENT WORKS AT IT (JJ: "I would like all of those things live",
// on the stations' Codex loops; the server decides it, the page only plays the loop)
describe("Station.working", () => {
  const at = { floor: "shop", station: "shop|o|src/cart.ts", pose: "vwrite" };
  const agent = (place: WorldAgent["at"], x: Partial<WorldAgent> = {}): WorldAgent => ({
    lane: "worker-a", color: "#fff", at: place, since: 0, arrive: 0, action: null, hold: false, waiting: false,
    thinking: false, context: null, working: false, run: null, ...x });
  it("is on for one standing at it at work, off while it thinks, waits for JJ, holds its radio, is in an action or is still on the way", () => {
    expect([...workingAt([agent(at)], 10, new Set())]).toEqual([[at.station, ["worker-a"]]]);
    for (const x of [{ thinking: true }, { waiting: true }, { hold: true }, { action: { kind: "talk" as const } }, { arrive: 11 }]) {
      expect(workingAt([agent(at, x)], 10, new Set()).size).toBe(0);
    }
    expect(workingAt([agent("cafe"), agent({ bed: 0 })], 10, new Set()).size).toBe(0);
  });
  // (as its clock stops there, so the loop and the clock agree)
  it("is off while its agent is idle in its grace, still standing there", () => {
    expect(workingAt([agent(at)], 10, new Set(["worker-a"])).size).toBe(0);
  });
  it("is served on the station of an agent editing a file, and nowhere else", () => {
    const ws = run([T, { doing: edit("cart.ts", T - 1) }], [T + 2, { doing: edit("cart.ts", T + 1) }], [T + 4, { doing: edit("cart.ts", T + 3) }]);
    const w = ws[ws.length - 1], stations = w.floors.flatMap((f) => f.stations);
    const here = (w.agents[0].at as { station: string }).station;
    expect(stations.find((s) => s.key === here)?.working).toBe(true);
    expect(stations.filter((s) => s.key !== here).every((s) => !s.working)).toBe(true);
    expect([stations.find((s) => s.key === here)?.workedBy, stations.filter((s) => s.key !== here).every((s) => s.workedBy.length === 0)]).toEqual([[w.agents[0].lane], true]);
  });
  // WHO WORKS THERE, BY AGENT (`Station.workedBy`; JJ: "Whenever an agent is working on a station ... the agent label ...
  // should be visible"): the page shows those agents' tags unselected, so one only standing beside a worker is not in it
  it("names each agent at work there, and not one standing beside it that thinks, waits, holds its radio or is in an action", () => {
    for (const x of [{ thinking: true }, { waiting: true }, { hold: true }, { action: { kind: "talk" as const } }, { arrive: 11 }]) {
      expect(workingAt([agent(at), agent(at, { lane: "worker-b", ...x })], 10, new Set()).get(at.station)).toEqual(["worker-a"]);
    }
    expect(workingAt([agent(at), agent(at, { lane: "worker-b" })], 10, new Set()).get(at.station)).toEqual(["worker-a", "worker-b"]);
  });
  // THE SHOTS' SCENE (web/fixtures/agents/labels-at-work.json) holds each case the page's labels must tell apart: one at
  // work at a station, unselected (its tag and the station's name); one only standing beside it, thinking (no tag); one
  // still on its way to a station (no tag until it has arrived)
  it("the labels-at-work scene holds a worker, a bystander beside it, and one walking in", () => {
    const ws = worldsOf("labels-at-work"), st = (w: World, file: string) => w.floors.flatMap((f) => f.stations).find((s) => s.key.endsWith(`|o|src/${file}`) || s.key.endsWith(`|o|${file}`));
    const [, mid, last] = ws;
    expect(st(last, "cart.ts")?.workedBy).toEqual(["worker-a"]);
    expect(last.agents.find((a) => a.lane === "worker-b")?.at).toMatchObject({ station: st(last, "cart.ts")!.key });
    const c = mid.agents.find((a) => a.lane === "worker-c")!;
    expect([c.arrive > mid.t, st(mid, "README.md")?.workedBy]).toEqual([true, []]);
    expect(st(last, "README.md")?.workedBy).toEqual(["worker-c"]);
  });
  // (the live /world is the step's world redone for the voice of the moment, withVoice: who works where is redone there too)
  it("is named on the live world too: an agent that takes up its radio leaves it, and is back once it puts it down", () => {
    const mem = newWorldMemory();
    let w = step(mem, { t: T, agents: [rec({ doing: edit("cart.ts", T - 1) })] });
    for (const t of [T + 2, T + 4]) w = step(mem, { t, agents: [rec({ doing: edit("cart.ts", t - 1) })] });
    const here = (w.agents[0].at as { station: string }).station;
    const by = (x: World) => x.floors.flatMap((f) => f.stations).find((s) => s.key === here)?.workedBy;
    const voice = (v: Partial<Voice>): Voice => ({ live: null, speakers: [], heSpeaks: false, leads: [], ...v });
    expect(by(withVoice(w, mem, voice({})))).toEqual(["worker-a"]);
    expect(by(withVoice(w, mem, voice({ speakers: ["worker-a"] })))).toEqual([]);
  });
});

// A lead's own calls from its real records (its board edits, the short Write between watches): tests/min-play.test.ts
