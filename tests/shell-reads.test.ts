// EVERY FILE AN AGENT READS THROUGH A SHELL COMMAND REACHES THE STREAM (one stream feeds every view). The call carried a looked-at file only when its line ran nothing else, and then only the first: `cat a.md && npm
// test` or `head a.md b.md` put one file or none on the stream. Now a shell call says each file its looking commands name
// that is there (`reads`), beside whatever else it runs; where the agent stands (`path`) is as before. A pipe's later
// stage reads the stage before it, not a file, and a file that isn't there is no read.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adaptLine, newLogState } from "../src/server/claude-code";
import { Gatherer } from "../src/server/gatherer";
import { canonPath } from "../src/server/shell";
import { check } from "./schema-check";

const DIR = mkdtempSync(join(tmpdir(), "tni-shell-reads-"));
writeFileSync(join(DIR, "a.md"), "a\n");
writeFileSync(join(DIR, "b.md"), "b\n");
const A = canonPath(join(DIR, "a.md")), B = canonPath(join(DIR, "b.md"));
const T = "2020-02-01T22:00:00.000Z";
const line = (id: string, command: string) => JSON.stringify({ type: "assistant", timestamp: T, cwd: DIR,
  message: { content: [{ type: "tool_use", id, name: "Bash", input: { command } }] } });
/** The call each command makes, through the real adapter. */
function calls(...commands: string[]) {
  const st = Object.assign(newLogState("s"), { started: true });
  return commands.flatMap((c, i) => adaptLine(st, line(`toolu_${i}`, c))).filter((e) => e.kind === "call");
}

describe("a shell call says every file it looks at", () => {
  it("a file looked at beside another program is read; the call stands where it stood", () => {
    const [both, alone] = calls("cat a.md && npm test", "npm test");
    expect(both.reads).toEqual([A]);
    expect([both.path, both.op]).toEqual([alone.path, alone.op]);
    expect(both.runs).toEqual(alone.runs);
  });
  it("every file named, once each, and the first is still where it stands", () => {
    const [two, twice] = calls("head -n 5 a.md b.md", "cat a.md; cat a.md");
    expect(two.reads).toEqual([A, B]);
    expect([two.path, two.op]).toEqual([A, "read"]);
    expect(twice.reads).toEqual([A]);
  });
  it("a file that isn't there, a pipe's later stage and a line that looks at nothing read none (absent, not empty)", () => {
    for (const c of calls("cat missing.md", "ls | grep a.md", "npm test")) expect("reads" in c, String(c.call)).toBe(false);
  });
  it("a redirect's target is written, not read; an in-place edit reads nothing; a search's pattern is no file, even one named like a file", () => {
    const [redirect, joined, inPlace, pattern, flagged] = calls("cat a.md > b.md", "cat a.md >b.md", "sed -i s/a/b/ a.md", "grep b.md a.md", "grep -e b.md a.md");
    expect([redirect.reads, joined.reads, "reads" in inPlace, pattern.reads, flagged.reads]).toEqual([[A], [A], false, [A], [A]]);
  });
  // (each a file of that name beside them, so a flag's value read as a file or a pattern would show)
  it("a flag that takes a value takes its next word: never a file, never the pattern", () => {
    for (const n of ["5", "3", "Inbox"]) writeFileSync(join(DIR, n), "x\n");
    const [head, grep, tail, gc, count] = calls("head -n 5 a.md", "grep -A 3 Inbox a.md", "tail -c 5 a.md", "Get-Content -TotalCount 5 a.md", "grep -c Inbox a.md");
    // (grep's -c counts and takes no value: its case is its meaning, so a.md is still its file)
    expect([head.reads, grep.reads, tail.reads, gc.reads, count.reads]).toEqual([[A], [A], [A], [A], [A]]);
  });
  // (awk's -F is the field separator, -f the program's file: by case alone. Taken for -f, the program after it read as a file)
  it("a pattern flag by its exact case: awk -F is a separator, so the program after it is still the pattern", () => {
    // (a file of each pattern word's name beside them, so a pattern misread as a file would show; PowerShell's flag in any case)
    for (const n of ["prog", "Inbox"]) writeFileSync(join(DIR, n), "x\n");
    // (the file first and the flag after it: missed, the file would be taken for the pattern and the pattern for a file)
    const [awk, sls, upper] = calls("awk -F , prog a.md", "Select-String a.md -Pattern Inbox", "Select-String a.md -PATTERN Inbox");
    expect([awk.reads, sls.reads, upper.reads]).toEqual([[A], [A], [A]]);
  });
  it("a file named after the line moves to another folder is that folder's", () => {
    mkdirSync(join(DIR, "sub"), { recursive: true });
    writeFileSync(join(DIR, "sub", "c.md"), "c\n");
    const [c] = calls("cd sub && cat c.md");
    expect(c.reads).toEqual([canonPath(join(DIR, "sub", "c.md"))]);
  });
  it("a background job's output file is that job's, never a read, though the line runs something else too", () => {
    const st = Object.assign(newLogState("s"), { started: true });
    const out = join(DIR, "tasks", "bjob7.output");
    mkdirSync(join(DIR, "tasks"), { recursive: true });
    writeFileSync(out, "x\n");
    const lines = [line("toolu_bg", "npm run watch"), JSON.stringify({ type: "user", timestamp: T, cwd: DIR,
      message: { content: [{ type: "tool_result", tool_use_id: "toolu_bg", content: "Command running in background with ID: bjob7. Output is being written to: x" }] } }),
      line("toolu_look", `cat ${out} a.md && npm test`)];
    const bg = JSON.parse(lines[0]);
    bg.message.content[0].input.run_in_background = true;
    lines[0] = JSON.stringify(bg);
    const look = lines.flatMap((l) => adaptLine(st, l)).find((e) => e.kind === "call" && e.call === "toolu_look")!;
    expect(look.reads).toEqual([A]);
  });
  it.runIf(process.platform === "win32")("on Windows one file however its name's case is written: read once", () => {
    const [c] = calls("cat A.md a.md");
    expect(c.reads).toHaveLength(1);
  });
});

