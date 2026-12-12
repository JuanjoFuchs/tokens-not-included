// FLEET.PY'S NEWER COMMAND BOXES IN THE GATHERER'S TOTALS (found regenerating AC3's golden, then ruled): a
// shell line's searches, a Glob or Grep, a web search or fetch, a sub-agent launch by its type. AC3 (gatherer.test.ts) holds
// the totals to fleet.py's own on the fixtures; these pin the two helpers to Python's own answers
// (`json.dumps` lengths and `shell_searches`), a character past ASCII and a quoted pipe among them.
import { describe, expect, it } from "vitest";
import { pyJsonLen, shellSearches } from "../src/server/shell";
import { adaptLine, newLogState } from "../src/server/claude-code";
import type { Draft } from "../src/server/contract";
import { Fold } from "../src/server/fold";

// M1b (with pipe-first merged): a pipe into Select-String is its first command's box and a search, and its tail
// is no box of its own (`tails` places a call; the boxes count what it ran, fleet.py's way)
describe("a pipe into Select-String, through the adapter and the totals", () => {
  it("git log | Select-String x: a `git log` box and a `search select-string` box, nothing else", () => {
    const T1 = Date.parse("2020-02-01T10:00:00Z") / 1000, fold = new Fold(1e12);
    fold.apply({ t: T1 - 10, agent: "P", name: "lane", parent: null, kind: "agent_start", type: null, desc: null });
    const st = Object.assign(newLogState("P"), { started: true });
    const rec = JSON.stringify({ type: "assistant", timestamp: new Date(T1 * 1000).toISOString(), cwd: "D:/x",
      message: { content: [{ type: "tool_use", id: "toolu_1", name: "PowerShell", input: { command: "git log --oneline | Select-String fix" } }] } });
    for (const e of adaptLine(st, rec)) fold.apply({ ...e, agent: "P", parent: null } as Draft);
    expect(Object.keys(fold.doc(0, T1 + 60, null).agents.find((a) => a.id === "P")!.commands).sort()).toEqual(["git log", "search select-string"]);
  });
});

describe("the helpers, against Python's own answers", () => {
  it("len(json.dumps(x))", () => {
    expect([{ q: "é" }, { a: [1, 2] }, { pattern: "x|y", path: "D:/a", glob: "*.ts" }, { s: "😀" }, { b: true, n: null }].map(pyJsonLen))
      .toEqual([15, 13, 50, 21, 22]);
  });
  // A probe: Python's ensure_ascii escapes DEL too, `json.dumps('\x7f')` 8 characters; kept raw it was 5 short
  it("len(json.dumps(x)) with DEL, in a value and in a key (Python's answers)", () => {
    expect([{ q: "\x7f" }, { s: "a\x7fb" }, { "k\x7f": 1 }].map(pyJsonLen)).toEqual([15, 17, 14]);
  });
  it("shell_searches", () => {
    expect(["rg foo src", "git log | grep x", "Get-ChildItem -r | Select-String foo", "find . -name x && npm test", 'grep "a|b" f'].map(shellSearches))
      .toEqual([["rg"], [], ["select-string"], ["find"], ["grep"]]);
  });
});
