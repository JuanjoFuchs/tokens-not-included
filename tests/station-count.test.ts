// STATION COUNTING FROM THE GATHERER'S EVENTS. JJ: "I would
// assume the counting comes from the gatherer. And it's just interpretation on our side when it's converted for TNI." ·
// "Do the proper fix." A station's touches come from every call in the stream, counted as each event comes, not
// from the calls the agent-state document still lists when a page happens to ask for /world.
import { describe, expect, it } from "vitest";
import type { AgentRecord, AgentState, Doing, FileFacts } from "../src/server/agents";
import type { ContractEvent } from "../src/server/builder";
import { countFollowed, StationCounter } from "../src/server/counts";
import { newWorldMemory, restored, snapshotOf, step, type World } from "../src/server/world";

const T = 1584774000;
const ROOT = "D:/dev/repo/";
const files: FileFacts = (p) => (p.startsWith(ROOT) ? { repo: "repo", note: null, rel: p.slice(ROOT.length) } : { repo: null, note: null });

let seq = 0;
const ev = (o: Partial<ContractEvent> & { t: number }): ContractEvent =>
  ({ seq: ++seq, agent: "s-vega", name: "vega", parent: null, kind: "call", tool: "Read", op: "read", path: null, cmd: null, sub: null, runs: [], call: `c${seq}`, bg: false, ...o });
const read = (file: string, t: number, o: Partial<ContractEvent> = {}) => ev({ t, path: `${ROOT}${file}`, ...o });
const bash = (cmd: string, sub: string, t: number, o: Partial<ContractEvent> = {}) => ev({ t, tool: "Bash", op: "run", cmd, sub, runs: [[cmd, sub]], ...o });

const agent = (o: Partial<AgentRecord> = {}): AgentRecord =>
  ({ lane: "vega", up: true, lead: null, leads: false, activity: "idle", since: T, doing: null, recent: [], voice: null, briefing: null, jobs: [], ...o });
const doc = (t: number, ...agents: AgentRecord[]): AgentState => ({ t, agents: agents.length ? agents : [agent()] });
const stations = (w: World, floor: string) => w.floors.find((f) => f.key === floor)?.stations.map((s) => s.key.split("|").pop()) ?? [];
const touches = (mem: ReturnType<typeof newWorldMemory>) =>
  [...mem.counts.repos.values()].flatMap((r) => [...r.objects.values()]).concat([...mem.counts.cmds.values()].flatMap((s) => [...s.values()])).reduce((n, th) => n + th.n, 0);

describe("a station's touches come from the stream, page or no page", () => {
  it("calls counted with no /world asked order the floor at the next world, however long after their minute", () => {
    const mem = newWorldMemory(), count = new StationCounter(mem.counts, files);
    for (const [i, e] of [read("src/b.ts", T), read("src/z.ts", T + 1), read("src/z.ts", T + 2), read("src/z.ts", T + 3)].entries()) count.event(e), void i;
    // (the first world asked for two minutes later: the document lists none of those calls, past its 60 s)
    const w = step(mem, doc(T + 120));
    expect(stations(w, "repo")).toEqual(["src/z.ts", "src/b.ts"]);
  });
  it("without the stream, that document furnishes nothing: what the test above holds isn't the document's", () => {
    expect(stations(step(newWorldMemory(), doc(T + 120)), "repo")).toEqual([]);
  });
  it("a call the document also lists isn't counted a second time", () => {
    const mem = newWorldMemory(), count = new StationCounter(mem.counts, files);
    count.event(read("src/a.ts", T));
    const d: Doing = { tool: "Read", target: `${ROOT}src/a.ts`, repo: "repo", note: null, rel: "src/a.ts", command: null, sub: null, op: "read", t: T };
    step(mem, doc(T + 1, agent({ activity: "working", doing: d, recent: [d] })));
    step(mem, doc(T + 2, agent({ activity: "working", doing: d, recent: [d] })));
    expect(touches(mem)).toBe(1);
  });
  it("a station a document stands an agent at, not yet counted, is on its floor (the stream a moment behind)", () => {
    const mem = newWorldMemory();
    new StationCounter(mem.counts, files);
    const d: Doing = { tool: "Read", target: `${ROOT}src/a.ts`, repo: "repo", note: null, rel: "src/a.ts", command: null, sub: null, op: "read", t: T };
    const w = step(mem, doc(T + 1, agent({ activity: "working", doing: d, recent: [d] })));
    expect(stations(w, "repo")).toEqual(["src/a.ts"]);
    expect(touches(mem)).toBe(0);
  });
  // E4: a furnished station (stood at, the stream not there yet) has no touches: it stands after every counted
  // one on its floor, and the counted ones keep their own order
  it("a station furnished but not yet counted stands after the counted ones", () => {
    const mem = newWorldMemory(), count = new StationCounter(mem.counts, files);
    for (const e of [read("src/b.ts", T), read("src/z.ts", T + 1), read("src/z.ts", T + 2)]) count.event(e);
    const d: Doing = { tool: "Read", target: `${ROOT}src/a.ts`, repo: "repo", note: null, rel: "src/a.ts", command: null, sub: null, op: "read", t: T + 10 };
    const w = step(mem, doc(T + 11, agent({ activity: "working", doing: d, recent: [d] })));
    expect(stations(w, "repo")).toEqual(["src/z.ts", "src/b.ts", "src/a.ts"]);
  });
  it("a command's calls count at its subcommand", () => {
    const mem = newWorldMemory(), count = new StationCounter(mem.counts, files);
    count.event(bash("git", "status", T)); count.event(bash("git", "status", T + 1));
    expect(mem.counts.cmds.get("git")?.get("status")?.n).toBe(2);
  });
});

