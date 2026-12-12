// A BACKGROUND WAIT PLACES NOTHING; A BACKGROUND JOB OF REAL WORK HOLDS ITS STATION (JJ: "a while ago I saw
// you standing next to some Python script that said <name> wait ... When I saw you using that station, we were doing something
// else"; ruled: (b), a job that only waits places nothing, as a watch already does, which keeps
// "Duration is important" (JJ) for real work). The call seen was PowerShell running
// `& '…\scratchpad\order-wait.ps1'` in the background: a `while ($true)` poll with a 10-minute sleep. fleet.py's listener
// rule (TNI's port, reader.ts `listens`) knew a script named for watch, poll, monitor or tail, and read a script's text only
// when an interpreter named it, for a clock-time loop: neither caught it, so it was a job, and held its station.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { apply, build, newMemory, type ContractEvent } from "../src/server/builder";
import { adaptLine, newLogState } from "../src/server/claude-code";
import { listens } from "../src/server/reader";

const dir = mkdtempSync(join(tmpdir(), "bg-wait-"));
const ORDER_WAIT = join(dir, "order-wait.ps1");
writeFileSync(ORDER_WAIT, "$cutoff = [datetime]'2026-01-01 12:00:00'\nwhile ($true) {\n  tool sync --once 2>&1 | Out-Null\n  if ($found) { exit 0 }\n  Start-Sleep -Seconds 600\n}\n");
const CHECK = join(dir, "check.ps1");     // (the same loop, its name saying nothing)
writeFileSync(CHECK, "while ($true) {\n  $r = gh run list --limit 1\n  if ($r -match 'completed') { exit 0 }\n  Start-Sleep -Seconds 30\n}\n");
const WORKER = join(dir, "eval_all.py");  // (a worker polling its own child: work, as before)
writeFileSync(WORKER, "import subprocess, time\np = subprocess.Popen(['python', 'judge.py'])\nwhile p.poll() is None:\n    time.sleep(1)\n");
// (found: a counted loop's number began with the 1 of a forever loop's `while 1`)
const COUNTED = join(dir, "retry.ps1");
writeFileSync(COUNTED, "$n = 0\nwhile (10 -gt $n) {\n  npm test\n  $n++\n  Start-Sleep 1\n}\n");
const TRIES = join(dir, "attempts.py");
writeFileSync(TRIES, "import time\ntries = 3\nwhile 1 < tries:\n    tries -= 1\n    time.sleep(1)\n");
const BASH = join(dir, "check.sh");       // (bash's forever loop, `while true; do`)
writeFileSync(BASH, "while true; do\n  gh run list --limit 1 | grep -q completed && exit 0\n  sleep 30\ndone\n");

describe("what only waits, by the command's shape", () => {
  it.each([`& '${ORDER_WAIT}'`, `& '${CHECK}'`, `pwsh -File ${CHECK}`, "python wait_for_ci.py", "& C:/x/order-wait.ps1", `bash ${BASH}`])(
    "'%s' only waits", (cmd) => expect(listens(cmd)).toBe(true));
  it.each([`python ${WORKER}`, "python long_eval.py", "& C:/x/build.ps1", "python await_report.py", `& '${COUNTED}'`, `python ${TRIES}`])(
    "'%s' is work", (cmd) => expect(listens(cmd)).toBe(false));
});

/** One PowerShell call in the background, through the real adapter and the builder; magnus's document a minute on. */
function magnusRunning(command: string) {
  const st = Object.assign(newLogState("s-magnus"), { started: true, name: "magnus" });
  const T = Date.parse("2020-02-01T22:00:00Z") / 1000;
  const rec = JSON.stringify({ type: "assistant", timestamp: new Date(T * 1000).toISOString(), cwd: dir,
    message: { content: [{ type: "tool_use", id: "toolu_bg", name: "PowerShell", input: { command, run_in_background: true } }] } });
  const mem = newMemory();
  let seq = 0;
  for (const e of adaptLine(st, rec)) apply(mem, { ...e, seq: ++seq } as ContractEvent);
  return build(mem, { now: T + 60, bridge: null }).agents.find((a) => a.lane === "magnus");
}

describe("the two the ruling keeps apart", () => {
  it("an agent's order-wait poll is no job: it places the agent nowhere", () => {
    expect(magnusRunning(`& '${ORDER_WAIT}'`)?.jobs ?? []).toEqual([]);
  });
  it("a long job of real work is its running job, holding its station", () => {
    expect((magnusRunning("python long_eval.py --all")?.jobs ?? []).map((j) => j.command)).toEqual(["long_eval.py"]);
  });
});
