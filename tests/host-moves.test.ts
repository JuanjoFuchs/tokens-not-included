// A LEAD BESIDE THE WORKER IT WALKED TO WALKS AGAIN WHEN THAT WORKER HAS MOVED (seen first in a made-up replay): the lead walks to a worker for a brief; the user speaks, so it stays beside the worker and listens; the worker
// goes to another floor meanwhile; when the user stops and the meeting resumes, the lead's walk to the worker's new place
// must be timed like any move, its arrival ahead, never one already past that the page would walk untimed.
import { describe, expect, it } from "vitest";
import type { AgentRecord, AgentState } from "../src/server/agents";
import { newWorldMemory, step, type World } from "../src/server/world";

const T = 1584781200;
const edit = (repo: string, file: string, t: number) => ({ tool: "Edit", target: `D:/work/${repo}/src/${file}`, repo, note: null, command: null, sub: null, op: "write" as const, t });
const rec = (r: Partial<AgentRecord>): AgentRecord => ({ lane: "worker-a", up: true, lead: null, leads: false, activity: "working", since: T - 20, doing: null, recent: [], voice: null, briefing: null, jobs: [], ...r });
const agent = (w: World, lane: string) => w.agents.find((a) => a.lane === lane)!;

const read = (repo: string, file: string, t: number) => ({ ...edit(repo, file, t), tool: "Read", op: "read" as const });
type HostAt = (t: number) => AgentRecord["doing"];

/** worker-a (a lead) briefs worker-b from T+1 to the end; the user speaks to worker-a over `speaks` (default T+6 to T+12);
 *  worker-b is wherever `hostAt` puts it (default: moves to another repository's floor at T+8, its edits there seen late,
 *  so no call of its own is queued: only the move is). */
function doc(t: number, hostAt: HostAt = (s) => (s >= T + 8 ? edit("ledger", "far.ts", T + 7.5) : edit("shop", "cart.ts", T - 5)),
             speaks: [number, number] | null = [T + 6, T + 12]): AgentState {
  const speaking = !!speaks && t >= speaks[0] && t < speaks[1];
  return { t, agents: [
    // (its own work on another repository's floor than the host's, so a walk from its own place and one from beside the
    // host are two different lengths)
    rec({ leads: true, doing: edit("board", "plan.md", T - 5), voice: speaking ? "listening" : null,
      briefing: t >= T + 1 ? { with: "worker-b", dir: "to", t: T + 1 } : null }),
    rec({ lane: "worker-b", doing: hostAt(t), briefing: t >= T + 1 ? { with: "worker-a", dir: "from", t: T + 1 } : null }),
  ] };
}
function replay(hostAt?: HostAt, speaks?: [number, number] | null): Map<number, World> {
  const mem = newWorldMemory(), worlds = new Map<number, World>();
  for (let t = T; t <= T + 20; t++) worlds.set(t, step(mem, doc(t, hostAt, speaks)));
  return worlds;
}

