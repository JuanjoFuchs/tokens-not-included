// A PIPE GOES TO ITS FIRST COMMAND (JJ: "I see some commands like select or others that hint to me that TNI is
// showing, you know, the last command in a chain of piped commands"). Live, a `select` station had 94 touches: for
// `Get-CimInstance … | select Name` the gatherer's `runs` (fleet.py's, for the totals) drops the first stage as looking
// around and keeps `select`, so the first program TNI could place was the pipe's tail. The contract now says which of a
// call's `runs` come after a `|` (`tails`), and a call's command is chosen from the others only: a pipe whose first stage
// only looks shows no station, as any look.
import { describe, expect, it } from "vitest";
import { normalizeCommand, normalizeStages } from "../src/server/shell";
import { commandOfRuns, commandsOfRuns } from "../src/server/reader";
import { adaptLine, newLogState } from "../src/server/claude-code";

describe("which of a line's programs come after a pipe", () => {
  it("marks each program that follows a |, in any segment of the line", () => {
    // (`ecos`, each run's Python or Node tool, by the same index: shell.ts ecoTool)
    expect(normalizeStages("Get-CimInstance Win32_Process | select Name")).toEqual({ runs: [["get-ciminstance", null], ["select", null]], tails: [1], ecos: [null, null] });
    expect(normalizeStages("npm test && python x.py | Tee-Object log.txt")).toEqual({ runs: [["npm", "test"], ["x.py", null], ["tee-object", null]], tails: [2],
      ecos: [{ eco: "node", tool: "test" }, { eco: "python", tool: "x.py" }, null] });
    expect(normalizeStages("git status; git log --oneline | sort")).toMatchObject({ tails: normalizeStages("git status; git log --oneline | sort").runs.flatMap(([p], i) => (p === "sort" ? [i] : [])) });
  });
  // A | inside quotes is a pattern's, never a pipe
  it("a | inside quotes is no pipe", () => {
    expect(normalizeStages('grep "a|b" x.txt && npm test').tails).toEqual([]);
    expect(normalizeStages("python run.py --pattern 'a|b' && git status").tails).toEqual([]);
    expect(normalizeStages("Get-Process | Where-Object { $_.Name -match 'a|b' }; npm test").tails).toEqual(
      normalizeStages("Get-Process | Where-Object { $_.Name -match 'x' }; npm test").tails);
  });
  it("a || is no pipe, and a line with no pipe has no tails", () => {
    expect(normalizeStages("pytest -q || python retry.py").tails).toEqual([]);
    expect(normalizeStages("git commit -m x && git push").tails).toEqual([]);
  });
  it("runs stay exactly normalizeCommand's (fleet.py's totals, AC3)", () => {
    for (const line of ["Get-CimInstance Win32_Process | select Name", "npm test && python x.py | Tee-Object log.txt", "$r = git status --short; $r | Out-Host"])
      expect(normalizeStages(line).runs).toEqual(normalizeCommand(line));
  });
});

describe("the gatherer says it on the call", () => {
  const line = (id: string, command: string) => JSON.stringify({ type: "assistant", timestamp: "2020-02-01T10:00:00Z", cwd: "D:/x",
    message: { content: [{ type: "tool_use", id, name: "PowerShell", input: { command } }] } });
  it("a piped call carries tails; a call with no pipe carries none (additive: absent, not empty)", () => {
    const st = Object.assign(newLogState("s"), { started: true });
    const [piped, plain] = [line("toolu_1", "Get-CimInstance Win32_Process | select Name"), line("toolu_2", "git status")]
      .flatMap((l) => adaptLine(st, l)).filter((e) => e.kind === "call");
    expect([piped.runs, piped.tails]).toEqual([[["get-ciminstance", null], ["select", null]], [1]]);
    expect("tails" in plain).toBe(false);
  });
});

describe("a call's command is never a pipe's tail", () => {
  const choose = (line: string) => { const s = normalizeStages(line); return commandOfRuns(s.runs, s.tails); };
  it("a pipe whose first stage only looks has no command (the live `select`)", () => {
    expect(choose("Get-CimInstance Win32_Process | select Name")).toBeNull();
    expect(choose("Get-ChildItem . | sort Name | ft")).toBeNull();
  });
  it("the first stage that does the work, its tail passed", () => {
    expect(choose("git log --oneline | select -First 5")).toEqual({ cmd: "git", sub: "log" });
    expect(choose("npm test 2>&1 | Tee-Object log.txt")).toEqual({ cmd: "npm", sub: "test" });
  });
  it("without tails (an event from before them), as before", () => {
    // (its first program that isn't a look; `select` alone is glue since the rule below, so no station)
    expect(commandOfRuns([["x.py", null], ["npm", "test"]])).toEqual({ cmd: "x.py", sub: null });
    expect(commandOfRuns([["select", null]])).toBeNull();
  });
});

// THE COMMAND THAT DOES THE WORK (from JJ's intent, found in review): a pipe goes to its first
// stage that isn't a look or glue, not blindly to its first stage. What comes after a | that only feeds or formats (select,
// sort, where, ft, Tee-Object) is passed; a stage that does work after a look is the pipe's command
describe("a pipe goes to its first stage that does the work", () => {
  const choose = (line: string) => { const s = normalizeStages(line); return commandOfRuns(s.runs, s.tails); };
  const chain = (line: string) => { const s = normalizeStages(line); return commandsOfRuns(s.runs, s.tails).map((c) => c.cmd); };
  it("a look first: the stage after it", () => {
    expect(choose("cat a.txt | python foo.py")).toEqual({ cmd: "foo.py", sub: null });
    expect(choose("Get-Content brief.md | claude -p")).toMatchObject({ cmd: "claude" });
    expect(choose("echo hi | gh pr comment 12 --body-file -")).toEqual({ cmd: "gh", sub: "pr" });
  });
  it("work first: that stage, whatever follows it", () => {
    expect(choose("git diff | codex exec -")).toEqual({ cmd: "git", sub: "diff" });
  });
  it("only looks and glue: nothing", () => {
    expect(choose("Get-CimInstance Win32_Process | select Name")).toBeNull();
    expect(choose("Get-ChildItem . | sort Name | ft")).toBeNull();
    expect(choose("Get-Process | Where-Object CPU | Format-Table Name")).toBeNull();
  });
  it("a pipe after a chain is its own: each command once, in order", () => {
    expect(chain("git status; cat x | python foo.py")).toEqual(["git", "foo.py"]);
    expect(chain("npm test; Get-Content log | Select-Object -Last 5")).toEqual(["npm"]);
  });
  it("tails mark only a stage after one of its own pipe's runs", () => {
    expect(normalizeStages("cat a.txt | python foo.py").tails).toEqual([]);
    expect(normalizeStages("git diff | codex exec -").tails).toEqual([1]);
    expect(normalizeStages("git status; cat x | python foo.py").tails).toEqual([]);
  });
});
