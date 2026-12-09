// A CHAIN VISITS EVERY COMMAND'S STATION (JJ, the other half of the pipe ask: "Unless the commands are not
// ... piping the outputs but instead chaining them. And in that case I would need to see both or all of them. Right, and the
// agent would split the time · In each station"; ruled on top of pipe-first so tails and chains are one
// rule). A call's commands are its `runs` but a pipe's later stages (`tails`), in order: the document gives them all
// (`doing.chain`), and the world plays one action at each station in turn, each its minimum, the last holding while it runs.
import { describe, expect, it } from "vitest";
import type { AgentRecord, AgentState, Doing } from "../src/server/agents";
import { apply, build, newMemory, type ContractEvent } from "../src/server/builder";
import { newWorldMemory, step } from "../src/server/world";

const T = 1795000000;
const call = (seq: number, t: number, runs: [string, string | null][], extra: object = {}): ContractEvent =>
  ({ seq, t, agent: "s1", name: "vega", parent: null, kind: "call", tool: "Bash", op: "run", path: null, cmd: runs[0]?.[0] ?? null, sub: runs[0]?.[1] ?? null, runs, call: `c${seq}`, bg: false, ...extra });

describe("the document gives a call's every command, a pipe's tails out", () => {
  const doingOf = (e: ContractEvent) => {
    const mem = newMemory();
    apply(mem, { seq: 1, t: T - 1, agent: "s1", name: "vega", parent: null, kind: "state", state: "working" });
    apply(mem, e);
    return build(mem, { now: T + 1, bridge: null }).agents.find((a) => a.lane === "vega")!.doing!;
  };
  it("a chain: each command, in order", () => {
    expect(doingOf(call(2, T, [["git", "status"], ["npm", "test"]])).chain).toEqual([{ command: "git", sub: "status" }, { command: "npm", sub: "test" }]);
  });
  it("a pipe: one command, no chain", () => {
    expect(doingOf(call(2, T, [["git", "log"], ["select", null]], { tails: [1] }))).toMatchObject({ command: "git", sub: "log" });
    expect(doingOf(call(2, T, [["git", "log"], ["select", null]], { tails: [1] })).chain).toBeUndefined();
  });
  // A chain member that only looks places nothing, the look rule a pipe's first stage has (one rule): the
  // fixtures' `node x; Test-Path y` walked the agent to a test-path station
  it("a command that only looks is no stop on the walk", () => {
    expect(doingOf(call(2, T, [["node", null], ["test-path", null]])).chain).toBeUndefined();
    expect(doingOf(call(2, T, [["test-path", null], ["get-item", null], ["npm", "test"], ["resolve-path", null]]))).toMatchObject({ command: "npm", sub: "test" });
  });
  it("a chain of pipes: each pipe's first command", () => {
    expect(doingOf(call(2, T, [["git", "status"], ["sort", null], ["npm", "test"], ["tee-object", null]], { tails: [1, 3] })).chain)
      .toEqual([{ command: "git", sub: "status" }, { command: "npm", sub: "test" }]);
  });
});

describe("the world visits each station of a chain in turn", () => {
  const d: Doing = { tool: "Bash", target: null, repo: null, note: null, command: "git", sub: "status", op: null, t: T, open: true,
    chain: [{ command: "git", sub: "status" }, { command: "npm", sub: "test" }] };
  const agent = (t: number): AgentRecord => ({ lane: "vega", up: true, lead: null, leads: false, activity: "working", since: T, doing: d, recent: [d], voice: null, briefing: null, jobs: [] });
  it("git's station, then npm's, the last held while the call runs", () => {
    const mem = newWorldMemory(), seen: string[] = [];
    for (let t = T; t <= T + 12; t++) {
      const a = step(mem, { t, agents: [agent(t)] } as AgentState).agents.find((x) => x.lane === "vega")!;
      const st = typeof a.at === "object" && "station" in a.at ? a.at.station.split("|").pop()! : String(a.at);
      if (seen.at(-1) !== st) seen.push(st);
    }
    expect(seen).toEqual(["git", "npm"]);
  });
  // Found (3): a command a chain comes back to had its first stage's key, so it was one call, counted once
  it("a command the chain comes back to is counted again", () => {
    const back: Doing = { ...d, chain: [{ command: "git", sub: "status" }, { command: "npm", sub: "test" }, { command: "git", sub: "status" }] };
    const mem = newWorldMemory();
    step(mem, { t: T, agents: [{ ...agent(T), doing: back, recent: [back] }] } as AgentState);
    expect(mem.counts.cmds.get("git")?.get("status")?.n).toBe(2);
    expect(mem.counts.cmds.get("npm")?.get("test")?.n).toBe(1);
  });
});
