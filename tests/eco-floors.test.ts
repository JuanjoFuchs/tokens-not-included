// PYTHON AND NODE ARE FLOORS OF THEIR OWN (JJ: "I like three. That was my idea. We should do three."): a run of their
// canonical tools stands on the Python or Node floor, the tool it started its station, never folded onto `$ commands`; a
// script in a repository stays on that repository's floor; anything else as before. Both readers carry the tool, and
// `runs` (the totals) don't move.
import { describe, expect, it } from "vitest";
import { gather, type AgentRecord, type Doing } from "../src/server/agents";
import { doingOf } from "../src/server/builder";
import { adaptLine, newLogState } from "../src/server/claude-code";
import { newSession, parseCommand, readLine } from "../src/server/reader";
import { normalizeStages } from "../src/server/shell";
import { stagesOf, touchOf, transform, type World } from "../src/server/world";

const T = 1793740000;
const doing = (d: Partial<Doing>): Doing => ({ tool: "Bash", target: null, repo: null, note: null, command: null, sub: null, op: null, t: T, ...d });
const rec = (r: Partial<AgentRecord>): AgentRecord => ({ lane: "worker-a", up: true, lead: null, leads: false, activity: "working", since: T - 20, doing: null, recent: [], voice: null, briefing: null, jobs: [], ...r });
const worldOf = (d: Doing): World => transform([{ t: T, agents: [rec({ doing: d })] }]).at(-1)!;

describe("where a Python or Node tool stands", () => {
  it("npx vitest: the Node floor, a vitest station", () => {
    expect(touchOf(doing({ command: "npx", eco: { eco: "node", tool: "vitest" } }))?.at).toMatchObject({ floor: "$ node", machine: "vitest", op: "run" });
  });
  it("uv run pytest: the Python floor, a pytest station", () => {
    expect(touchOf(doing({ command: "uv", sub: "run", eco: { eco: "python", tool: "pytest" } }))?.at).toMatchObject({ floor: "$ python", machine: "pytest" });
  });
  it("a script in a repository stays on its repository's floor, at its file", () => {
    const d = doing({ command: "plant.py", target: "D:/work/shop/scripts/plant.py", repo: "shop", rel: "scripts/plant.py", eco: { eco: "python", tool: "plant.py" } });
    expect(touchOf(d)?.at).toMatchObject({ floor: "shop", object: "scripts/plant.py" });
  });
  // (the call's own `eco` is its first stage's: a later stage of another program never takes it)
  it("each stage of a chain takes its own tool, or none: python x.py; git status puts the git stage where git goes", () => {
    const d = doing({ command: "x.py", eco: { eco: "python", tool: "x.py" }, chain: [{ command: "x.py", sub: null, eco: { eco: "python", tool: "x.py" } }, { command: "git", sub: "status" }] });
    expect(stagesOf(d).map((s) => touchOf(s)?.at.floor)).toEqual(["$ python", "$ git"]);
  });
  it("a command with no Python or Node tool: where it was", () => {
    expect(touchOf(doing({ command: "git", sub: "status" }))?.at).toMatchObject({ floor: "$ git", machine: "status" });
  });
  it("one tool alone is still its ecosystem's own floor, named Python, never a station on $ commands", () => {
    const w = worldOf(doing({ command: "python", sub: "-c (inline)", eco: { eco: "python", tool: "inline" } }));
    expect(w.floors.map((f) => [f.key, f.label])).toContainEqual(["$ python", "Python"]);
    expect(w.floors.find((f) => f.key === "$ commands")).toBeUndefined();
    expect(w.agents[0].at).toMatchObject({ floor: "$ python", station: "$ python|m|inline" });
  });
});

describe("both readers carry the tool", () => {
  it("the contract: each run's tool by runs' index, runs unchanged", () => {
    // (a stage that only looks, `cat`, is no run and has no tool: the two lists stay index for index)
    const s = normalizeStages("git status && cat x | npx vitest run tests/a.test.ts | jq .");
    expect(s.runs).toEqual([["git", "status"], ["npx", null], ["jq", null]]);
    expect(s.ecos).toEqual([null, { eco: "node", tool: "vitest" }, null]);
  });
  it("the builder: the doing's tool is its chosen run's, each chain stage its own", () => {
    const d = doingOf({ tool: "Bash", op: null, path: null, runs: [["git", "status"], ["npx", null]], ecos: [null, { eco: "node", tool: "vitest" }], t: T }, () => ({ repo: null, note: null }));
    expect(d.eco).toBeUndefined();
    expect(d.chain?.map((c) => c.eco ?? null)).toEqual([null, { eco: "node", tool: "vitest" }]);
  });
  it("the file side: the same tool for the same line", () => {
    for (const [line, eco] of [["npx vitest run", { eco: "node", tool: "vitest" }], ["npx tsc --noEmit", { eco: "node", tool: "tsc" }], ["python -c \"import json\"", { eco: "python", tool: "inline" }], ["uv run pytest -q", { eco: "python", tool: "pytest" }]] as const) {
      expect(parseCommand(line)?.eco, line).toEqual(eco);
      expect(normalizeStages(line).ecos[0], line).toEqual(eco);
    }
  });
});

// (each reader's own last step, from a log line to what it hands on: the gatherer's call event, and the file side's doing)
describe("the tool reaches what each reader hands on", () => {
  const use = (id: string, command: string) => JSON.stringify({ type: "assistant", timestamp: new Date((T - 1) * 1000).toISOString(), cwd: "D:/x",
    message: { content: [{ type: "tool_use", id, name: "Bash", input: { command } }] } });
  it("the gatherer's call carries each run's tool; a call with none carries no ecos (additive: absent, not empty)", () => {
    const st = Object.assign(newLogState("s"), { started: true });
    const [tool, plain] = [use("toolu_1", "npx vitest run"), use("toolu_2", "git status")].flatMap((l) => adaptLine(st, l)).filter((e) => e.kind === "call");
    expect(tool.ecos).toEqual([{ eco: "node", tool: "vitest" }]);
    expect("ecos" in plain).toBe(false);
  });
  it("the file side's doing carries the tool its command started; a command with none carries no eco", () => {
    const doingFor = (command: string) => {
      const s = newSession("/logs/worker-a.jsonl");
      readLine(s, JSON.stringify({ type: "agent-name", agentName: "worker-a" }), T);
      readLine(s, use("toolu_3", command), T);
      return gather({ now: T, sessions: [s], herdr: { "worker-a": "working" }, bridge: null, files: () => ({ repo: null, note: null }) })
        .agents.find((a) => a.lane === "worker-a")!.doing!;
    };
    expect(doingFor("uv run pytest -q")).toMatchObject({ command: "uv", eco: { eco: "python", tool: "pytest" } });
    expect("eco" in doingFor("git status")).toBe(false);
  });
});
