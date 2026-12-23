// A STATION'S CLOCK RUNS WHILE SOMEONE IS AT WORK THERE: an agent stood at a file's station with its clock running though
// it had stopped working there. Ruled with it: a held radio (a lead in its watch loop), a hand up waiting for the user, an idle agent in its grace, and a meeting or a
// talk all stop the clock, and back at work where it stood the clock goes on from what the stay had worked (one stay is
// its agent never leaving the station); a stay elsewhere starts at 0. Thinking between calls keeps the stay, but the clock
// holds still then and counts only while a call runs (JJ: "even when agents are not interacting with the station, I see
// the clocks running. That is weird, that does not make sense").
// The case, from the lead's log: a file written, a clip at 1.75 s, other calls with no station of their own, then idle in
// its watch loop from 70 s; the user saw the clock running at 103 s.
import { describe, expect, it } from "vitest";
import type { AgentRecord } from "../src/server/agents";
import { clocksOf, newWorldMemory, staysAtWork, step, transform, withVoice, type World, type WorldAgent } from "../src/server/world";

const T = 1584774000;
const FILE = "D:/w/bridge/sessions/lead/notes.md";
const rec = (r: Partial<AgentRecord>): AgentRecord => ({ lane: "lead", up: true, lead: null, leads: true, activity: "working", since: T - 60, doing: null, recent: [], voice: null, briefing: null, jobs: [], ...r });
const write = (t: number) => ({ tool: "Write", target: FILE, repo: "bridge", note: null, rel: "sessions/lead/notes.md", command: null, sub: null, op: "write", t, open: false });
const bridge = (sub: string, t: number) => ({ tool: "Bash", target: null, repo: null, note: null, command: "command-bridge", sub, op: null, t, open: false });
const at = (w: World) => { const a = w.agents[0].at; return a && typeof a === "object" && "station" in a ? a.station : null; };
const clockOf = (w: World, station: string) => w.floors.flatMap((f) => f.stations).find((s) => s.key === station)?.clock ?? null;

/** One document a second, `s` seconds from the write; `rewrite`, a second write to the same file at that second. */
function day(seconds: number, rewrite?: number) {
  return transform(Array.from({ length: seconds + 1 }, (_, s) => {
    const calls: object[] = [write(T)];
    if (s >= 2) calls.unshift(bridge("say", T + 1.75));
    if (s >= 49) calls.unshift(bridge("watch", T + 49));
    if (rewrite !== undefined && s >= rewrite) calls.unshift(write(T + rewrite));
    const idle = s >= 70 && (rewrite === undefined || s < rewrite);
    return { t: T + s, agents: [rec(idle
      ? { activity: "idle", since: T + 70, doing: calls[0] as AgentRecord["doing"], recent: calls as AgentRecord["recent"] }
      : { activity: "working", doing: calls[0] as AgentRecord["doing"], recent: calls as AgentRecord["recent"] })] };
  }) as Parameters<typeof transform>[0]);
}

describe("the user's case: a lead idle in its watch loop at the file it last wrote", () => {
  const w = day(110);
  const station = at(w[103]);
  it("stands at the file it wrote, holding its radio, at the second the user looked", () => {
    expect(station).toContain("notes.md");
    expect(w[103].agents[0].hold).toBe(true);
  });
  it("its clock ran while it wrote there", () => {
    expect(clockOf(w[1], station!)!.since).toBeLessThanOrEqual(T);
  });
  it("no clock at the second the user looked: it is holding its radio, not at work there", () => {
    expect(clockOf(w[103], station!)).toBeNull();
  });
});