describe("whose calls count, and for whom", () => {
  it("a main session's own calls, background ones once (the document counted a background call as a call and a job)", () => {
    const mem = newWorldMemory(), count = new StationCounter(mem.counts, files);
    count.event(bash("npm", "test", T, { bg: true }));
    expect(mem.counts.cmds.get("npm")?.get("test")?.n).toBe(1);
  });
  it("a sub-agent's foreground calls don't; its background job does, for the lane that launched it", () => {
    const mem = newWorldMemory(), count = new StationCounter(mem.counts, files);
    count.event(ev({ t: T, kind: "name" }));
    count.event(ev({ t: T, kind: "agent_start", agent: "s-sub", name: null, parent: "s-vega" }));
    count.event(read("src/a.ts", T + 1, { agent: "s-sub", name: null, parent: "s-vega" }));
    count.event(bash("npm", "test", T + 2, { agent: "s-sub", name: null, parent: "s-vega", bg: true }));
    expect(touches(mem)).toBe(1);
    expect(mem.counts.cmds.get("npm")?.get("test")?.shares).toEqual({ vega: 1 });
  });
  it("a session's calls before its name record count for its name once it's known (the snapshot's names)", () => {
    const mem = newWorldMemory(), count = new StationCounter(mem.counts, files);
    count.snapshot({ seq: 0, agents: [{ id: "s-new", name: "rigel", parent: null }] });
    count.event(read("src/a.ts", T, { agent: "s-new", name: null }));
    expect(mem.counts.repos.get("repo")?.objects.get("src/a.ts")?.shares).toEqual({ rigel: 1 });
  });
  // E3: a session the document never places, unnamed (a `claude -p`, a script's run), still
  // touched the station; its share is one "other", never a raw session id
  it("a session with no name counts toward the station, under one 'other' share", () => {
    const mem = newWorldMemory(), count = new StationCounter(mem.counts, files);
    count.event(read("src/a.ts", T, { agent: "s-anon1", name: null }));
    count.event(read("src/a.ts", T + 1, { agent: "s-anon2", name: null }));
    count.event(read("src/a.ts", T + 2, { agent: "s-sub", name: null, parent: "s-anon1", bg: true, tool: "Bash", op: "run", path: null, cmd: "npm", sub: "test", runs: [["npm", "test"]] }));
    expect(mem.counts.repos.get("repo")?.objects.get("src/a.ts")).toMatchObject({ n: 2, shares: { other: 2 } });
    expect(mem.counts.cmds.get("npm")?.get("test")?.shares).toEqual({ other: 1 });
  });
  it("a background job that only waits (a watch) and a sub-agent launch aren't a station's touches", () => {
    const mem = newWorldMemory(), count = new StationCounter(mem.counts, files);
    count.event(ev({ t: T, agent: "s-sub", name: null, parent: "s-vega", tool: "Bash", op: "run", cmd: "command-bridge", sub: "watch", runs: [["command-bridge", "watch"]], bg: true, waits: "person" }));
    count.event(ev({ t: T, agent: "s-sub", name: null, parent: "s-vega", tool: "Agent", op: "launch", bg: true }));
    expect(touches(mem)).toBe(0);
  });
});

