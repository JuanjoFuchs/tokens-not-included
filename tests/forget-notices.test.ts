// A NOTICE THAT COMES AGAIN AFTER A LOG WENT IDLE READS AS IT DID BEFORE THE IDLE FORGET (claude-code.ts forgetIdle): a
// sub-agent's or a background job's end, queued and then handed over, or delivered twice, hours after the log went
// quiet. Each case runs with only the open calls forgotten and with forgetIdle, and expects the same ends later.
// Made-up task and call ids.
import { describe, expect, it } from "vitest";
import type { Draft } from "../src/server/contract";
import { adaptLine, forgetIdle, newLogState, type LogState } from "../src/server/claude-code";

const T = 1793740000;
const iso = (t: number) => new Date(t * 1000).toISOString();
const AG = "a0000000000000001", L = "toolu_launch1", J = "toolu_job1";
const launch = (t: number) => JSON.stringify({ type: "assistant", timestamp: iso(t), cwd: "D:/w/shop",
  message: { content: [{ type: "tool_use", id: L, name: "Agent", input: { description: "d", prompt: "p", run_in_background: true } }] } });
const launched = (t: number) => JSON.stringify({ type: "user", timestamp: iso(t), cwd: "D:/w/shop",
  message: { content: [{ type: "tool_result", tool_use_id: L, content: `Async agent launched successfully. agentId: ${AG}` }] }, toolUseResult: { isAsync: true, status: "async_launched", agentId: AG } });
const bg = (t: number) => JSON.stringify({ type: "assistant", timestamp: iso(t), cwd: "D:/w/shop",
  message: { content: [{ type: "tool_use", id: J, name: "Bash", input: { command: "npm test", run_in_background: true } }] } });
const bgStarted = (t: number) => JSON.stringify({ type: "user", timestamp: iso(t), cwd: "D:/w/shop",
  message: { content: [{ type: "tool_result", tool_use_id: J, content: "Command running in background with ID: bjob1." }] }, toolUseResult: { backgroundTaskId: "bjob1" } });
/** A task's end notice: queued (the session's queue record) or handed over (as a user turn). */
const note = (t: number, task: string, call: string, kind: "queue" | "user") => {
  const content = `<task-notification>\n<task-id>${task}</task-id>\n<tool-use-id>${call}</tool-use-id>\n<status>completed</status>\n<summary>x</summary>\n</task-notification>`;
  return JSON.stringify(kind === "queue" ? { type: "queue-operation", operation: "enqueue", timestamp: iso(t), content }
    : { type: "user", timestamp: iso(t), message: { content } });
};

/** The ends read after the forget, the log having read `first` before it. */
function later(forget: (st: LogState) => void, first: string[], then: string[]): string[] {
  const st = Object.assign(newLogState("s1"), { started: true });
  for (const l of first) adaptLine(st, l);
  forget(st);
  return then.flatMap((l) => adaptLine(st, l)).filter((d: Draft) => d.kind === "result").map((d: Draft) => `${d.call}:${d.job ?? ""}:${d.outcome ?? ""}`);
}
/** Only the open calls forgotten: the prune before forgetIdle. */
const callsOnly = (st: LogState) => { st.calls = {}; st.jobs = {}; st.agents = {}; };
const late = T + 7 * 3600;

const CASES: Record<string, [string[], string[]]> = {
  "a sub-agent's queued notice, then the same queued again": [[launch(T), launched(T + 1), note(T + 100, AG, L, "queue")], [note(late, AG, L, "queue")]],
  "a sub-agent's queued notice, then its hand-over": [[launch(T), launched(T + 1), note(T + 100, AG, L, "queue")], [note(late, AG, L, "user")]],
  "a background job's queued notice, then the same queued again": [[bg(T), bgStarted(T + 1), note(T + 100, "bjob1", J, "queue")], [note(late, "bjob1", J, "queue")]],
  "a background job's queued notice, then its hand-over": [[bg(T), bgStarted(T + 1), note(T + 100, "bjob1", J, "queue")], [note(late, "bjob1", J, "user")]],
  "a background job's hand-over, then the same hand-over again": [[bg(T), bgStarted(T + 1), note(T + 100, "bjob1", J, "user")], [note(late, "bjob1", J, "user")]],
};

describe("a notice that comes again hours after its log went idle", () => {
  for (const [name, [first, then]] of Object.entries(CASES)) it(name, () => {
    expect(later(forgetIdle, first, then)).toEqual(later(callsOnly, first, then));
  });
});