describe("the rule, case by case: what stops a stay's clock", () => {
  const S = "f|o|notes.md";
  const agent = (over: Partial<WorldAgent> = {}): WorldAgent => ({ lane: "a", color: "#888888", at: { floor: "f", station: S, pose: "stand" } as WorldAgent["at"],
    since: T, arrive: T, action: null, hold: false, waiting: false, thinking: false, context: null, working: false, run: null, ...over });
  const clockAt = (a: WorldAgent, idle: string[] = []) => {
    const mem = newWorldMemory();
    return clocksOf([a], [], T + 60, staysAtWork([a], new Set(idle), mem, T + 60)).get(S) ?? null;
  };
  it("at work: the clock, from when it got there", () => expect(clockAt(agent())).toEqual({ since: T, jobs: [] }));
  it("thinking, with nothing worked yet in its stay: none", () => expect(clockAt(agent({ thinking: true }))).toBeNull());
  it("holding its radio: none", () => expect(clockAt(agent({ hold: true }))).toBeNull());
  it("its hand up, waiting for the user: none", () => expect(clockAt(agent({ waiting: true }))).toBeNull());
  it("idle in its grace: none", () => expect(clockAt(agent(), ["a"])).toBeNull());
  it("in a meeting: none", () => expect(clockAt(agent({ action: { kind: "meeting", with: "b", side: 1, since: T, talks: false } }))).toBeNull());
  it("talking: none", () => expect(clockAt(agent({ action: { kind: "talk" } }))).toBeNull());
  it("listening to the user: none", () => expect(clockAt(agent({ action: { kind: "listen" } }))).toBeNull());
  it("on its way there: none yet", () => expect(clockAt(agent({ arrive: T + 61 }))).toBeNull());
  it("its own foreground call running there still shows, from the call's start", () =>
    expect(clockAt(agent({ hold: true, run: { since: T + 50, job: false } }))).toEqual({ since: T + 50, jobs: [] }));
  it("back at work where it stood, after a radio: the same stay, going on from what it had worked", () => {
    const mem = newWorldMemory();
    staysAtWork([agent()], new Set(), mem, T + 10);
    const paused = staysAtWork([agent({ hold: true })], new Set(), mem, T + 20);
    expect(paused.get("a")).toEqual({ station: S, worked: 20, from: null, paused: true, stopped: T + 20 });
    // (and no clock while it holds its radio: the stay is kept, not shown)
    expect(clocksOf([agent({ hold: true })], [], T + 20, paused).get(S)).toBeUndefined();
    expect(staysAtWork([agent()], new Set(), mem, T + 21).get("a")).toEqual({ station: S, worked: 20, from: T + 21, paused: false });
  });
  it("a stay ends when its agent leaves the station: back there, it starts again from its new arrival", () => {
    const mem = newWorldMemory();
    staysAtWork([agent()], new Set(), mem, T + 10);
    staysAtWork([agent({ at: "cafe" as WorldAgent["at"] })], new Set(), mem, T + 20);
    expect(staysAtWork([agent({ arrive: T + 30 })], new Set(), mem, T + 31).get("a")).toEqual({ station: S, worked: 0, from: T + 30, paused: false });
  });
  it("a stay that goes on keeps what it worked: ten seconds of calls, then thinking", () => {
    const mem = newWorldMemory();
    staysAtWork([agent()], new Set(), mem, T + 5);
    staysAtWork([agent()], new Set(), mem, T + 10);
    expect(staysAtWork([agent({ thinking: true })], new Set(), mem, T + 11).get("a")).toEqual({ station: S, worked: 11, from: null, paused: false, stopped: T + 11 });
  });
});