describe("the call as the gatherer publishes it keeps the contract", () => {
  const SCHEMA = JSON.parse(readFileSync(new URL("../schema/gatherer.schema.json", import.meta.url), "utf8"));
  it("a call with reads validates against the schema's event, and one with a repeated read would not", async () => {
    const cfg = join(DIR, "cfg"), proj = join(cfg, "projects", "p1");
    mkdirSync(proj, { recursive: true });
    const start = JSON.stringify({ type: "user", timestamp: T, cwd: DIR, sessionId: "00000000-0000-4000-8000-0000000000f1", message: { content: "q" } });
    writeFileSync(join(proj, "00000000-0000-4000-8000-0000000000f1.jsonl"), `${start}\n${line("toolu_r", "cat a.md b.md && npm test")}\n`);
    const end = Date.parse(T) / 1000 + 60;
    const g = new Gatherer({ configDirs: [cfg], stateDir: mkdtempSync(join(tmpdir(), "tni-shell-reads-state-")), since: 0, windowS: 3600, clock: () => new Date(end * 1000) });
    const call = (await g.step(end)).find((e) => e.kind === "call" && e.call === "toolu_r")!;
    expect(call.reads).toEqual([A, B]);
    expect(check(SCHEMA, SCHEMA.$defs.event, call)).toEqual([]);
    expect(check(SCHEMA, SCHEMA.$defs.event, { ...call, reads: [A, A] })).not.toEqual([]);
  });
});

// A COMPACTION ON THE STREAM SAYS WHAT ITS AGENT STILL HOLDS (`held`, as the entities document has it): read two files, a
// compaction that keeps only the first's row, and the event names the first alone; one that doesn't say what it kept, null
describe("a compaction names the files its agent still holds", () => {
  const SCHEMA = JSON.parse(readFileSync(new URL("../schema/gatherer.schema.json", import.meta.url), "utf8"));
  const at = (s: number) => new Date(Date.parse(T) + s * 1000).toISOString();
  const row = (uuid: string, s: number, o: Record<string, unknown>) => JSON.stringify({ uuid, timestamp: at(s), cwd: DIR, sessionId: SID, ...o });
  const SID = "00000000-0000-4000-8000-0000000000f2";
  const read = (n: number, path: string) => [
    row(`c${n}`, 2 * n, { type: "assistant", message: { content: [{ type: "tool_use", id: `toolu_${n}`, name: "Read", input: { file_path: path } }] } }),
    row(`r${n}`, 2 * n + 1, { type: "user", message: { content: [{ type: "tool_result", tool_use_id: `toolu_${n}`, content: "x" }] } })];
  async function compactions(...meta: Record<string, unknown>[]) {
    const cfg = mkdtempSync(join(tmpdir(), "tni-compact-cfg-")), proj = join(cfg, "projects", "p1");
    mkdirSync(proj, { recursive: true });
    const lines = [row("u0", 0, { type: "user", message: { content: "q" } }), ...read(1, join(DIR, "a.md")), ...read(2, join(DIR, "b.md")),
      ...meta.map((m, i) => row(`b${i}`, 10 + i, { type: "system", subtype: "compact_boundary", compactMetadata: m }))];
    writeFileSync(join(proj, `${SID}.jsonl`), lines.join("\n") + "\n");
    const end = Date.parse(T) / 1000 + 60;
    const g = new Gatherer({ configDirs: [cfg], stateDir: mkdtempSync(join(tmpdir(), "tni-compact-state-")), since: 0, windowS: 3600, clock: () => new Date(end * 1000) });
    return (await g.step(end)).filter((e) => e.kind === "compact");
  }
  it("the files the kept rows carry, and none the compaction let go", async () => {
    const [c] = await compactions({ trigger: "auto", preTokens: 900, postTokens: 100, preservedMessages: { uuids: ["r1"] } });
    expect(c.held?.map((f) => f.path)).toEqual([A]);
    expect(check(SCHEMA, SCHEMA.$defs.event, c)).toEqual([]);
  });
  it("a compaction that doesn't say what it kept: null, never an empty list", async () => {
    const [c] = await compactions({ trigger: "auto", preTokens: 900, postTokens: 100 });
    expect(c.held).toBeNull();
    expect(check(SCHEMA, SCHEMA.$defs.event, c)).toEqual([]);
  });
});
