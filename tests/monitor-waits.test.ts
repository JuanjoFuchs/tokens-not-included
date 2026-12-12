// A MONITOR ONLY WAITS, ON THE CONTRACT TOO (the file reader's rule: tests/reader.test.ts): Claude Code's Monitor tool starts
// a watcher whose lines come back as notices. It has no background flag, but it is a background wait: the call is no work, no
// job, and not the call an agent is at, as a background watch isn't. One row in channels.json says it waits; the adapter marks
// it background. A reader that checks each job's process for CPU must never read one as a hung job.
import { describe, expect, it } from "vitest";
import { apply, build, newMemory, type ContractEvent } from "../src/server/builder";
import { adaptLine, DEFAULT_CHANNELS, newLogState } from "../src/server/claude-code";
import { Fold } from "../src/server/fold";

const T = Date.parse("2020-02-01T17:00:00Z") / 1000;
const monitor = { id: "toolu_mon", tool: "Monitor", input: { command: "tail -f build.log | grep --line-buffered ERROR", description: "errors", timeout_ms: 1800000 }, t: T };
const read = { id: "toolu_r", tool: "Read", input: { file_path: "D:/x/a.ts" }, t: T - 30 };

/** vega's calls through the real adapter: its drafts, and the builder's word for it at `now`. */
function vega(calls: { id: string; tool: string; input: object; t: number }[], now: number) {
  const st = Object.assign(newLogState("s-vega"), { started: true, name: "vega" });
  const mem = newMemory();
  let seq = 0;
  apply(mem, { seq: ++seq, t: T - 60, agent: "s-vega", name: "vega", parent: null, kind: "state", state: "idle" } as ContractEvent);
  const drafts = calls.flatMap((c) => adaptLine(st, JSON.stringify({ type: "assistant", timestamp: new Date(c.t * 1000).toISOString(), cwd: "D:/x",
    message: { content: [{ type: "tool_use", id: c.id, name: c.tool, input: c.input }] } })));
  for (const e of drafts) apply(mem, { ...e, seq: ++seq } as ContractEvent);
  // (working, as the fold says while its Read is recent: the builder names what it is at only then)
  apply(mem, { seq: ++seq, t: T, agent: "s-vega", name: "vega", parent: null, kind: "state", state: "working" } as ContractEvent);
  return { drafts, agent: build(mem, { now, bridge: null }).agents.find((a) => a.lane === "vega")! };
}

describe("a Monitor call on the contract", () => {
  it("is a background call that waits: one row in the channels table", () => {
    expect(DEFAULT_CHANNELS.rows).toContainEqual({ tool: "Monitor", waits: "other" });
    expect(vega([monitor], T + 5).drafts.find((e) => e.kind === "call")).toMatchObject({ tool: "Monitor", bg: true, waits: "other" });
  });
  it("the control: the same command run by Bash in the foreground is no wait", () => {
    const bash = { id: "toolu_b", tool: "Bash", input: { command: "npm run build" }, t: T };
    expect(vega([bash], T + 5).drafts.find((e) => e.kind === "call")).not.toHaveProperty("waits");
  });
  it("is not the call the agent is at, and not among its recent work", () => {
    const { agent } = vega([read, monitor], T + 5);
    expect(agent.doing?.tool).toBe("Read");
    expect(agent.recent.map((d) => d.tool)).toEqual(["Read"]);
  });
  it("leaves the fold's state alone: idle past the recent-work window, while the monitor still runs", () => {
    const st = Object.assign(newLogState("s-vega"), { started: true, name: "vega" });
    const fold = new Fold();
    for (const d of adaptLine(st, JSON.stringify({ type: "assistant", timestamp: new Date(T * 1000).toISOString(), cwd: "D:/x",
      message: { content: [{ type: "tool_use", id: monitor.id, name: "Monitor", input: monitor.input }] } }))) fold.apply(d);
    fold.advance(T + 120);
    expect(fold.entity("s-vega")?.state).toBe("idle");
  });
});
