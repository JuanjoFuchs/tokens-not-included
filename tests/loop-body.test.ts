// A COMMAND IN A LOOP'S OR AN IF'S BODY IS READ (found on a lead's loop; ruled: "Yes to the
// 'do <real command>' parity bug"): `for f in a b; do git add $f; done` gave no git. Every reader split the line on `;` and
// dropped the segment `do git add $f` whole, its first word being the keyword `do`. `do`, `then` and `else` always open a
// command, so they go and the command after them is read. `if`, `while` and `until` stay as they were: what follows them
// is a test (`while read line` would make `read` a program). The contract (shell.ts), the file reader (reader.ts) and
// fleet.py through scripts/fleet_patches.py read it the same way.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";
import { commandOfRuns, parseCommand } from "../src/server/reader";
import { normalizeCommand } from "../src/server/shell";

const LINES: [string, [string, string | null][]][] = [
  ["for f in a b; do git add $f; done", [["git", "add"]]],
  ["cd /d/x && for p in 1 2; do npm run build; done", [["npm", "run"]]],
  ["if test -f x; then npm test; else npm ci; fi", [["npm", "test"], ["npm", "ci"]]],
  ["while true; do\n  gh pr list\ndone", [["gh", "pr"]]],
  ["for p in a b; do echo $p; grep -rn x . | head -5; done", []],
];

describe("the body of a loop or an if is read", () => {
  for (const [line, runs] of LINES) it(JSON.stringify(line), () => {
    expect(normalizeCommand(line)).toEqual(runs);
  });
  it("the file reader names the same program as the contract", () => {
    for (const [line] of LINES) expect(parseCommand(line)?.cmd ?? null, line).toBe(commandOfRuns(normalizeCommand(line))?.cmd ?? null);
  });
  it("a keyword inside a segment, or one left alone, is still nothing", () => {
    expect(normalizeCommand("git commit -m wip; echo do this")).toEqual([["git", "commit"]]);
    expect(normalizeCommand("for x in 1; do\n  sleep 1\ndone")).toEqual([]);
    expect(normalizeCommand("while read line; do echo $line; done")).toEqual([]);
  });
  it("fleet.py reads it the same way through the parity patch (spec 005 AC3)", () => {
    const py = String.raw`
import json, sys
sys.path.insert(0, sys.argv[1])
from fleet_patches import open_bodies
print(json.dumps([open_bodies(l) for l in json.loads(sys.argv[2])]))`;
    const out = JSON.parse(execFileSync(PYTHON, ["-c", py, join(__dirname, "..", "scripts"), JSON.stringify(LINES.map(([l]) => l))], { encoding: "utf8" }));
    // (the patched line, read by the contract's own reader, gives the contract's runs)
    expect(out.map((l: string) => normalizeCommand(l))).toEqual(LINES.map(([, r]) => r));
    expect(out[0]).toBe("for f in a b; git add $f; done");
  });
});
