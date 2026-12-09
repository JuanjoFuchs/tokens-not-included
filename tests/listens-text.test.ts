// WHAT A LINE SAYS IS NOT WHAT IT RUNS (measuring the bg-wait rule on a week of logs): a background
// `git add …; git commit …; git log` carried `waits: other`, real work read as waiting. Every such commit came from one
// cause: `listens` read the raw line, so a commit message's or a heredoc's words ("wait on /health", "the watch
// started at 0", "serve the fixture") and a file named as an argument (`git add` of a serve test, a `--file` naming a pane
// monitor script, a quoted "How the Watch Works.md") matched the wait rules. Now the
// rules read the line's code (quoted text, heredoc bodies and here-strings out; code handed to an interpreter read as its
// own line), and a waiting name counts only for the program the line runs.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { apply, build, newMemory, type ContractEvent } from "../src/server/builder";
import { adaptLine, newLogState } from "../src/server/claude-code";
import { listens } from "../src/server/reader";

const dir = mkdtempSync(join(tmpdir(), "listens-text-")).replaceAll("\\", "/");
const POLL = `${dir}/check.ps1`;          // (a poll loop whose name says nothing)
writeFileSync(POLL, "while ($true) {\n  $r = gh run list --limit 1\n  if ($r -match 'completed') { exit 0 }\n  Start-Sleep -Seconds 30\n}\n");

describe("a commit's words are text, not a wait (by shape)", () => {
  it.each([
    "(Get-Process -Id $PID).PriorityClass = 'BelowNormal'; git -C D:/w/repo add tests/slow/serve-page.test.ts; git -C D:/w/repo commit -q -F C:/t/msg.txt *> C:\\t\\hook.log; \"exit $LASTEXITCODE\"; git -C D:/w/repo log --oneline -1",
    'git commit -q -m "Page harnesses: follow the retired orb; wait on /health, not a fixed sleep"',
    "git add tests/test_watch.py && git commit -q -F - <<'EOF'\nPre-reply watch tests check what the code waited on\nEOF",
    "git add x && git commit -q -F - <<'EOF'\nlayout.py: serve the transcript fixture as /history and wait for it\nEOF\ngit log --oneline -1",
    'git commit -q -m "x" -m "it started node on a busy port and opened Chrome on the other server"',
    'git add "docs/2026-01-17 - How the Watch Works.md"; git commit -q -m x',
    'python scripts/tool.py commit apply -m "$S/m4.txt" --file scripts/pane-monitor.ps1 --human',
    "git add src/app/usage.py src/app/poll_task.py; git commit -q -m x",
    "git add scripts/calendar/serve.py; git commit -q -m x",
    // (a flag cluster ending in c on a program that isn't an interpreter is no code: its quoted text stays text)
    'git commit -qac "wait for the watch to serve"',
    'timeout 60 git commit -qac "wait for the watch to serve"',
    "$m = @'\nwhile we wait for the watch, serve\n'@\ngit commit -q -m $m",
  ])("'%s' is work", (cmd) => expect(listens(cmd)).toBe(false));
});

describe("what really waits still does", () => {
  it.each([
    "bash -c 'while true; do sleep 5; done'",
    // (a short-flag cluster holding c hands over code too)
    "bash -lc 'while true; do sleep 5; done'",
    "sh -ec 'while :; do sleep 2; done'",
    "python -c \"import time\nwhile True: time.sleep(5)\"",
    // (an interpreter behind a wrapper hands over code too)
    "timeout 60 bash -c 'while true; do sleep 5; done'",
    "nohup sh -c 'while :; do sleep 2; done'",
    "uv run python -c \"import time\nwhile True: time.sleep(5)\"",
    "wsl -e bash -c 'while true; do sleep 5; done'",
    "docker exec web sh -c 'while true; do sleep 5; done'",
    "env MODE=1 bash -c 'while true; do sleep 5; done'",
    'pwsh -Command "while ($true) { check; Start-Sleep 60 }"',
    "pwsh -NoProfile -Command \"$s = [int]$env:WAIT_S; Start-Sleep -Seconds $s\"",
    "python - <<'EOF'\nimport time\nwhile True:\n    time.sleep(5)\nEOF",
    "& tools/serve.ps1 -Port 9000",
    "& D:/x/scripts/herdr-monitor.ps1 -Every 5",
    "git status; python scripts/watch_item.py ITEM-1",
    `& '${POLL}'`,
    "npx serve web",
  ])("'%s' only waits", (cmd) => expect(listens(cmd)).toBe(true));
});

describe("the gatherer's call", () => {
  it("a background commit with a waiting word in its message carries no wait, and is a running job", () => {
    const st = Object.assign(newLogState("s1"), { started: true, name: "castor" });
    const T = Date.parse("2020-03-21T07:00:00Z") / 1000;
    const command = "git -C D:/w/repo add tests/slow/serve-page.test.ts; git -C D:/w/repo commit -q -m \"wait for the slot\"";
    const rec = JSON.stringify({ type: "assistant", timestamp: new Date(T * 1000).toISOString(), cwd: dir,
      message: { content: [{ type: "tool_use", id: "toolu_c", name: "PowerShell", input: { command, run_in_background: true } }] } });
    const drafts = adaptLine(st, rec), call = drafts.find((e) => e.kind === "call")!;
    expect(call.waits).toBeUndefined();
    const mem = newMemory();
    let seq = 0;
    for (const e of drafts) apply(mem, { ...e, seq: ++seq } as ContractEvent);
    expect((build(mem, { now: T + 20, bridge: null }).agents.find((a) => a.lane === "castor")?.jobs ?? []).map((j) => j.command)).toEqual(["git"]);
  });
});
