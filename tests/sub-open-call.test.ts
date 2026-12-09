// A LEAD AND ITS SUB-AGENT'S JOBS AND WAITS, READ ONE WAY IN BOTH READERS (AC11 chunk 6, traced from a lead's
// log). The lead's background sub-agent started a test shard in the background, then sat in a
// foreground PowerShell loop waiting up to 170 s for it, writing nothing. The loop is a wait
// (`while … Start-Sleep`: fleet.py's LISTENER, ported whole), which stays; the shard, a running job, was its work.
//  (1) Both readers counted a sub-agent at work only by its writes in the last DELEGATE_S, so 60 s into the wait the lead went
//      from delegating to working: a sub-agent's running job is it at work (`subsAtWork`, `build`'s `moving`).
//  (2) At the shard's failed notice only the wait was left, and idle is right by the rule; each side dated it its
//      own way. A counted job's end is its agent's last work for an idle since (`jobEnd`, both readers).
//  (3) In those seconds the file read the lead working (fleet.py's rule: a live async launch is its lead's work until the
//      sub-agent reports back) and the contract idle: the contract's word takes fleet.py's rule, below.
// Each case is the same log through both readers, so each can be planted alone.
import { describe, expect, it } from "vitest";
import { gather } from "../src/server/agents";
import { adaptLine, newLogState } from "../src/server/claude-code";
import { apply, build, newMemory, type ContractEvent } from "../src/server/builder";
import { Fold } from "../src/server/fold";
import { newSession, readLine } from "../src/server/reader";

const T = 1793740000, iso = (t: number) => new Date(t * 1000).toISOString(), j = (o: object) => JSON.stringify(o);
const use = (t: number, id: string, name: string, input: object, side = false) => j({ type: "assistant", timestamp: iso(t), ...(side ? { isSidechain: true } : {}), message: { content: [{ type: "tool_use", id, name, input }] } });
const res = (t: number, id: string, content: string, side = false) => j({ type: "user", timestamp: iso(t), ...(side ? { isSidechain: true } : {}), message: { content: [{ type: "tool_result", tool_use_id: id, content }] } });
const text = (t: number, side = false) => j({ type: "assistant", timestamp: iso(t), ...(side ? { isSidechain: true } : {}), message: { stop_reason: "end_turn", content: [{ type: "text", text: "waiting on it" }] } });
const notice = (id: string) => `<task-notification>\n<task-id>bjob</task-id>\n<tool-use-id>${id}</tool-use-id>\n<status>failed</status>\n<summary>Background command "Baseline shard 7" failed with exit code 1</summary>\n</task-notification>`;
const queued = (t: number, id: string) => j({ type: "queue-operation", operation: "enqueue", timestamp: iso(t), sessionId: "s1", content: notice(id) });
const WAIT = "$t=0; while (-not (Select-String -Path \"$d\\shard7.log\" -Pattern '^WALL' -Quiet) -and $t -lt 170) { Start-Sleep 10; $t+=10 }; Get-Content \"$d\\shard7.log\" -Tail 1";
const job = (t: number, side: boolean) => [
  use(t, "toolu_job", "PowerShell", { command: "uv run pytest -m unit", description: "Baseline shard 7", run_in_background: true }, side),
  res(t + 0.5, "toolu_job", "Command running in background with ID: bjob", side),
];
const wait = (t: number, side: boolean) => use(t, "toolu_wait", "PowerShell", { command: WAIT, description: "Wait for shard 7", timeout: 200000 }, side);
// a lead that launches a background sub-agent and ends its turn
const LAUNCH = [
  j({ type: "user", timestamp: iso(T), message: { content: "go" } }),
  use(T + 1, "toolu_ag", "Agent", { description: "baseline", prompt: "y", run_in_background: "true" }),
  res(T + 2, "toolu_ag", "Async agent launched successfully.\nagentId: a1 (internal ID)"),
  text(T + 3),
  j({ type: "system", subtype: "turn_duration", timestamp: iso(T + 3.5), durationMs: 3500 }),
];

