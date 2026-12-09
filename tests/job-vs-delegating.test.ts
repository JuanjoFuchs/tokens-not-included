// SUB-AGENTS AT WORK OUTRANK A RUNNING JOB OF ITS OWN (AC11 chunk 5: a lane "working" in the contract, "delegating" in
// the file, while its background judge gate ran and its sub-agents worked). The ruling: "sub-agents at work outrank a
// running job of its own, so the agent reads 'delegating'. A background job is waiting by nature, while sub-agents writing is
// the live work." The contract holds the job's call open (stage 4's hold), which made it the agent's current call; a
// background call past its first AT_MAX_S is no longer current for this, as in the file's reader.
import { describe, expect, it } from "vitest";
import { adaptLine, newLogState } from "../src/server/claude-code";
import { apply, build, newMemory, type ContractEvent } from "../src/server/builder";
import { Fold } from "../src/server/fold";

const T = 1793740000, iso = (t: number) => new Date(t * 1000).toISOString();
const line = (o: object) => JSON.stringify(o);
const bgCall = (t: number) => line({ type: "assistant", timestamp: iso(t), message: { content: [{ type: "tool_use", id: "toolu_bg", name: "Bash",
  input: { command: "python scripts/judge_gate.py", run_in_background: true } }] } });
const receipt = (t: number) => line({ type: "user", timestamp: iso(t), message: { content: [{ type: "tool_result", tool_use_id: "toolu_bg",
  content: "Command running in background with ID: bjob1. Output is being written to: C:/x/bjob1.output" }] },
  toolUseResult: { stdout: "", stderr: "", interrupted: false, backgroundTaskId: "bjob1" } });
const agentCall = (t: number) => line({ type: "assistant", timestamp: iso(t), message: { content: [{ type: "tool_use", id: "toolu_ag", name: "Agent",
  input: { description: "x", prompt: "y", run_in_background: true } }] } });
const subWrite = (t: number, id: string) => line({ type: "assistant", timestamp: iso(t), isSidechain: true, message: { content: [{ type: "tool_use", id,
  name: "Edit", input: { file_path: "D:/repo/a.ts", old_string: "a", new_string: "b" } }] } });

function lead(now: number, withSubs: boolean) {
  const st = newLogState("s1"), sub = newLogState("agent-a1", { parent: "s1" }), mem = newMemory();
  const evs = [
    ...adaptLine(st, line({ type: "agent-name", agentName: "vega" })),
    ...adaptLine(st, agentCall(T)),
    ...adaptLine(st, bgCall(T + 10)), ...adaptLine(st, receipt(T + 11)),
    ...(withSubs ? [T + 100, T + 150, now - 5].flatMap((t, i) => adaptLine(sub, subWrite(t, `toolu_s${i}`))) : []),
  ];
  // the gatherer's pipeline: the log's events through the fold, which states each entity, then all of it to the builder
  const fold = new Fold(1e12), stream = [];
  for (const e of [...evs].sort((x, y) => x.t - y.t)) { stream.push(...fold.advance(e.t), e); fold.apply(e); }
  stream.push(...fold.advance(now));
  stream.forEach((e, i) => apply(mem, { seq: i + 1, harness: "claude-code", schema: 1, ...e } as ContractEvent));
  return build(mem, { now, bridge: null }).agents.find((a) => a.lane === "vega")!;
}

describe("sub-agents at work outrank a running job of its own", () => {
  it("its job running and its sub-agents writing: delegating", () => {
    expect(lead(T + 200, true).activity).toBe("delegating");
  });
  it("its job running, no sub-agent at work: working (the job alone keeps it at work)", () => {
    expect(lead(T + 200, false).activity).toBe("working");
  });
});
