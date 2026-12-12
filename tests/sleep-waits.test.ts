// A BACKGROUND SLEEP WAITS: two agents idle at their prompts stood at their stations 8 and 13 minutes. One had a background
// `sleep 1800` open; the other a `for i in $(seq 1 60)` loop of `git ls-remote` then `sleep 60`, after two background
// reminders, `sleep 840` and `sleep 720`. `listens()` knew a sleep until a clock time or for a variable, and a `while` loop,
// so both were jobs of work until their notices. Both sides read it: the contract's adapter (`waits`) and the file reader's job
// rule, the same `listens()`.
import { describe, expect, it } from "vitest";
import { apply, build, newMemory, type ContractEvent } from "../src/server/builder";
import { adaptLine, newLogState } from "../src/server/claude-code";
import { listens } from "../src/server/reader";

const WAITS = [
  "sleep 1800",
  "sleep 840 && echo \"check the release branch\"",
  "Start-Sleep -Seconds 720; Write-Host \"time to look at the batch\"",
  "for i in $(seq 1 60); do git ls-remote origin refs/heads/main; sleep 60; done",
  "for i in {1..30}; do gh run list --limit 1 | grep -q completed && break; sleep 30; done",
  "until [ -s out.md ]; do sleep 20; done; cat out.md",
  "for ($i = 0; $i -lt 60; $i++) { git fetch -q; Start-Sleep -Seconds 60 }",
  "1..60 | ForEach-Object { gh run list --limit 1; Start-Sleep 60 }",
  "foreach ($n in 1..20) { gh pr checks 12; Start-Sleep -Milliseconds 30000 }",
  "python -c \"import time\nfor _ in range(60):\n    time.sleep(60)\"",
  // (GNU sleep's suffixes: 5m is 300 s, not 5)
  "for i in $(seq 1 12); do gh run list --limit 1; sleep 5m; done",
  "until [ -f done.txt ]; do sleep 1h; done",
  // (a sleep whose output is thrown away only waits)
  "Start-Sleep -Seconds 600 | Out-Null",
  // (Windows' own sleeps: cmd's timeout, and a ping to this machine)
  "timeout /t 600 /nobreak > nul",
  "ping -n 300 127.0.0.1 > /dev/null",
  "for ($i = 0; $i -lt 30; $i++) { gh run list --limit 1; timeout /t 60 > $null }",
];
const WORK = [
  "Start-Sleep 5; npm test",
  "sleep 2 && python train.py",
  // (a short sleep in a counted loop throttles rounds of work)
  "for f in a.ts b.ts; do npx tsc --noEmit $f; sleep 1; done",
  "for ($i = 0; $i -lt 3; $i++) { npm test; Start-Sleep -Milliseconds 500 }",
  // (a loop's words in a flag or a name are no loop)
  "python report.py --for 60 && sleep 30",
  "git log --format=%H -n 60",
  // (a suffix of seconds is still short; the wrapper `timeout N cmd` runs its command; a ping elsewhere is a look)
  "for f in a b c; do npm test; sleep 2s; done",
  "timeout 600 npm test",
  "for i in 1 2 3; do ping -n 4 example.com; sleep 1; done",
];

describe("a background sleep, by the command's shape", () => {
  it.each(WAITS)("'%s' only waits", (cmd) => expect(listens(cmd)).toBe(true));
  it.each(WORK)("'%s' is work", (cmd) => expect(listens(cmd)).toBe(false));
});

/** One Bash call in the background, through the real adapter and the builder; the lane's state a minute on. */
function laneRunning(command: string) {
  const st = Object.assign(newLogState("s-pollux"), { started: true, name: "pollux" });
  const T = Date.parse("2020-02-01T15:00:00Z") / 1000;
  const rec = JSON.stringify({ type: "assistant", timestamp: new Date(T * 1000).toISOString(), cwd: "D:/w/repo",
    message: { content: [{ type: "tool_use", id: "toolu_nap", name: "Bash", input: { command, run_in_background: true } }] } });
  const mem = newMemory();
  let seq = 0;
  for (const e of adaptLine(st, rec)) apply(mem, { ...e, seq: ++seq } as ContractEvent);
  return build(mem, { now: T + 60, bridge: null }).agents.find((a) => a.lane === "pollux");
}

describe("the contract: a sleep places nothing, real work holds its station", () => {
  it.each(["sleep 1800", "for i in $(seq 1 60); do git ls-remote origin refs/heads/main; sleep 60; done"])(
    "'%s' is no job", (cmd) => expect(laneRunning(cmd)?.jobs ?? []).toEqual([]));
  it("a sleep before real work is that work's job", () => {
    expect((laneRunning("sleep 2 && python train.py")?.jobs ?? []).map((j) => j.command)).toEqual(["train.py"]);
  });
});
