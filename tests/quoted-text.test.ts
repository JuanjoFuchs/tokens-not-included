// NO WORD OF A QUOTED TEXT OR OF A COMMENT IS A PROGRAM. A text with a quote of its own kind inside it ended early for every
// reader, so a word of a commit message became a program: a machine's name on the page and a word in the saved events, while
// the README says command text never leaves the process that reads the logs. The readers fail closed: a line is cut at the
// first quote, comment or escape that two shells could read apart. Every made-up word below that starts with `priv` is text.
// The contract (shell.ts), the file reader (reader.ts) and fleet.py through scripts/fleet_patches.py read it alike.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adaptLine, newLogState } from "../src/server/claude-code";
import { commandsOfRuns, newSession, parseCommands, readLine } from "../src/server/reader";
import SUBCOMMANDS from "../src/server/subcommands.json";
import { addTools, normalizeCommand, normalizeStages, openShells, pastTexts, realSub } from "../src/server/shell";
import { PYTHON } from "./python";

const Q = String.raw;
/** The cases every reader of a command line shares, in this repo and in any other that counts commands the same way. `texts`:
 * each holds a word no reader may name, whatever else it reads on the line. `read`: what is sure is read, and what stands
 * before the first thing that isn't. */
const { texts: TEXTS, read: READ } = JSON.parse(readFileSync(join(__dirname, "fixtures", "quoted-text.json"), "utf8")) as
  { texts: [string, string][]; read: [string, string, [string, string | null][]][] };

/** Random texts, each quoted by a shell's own rules, so every word in it is text. */
function written(n: number): string[] {
  let seed = 7;
  const pick = <T>(xs: T[]): T => { seed = (seed * 48271) % 1000003; return xs[seed % xs.length]; };
  const parts = ["; ", " | ", "\n", " && ", "'", '"', "`", "\\", "$", "$(", ")", "${", "}", "#", " # ", "<<", "“", "”", "’", "@", "=", "(", "C:\\", " ", "x", "in", "case", "`n"];
  const quotings: ((t: string) => string)[] = [
    (t) => `'${t.replaceAll("'", Q`'\''`)}'`, (t) => `'${t.replaceAll("'", `'"'"'`)}'`, (t) => `'${t.replaceAll("'", "''")}'`,
    (t) => `"${t.replace(/["\\$`]/g, "\\$&")}"`, (t) => `"${t.replace(/["`$“”]/g, "`$&")}"`, (t) => `$'${t.replace(/['\\]/g, "\\$&")}'`,
  ];
  return Array.from({ length: n }, () => {
    const text = () => Array.from({ length: 1 + (seed % 9) }, () => pick(parts) + pick(["", "privone ", "npm privtwo "])).join("");
    const front = pick(["git commit -m", "nohup", "timeout 5", "env X=1", "sudo -u x", "X=1", "time", "true; do", ""]);
    return `${front} ${pick(quotings)(`see a/b ${text()}`)}; echo ${pick(quotings)(text())}; git push`;
  });
}

const named = (line: string) => JSON.stringify([normalizeStages(line), parseCommands(line)]);

