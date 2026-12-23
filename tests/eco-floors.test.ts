// PYTHON AND NODE ARE FLOORS OF THEIR OWN (JJ: "I like three. That was my idea. We should do three."): a run of their
// canonical tools stands on the Python or Node floor, the tool it started its station, while two or more of its tools are
// showing (with one, it is a station on `$ commands`, as any command is); a script in a repository stays on that
// repository's floor; anything else as before. Both readers carry the tool, and
// `runs` (the totals) don't move.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { gather, type AgentRecord, type Doing } from "../src/server/agents";
import { declaresIn } from "../src/server/declared";
import { doingOf } from "../src/server/builder";
import { adaptLine, newLogState } from "../src/server/claude-code";
import { newSession, parseCommand, readLine } from "../src/server/reader";
import { normalizeStages } from "../src/server/shell";
import { stagesOf, touchOf, transform, type World } from "../src/server/world";
import { powerOf } from "../src/server/power";

const T = 1584774000;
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
  // (JJ: "if we notice that so far the usage of Python subcommands is just one subcommand. Of course it's on a shared
  // floor."): an ecosystem's floor is earned as any command's is, its tools its subcommands
  it("one tool alone is one station on $ commands, never a Python floor of one", () => {
    const w = worldOf(doing({ command: "python", sub: "-c (inline)", eco: { eco: "python", tool: "inline" } }));
    expect(w.floors.map((f) => f.key)).not.toContain("$ python");
    expect(w.agents[0].at).toMatchObject({ floor: "$ commands", station: "$ commands|m|python" });
  });
  it("two tools showing: the Python floor, named Python, each tool its station", () => {
    const inline = doing({ command: "python", sub: "-c (inline)", eco: { eco: "python", tool: "inline" } });
    const pytest = doing({ command: "uv", sub: "run", eco: { eco: "python", tool: "pytest" }, t: T - 2 });
    const w = transform([{ t: T, agents: [rec({ doing: inline, recent: [pytest, inline] })] }]).at(-1)!;
    expect(w.floors.map((f) => [f.key, f.label])).toContainEqual(["$ python", "Python"]);
    expect(w.floors.find((f) => f.key === "$ python")!.stations.map((s) => s.key).sort()).toEqual(["$ python|m|inline", "$ python|m|pytest"]);
    expect(w.agents[0].at).toMatchObject({ floor: "$ python" });
  });
});

// THE THIRD LEVEL (JJ: "two, three levels deep"): a script's own subcommand, the plain word right after it, and only there,
// and only a verb the script declares (script-subs.test.ts holds that a typed word never leaves)
describe("a script's own subcommand", () => {
  const dir = mkdtempSync(join(tmpdir(), "tni-eco-subs-"));
  mkdirSync(join(dir, "tools"));
  writeFileSync(join(dir, "tools", "notes.py"), "import argparse\ns = argparse.ArgumentParser().add_subparsers()\ns.add_parser('search')\ns.add_parser('graph')\n");
  writeFileSync(join(dir, "tools", "x.js"), "switch (process.argv[2]) {\n  case \"build\": break;\n}\n");
  const ok = declaresIn(dir);
  it("is the word right after the script: python tools/notes.py search is notes.py's search, node tools/x.js build is x.js's build", () => {
    expect(normalizeStages("python tools/notes.py search \"floors\"", ok).ecos[0]).toEqual({ eco: "python", tool: "notes.py", sub: "search" });
    expect(normalizeStages("node tools/x.js build --fast", ok).ecos[0]).toEqual({ eco: "node", tool: "x.js", sub: "build" });
  });
  it("is never a path, a flag or a flag's value, nor anything deeper", () => {
    for (const line of ["python scripts/plant.py ../_plants/x.json", "python scripts/cloud_run.py --branch main", "python notes.py", "python notes.py Search", "python -m pytest tests"])
      expect(normalizeStages(line, ok).ecos[0]?.sub, line).toBeUndefined();
    expect(normalizeStages("python tools/notes.py graph hubs", ok).ecos[0]).toEqual({ eco: "python", tool: "notes.py", sub: "graph" });
  });
  it("is never a word the script doesn't declare", () => {
    expect(normalizeStages("python tools/notes.py status", ok).ecos[0]).toEqual({ eco: "python", tool: "notes.py" });
  });
});

describe("a script's subcommands on its ecosystem's floor fold as a command's do", () => {
  const run = (sub: string, t: number) => doing({ command: "notes.py", eco: { eco: "python", tool: "notes.py", sub }, t });
  const floorOf = (calls: Doing[], now = T) => {
    const w = transform([{ t: now, agents: [rec({ doing: calls.at(-1)!, recent: calls })] }]).at(-1)!;
    return { w, stations: w.floors.find((f) => f.key === "$ python")?.stations.map((s) => s.key).sort() ?? null };
  };
  it("two of its subcommands showing: a station each", () => {
    expect(floorOf([run("search", T - 2), run("status", T)]).stations).toEqual(["$ python|m|notes.py search", "$ python|m|notes.py status"]);
  });
  it("one showing: its one station, named for the script, its agent there", () => {
    // (another agent at pytest, so the Python floor has two tools showing and stands)
    const pytest = doing({ command: "uv", sub: "run", eco: { eco: "python", tool: "pytest" } }), search = run("search", T);
    const w = transform([{ t: T, agents: [rec({ doing: search, recent: [search] }), rec({ lane: "worker-b", doing: pytest, recent: [pytest] })] }]).at(-1)!;
    expect(w.floors.find((f) => f.key === "$ python")?.stations.map((s) => s.key).sort()).toEqual(["$ python|m|notes.py", "$ python|m|pytest"]);
    expect(w.agents.find((a) => a.lane === "worker-a")!.at).toMatchObject({ floor: "$ python", station: "$ python|m|notes.py" });
  });
});

// (spend is keyed by where a call works, `notes.py search`; the world may draw it folded, as `notes.py`: its power lands there)
describe("a folded subcommand's spend lands on the script's station", () => {
  it("two agents, one at pytest and one at notes.py search with spend: the notes.py station has the power", () => {
    const pytest = doing({ command: "uv", sub: "run", eco: { eco: "python", tool: "pytest" } });
    const search = doing({ command: "notes.py", eco: { eco: "python", tool: "notes.py", sub: "search" } });
    const w = transform([{ t: T, agents: [rec({ doing: search, recent: [search] }), rec({ lane: "worker-b", doing: pytest, recent: [pytest] })] }]).at(-1)!;
    const spend = { usd: 2, tokens: 100, calls: 1, by: new Map([["worker-a", 2]]), tokensBy: new Map([["worker-a", 100]]) };
    const p = powerOf(w, { window: () => ({ stations: new Map([["$ python|m|notes.py search", spend]]), unplacedUsd: 0, unpriced: new Map() }) } as never, T);
    expect(p.stations["$ python|m|notes.py"]?.usd).toBe(2);
    expect(p.elsewhere_usd).toBe(0);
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