const stamp = (l: string) => Date.parse(JSON.parse(l).timestamp) / 1000;
function fileSays(lead: string[], sub: string[], now: number, herdr: Record<string, string> | null = null) {
  const s = newSession("/logs/s1.jsonl");
  readLine(s, j({ type: "agent-name", agentName: "vega" }), now);
  // (both logs in time order, as the live reader takes them in as they're written: all the lead's first would read a notice
  // before the call it ends)
  const lines = [...lead.map((l) => [l, false] as const), ...sub.map((l) => [l, true] as const)].filter(([l]) => stamp(l) <= now);
  for (const [l, side] of lines.sort((a, b) => stamp(a[0]) - stamp(b[0]))) readLine(s, l, now, side);
  return gather({ now, sessions: [s], herdr, bridge: null }).agents.find((a) => a.lane === "vega")!;
}
function contractSays(lead: string[], sub: string[], now: number) {
  const st = newLogState("s1"), sst = newLogState("a1", { parent: "s1" }), mem = newMemory(), fold = new Fold(1e12), stream = [];
  const upTo = (l: string) => stamp(l) <= now;
  const evs = [...[j({ type: "agent-name", agentName: "vega", timestamp: iso(T) }), ...lead.filter(upTo)].flatMap((l) => adaptLine(st, l)), ...sub.filter(upTo).flatMap((l) => adaptLine(sst, l))];
  for (const e of [...evs].sort((x, y) => x.t - y.t)) { stream.push(...fold.advance(e.t), e); fold.apply(e); }
  stream.push(...fold.advance(now));
  stream.forEach((e, i) => apply(mem, { seq: i + 1, harness: "claude-code", schema: 1, ...e } as ContractEvent));
  return build(mem, { now, bridge: null }).agents.find((a) => a.lane === "vega")!;
}
const both = (lead: string[], sub: string[], now: number) => [fileSays(lead, sub, now), contractSays(lead, sub, now)];

// vega's: the sub-agent starts its job, waits on it in a poll loop; 90 s on the job's notice lands in both logs (queued in
// the lead's, delivered to the sub-agent as an attachment); the wait's own result comes later
const VEGA_LEAD = [...LAUNCH, queued(T + 90, "toolu_job")];
const VEGA_SUB = [...job(T + 5, true), wait(T + 10, true),
  j({ type: "attachment", isSidechain: true, timestamp: iso(T + 90), attachment: { type: "queued_command", prompt: notice("toolu_job"), commandMode: "task-notification" } })];

describe("(1) a sub-agent's running job is it at work", () => {
  it("in its first minute, delegating both ways (as before: its last write is recent)", () => {
    expect(both(VEGA_LEAD, VEGA_SUB, T + 40).map((a) => a.activity)).toEqual(["delegating", "delegating"]);
  });
  it("past DELEGATE_S with no write, its job still running: delegating both ways, not working", () => {
    expect(both(VEGA_LEAD, VEGA_SUB, T + 80).map((a) => a.activity)).toEqual(["delegating", "delegating"]);
  });
});

// (3) A LIVE ASYNC LAUNCH IS ITS LEAD'S WORK UNTIL THE SUB-AGENT REPORTS BACK (fleet.py's rule, CB's
// lane state, `test_fleet_work.py` "an async sub-agent is work until it reports back"; spec 005's listed difference, "an
// async launch ... `gather` counts the job; FR9 has no sub-agent at work"). In the seconds with only the sub-agent's wait
// open, the file read the lead working on it and the contract idle. FR9's state stays (the lead `waiting_agent` or idle); the
// document's activity counts the launch, as `gather` does
describe("(3) a live async launch is its lead's work until its sub-agent reports back", () => {
  it("vega's: her sub-agent's job over, only its wait open: working both ways, its launch alive", () => {
    expect(both(VEGA_LEAD, VEGA_SUB, T + 95).map((a) => a.activity)).toEqual(["working", "working"]);
  });
  it("its sub-agent quiet and nothing open under it, the launch not yet reported: working both ways", () => {
    const SUB = [use(T + 10, "toolu_r", "Read", { file_path: "D:/repo/a.ts" }, true), res(T + 11, "toolu_r", "ok", true), text(T + 12, true)];
    expect(both(LAUNCH, SUB, T + 80).map((a) => a.activity)).toEqual(["working", "working"]);
  });
  it("once it reports back and the lead answers: idle both ways", () => {
    const SUB = [use(T + 10, "toolu_r", "Read", { file_path: "D:/repo/a.ts" }, true), res(T + 11, "toolu_r", "ok", true), text(T + 12, true)];
    const LEAD = [...LAUNCH,
      j({ type: "user", timestamp: iso(T + 12.5), message: { content: "<task-notification>\n<task-id>a1</task-id>\n<tool-use-id>toolu_ag</tool-use-id>\n<status>completed</status>\n</task-notification>" } }),
      text(T + 15), j({ type: "system", subtype: "turn_duration", timestamp: iso(T + 15.5), durationMs: 2500 })];
    expect(both(LEAD, SUB, T + 80).map((a) => a.activity)).toEqual(["idle", "idle"]);
  });
  // (found: the two edges of the rule, each planted)
  it("a hand up stays up: its launch alive, a question of its own open, waiting both ways (herdr's blocked, the file's)", () => {
    const ASK = [...LAUNCH, use(T + 20, "toolu_q", "AskUserQuestion", { questions: [{ question: "which?" }] })];
    expect([fileSays(ASK, VEGA_SUB, T + 30, { vega: "blocked" }).activity, contractSays(ASK, VEGA_SUB, T + 30).activity]).toEqual(["waiting", "waiting"]);
  });
  it("from its receipt only: a launch whose receipt never came, its call gone stale, is no work, both ways", () => {
    const NO_RECEIPT = [LAUNCH[0], LAUNCH[1]];
    const late = T + 1 + 600 + 10;          // past CALL_MAX_S: the open launch no longer counts as an open call either
    expect(both(NO_RECEIPT, [], T + 2).map((a) => a.activity)).toEqual(["working", "working"]);
    // (herdr's idle, as live: with no herdr the file reads a turn never ended as thinking, spec 005's listed "not listening is
    // thinking", which is no rule of the launch's)
    expect([fileSays(NO_RECEIPT, [], late, { vega: "idle" }).activity, contractSays(NO_RECEIPT, [], late).activity]).toEqual(["idle", "idle"]);
  });
});

