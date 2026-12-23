// RULES OF THE GATHERER, ONE CASE EACH, on made-up records written for that rule alone: take the rule out and its case fails.
import { describe, expect, it } from "vitest";
import { adaptLine, newLogState } from "../src/server/claude-code";
import type { Draft } from "../src/server/contract";
import { Fold } from "../src/server/fold";

const T0 = Date.parse("2020-02-01T22:00:00Z") / 1000;
const at = (s: number) => new Date((T0 + s) * 1000).toISOString();
const CWD = "D:/work/shop";
const use = (s: number, id: string, name: string, input: Record<string, unknown>) =>
  JSON.stringify({ type: "assistant", timestamp: at(s), cwd: CWD, message: { content: [{ type: "tool_use", id, name, input }] } });
const result = (s: number, id: string, content: string) =>
  JSON.stringify({ type: "user", timestamp: at(s), cwd: CWD, message: { content: [{ type: "tool_result", tool_use_id: id, content }] } });
const prompt = (s: number) => JSON.stringify({ type: "user", timestamp: at(s), cwd: CWD, message: { content: "q" } });
/** Every draft a main session's lines make, in order, through the real adapter. */
function drafts(...lines: string[]): Draft[] {
  const st = newLogState("00000000-0000-4000-8000-0000000000e1");
  return lines.flatMap((l) => adaptLine(st, l));
}
const ends = (ds: Draft[], call: string) => ds.filter((d) => d.kind === "result" && d.call === call);

describe("a background job's receipt starts the job a stop ends", () => {
  it("a TaskStop of the job its receipt named ends that job's call, interrupted, at the stop", () => {
    const ds = drafts(prompt(0), use(1, "toolu_bg", "Bash", { command: "npm run watch", run_in_background: true }),
      result(2, "toolu_bg", "Command running in background with ID: bjob1. Output is being written to: x"),
      use(30, "toolu_stop", "TaskStop", { task_id: "bjob1" }));
    expect(ends(ds, "toolu_bg").map((d) => [d.job, d.outcome ?? null])).toEqual([["started", null], ["ended", "interrupted"]]);
    expect(ends(ds, "toolu_bg")[1].t).toBe(T0 + 30);
  });
  it("a TaskStop naming another job ends only that one", () => {
    const ds = drafts(prompt(0), use(1, "toolu_bg", "Bash", { command: "npm run watch", run_in_background: true }),
      result(2, "toolu_bg", "Command running in background with ID: bjob1. Output is being written to: x"),
      use(3, "toolu_bg2", "Bash", { command: "npm run serve", run_in_background: true }),
      result(4, "toolu_bg2", "Command running in background with ID: bjob2. Output is being written to: y"),
      use(30, "toolu_stop", "TaskStop", { task_id: "bjob2" }));
    expect(ends(ds, "toolu_bg").map((d) => d.job)).toEqual(["started"]);
    expect(ends(ds, "toolu_bg2").map((d) => [d.job, d.outcome ?? null])).toEqual([["started", null], ["ended", "interrupted"]]);
  });
});

describe("a background job's notice handed over is input to its agent", () => {
  // (its turn answered at +10 and its work 20 s stale, the job's end at +100 is no input; its notice handed over at +105
  // hands the turn back, so the agent is at work again, not idle)
  it("after its turn is answered, the hand-over makes the agent working; the job's end alone does not", () => {
    const A = "00000000-0000-4000-8000-0000000000e2", head = { agent: A, name: "worker-a", parent: null };
    const state = (upTo: number, at: number) => {
      const fold = new Fold(1e12);
      const evs: Draft[] = [
        { ...head, t: T0, kind: "agent_start", type: null, desc: null },
        { ...head, t: T0 + 1, kind: "call", tool: "Bash", op: "run", path: null, cmd: "npm", sub: "run", runs: [["npm", "run"]], chars: 12, call: "toolu_bg", bg: true },
        { ...head, t: T0 + 2, kind: "result", call: "toolu_bg", chars: 40, job: "started" },
        { ...head, t: T0 + 10, kind: "message", from: A, to: ["user"], channel: "reply" },
        { ...head, t: T0 + 100, kind: "result", call: "toolu_bg", chars: null, job: "ended", duration_s: 98, outcome: "ok" },
        { ...head, t: T0 + 105, kind: "result", call: "toolu_bg", chars: 30, job: "handed" },
      ];
      for (const e of evs.filter((e) => e.t <= upTo)) fold.apply(e);
      fold.advance(at);
      return fold.doc(0, at, null).agents.find((a) => a.id === A)!.state;
    };
    expect(state(T0 + 100, T0 + 104)).toBe("idle");
    expect(state(T0 + 105, T0 + 110)).toBe("working");
  });
});

describe("a call its session's exit left open ends once", () => {
  it("the harness's own result for it, written when the session comes back, is no second end", () => {
    const ds = drafts(prompt(0), use(1, "toolu_open", "Bash", { command: "npm test" }), JSON.stringify({ type: "cost-state" }),
      prompt(60), result(61, "toolu_open", "[Tool call interrupted: the session ended before this call's result was recorded]"));
    // (once, abandoned at its last record before the exit, never at the result written at +61)
    expect(ends(ds, "toolu_open").map((d) => [d.outcome, d.t])).toEqual([["abandoned", T0 + 1]]);
  });
  // (the harness's own words are dropped by their text too, and a new prompt forgets the old calls; a result that reads as
  // ordinary output, the first record after the exit, is dropped only because the exit ended its call)
  it("nor is any result its call gets right after the exit, whatever it says", () => {
    const ds = drafts(prompt(0), use(1, "toolu_open", "Bash", { command: "npm test" }), JSON.stringify({ type: "cost-state" }),
      result(61, "toolu_open", "x".repeat(40)));
    expect(ends(ds, "toolu_open").map((d) => [d.outcome, d.t])).toEqual([["abandoned", T0 + 1]]);
  });
  // (the stream needs no rule of its own here, `closed` drops the second end; the state does: the abandoned entry is
  // forgotten once its late result comes, and the result is never kept as one read before its call)
  it("its late result is where the state forgets it: no abandoned entry left, nothing kept waiting for a call", () => {
    const st = newLogState("00000000-0000-4000-8000-0000000000e1");
    for (const l of [prompt(0), use(1, "toolu_open", "Bash", { command: "npm test" }), JSON.stringify({ type: "cost-state" })]) adaptLine(st, l);
    expect(Object.keys(st.abandoned ?? {})).toEqual(["toolu_open"]);
    adaptLine(st, result(61, "toolu_open", "x".repeat(40)));
    expect([Object.keys(st.abandoned ?? {}), Object.keys(st.early ?? {})]).toEqual([[], []]);
  });
});