describe("a lead beside a worker it walked to, the worker gone to another floor while the user spoke", () => {
  it("walks to the worker's new place once the user stops, timed: its arrival is ahead, never already past", () => {
    const worlds = replay();
    // (the setting holds: it walked to worker-b, stood beside it while the user spoke, and worker-b moved meanwhile)
    expect(agent(worlds.get(T + 9)!, "worker-a").beside).toBe("worker-b");
    expect(agent(worlds.get(T + 12)!, "worker-b").at).not.toEqual(agent(worlds.get(T + 5)!, "worker-b").at);
    const back = agent(worlds.get(T + 12)!, "worker-a");
    expect(back.action).toMatchObject({ kind: "meeting", with: "worker-b", side: 0 });
    expect(back.arrive, JSON.stringify(back)).toBeGreaterThan(T + 12);
    // (and it walks there once: the frames after keep that arrival, never a new walk each frame that never lands)
    expect([agent(worlds.get(T + 13)!, "worker-a").arrive, agent(worlds.get(T + 14)!, "worker-a").arrive]).toEqual([back.arrive, back.arrive]);
  });
  it("a host gone to another station on the same floor is a move too: walked to, timed", () => {
    const sameFloor: HostAt = (s) => (s >= T + 8 ? edit("shop", "other.ts", T + 7.5) : edit("shop", "cart.ts", T - 5));
    const back = agent(replay(sameFloor).get(T + 12)!, "worker-a");
    expect(back.action).toMatchObject({ kind: "meeting", with: "worker-b", side: 0 });
    expect(back.arrive, JSON.stringify(back)).toBeGreaterThan(T + 12);
  });
  // (the walk's own terms, with the host moving the moment the user stops: the host walks from its old station to its new
  // one, and the walker, from beside that old station, walks the same way after it. So the walker arrives after the host,
  // never with it, and its walk takes what the host's would at the same pace, twice what it took: the host walks to work,
  // the walker to a meeting; never a walk from its own home)
  it("sets off once the host is there, from beside the host's old place: the same way as the host's, after it", () => {
    const moveAtStop: HostAt = (s) => (s >= T + 12 ? edit("ledger", "far.ts", T + 11.5) : edit("shop", "cart.ts", T - 5));
    const w = replay(moveAtStop).get(T + 12)!, lead = agent(w, "worker-a"), host = agent(w, "worker-b");
    expect(host.arrive, "the host is still on its way at the stop").toBeGreaterThan(T + 12);
    expect(lead.arrive - host.arrive, JSON.stringify({ lead: lead.arrive - T, host: host.arrive - T })).toBeGreaterThan(0.1);
    expect(lead.arrive - host.arrive).toBeCloseTo(2 * (host.arrive - (T + 12)), 6);
  });
  // (a walker never walks away mid-conversation; it moves only once the user has stopped)
  it("holds its place and its arrival while the user still speaks, the worker gone meanwhile", () => {
    const worlds = replay(), at8 = agent(worlds.get(T + 8)!, "worker-a");
    for (let t = T + 8; t <= T + 11; t++) {
      const a = agent(worlds.get(t)!, "worker-a");
      expect([a.at, a.arrive, a.beside], String(t - T)).toEqual([at8.at, at8.arrive, "worker-b"]);
    }
  });
  // (as before the fix: during the meeting itself the walker stays where it met; only a walker that stood beside while the
  // user spoke follows its host to a new place)
  it("with no user speaking, a host going between two files on two stations walks its walker nowhere new", () => {
    const flicker: HostAt = (t) => (t >= T + 6 && t % 2 === 0 ? edit("ledger", "far.ts", t - 0.5) : edit("shop", "cart.ts", t >= T + 6 ? t - 0.5 : T - 5));
    // (a working host's calls end the meeting at its minimum, and the walk home that follows is the old rule's: only the
    // frames still in the meeting, the host somewhere new, are this rule's to judge)
    const worlds = replay(flicker, null), met = agent(worlds.get(T + 5)!, "worker-a");
    const inMeeting = [...worlds.entries()].filter(([t, w]) => t >= T + 6 && agent(w, "worker-a").action?.kind === "meeting");
    expect(inMeeting.map(([t]) => t - T), "the meeting is still on when the host first moves").toContain(6);
    for (const [t, w] of inMeeting) expect(agent(w, "worker-a").arrive, String(t - T)).toBe(met.arrive);
  });
  it("a host that only changed its pose at the same station while the user spoke is no move: no second walk", () => {
    const pose: HostAt = (t) => (t >= T + 8 ? read("shop", "cart.ts", T + 7.5) : edit("shop", "cart.ts", T - 5));
    const worlds = replay(pose);
    expect(agent(worlds.get(T + 12)!, "worker-a").arrive).toBe(agent(worlds.get(T + 9)!, "worker-a").arrive);
  });
});
