// EACH STAGE OF A CHAIN TAKES ITS OWN TARGET (from an audit: a line running one script twice, `& $py <script>
// edit 20 …; & $py <script> show 20`, stood its second stage at the commands floor): each stage should take its own target
// (a stage that runs a script stands at that script's file station, the same as stage 0 would). The contract carried one `ran` per call, the first
// command's, so `stagesOf` gave the file to stage 0 only. Now the call says the file each of its runs runs (`rans`, one per
// run, null where none), the document gives each chain stage its own target, and the world stands each stage at its own.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AgentState, FileFacts } from "../src/server/agents";
import { apply, build, newMemory, type ContractEvent } from "../src/server/builder";
import { adaptLine, newLogState } from "../src/server/claude-code";
import { newWorldMemory, step } from "../src/server/world";

const T = 1584774000;
const root = mkdtempSync(join(tmpdir(), "tni-stage-target-")).replaceAll("\\", "/");
const shop = `${root}/shop`;
mkdirSync(`${shop}/scripts`, { recursive: true });
mkdirSync(`${shop}/tools`, { recursive: true });
for (const f of ["scripts/a.py", "scripts/b.py", "scripts/cells.py", "scripts/my a.py", "tools/a.py"]) writeFileSync(`${shop}/${f}`, "");
const files: FileFacts = (p) => (p.startsWith(`${shop}/`) ? { repo: "shop", note: null, rel: p.slice(shop.length + 1) } : { repo: null, note: null });

/** The call event the gatherer makes of one shell line, run from the shop's root. */
const callOf = (command: string) => {
  const st = Object.assign(newLogState("s1"), { started: true });
  const line = JSON.stringify({ type: "assistant", timestamp: new Date(T * 1000).toISOString(), cwd: shop,
    message: { content: [{ type: "tool_use", id: "toolu_1", name: "PowerShell", input: { command } }] } });
  return adaptLine(st, line).find((e) => e.kind === "call")!;
};

/** The stations the world stands vega at while the line runs, in order. */
const walk = (command: string) => {
  const mem = newMemory();
  apply(mem, { seq: 1, t: T - 1, agent: "s1", name: "vega", parent: null, kind: "state", state: "working" } as ContractEvent);
  apply(mem, { ...callOf(command), seq: 2, t: T, agent: "s1", name: "vega", parent: null } as ContractEvent);
  const doc = build(mem, { now: T + 1, bridge: null, files });
  const wm = newWorldMemory(), seen: string[] = [];
  for (let t = T + 1; t <= T + 14; t++) {
    const a = step(wm, { ...doc, t } as AgentState).agents.find((x) => x.lane === "vega")!;
    const st = typeof a.at === "object" && "station" in a.at ? a.at.station : String(a.at);
    if (seen.at(-1) !== st) seen.push(st);
  }
  return seen;
};

describe("the gatherer says the file each run of a line runs", () => {
  it("one per run, null where a run runs no file", () => {
    expect(callOf("git status; python scripts/a.py go").rans).toEqual([null, `${shop}/scripts/a.py`]);
    expect(callOf("$py='C:/py/python.exe'; & $py scripts/cells.py edit 20; & $py scripts/b.py show 20").rans)
      .toEqual([`${shop}/scripts/cells.py`, `${shop}/scripts/b.py`]);
  });
  it("absent on a call with one run, or whose runs run no file (additive)", () => {
    expect("rans" in callOf("python scripts/a.py go")).toBe(false);
    expect("rans" in callOf("git status; npm test")).toBe(false);
  });
  it("a run whose file isn't there runs none (a script that doesn't exist is no station)", () => {
    expect(callOf("git status; python scripts/gone.py; python scripts/a.py").rans).toEqual([null, null, `${shop}/scripts/a.py`]);
  });
  it("a quoted path with a space is its run's file (a run's program closes the space up, stripQuoted)", () => {
    expect(callOf('git status; python "scripts/my a.py" go').rans).toEqual([null, `${shop}/scripts/my a.py`]);
  });
});

describe("each stage of a chain stands at its own station", () => {
  it("a later stage that runs a file stands at that file's station", () => {
    expect(walk("git status; python scripts/a.py go")).toEqual(["$ commands|m|git", "shop|o|scripts/a.py"]);
  });
  it("AC11's own line: both stages run cells.py, both stand at cells.py's file station", () => {
    expect(walk("$nb='C:/py/python.exe'; & $nb scripts/cells.py edit 20; & $nb scripts/cells.py show 20")).toEqual(["shop|o|scripts/cells.py"]);
  });
  it("two stages, two files: each its own", () => {
    expect(walk("python scripts/a.py go; python scripts/b.py go")).toEqual(["shop|o|scripts/a.py", "shop|o|scripts/b.py"]);
  });
  it("one script name in two folders: two stops, each its own file", () => {
    expect(walk("python scripts/a.py go; python tools/a.py go")).toEqual(["shop|o|scripts/a.py", "shop|o|tools/a.py"]);
  });
  it("a file first, a command after it: the command's station, not the file's", () => {
    expect(walk("python scripts/a.py go; git status")).toEqual(["shop|o|scripts/a.py", "$ commands|m|git"]);
  });
});
