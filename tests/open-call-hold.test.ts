// A CALL WHOSE RESULT CAME BETWEEN TWO DOCUMENTS IS OVER (live: an agent held at `$ commands|m|npx` for
// ten minutes while it edited a repo's files and then idled; the contract source, beside it, had it at the right file).
// The queue learns a call has closed only from a document that still lists it. `recent` keeps an agent's last 60 s of calls,
// at most 12, so with documents ~40 s apart (no page open, a check sampling /world) and a burst of calls, the call left
// `recent` before any document saw its result: its queue entry stayed open, nothing was queued behind it (every later call
// was seen late), and an open call with nothing behind it plays on, over anything newer, idle included.
import { describe, expect, it } from "vitest";
import type { AgentRecord } from "../src/server/agents";
import { transform, type World } from "../src/server/world";

const T = 1584774000;
const rec = (r: Partial<AgentRecord>): AgentRecord => ({ lane: "worker-a", up: true, lead: null, leads: false, activity: "working", since: T - 20, doing: null, recent: [], voice: null, briefing: null, jobs: [], ...r });
const run = (...steps: [number, Partial<AgentRecord>][]): World[] => transform(steps.map(([t, r]) => ({ t, agents: [rec(r)] })));
const npx = (open: boolean) => ({ tool: "Bash", target: null, repo: null, note: null, command: "npx", sub: null, op: null, t: T - 0.5, open });
const edit = (t: number) => ({ tool: "Edit", target: "D:/work/shop/src/a.ts", repo: "shop", note: null, command: null, sub: null, op: "write" as const, t });
const station = (w: World) => { const at = w.agents[0].at; return at && typeof at === "object" && "station" in at ? at.station : null; };

describe("a call whose result came while no document listed it is over", () => {
  // seen open at its start, then gone from `recent` (pushed out by newer calls) before a document saw its result
  const worlds = run(
    [T, { doing: npx(true), recent: [npx(true)] }],
    [T + 1, { doing: npx(true), recent: [npx(true)] }],
    [T + 41, { doing: edit(T + 30), recent: [edit(T + 30)] }],
    [T + 200, { activity: "idle", since: T + 45, doing: edit(T + 30), recent: [] }],
  );
  it("draws the call while it runs", () => {
    expect(station(worlds[1])).toBe("$ commands|m|npx");
  });
  it("then where it really is: at the file it edited after", () => {
    expect(station(worlds[2])).toBe("shop|o|src/a.ts");
  });
  it("and idle long past the grace, never back at the call's station", () => {
    expect(station(worlds[3])).not.toBe("$ commands|m|npx");
  });
  // the control: the same, but a document still lists the call with its result, as when documents come a second apart
  it("as it already is when a document lists the call closed", () => {
    const listed = run(
      [T, { doing: npx(true), recent: [npx(true)] }],
      [T + 1, { doing: npx(true), recent: [npx(true)] }],
      [T + 41, { doing: edit(T + 30), recent: [edit(T + 30), npx(false)] }],
    );
    expect(station(listed[2])).toBe("shop|o|src/a.ts");
  });
  // a document without `recent` (before stage 4, as the fixtures are) gives `doing` alone: an older call open beside it is
  // still open, so a call it doesn't name plays on as before
  // (CHANGED ASSERT, the late-call change: the edit started 29 s after the world's last look, so though first
  // seen 11 s late it is news and queues behind the open npx, callIsNews; with one waiting, npx is capped at 12 s, FR3, not
  // closed, so she is at the edit. Before the change every late call was a place only, npx played on, and this read npx)
  it("a document without recent closes nothing, but a call started after the last look queues and caps the open one (FR3)", () => {
    const bare = run(
      [T, { doing: npx(true), recent: [npx(true)] }],
      [T + 1, { doing: npx(true), recent: [npx(true)] }],
      [T + 41, { doing: { ...edit(T + 30), open: true }, recent: undefined as unknown as [] }],
    );
    expect(station(bare[2])).toBe("shop|o|src/a.ts");
  });
  it("the late call waits its turn: the open npx plays to its 12 s cap with it waiting, then the edit (FR3)", () => {
    // (the edit started at T+3, after the look at T+1, first seen at T+8, 5 s late: news, queued behind npx)
    const at = (t: number) => [t, { doing: { ...edit(T + 3), open: true }, recent: undefined as unknown as [] }] as [number, Partial<AgentRecord>];
    const w = run([T, { doing: npx(true), recent: [npx(true)] }], [T + 1, { doing: npx(true), recent: [npx(true)] }], at(T + 8), at(T + 11), at(T + 14));
    expect(w.map(station)).toEqual(["$ commands|m|npx", "$ commands|m|npx", "$ commands|m|npx", "$ commands|m|npx", "shop|o|src/a.ts"]);
  });
  // (the case the old assert covered, kept: a newer call that isn't news, started before the last look, queues nothing, so
  // a document without recent leaves the open npx playing: closed by nothing it doesn't name)
  it("but a document without recent closes nothing it doesn't name", () => {
    const bare = run(
      [T, { doing: npx(true), recent: [npx(true)] }],
      [T + 10, { doing: npx(true), recent: [npx(true)] }],
      [T + 41, { doing: { ...edit(T + 0.2), open: true }, recent: undefined as unknown as [] }],
    );
    expect(station(bare[2])).toBe("$ commands|m|npx");
  });
});