describe("the clock holds still between calls, and goes on from where it stood", () => {
  const S = "f|o|notes.md";
  const agent = (thinking: boolean): WorldAgent => ({ lane: "a", color: "#888888", at: { floor: "f", station: S, pose: "stand" } as WorldAgent["at"],
    since: T, arrive: T, action: null, hold: false, waiting: false, thinking, context: null, working: false, run: null });
  /** What the plate reads at document time `t`, as the page reads it: held, else the seconds since. */
  const reading = (c: { since: number; held?: number } | null, t: number) => (c ? c.held ?? t - c.since : null);
  it("works 10 s, thinks 10 s, works again: reads 10 through the thinking, then 15 five seconds into the next call", () => {
    const mem = newWorldMemory(), seen: (number | null)[] = [];
    for (let s = 0; s <= 25; s++) {
      const a = agent(s >= 10 && s < 20), t = T + s;
      seen[s] = reading(clocksOf([a], [], t, staysAtWork([a], new Set(), mem, t)).get(S) ?? null, t);
    }
    expect(seen.slice(10, 20)).toEqual(Array(10).fill(10));
    expect(seen[25]).toBe(15);
    expect(seen[5]).toBe(5);
  });
  it("two agents thinking at one station: it holds at the longer of their worked times, whichever comes first", () => {
    const b = { ...agent(true), lane: "b" };
    for (const order of [[agent(true), b], [b, agent(true)]]) {
      const stays = new Map([["a", { station: S, worked: 5, from: null, paused: false }], ["b", { station: S, worked: 12, from: null, paused: false }]]);
      expect(clocksOf(order, [], T + 60, stays).get(S)).toEqual({ since: T + 48, held: 12, jobs: [] });
    }
  });
});

describe("an agent that isn't a lead, idle in its grace at the file it wrote", () => {
  it("stands there, and its clock stops when its record turns idle", () => {
    const w = transform(Array.from({ length: 16 }, (_, s) => ({ t: T + s, agents: [rec(s < 5
      ? { leads: false, doing: write(T) as AgentRecord["doing"], recent: [write(T)] as AgentRecord["recent"] }
      : { leads: false, activity: "idle", since: T + 5, doing: null, recent: [write(T)] as AgentRecord["recent"] })] })) as Parameters<typeof transform>[0]);
    const station = at(w[3])!;
    expect(clockOf(w[3], station)).not.toBeNull();
    expect(at(w[12])).toBe(station);
    expect(clockOf(w[12], station)).toBeNull();
  });
  it("and what it shows agrees: no work pose and no working loop while idle there, both while it worked", () => {
    const w = transform(Array.from({ length: 16 }, (_, s) => ({ t: T + s, agents: [rec(s < 5
      ? { leads: false, doing: write(T) as AgentRecord["doing"], recent: [write(T)] as AgentRecord["recent"] }
      : { leads: false, activity: "idle", since: T + 5, doing: null, recent: [write(T)] as AgentRecord["recent"] })] })) as Parameters<typeof transform>[0]);
    const station = at(w[3])!, st = (x: World) => x.floors.flatMap((f) => f.stations).find((s) => s.key === station)!;
    const pose = (x: World) => (x.agents[0].at as { pose: string }).pose;
    expect(pose(w[3])).not.toBe("stand");
    expect(st(w[3]).working).toBe(true);
    expect(pose(w[12])).toBe("stand");
    expect(st(w[12]).working).toBe(false);
  });
});

describe("a lead shown at its own call, radio away, though its record went idle (JJ)", () => {
  it("its clock runs while its edit shows, and stops once it holds its radio again", () => {
    const w = transform(Array.from({ length: 21 }, (_, s) => ({ t: T + s, agents: [rec(s < 1
      ? { doing: write(T) as AgentRecord["doing"], recent: [write(T)] as AgentRecord["recent"] }
      : { activity: "idle", since: T + 1, doing: bridge("watch", T + 1) as AgentRecord["doing"], recent: [bridge("watch", T + 1), write(T)] as AgentRecord["recent"] })] })) as Parameters<typeof transform>[0]);
    const station = at(w[0])!;
    expect(at(w[3])).toBe(station);
    expect(w[3].agents[0].hold).toBe(false);
    expect(clockOf(w[3], station)).not.toBeNull();
    expect(w[20].agents[0].hold).toBe(true);
    expect(clockOf(w[20], station)).toBeNull();
  });
});