describe("a quoted text's words are no program", () => {
  it.each(TEXTS)("%s", (_, line) => expect(named(line)).not.toMatch(/priv/));

  it.each(READ)("%s", (_, line, runs) => {
    expect(normalizeCommand(line)).toEqual(runs);
    expect(parseCommands(line).map((c) => [c.cmd, c.sub])).toEqual(runs);
  });

  it("random texts, quoted as bash and PowerShell quote them", () => {
    expect(written(5000).filter((l) => /priv|npm/.test(named(l)))).toEqual([]);
  });

  it("a line with no quote, comment or escaped separator is given back as it is", () => {
    for (const line of ["git status", "ls -la | wc -l && npm test", "python a.py --x=1", Q`type a\b.txt; f(){ ls; }; f`]) expect(pastTexts(line)).toBe(line);
  });

  it("a long line is read in one pass", () => {
    const started = performance.now();
    expect(normalizeCommand(`echo ${`'a' "b/c" `.repeat(20000)}; git push`)).toEqual([["git", "push"]]);
    expect(performance.now() - started).toBeLessThan(5000);
  });

  it("fleet.py reads each the same way through the parity patch", () => {
    // (Python on Windows reads its input in the system's own code page, a curly quote as three letters: read as bytes, and
    // started here as it is there, so every machine sees it)
    const OLD_WINDOWS = { ...process.env, PYTHONUTF8: "0", PYTHONIOENCODING: "cp1252" };
    const lines = [...TEXTS.map(([, l]) => l), ...READ.map(([, l]) => l), ...written(1000)], py = String.raw`
import json, sys
sys.path.insert(0, sys.argv[1])
from fleet_patches import past_texts, open_shells
print(json.dumps([[past_texts(l), open_shells(past_texts(l), lambda t: True) if l.startswith("bash") else ""] for l in json.load(sys.stdin.buffer)]))`;
    const out = JSON.parse(execFileSync(PYTHON, ["-c", py, join(__dirname, "..", "scripts")], { encoding: "utf8", input: JSON.stringify(lines), env: OLD_WINDOWS })) as [string, string][];
    expect(out.map(([a]) => a)).toEqual(lines.map(pastTexts));
    // (and the text a shell is given is cut the same way)
    expect(out.map(([, b]) => b)).toEqual(lines.map((l) => l.startsWith("bash") ? openShells(pastTexts(l)) : ""));
  });
});

/** Everything a command leaves behind: each saved event of its call, whole, and the file reader's whole session. */
function left(line: string): string {
  const T = 1584781200, session = newSession("/logs/a.jsonl");
  const record = JSON.stringify({ type: "assistant", timestamp: new Date(T * 1000).toISOString(), cwd: "/work/shop",
    message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_1", name: "Bash", input: { command: line } }] } });
  readLine(session, record, T + 1);
  return JSON.stringify([adaptLine(newLogState("a"), record), session]);
}

describe("only a tool's own subcommand is named", () => {
  it("no word given to an option, or in a subcommand's place, is left anywhere: not in an event, not in the page's record", () => {
    const lines = Object.entries(SUBCOMMANDS).flatMap(([tool, list]) => [list.split(" ")[0], "run", "install"].flatMap((sub) =>
      [`${tool} --opt privone ${sub} x`, `${tool} -o privone ${sub}`, `${tool} ${sub === "run" ? "run --opt" : "--opt"} privone build`, `${tool} privone ${sub}`,
        `X=1 nohup ${tool} --opt privone ${sub}`, `cd /work && ${tool} -o privone ${sub} | tail -3`]));
    expect([...lines, ...TEXTS.map(([, l]) => l)].filter((l) => /priv/.test(left(l)))).toEqual([]);
    expect(left("git push")).toContain('"push"');
  });
  it("each list holds plain names, each once", () => {
    for (const list of Object.values(SUBCOMMANDS)) {
      const names = list.split(" ");
      expect(names.filter((n) => !/^[a-z][a-z0-9-]*$/.test(n))).toEqual([]);
      expect(new Set(names).size).toBe(names.length);
    }
  });
  it("a word an older version saved is not shown when its tool has no such subcommand", () => {
    const shown = commandsOfRuns([["kubectl", "privone"], ["npm", "test"]]);
    expect(shown.map((c) => [c.cmd, c.sub])).toEqual([["kubectl", null], ["npm", "test"]]);
  });
  it("a user's own tool, which has no list, is named with the word right after it alone", () => {
    addTools(["mytool"], {});
    expect(normalizeCommand("mytool sync now")).toEqual([["mytool", "sync"]]);
    expect(normalizeCommand("mytool --lane privone sync")).toEqual([["mytool", null]]);
    expect(realSub("mytool", "constructor", undefined)).toBeNull();
  });
});
