// RULES OF THE WORLD, ONE CASE EACH, on made-up agent-state documents written for that rule alone: take the rule out and its
// case fails.
import { describe, expect, it } from "vitest";
import type { AgentRecord, AgentState } from "../src/server/agents";
import type { Voice } from "../src/server/reader";
import { newWorldMemory, step, withVoice, type World } from "../src/server/world";

const T = 1584781200;
const rec = (r: Partial<AgentRecord>): AgentRecord => ({ lane: "worker-a", up: true, lead: null, leads: false, activity: "working", since: T - 20, doing: null, recent: [], voice: null, briefing: null, jobs: [], ...r });
const edit = (repo: string, file: string, t: number) => ({ tool: "Edit", target: `D:/work/${repo}/src/${file}`, repo, note: null, command: null, sub: null, op: "write" as const, t });
const agent = (w: World, lane: string) => w.agents.find((a) => a.lane === lane)!;

describe("a walker sets off once its host is there", () => {
  // worker-b moves to another repository's floor at T+1, and worker-a briefs it then: worker-a walks to where worker-b is
  // going, so it can't be there before worker-b is, plus its own walk
  it("the briefer's arrival is after its host's arrival at its new place", () => {
    const mem = newWorldMemory();
    const at = (t: number, moved: boolean): AgentState => ({ t, agents: [
      rec({ doing: edit("shop", "api.ts", T - 5), briefing: moved ? { with: "worker-b", dir: "to", t: T + 1 } : null }),
      rec({ lane: "worker-b", doing: moved ? edit("ledger", "far.ts", T + 1) : edit("shop", "cart.ts", T - 5) })] });
    step(mem, at(T, false));
    const w = step(mem, at(T + 1, true));
    const a = agent(w, "worker-a"), b = agent(w, "worker-b");
    expect(a.action).toMatchObject({ kind: "meeting", with: "worker-b", side: 0 });
    expect(b.arrive).toBeGreaterThan(T + 1);
    expect(a.arrive).toBeGreaterThan(b.arrive + 0.5);
  });
});

describe("a lead hurried by its own clip holds its radio on the way (X1, X2)", () => {
  // worker-a, a lead, leaves the board for Command Bridge's watch at T+1 (a lead watching stands there holding its radio,
  // not at work: its watch seen late, so no call of its own is queued ahead of a clip); its clip comes up on the way.
  // Hurried, it is still walking, and a lead on the way shows its radio held, never empty-handed, until it is there to talk
  const board = { tool: "Edit", target: "D:/work/board/board.html", repo: "board", note: null, command: null, sub: null, op: "write" as const, t: T - 10, open: false };
  const watch = { tool: "PowerShell", target: null, repo: null, note: null, command: "command-bridge", sub: "watch", op: null, t: T - 1.5, open: true };
  const d = (t: number, recent: object[], voice: AgentRecord["voice"] = null): AgentState =>
    ({ t, agents: [rec({ leads: true, since: T - 100, recent: recent as AgentRecord["recent"], voice })] });
  const walking = () => {
    const mem = newWorldMemory();
    step(mem, d(T, [board]));
    const w = step(mem, d(T + 1, [watch, board]));
    // (a station's width on the board's floor and beside it: a sixth of a second, so the clip comes up 0.05 s into it)
    expect(agent(w, "worker-a").arrive).toBeGreaterThan(T + 1.1);
    return { mem, w };
  };
  it("between documents: a clip the live fold brings up on the way: hurried, its radio held (X1)", () => {
    const { mem, w } = walking();
    const V: Voice = { live: null, speakers: ["worker-a"], heSpeaks: false, leads: ["worker-a"] };
    const a = agent(withVoice(w, mem, V, T + 1.05, new Map()), "worker-a");
    expect(a.arrive).toBeGreaterThan(T + 1.05);
    expect([a.action, a.hold]).toEqual([null, true]);
  });
  it("at a document: a clip up while it is still on the way: hurried, its radio held, never empty-handed (X2)", () => {
    const { mem } = walking();
    const a = agent(step(mem, d(T + 1.05, [watch, board], "speaking")), "worker-a");
    expect(a.arrive).toBeGreaterThan(T + 1.05);
    expect([a.action, a.hold]).toEqual([null, true]);
  });
});
