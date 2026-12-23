// A WORD TYPED AFTER A SCRIPT IS THE USER'S, NEVER ITS SUBCOMMAND BY ITS PLACE ALONE: only tool names, file paths and
// command names leave the reader (AGENTS.md). A plain lowercase word after a script (a name, a branch, a site, a secret) is
// as likely an argument as a verb, so no reader may carry it out as the script's subcommand on its shape. Each of the four
// places that read a command line is held here: the contract's runs and its ecosystem tool (shell.ts), and the file
// reader's two (reader.ts parseCommands), and the agent-state document they feed.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
// (the tools file the recorded fixtures are read with: qx.py is the user's own tool qx, with subcommands)
vi.hoisted(() => { process.env.TNI_TOOLS = `${__dirname}/fixtures/tools/recorded.json`; });
import { gather } from "../src/server/agents";
import { declaresIn } from "../src/server/declared";
import { newSession, parseCommands, readLine } from "../src/server/reader";
import { ecoTool, normalizeStages } from "../src/server/shell";

const WORD = "zebrasecret";
const LINES = [`python watcher.py ${WORD}`, `node watcher.js ${WORD}`, `python tools/long_eval.py ${WORD}`, `pwsh -File grid.ps1 ${WORD}`, `bash run.sh ${WORD}`];

describe("a lowercase word typed after a script never leaves as its subcommand", () => {
  it.each(LINES)("the contract's runs: %s", (line) => {
    expect(JSON.stringify(normalizeStages(line).runs)).not.toContain(WORD);
  });
  it.each(LINES)("the contract's ecosystem tool: %s", (line) => {
    expect(JSON.stringify(normalizeStages(line).ecos)).not.toContain(WORD);
  });
  it.each(LINES)("the file reader's commands: %s", (line) => {
    expect(JSON.stringify(parseCommands(line))).not.toContain(WORD);
  });
  it("nor its ecosystem tool read on its own", () => {
    expect(JSON.stringify(ecoTool("python", ["watcher.py", WORD], false))).not.toContain(WORD);
    expect(JSON.stringify(ecoTool("node", ["watcher.js", WORD], false))).not.toContain(WORD);
  });
  it("nor the agent-state document, as a job's or a call's", () => {
    const NOW = 1584784000, iso = (t: number) => new Date(t * 1000).toISOString();
    const s = newSession("/logs/kepler.jsonl");
    readLine(s, JSON.stringify({ type: "agent-name", agentName: "kepler" }), NOW);
    readLine(s, JSON.stringify({ type: "assistant", timestamp: iso(NOW - 60), message: { content: [{ type: "tool_use", id: "toolu_j1", name: "Bash",
      input: { command: `python long_eval.py ${WORD}`, run_in_background: true } }] } }), NOW);
    readLine(s, JSON.stringify({ type: "user", timestamp: iso(NOW - 59), message: { content: [{ type: "tool_result", tool_use_id: "toolu_j1",
      content: "Command running in background with ID: b1." }] } }), NOW);
    readLine(s, JSON.stringify({ type: "assistant", timestamp: iso(NOW - 5), message: { content: [{ type: "tool_use", id: "toolu_c1", name: "Bash",
      input: { command: `node watcher.js ${WORD}` } }] } }), NOW);
    expect(JSON.stringify(gather({ now: NOW, sessions: [s], herdr: { kepler: "working" }, bridge: null }))).not.toContain(WORD);
  });
  it("a tool the table names keeps its subcommand", () => {
    expect(normalizeStages("git status").runs).toEqual([["git", "status"]]);
    expect(parseCommands("command-bridge watch --lane x")[0]).toMatchObject({ cmd: "command-bridge", sub: "watch" });
  });
});

// THE THIRD LEVEL STAYS, FROM WHAT THE SCRIPT DECLARES (JJ: "two, three levels deep"): a verb the script's own text declares is
// its subcommand in every reader, and a word it doesn't declare, in the same place on the same script, is still nothing
describe("a verb the script declares is its subcommand", () => {
  const dir = mkdtempSync(join(tmpdir(), "tni-declared-"));
  mkdirSync(join(dir, "tools"));
  writeFileSync(join(dir, "tools", "notes.py"), "import argparse\np = argparse.ArgumentParser()\nsub = p.add_subparsers()\nsub.add_parser('search')\nsub.add_parser(\"status\")\n");
  writeFileSync(join(dir, "app.py"), ["import typer", "app = typer.Typer()", "@app.command()", "def sync_all():", "    pass", "@app.command(\"prime\")", "def p():", "    pass", ""].join("\n"));
  writeFileSync(join(dir, "watch.js"), "const verb = process.argv[2];\nswitch (verb) {\n  case \"poll\": break;\n}\nif (process.argv[2] === \"tail\") {}\n");
  const ok = declaresIn(dir);
  it.each([["python tools/notes.py search", "notes.py", "search"], ["python tools/notes.py status --all", "notes.py", "status"],
    ["python app.py sync-all", "app.py", "sync-all"], ["python app.py prime", "app.py", "prime"], ["node watch.js poll", "watch.js", "poll"],
    ["node watch.js tail", "watch.js", "tail"]])("%s", (line, script, verb) => {
    expect(normalizeStages(line, ok).runs).toEqual([[script, verb]]);
    expect(normalizeStages(line, ok).ecos[0]).toMatchObject({ tool: script, sub: verb });
    expect(parseCommands(line, dir)[0]).toMatchObject({ cmd: script, sub: verb });
  });
  it.each(["python tools/notes.py zebrasecret", "python app.py zebrasecret", "node watch.js zebrasecret"])("but not a word it doesn't declare: %s", (line) => {
    expect(JSON.stringify([normalizeStages(line, ok), parseCommands(line, dir)])).not.toContain(WORD);
  });
  it("a script that isn't there declares nothing", () => {
    expect(normalizeStages("python gone.py search", ok).runs).toEqual([["gone.py", null]]);
  });
  // (both readers find a relative script through a cd earlier on the line, so they ask the same file: the call's own folder
  // here is somewhere else)
  it("a cd earlier on the line is where both readers find the script", () => {
    const line = `cd ${dir} && python tools/notes.py search`, elsewhere = mkdtempSync(join(tmpdir(), "tni-elsewhere-"));
    expect(normalizeStages(line, declaresIn(elsewhere)).runs.at(-1)).toEqual(["notes.py", "search"]);
    expect(parseCommands(line, elsewhere).at(-1)).toMatchObject({ cmd: "notes.py", sub: "search" });
  });
  // (only the word right after the script, so a flag's value is never its subcommand, even a word it declares)
  it.each(["python tools/notes.py --who search", `python tools/notes.py --who ${WORD}`])("a flag's value is no subcommand: %s", (line) => {
    expect(normalizeStages(line, ok).runs).toEqual([["notes.py", null]]);
    expect(normalizeStages(line, ok).ecos[0]).toEqual({ eco: "python", tool: "notes.py" });
    expect(parseCommands(line, dir)[0]).toMatchObject({ cmd: "notes.py", sub: null });
  });
});

// A TOOL THE USER'S TABLE NAMES KEEPS ITS WORD (the user's own tools file says the script is a tool with subcommands,
// as tests/fixtures/tools/recorded.json says of qx.py): the table is the user's ruling, read as written
describe("a script the tools table names", () => {
  it("keeps the word after it as its subcommand, declared or not", () => {
    expect(normalizeStages("python qx.py anyword").runs).toEqual([["qx", "anyword"]]);
    expect(parseCommands("python qx.py anyword")[0]).toMatchObject({ cmd: "qx", sub: "anyword" });
  });
});