describe("a restart counts what it missed, and nothing twice", () => {
  it("the snapshot keeps how far the stream was counted; the kept stream replayed from its start adds only what came after", () => {
    const mem = newWorldMemory(), count = new StationCounter(mem.counts, files);
    const evs = [read("src/a.ts", T), read("src/a.ts", T + 1), read("src/b.ts", T + 2), read("src/b.ts", T + 3), read("src/c.ts", T + 4)];
    for (const e of evs.slice(0, 3)) count.event(e);
    const back = restored(JSON.parse(JSON.stringify(snapshotOf(mem, T + 2))), T + 10)!;
    const again = new StationCounter(back.counts, files);
    for (const e of evs) again.event(e);                  // (the follower replays from the oldest kept event)
    expect(touches(back)).toBe(5);
    expect(back.counts.repos.get("repo")?.objects.get("src/b.ts")?.n).toBe(2);
  });
  it("a cursor older than the oldest kept event counts from the oldest, and says what it missed", () => {
    const mem = newWorldMemory(), logs: string[] = [];
    mem.counts.seq = 10;
    const count = new StationCounter(mem.counts, files, (s) => logs.push(s));
    count.event({ ...read("src/a.ts", T), seq: 50 });
    expect(touches(mem)).toBe(1);
    expect(logs.join()).toMatch(/11.*49/);
  });
  // E1: a stream numbered below what was counted (a replay rig, a wiped gatherer state) would count nothing,
  // silently, until it passed the old seq
  it("a stream whose snapshot is below the counted seq is a new stream: the count starts over, and says so", () => {
    const mem = newWorldMemory(), logs: string[] = [];
    const count = new StationCounter(mem.counts, files, (s) => logs.push(s));
    count.event({ ...read("src/old.ts", T), seq: 500 });
    count.snapshot({ seq: 20, agents: [] });
    count.event({ ...read("src/a.ts", T + 1), seq: 1 });
    count.event({ ...read("src/a.ts", T + 2), seq: 2 });
    expect(mem.counts.repos.get("repo")?.objects.get("src/old.ts")).toBeUndefined();
    expect(mem.counts.repos.get("repo")?.objects.get("src/a.ts")?.n).toBe(2);
    expect(logs.join()).toMatch(/new stream.*20.*500/);
  });
  it("the same stream's snapshot (at or past the counted seq) keeps the count", () => {
    const mem = newWorldMemory(), count = new StationCounter(mem.counts, files);
    count.event({ ...read("src/a.ts", T), seq: 500 });
    count.snapshot({ seq: 500, agents: [] });
    count.snapshot({ seq: 700, agents: [] });
    expect(touches(mem)).toBe(1);
  });
  it("a snapshot from before the stream counted (no seq) restores as counted from documents", () => {
    const mem = newWorldMemory();
    const snap = JSON.parse(JSON.stringify(snapshotOf(mem, T)));
    delete snap.seq;
    expect(restored(snap, T)?.counts.seq).toBeNull();
  });
});

// Counted where each event lands, a first start's replay of a week (hundreds of thousands of events, seconds
// cold) ran in the follower's data handler and held the loop: the isolated start's slowest /follow answer went from
// 4.2 s to 5.4 s. The follower's events queue, and are counted in slices of at most SLICE_MS, yielding between them
describe("counting never holds the loop past a slice", () => {
  const follower = () => ({ onEvent: null as ((e: ContractEvent) => void) | null, onSnapshot: null as ((s: { seq: number; agents: [] }) => void) | null });
  it("a week-sized burst is counted after the handler returns, in slices, in the stream's order", async () => {
    const mem = newWorldMemory(), f = follower();
    let clock = 0;
    const seen: number[] = [];
    const counter = new StationCounter(mem.counts, files);
    const event = counter.event.bind(counter);
    counter.event = (e) => { clock += 1; seen.push(e.seq); event(e); };     // (each event costs 1 ms on the clock)
    const q = countFollowed(f as never, counter, { sliceMs: 20, now: () => clock });
    for (let i = 0; i < 100; i++) f.onEvent!(read("src/a.ts", T + i));
    expect(seen).toEqual([]);                                                // (nothing in the handler)
    await q.idle();
    expect(touches(mem)).toBe(100);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(q.slices).toBe(5);                                                // (20 events of 1 ms a slice)
  });
  // H1: a slice runs from setImmediate, so an event the counter throws on was an uncaught
  // exception that killed TNI, and again on every start as the replay met it
  it("an event the counter throws on is logged with its seq and passed; the rest are counted", async () => {
    const mem = newWorldMemory(), f = follower(), logs: string[] = [];
    const counter = new StationCounter(mem.counts, files);
    const event = counter.event.bind(counter);
    counter.event = (e) => { if (e.seq === 2) throw new Error("odd shape"); event(e); };
    const q = countFollowed(f as never, counter, { sliceMs: 20, now: () => 0, log: (s) => logs.push(s) });
    for (const e of [read("src/a.ts", T), read("src/b.ts", T + 1), read("src/c.ts", T + 2)]) f.onEvent!({ ...e, seq: [1, 2, 3][e.t - T] });
    await q.idle();
    expect(touches(mem)).toBe(2);
    expect(logs.join()).toMatch(/seq 2.*odd shape/);
  });
  it("a snapshot waits its turn behind the events before it", async () => {
    const mem = newWorldMemory(), f = follower();
    const q = countFollowed(f as never, new StationCounter(mem.counts, files), { sliceMs: 20, now: () => 0 });
    f.onEvent!({ ...read("src/old.ts", T), seq: 500 });
    f.onSnapshot!({ seq: 20, agents: [] });                                 // (a new stream: starts over after the 500)
    f.onEvent!({ ...read("src/a.ts", T + 1), seq: 1 });
    await q.idle();
    expect(mem.counts.repos.get("repo")?.objects.has("src/old.ts")).toBe(false);
    expect(mem.counts.repos.get("repo")?.objects.get("src/a.ts")?.n).toBe(1);
  });
});

