// AN ASYNC LAUNCH'S JOB ENDS AT ITS LAUNCHER'S QUEUE RECORD (AC11 chunk 5): a lane's sub-agent finished;
// its log has its notice enqueued then removed, never handed over, and the contract kept its Agent job for
// the rest of the chunk while the file ended it. A background job already ends at its queue record; a launch this log
// made now does too. The hand-over, if one comes, is no second end; a foreground launch is no job and is untouched.
import { describe, expect, it } from "vitest";
import { adaptLine, newLogState } from "../src/server/claude-code";

const T = 1793740000, A = "a5ca1ab1e0000004d", iso = (t: number) => new Date(t * 1000).toISOString();
const line = (o: object) => JSON.stringify(o);
const note = `<task-notification>\n<task-id>${A}</task-id>\n<tool-use-id>toolu_launch</tool-use-id>\n<status>completed</status>\n<summary>x</summary>\n</task-notification>`;
const launch = (bg: boolean) => [
  line({ type: "assistant", timestamp: iso(T), message: { content: [{ type: "tool_use", id: "toolu_launch", name: "Agent", input: { description: "d", prompt: "p", ...(bg ? { run_in_background: true } : {}) } }] } }),
  ...(bg ? [line({ type: "user", timestamp: iso(T + 1), message: { content: [{ type: "tool_result", tool_use_id: "toolu_launch", content: `Async agent launched successfully.\nagentId: ${A}` }] } })] : []),
];
const enqueue = line({ type: "queue-operation", operation: "enqueue", timestamp: iso(T + 50), sessionId: "s1", content: note });
const remove = line({ type: "queue-operation", operation: "remove", timestamp: iso(T + 56), sessionId: "s1", content: note });
const handed = line({ type: "user", timestamp: iso(T + 60), message: { content: note } });

const ends = (lines: string[]) => {
  const st = newLogState("s1");
  return lines.flatMap((l) => adaptLine(st, l)).filter((e) => e.kind === "result" && e.call === "toolu_launch" && e.job === "ended").map((e) => e.t);
};

describe("an async launch's job ends at its launcher's queue record", () => {
  it("enqueued and removed, never handed over: ended at the queue record", () => {
    expect(ends([...launch(true), enqueue, remove])).toEqual([T + 50]);
  });
  it("enqueued, then handed over: one end, at the queue record", () => {
    expect(ends([...launch(true), enqueue, handed])).toEqual([T + 50]);
  });
  it("its launch read before the window (a start's re-read): ended at the queue record, by the notice's call", () => {
    expect(ends([enqueue, handed])).toEqual([T + 50]);
  });
  it("a failed notice ends it at the queue record too", () => {
    expect(ends([...launch(true), enqueue.replace("completed", "failed"), remove.replace("completed", "failed")])).toEqual([T + 50]);
  });
  it("a killed notice (a stop's, its record after it): no end at the queue record", () => {
    expect(ends([...launch(true), enqueue.replace("completed", "killed")])).toEqual([]);
  });
  it("handed over with no queue record before it: ended at the hand-over, as before", () => {
    expect(ends([...launch(true), handed])).toEqual([T + 60]);
  });
});