describe("a clip that starts between documents stops the clock at once (withVoice)", () => {
  it("writing at its file, then Command Bridge says it speaks: no clock; the clip over: the stay's clock again", () => {
    const mem = newWorldMemory();
    let w = step(mem, { t: T, agents: [rec({ doing: write(T) as AgentRecord["doing"], recent: [write(T)] as AgentRecord["recent"] })] });
    w = step(mem, { t: T + 1, agents: [rec({ doing: write(T) as AgentRecord["doing"], recent: [write(T)] as AgentRecord["recent"] })] });
    const station = at(w)!;
    expect(clockOf(w, station)).not.toBeNull();
    const talking = withVoice(w, mem, { live: null, speakers: ["lead"], heSpeaks: false, leads: [] }, T + 1.5, new Map(), undefined, true);
    expect(talking.agents[0].action).toEqual({ kind: "talk" });
    expect(clockOf(talking, station)).toBeNull();
    expect(talking.floors.flatMap((f) => f.stations).find((s) => s.key === station)!.working).toBe(false);
    const quiet = withVoice(w, mem, { live: null, speakers: [], heSpeaks: false, leads: [] }, T + 1.5, new Map(), undefined, true);
    expect(clockOf(quiet, station)).toEqual(clockOf(w, station));
  });
});

// NO CLOCK COUNTS TIME THE WORLD NEVER SAW WORKED (the first look at a demo scene: two agents on one floor "both show 5:00,
// identical clocks again"): an agent seen for the first time had its record's `since` for its arrival, how long it has
// been in its state, the same 300 s for every agent of a scene, and its stay counted from there
describe("a stay never counts from before the world first saw its agent", () => {
  const other = "D:/w/bridge/sessions/lead/plan.md";
  const two = (s: number) => ({ t: T + s, agents: [
    rec({ lane: "a", leads: false, since: T - 300, doing: write(T + s) as AgentRecord["doing"], recent: [write(T + s)] as AgentRecord["recent"] }),
    rec({ lane: "b", leads: false, since: T - 300, doing: { ...write(T + s), target: other, rel: "sessions/lead/plan.md" } as AgentRecord["doing"], recent: [{ ...write(T + s), target: other, rel: "sessions/lead/plan.md" }] as AgentRecord["recent"] }),
  ] });
  const w = transform(Array.from({ length: 6 }, (_, s) => two(s)) as Parameters<typeof transform>[0]);
  const reads = (x: World) => x.floors.flatMap((f) => f.stations).filter((s) => s.clock).map((s) => x.t - s.clock!.since);
  it("two agents five minutes into their turns, first seen at work: their clocks start at that document, not at 5:00", () => {
    expect(reads(w[0]).length).toBe(2);
    for (const r of reads(w[0])) expect(r).toBe(0);
    for (const r of reads(w[5])) expect(r).toBeLessThanOrEqual(5);
  });
  it("first seen holding its radio where it stands, at work there much later: the clock counts from that work, not from its arrival", () => {
    const S = "f|o|notes.md", mem = { stays: new Map(), seen: new Map([["a", T]]) };
    const agent = (over: Partial<WorldAgent> = {}): WorldAgent => ({ lane: "a", color: "#888888", at: { floor: "f", station: S, pose: "stand" } as WorldAgent["at"],
      since: T - 600, arrive: T - 600, action: null, hold: false, waiting: false, thinking: false, context: null, working: false, run: null, ...over });
    expect(staysAtWork([agent({ hold: true })], new Set(), mem, T).get("a")).toEqual({ station: S, worked: 0, from: null, paused: true });
    staysAtWork([agent({ hold: true })], new Set(), mem, T + 100);
    expect(staysAtWork([agent()], new Set(), mem, T + 101).get("a")).toEqual({ station: S, worked: 0, from: T + 101, paused: false });
  });
  it("on its way to a station it has not reached: no stay there yet", () => {
    const S = "f|o|notes.md", mem = { stays: new Map(), seen: new Map() };
    const a: WorldAgent = { lane: "a", color: "#888888", at: { floor: "f", station: S, pose: "stand" } as WorldAgent["at"], since: T, arrive: T + 5, action: null, hold: false, waiting: false, thinking: false, context: null, working: false, run: null };
    expect(staysAtWork([a], new Set(), mem, T + 2).get("a")).toBeUndefined();
  });
});

