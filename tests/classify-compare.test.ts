// A CLASSIFIER CHANGE MEASURED BOTH WAYS (scripts/classify_compare.ts): every background shell call read with the rule
// before a change and after it, counted as cleared, flipped or the same. Made-up logs and made-up classifiers only.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { backgroundCommands, compare, inWorkTree, recentLogs } from "../scripts/classify_compare";

const call = (command: string, bg: boolean | string = true, tool = "Bash") =>
  JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "t", name: tool, input: { command, run_in_background: bg } }] } });

describe("the background shell calls of a log", () => {
  it("each call run in the background, the string flag too; never a foreground call, a result or a broken line", () => {
    const lines = [call("sleep 60"), call("npm test", false), call("ping -n 5 127.0.0.1", "true", "PowerShell"), "{not json",
      JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t", content: "run_in_background" }] } })];
    expect(backgroundCommands(lines)).toEqual(["sleep 60", "ping -n 5 127.0.0.1"]);
  });
});

describe("a change read both ways", () => {
  const before = (c: string) => c.startsWith("watch");
  const after = (c: string) => c.startsWith("watch") || c.startsWith("sleep") || c === "tail build.log";
  const later = (c: string) => after(c) && c !== "watch quiet";

  it("counts what it cleared and what it flipped apart from what stayed, with distinct examples", () => {
    const c = compare(["sleep 1", "sleep 1", "sleep  2", "watch a", "npm test", "tail build.log"], before, after);
    expect(c).toEqual({ calls: 6, same: { waits: 1, work: 1 }, cleared: { count: 4, examples: ["sleep 1", "sleep 2", "tail build.log"] },
      flipped: { count: 0, examples: [] } });
  });
  it("a call it newly makes work is in the flipped list, never hidden in the count of the same", () => {
    const c = compare(["watch quiet", "watch loud"], after, later);
    expect([c.flipped, c.same]).toEqual([{ count: 1, examples: ["watch quiet"] }, { waits: 1, work: 0 }]);
  });
  it("keeps at most the examples asked for, each cut to its width (two cut the same are one example)", () => {
    expect(compare(["sleep 10", "sleep 20", "sleep 30"], before, after, 2).cleared).toEqual({ count: 3, examples: ["sleep 10", "sleep 20"] });
    expect(compare(["sleep 10", "sleep 11"], before, after, 2, 7).cleared).toEqual({ count: 2, examples: ["sleep 1"] });
  });
});

describe("where the report may go", () => {
  // (the report holds the owner's real commands: never where a commit could take it)
  it("inside a git work tree is refused, in a folder not made yet too; outside every repository is not", () => {
    const root = mkdtempSync(join(tmpdir(), "tni-classify-report-"));
    const repo = join(root, "repo"), outside = join(root, "outside");
    mkdirSync(repo);
    mkdirSync(outside);
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
    execFileSync("git", ["init", "-q"], { cwd: repo, env });
    expect([inWorkTree(join(repo, "report.md")), inWorkTree(join(repo, "not", "yet", "report.md")), inWorkTree(join(outside, "report.md"))])
      .toEqual([true, true, false]);
  });
});

describe("the logs it reads", () => {
  it("a session's own logs changed in the window, under each folder's projects/; never a sub-agent's or an older one", () => {
    const root = mkdtempSync(join(tmpdir(), "tni-classify-"));
    const p = join(root, "cfg", "projects", "p");
    mkdirSync(join(p, "s1", "subagents"), { recursive: true });
    writeFileSync(join(p, "new.jsonl"), "");
    writeFileSync(join(p, "old.jsonl"), "");
    writeFileSync(join(p, "s1", "subagents", "agent-a.jsonl"), "");
    const old = new Date(Date.now() - 10 * 86_400_000);
    utimesSync(join(p, "old.jsonl"), old, old);
    expect(recentLogs([join(root, "cfg"), join(root, "missing")], 7).map((f) => f.slice(p.length + 1))).toEqual(["new.jsonl"]);
  });
});
