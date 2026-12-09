// A SUB-AGENT'S BACKGROUND JOB OUTLIVES ITS END (FR3; AC11 chunk 1): a lead's sub-agent started
// a check in the background, its parent was told it had completed 3 s later, and the job ran on to its own notice in the
// sub-agent's log about seven and a half minutes after that. The file listed the job; the contract dropped it at the sub-agent's end.
// The gatherer already says it (gatherer.ts: "a background job runs on past its sub-agent's end, its own record ends it");
// the builder cleared every job at any agent_end. A main session's harness exiting still ends its jobs, each by its result.
import { describe, expect, it } from "vitest";
import { apply, build, newMemory, type ContractEvent } from "../src/server/builder";

const T = 1793740000;
type E = Omit<ContractEvent, "seq" | "harness" | "schema">;

function lead(events: E[], now: number) {
  const mem = newMemory();
  const base: E[] = [
    { t: T, agent: "s1", name: "vela", parent: null, kind: "agent_start" } as E,
    { t: T, agent: "s1", name: "vela", parent: null, kind: "name" } as E,
    { t: T + 1, agent: "agent-a1", name: null, parent: "s1", kind: "agent_start" } as E,
  ];
  [...base, ...events].sort((a, b) => a.t - b.t)
    .forEach((e, i) => apply(mem, { seq: i + 1, harness: "claude-code", schema: 1, ...e } as ContractEvent));
  return build(mem, { now, bridge: null }).agents.find((a) => a.lane === "vela")!;
}

const job = (agent: string, parent: string | null, t: number): E =>
  ({ t, agent, name: null, parent, kind: "call", call: "toolu_job", tool: "Bash", bg: true, cmd: "check.py", runs: [["check.py", null]] }) as E;
const receipt = (agent: string, parent: string | null, t: number): E =>
  ({ t, agent, name: null, parent, kind: "result", call: "toolu_job", job: "started", chars: 80 }) as E;
const end = (agent: string, parent: string | null, t: number): E => ({ t, agent, name: null, parent, kind: "agent_end" }) as E;

describe("a sub-agent's background job outlives its end", () => {
  it("its sub-agent ended 3 s after the job started: the job still runs", () => {
    const v = lead([job("agent-a1", "s1", T + 10), receipt("agent-a1", "s1", T + 10.5), end("agent-a1", "s1", T + 13)], T + 60);
    expect(v.jobs.map((j) => j.command)).toEqual(["check.py"]);
  });
  it("its own notice ends it", () => {
    const v = lead([job("agent-a1", "s1", T + 10), receipt("agent-a1", "s1", T + 10.5), end("agent-a1", "s1", T + 13),
      { t: T + 40, agent: "agent-a1", name: null, parent: "s1", kind: "result", call: "toolu_job", job: "ended", chars: 10 } as E], T + 60);
    expect(v.jobs).toEqual([]);
  });
  // (jobs are kept per agent, so a notice in the PARENT's log, the sub-agent ended, never cleared it)
  it("its notice in the parent's log ends it, its sub-agent ended", () => {
    const v = lead([job("agent-a1", "s1", T + 10), receipt("agent-a1", "s1", T + 10.5), end("agent-a1", "s1", T + 13),
      { t: T + 40, agent: "s1", name: "vela", parent: null, kind: "result", call: "toolu_job", job: "ended", chars: 10 } as E], T + 60);
    expect(v.jobs).toEqual([]);
  });
  it("a main session's harness exiting ends its own job", () => {
    const v = lead([job("s1", null, T + 10), receipt("s1", null, T + 10.5), end("s1", null, T + 13)], T + 60);
    expect(v.jobs).toEqual([]);
  });
});