// THE CLOCK DOESN'T JUMP AT A CALL'S EDGES (a clock restarted just after a call's result, younger, its agent
// still there; and a held clock that read a short call alone, then held again).
// The clock takes the older of two readings, the open call's start and the stay's; the stay began at the arrival, after the
// walk, so the result dropped the clock to it; and a held stay's work was left out while a call ran there.
describe("a call's edges: the timer never drops while its agent stays", () => {
  const S = "f|o|run.sh";
  const agent = (over: Partial<WorldAgent> = {}): WorldAgent => ({ lane: "a", color: "#888888", at: { floor: "f", station: S, pose: "stand" } as WorldAgent["at"],
    since: T, arrive: T + 10, action: null, hold: false, waiting: false, thinking: false, context: null, working: false, run: null, ...over });
  const clockAt = (a: WorldAgent, mem: ReturnType<typeof newWorldMemory>, t: number) => clocksOf([a], [], t, staysAtWork([a], new Set(), mem, t)).get(S) ?? null;

  it("a stay that begins with a call counts from the call's start, so its result leaves the clock where it was", () => {
    const mem = newWorldMemory();
    const open = agent({ run: { since: T, job: false } }), done = agent();
    expect(clockAt(open, mem, T + 10)!.since).toBe(T);
    expect(clockAt(open, mem, T + 20)!.since).toBe(T);
    expect(clockAt(done, mem, T + 25)!.since).toBe(T);
  });

  it("still never from before the world first saw its agent: the stay, once the call is over, counts from that document", () => {
    const mem = { ...newWorldMemory(), seen: new Map([["a", T + 4]]) };
    clockAt(agent({ run: { since: T, job: false } }), mem, T + 10);
    expect(mem.stays.get("a")!.from).toBe(T + 4);
    expect(clockAt(agent(), mem, T + 20)!.since).toBe(T + 4);
  });

  it("a background job of its, started before it got there, is no start of its stay: the job has its own clock", () => {
    const stays = staysAtWork([agent({ run: { since: T, job: true } })], new Set(), newWorldMemory(), T + 12);
    expect(stays.get("a")!.from).toBe(T + 10);
  });

  it("a stay that begins with no call open counts from the arrival, as before", () => {
    expect(clockAt(agent(), newWorldMemory(), T + 12)!.since).toBe(T + 10);
  });

  it("a call at a station whose stay is held adds to what it had worked, whether it thinks or is paused there", () => {
    for (const paused of [false, true]) {
      const stays = new Map([["a", { station: S, worked: 49, from: null, paused }]]);
      const a = agent({ run: { since: T + 100, job: false } });
      expect(clocksOf([a], [], T + 101, stays).get(S)).toEqual({ since: T + 51, jobs: [] });
    }
  });

  it("a call already running when its stay's work stopped is not counted twice: it reads from the call's start", () => {
    const mem = newWorldMemory();
    const a = agent({ arrive: T, run: { since: T, job: false } });
    staysAtWork([a], new Set(), mem, T);
    const paused = { ...a, hold: true };
    expect(clocksOf([paused], [], T + 10, staysAtWork([paused], new Set(), mem, T + 10)).get(S)).toEqual({ since: T, jobs: [] });
  });

  it("a held stay with no call stands still at what it worked, as before", () => {
    const stays = new Map([["a", { station: S, worked: 49, from: null, paused: false }]]);
    expect(clocksOf([agent()], [], T + 101, stays).get(S)).toEqual({ since: T + 52, held: 49, jobs: [] });
  });
});

describe("one stay is its agent never leaving the station", () => {
  it("a second write to the same file after holding its radio there: the clock goes on from what the stay had worked", () => {
    const w = day(115, 110);
    const station = at(w[112])!;
    expect(station).toContain("notes.md");
    expect(at(w[100])).toBe(station);
    // (more than the 2 s since the second write: the first write's work carries on)
    expect(w[112].t - clockOf(w[112], station)!.since).toBeGreaterThan(3);
  });
});