// M1, station-count with pipe-first: the counter placed a call from its `runs` alone, so it
// credited a pipe's tail where the page stands the agent at its first stage, and only a chain's first command where the page
// walks every one. It counts by the page's rule: `doingOf` with `tails`, and each chain stage (`stagesOf`) a touch
describe("the counter places a call as the page does", () => {
  it("a pipe: its first stage's station is touched, never its tail's (one that only looks touches nothing)", () => {
    const mem = newWorldMemory(), count = new StationCounter(mem.counts, files);
    count.event(bash("git", "log", T, { runs: [["git", "log"], ["select", null]], tails: [1] }));
    count.event(bash("get-ciminstance", null as never, T + 1, { runs: [["get-ciminstance", null], ["select", null]], tails: [1] }));
    expect([...mem.counts.cmds.keys()]).toEqual(["git"]);
  });
  it("a chain: every command's station is touched, once each, a command it comes back to again", () => {
    const mem = newWorldMemory(), count = new StationCounter(mem.counts, files);
    count.event(bash("git", "status", T, { runs: [["git", "status"], ["npm", "test"], ["git", "status"]] }));
    expect([mem.counts.cmds.get("git")?.get("status")?.n, mem.counts.cmds.get("npm")?.get("test")?.n]).toEqual([2, 1]);
  });
  // found on stage-target: the counter must credit a later stage where the world stands it, its own file
  it("a chain's later stage that runs a file touches that file's station, not its command's", () => {
    const mem = newWorldMemory(), count = new StationCounter(mem.counts, files);
    count.event(bash("git", "status", T, { runs: [["git", "status"], ["a.py", "go"]], rans: [null, `${ROOT}scripts/a.py`] }));
    expect([mem.counts.repos.get("repo")?.objects.get("scripts/a.py")?.n, mem.counts.cmds.has("a.py")]).toEqual([1, false]);
  });
});

describe("both sources, one count", () => {
  it("two worlds on one count order their floors the same", () => {
    const a = newWorldMemory(), b = newWorldMemory();
    b.counts = a.counts;
    const count = new StationCounter(a.counts, files);
    for (const e of [read("src/b.ts", T), read("src/z.ts", T + 1), read("src/z.ts", T + 2)]) count.event(e);
    expect(stations(step(b, doc(T + 120)), "repo")).toEqual(stations(step(a, doc(T + 120)), "repo"));
    expect(stations(step(b, doc(T + 121)), "repo")).toEqual(["src/z.ts", "src/b.ts"]);
  });
});

// COUNTED AS PLACED (AC11 chunk 1): a background call that only waits places nothing, so it
// earns no station either, or a script that only waits keeps a station it's never drawn at. Command Bridge's own watch parks
// and is placed (the listen loop), so it still counts
describe("a main session's background call that only waits earns no station", () => {
  it("a background poll.py watch: no touch; Command Bridge's background watch: one", () => {
    const mem = newWorldMemory(), count = new StationCounter(mem.counts, files);
    count.event(ev({ t: T, tool: "PowerShell", op: "run", runs: [["poll.py", "watch"]], bg: true, waits: "other", ran: `${ROOT}scripts/poll.py` }));
    expect(touches(mem)).toBe(0);
    count.event(ev({ t: T + 1, tool: "Bash", op: "run", runs: [["command-bridge", "watch"]], bg: true, waits: "person" }));
    expect(touches(mem)).toBe(1);
  });
});