// (FR3) A SUB-AGENT'S END IS NOT ITS JOBS' (spec 005 FR3, "a background job runs on past its sub-agent's end; its own record
// ends it"; placed after AC11): a sub-agent that ended its turn, and was reported back, with its job still
// running. The file kept the job among its lead's and read the lead delegating; the contract kept it in the sub-agent's jobs
// but read the lead idle, the fold leaving an ended sub-agent out of its lead's busyness
describe("(FR3) a sub-agent ended, its background job running on", () => {
  const SUB = [...job(T + 5, true), text(T + 8, true)];
  const LEAD = [...LAUNCH,
    j({ type: "user", timestamp: iso(T + 9), message: { content: "<task-notification>\n<task-id>a1</task-id>\n<tool-use-id>toolu_ag</tool-use-id>\n<status>completed</status>\n</task-notification>" } }),
    text(T + 11), j({ type: "system", subtype: "turn_duration", timestamp: iso(T + 11.5), durationMs: 2500 })];
  // (its lead's turn is over: a sub-agent's background shell is no work, as its own isn't; JJ: "If this agent is not doing
  // anything, why do I see them for twenty-five minutes on a file it is not acting on")
  it("its lead idle both ways while the job runs (past DELEGATE_S), its turn over", () => {
    expect(both(LEAD, SUB, T + 90).map((a) => a.activity)).toEqual(["idle", "idle"]);
  });
  // (as a real log has it, chunk 1: the notice queued in the session's log, its copy handed to the ended sub-agent's
  // own log. The contract only: the file reads that queued notice as its lead's turn handed back for 600 s, spec 005's listed
  // and intended "a queued notice isn't the turn handed back", stage 1's decision and no rule of this slice's)
  it("the job's notice in: the contract's lead idle, since the job's end", () => {
    const handed = j({ type: "attachment", isSidechain: true, timestamp: iso(T + 120), attachment: { type: "queued_command", prompt: notice("toolu_job"), commandMode: "task-notification" } });
    const c = contractSays([...LEAD, queued(T + 120, "toolu_job")], [...SUB, handed], T + 130);
    expect([c.activity, c.since]).toEqual(["idle", T + 120]);
  });
});

describe("(2) a counted job's end is its agent's last work, for an idle since", () => {
  // its own job and a poll loop on it, no sub-agent: at the notice only the wait is open, idle by the rule, both ways
  const LEAD = [j({ type: "user", timestamp: iso(T), message: { content: "go" } }), ...job(T + 1, false), wait(T + 10, false), queued(T + 60, "toolu_job")];
  it("idle since the job's end, both ways, not since the wait's call", () => {
    const [f, c] = both(LEAD, [], T + 70);
    expect([f.activity, c.activity]).toEqual(["idle", "idle"]);
    expect([f.since, c.since]).toEqual([T + 60, T + 60]);
  });
});
