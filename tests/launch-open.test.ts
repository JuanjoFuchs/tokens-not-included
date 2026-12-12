// A BACKGROUND LAUNCH IS NOT "LAUNCHING", IN BOTH READERS (spec 005, "After main's gatherer fixes": "A background launch is
// not 'launching' (it was making a lead delegating through its whole job)"; AC11 chunk 2). A lane's async
// Agent call (`run_in_background: "true"`, a worktree made, 2.7 s to its result) read delegating in the file and working in
// the contract while it was open; the file's flip back then dated its since for the rest of its turn. One rule: until its
// sub-agent writes, an open background launch is no sub-agent at work. A foreground launch still is.
import { describe, expect, it } from "vitest";
import { gather } from "../src/server/agents";
import { adaptLine, newLogState } from "../src/server/claude-code";
import { apply, build, newMemory, type ContractEvent } from "../src/server/builder";
import { Fold } from "../src/server/fold";
import { newSession, readLine } from "../src/server/reader";

const T = 1584774000, iso = (t: number) => new Date(t * 1000).toISOString();
const prompt = (t: number) => JSON.stringify({ type: "user", timestamp: iso(t), message: { content: "go" } });
const read = (t: number) => JSON.stringify({ type: "assistant", timestamp: iso(t), message: { content: [{ type: "tool_use", id: "toolu_r", name: "Read", input: { file_path: "D:/repo/a.ts" } }] } });
const readResult = (t: number) => JSON.stringify({ type: "user", timestamp: iso(t), message: { content: [{ type: "tool_result", tool_use_id: "toolu_r", content: "ok" }] } });
const launch = (t: number, bg: boolean) => JSON.stringify({ type: "assistant", timestamp: iso(t), message: { content: [{ type: "tool_use", id: "toolu_ag", name: "Agent",
  input: { description: "x", subagent_type: "general-purpose", isolation: "worktree", prompt: "y", ...(bg ? { run_in_background: "true" } : {}) } }] } });
// vega's log up to the moment: a prompt, a Read and its result, then the launch, its result not yet written
const LINES = (bg: boolean) => [prompt(T), read(T + 1), readResult(T + 2), launch(T + 30, bg)];
const NOW = T + 32;

/** The file's reader: the log through readLine, then `gather` (herdr says working, as it did). */
function fileSays(bg: boolean): string {
  const s = newSession("/logs/vega.jsonl");
  readLine(s, JSON.stringify({ type: "agent-name", agentName: "vega" }), NOW);
  for (const l of LINES(bg)) readLine(s, l, NOW);
  return gather({ now: NOW, sessions: [s], herdr: { vega: "working" }, bridge: null }).agents.find((a) => a.lane === "vega")!.activity;
}
/** The contract's: the same log through the gatherer's adapter and fold, then the builder. */
function contractSays(bg: boolean): string {
  const st = newLogState("s1"), mem = newMemory(), fold = new Fold(1e12), stream = [];
  const evs = [JSON.stringify({ type: "agent-name", agentName: "vega" }), ...LINES(bg)].flatMap((l) => adaptLine(st, l));
  for (const e of [...evs].sort((x, y) => x.t - y.t)) { stream.push(...fold.advance(e.t), e); fold.apply(e); }
  stream.push(...fold.advance(NOW));
  stream.forEach((e, i) => apply(mem, { seq: i + 1, harness: "claude-code", schema: 1, ...e } as ContractEvent));
  return build(mem, { now: NOW, bridge: null }).agents.find((a) => a.lane === "vega")!.activity;
}

describe("a background launch's open call, before its sub-agent writes", () => {
  it("the file reads it working, as the contract does", () => {
    expect(contractSays(true)).toBe("working");
    expect(fileSays(true)).toBe("working");
  });
  it("a foreground launch open is still delegating, both ways", () => {
    expect(contractSays(false)).toBe("delegating");
    expect(fileSays(false)).toBe("delegating");
  });
});
