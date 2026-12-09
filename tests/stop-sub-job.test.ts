// A LEAD'S TASKSTOP OF ITS SUB-AGENT'S JOB ENDS IT IN THE CONTRACT TOO. The
// adapter read a TaskStop's task id only in the stopping log's own jobs, so a lead stopping a background job its sub-agent
// had started left the job running in the contract: with `subsAtWork` that held the lead delegating up to
// BG_MAX_S, while the file, whose session holds its sub-agents' jobs too, ended it at the stop. A stopped shell job gets no
// later notice to end it either (the AC11 hour's five stops and two of this session's: the stop's own result only), so the
// stop is its one end. Now the stop is read into the log, under the same session, that started the job, as a queued notice
// is; read before that log's receipt, it waits for it.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";

// A BACKSTOP, NOT A MEASURE (seen as "Test timed out in 5000ms" in the full fast tier under load):
// every test here runs real gatherers over logs written to disk, every time the logs' own; nothing waits on the clock, the
// file I/O and the work are the test. Fast alone; past vitest's 5 s default with the tier beside it at full CPU
vi.setConfig({ testTimeout: 60_000 });
import { gather } from "../src/server/agents";
import { apply, build, newMemory, type ContractEvent } from "../src/server/builder";
import type { GenericEvent } from "../src/server/contract";
import { BG_MAX_S } from "../src/server/fold";
import { Gatherer } from "../src/server/gatherer";
import { DELEGATE_S, Reader } from "../src/server/reader";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
mkdirSync(join(REPO, ".vitest", "tmp"), { recursive: true });
const SCRATCH = mkdtempSync(join(REPO, ".vitest", "tmp", "stop-"));
afterAll(() => rmSync(SCRATCH, { recursive: true, force: true, maxRetries: 5 }));

const T = Math.floor(Date.now() / 1000) - 300, iso = (t: number) => new Date(t * 1000).toISOString(), j = (o: object) => JSON.stringify(o);
const S = "5e551011-0000-4000-8000-000000000001", A = "a1111111111111111";
const use = (t: number, id: string, name: string, input: object, side = false) => j({ type: "assistant", timestamp: iso(t), ...(side ? { isSidechain: true, agentId: A } : {}), message: { content: [{ type: "tool_use", id, name, input }] } });
const res = (t: number, id: string, content: string, side = false) => j({ type: "user", timestamp: iso(t), ...(side ? { isSidechain: true, agentId: A } : {}), message: { content: [{ type: "tool_result", tool_use_id: id, content }] } });
const text = (t: number) => j({ type: "assistant", timestamp: iso(t), message: { stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] } });
const WAIT = "$t=0; while (-not (Test-Path x.done) -and $t -lt 170) { Start-Sleep 10; $t+=10 }";
// the lead launches a background sub-agent and ends its turn; 40 s on, asked to, it stops the sub-agent's job
const LEAD = [
  j({ type: "agent-name", agentName: "vega" }),
  j({ type: "user", timestamp: iso(T), message: { content: "go" } }),
  use(T + 1, "toolu_ag", "Agent", { description: "baseline", prompt: "y", run_in_background: true }),
  res(T + 2, "toolu_ag", `Async agent launched successfully.\nagentId: ${A} (internal ID)`),
  text(T + 3), j({ type: "system", subtype: "turn_duration", timestamp: iso(T + 3.5), durationMs: 3500 }),
];
const STOP = [
  j({ type: "user", timestamp: iso(T + 40), message: { content: "stop the shard" } }),
  use(T + 41, "toolu_stop", "TaskStop", { task_id: "bjob" }),
  res(T + 41.5, "toolu_stop", "Successfully stopped task: bjob"),
  text(T + 43), j({ type: "system", subtype: "turn_duration", timestamp: iso(T + 43.5), durationMs: 3500 }),
];
// the sub-agent starts a background job, then sits in a poll loop on it (a wait)
const SUB = [
  j({ type: "user", timestamp: iso(T + 4), isSidechain: true, agentId: A, message: { role: "user", content: "y" } }),
  use(T + 5, "toolu_job", "PowerShell", { command: "uv run pytest -m unit", run_in_background: true }, true),
  res(T + 5.5, "toolu_job", "Command running in background with ID: bjob", true),
  use(T + 10, "toolu_wait", "PowerShell", { command: WAIT, timeout: 200000 }, true),
];

function home(lead: string[], sub: string[]) {
  const h = mkdtempSync(join(SCRATCH, "home-")), p = join(h, "projects", "p"), sa = join(p, S, "subagents");
  mkdirSync(sa, { recursive: true });
  writeFileSync(join(p, `${S}.jsonl`), lead.join("\n") + "\n");
  writeFileSync(join(sa, `agent-${A}.jsonl`), sub.join("\n") + "\n");
  writeFileSync(join(sa, `agent-${A}.meta.json`), j({ agentType: "general-purpose", description: "baseline", toolUseId: "toolu_ag" }));
  return h;
}
const jobEnds = (evs: GenericEvent[]) => evs.filter((e) => e.kind === "result" && e.call === "toolu_job" && e.job === "ended").map((e) => [e.agent, e.t, e.outcome ?? null]);
const contractAt = (evs: GenericEvent[], now: number) => {
  const mem = newMemory();
  for (const e of evs) apply(mem, e as ContractEvent);
  return build(mem, { now, bridge: null }).agents.find((a) => a.lane === "vega")!;
};
const fileAt = (h: string, now: number) => {
  const r = new Reader([h], async () => ({}));
  r.scan(now, 8 << 20);
  return gather({ now, sessions: r.sessions.values(), herdr: null, bridge: null }).agents.find((a) => a.lane === "vega")!;
};
const NOW = T + 41 + DELEGATE_S + 5;

describe("a lead's TaskStop of its sub-agent's background job", () => {
  it("read after the sub-agent's receipt: the job ends at the stop, in the sub-agent's own entry", async () => {
    const h = home(LEAD, SUB), g = new Gatherer({ configDirs: [h], stateDir: mkdtempSync(join(SCRATCH, "g-")), since: 0, windowS: 7 * 86400 });
    const evs = [...await g.step(T + 20)];
    writeFileSync(join(h, "projects", "p", `${S}.jsonl`), [...LEAD, ...STOP].join("\n") + "\n");
    evs.push(...await g.step(NOW));
    expect(jobEnds(evs)).toEqual([[A, T + 41, "interrupted"]]);
  });
  it("read before it (a start reads the session's log first): the stop waits for the receipt, and ends the job once", async () => {
    const h = home([...LEAD, ...STOP], SUB), g = new Gatherer({ configDirs: [h], stateDir: mkdtempSync(join(SCRATCH, "g-")), since: 0, windowS: 7 * 86400 });
    expect(jobEnds(await g.step(NOW))).toEqual([[A, T + 41, "interrupted"]]);
  });
  // (found: a gatherer started with the stop inside its first window, the session's log read again before its
  // sub-agent's, whose kept state is about to be replaced: the stop waits for the fresh state's receipt)
  it("a gatherer restarted with the stop in its first window: the job ends once, at the stop", async () => {
    const h = home(LEAD, SUB), stateDir = mkdtempSync(join(SCRATCH, "g-"));
    const evs = [...await new Gatherer({ configDirs: [h], stateDir, since: 0, windowS: 7 * 86400 }).step(T + 20)];
    writeFileSync(join(h, "projects", "p", `${S}.jsonl`), [...LEAD, ...STOP].join("\n") + "\n");
    const g2 = new Gatherer({ configDirs: [h], stateDir, since: T - 60, windowS: 7 * 86400 });
    for (let k = 0; k < 3; k++) evs.push(...await g2.step(NOW + k));
    expect(g2.caughtUp).toBe(true);
    expect(jobEnds(evs)).toEqual([[A, T + 41, "interrupted"]]);
  });
  // (the edge of that: the restart's window starts after the sub-agent's receipt, so its fresh state never has the job, and
  // no notice ever follows a stop: the kept job would run on in the contract up to BG_MAX_S)
  it("a restart whose window starts after the job's receipt: the stop still ends it, once", async () => {
    // (the sub-agent's log padded past 64 KB after the receipt, as review case R2e: the start's read of it begins after it)
    const pad = Array.from({ length: 300 }, (_, k) => j({ type: "system", subtype: "verifier-pad", timestamp: iso(T + 6 + k * 0.005), pad: "x".repeat(1000) }));
    const h = home(LEAD, [...SUB.slice(0, 3), ...pad, ...SUB.slice(3)]), stateDir = mkdtempSync(join(SCRATCH, "g-"));
    const evs = [...await new Gatherer({ configDirs: [h], stateDir, since: 0, windowS: 7 * 86400 }).step(T + 20)];
    writeFileSync(join(h, "projects", "p", `${S}.jsonl`), [...LEAD, ...STOP].join("\n") + "\n");
    const g2 = new Gatherer({ configDirs: [h], stateDir, since: T + 8, windowS: 7 * 86400 });
    for (let k = 0; k < 3; k++) evs.push(...await g2.step(NOW + k));
    expect(g2.caughtUp).toBe(true);
    expect(jobEnds(evs)).toEqual([[A, T + 41, "interrupted"]]);
  });
  it("bounded: a kept job called more than BG_MAX_S before the start is forgotten, as ever, not carried", async () => {
    const pad = Array.from({ length: 300 }, (_, k) => j({ type: "system", subtype: "verifier-pad", timestamp: iso(T + 6 + k * 0.005), pad: "x".repeat(1000) }));
    const h = home(LEAD, [...SUB.slice(0, 3), ...pad, ...SUB.slice(3)]), stateDir = mkdtempSync(join(SCRATCH, "g-"));
    const evs = [...await new Gatherer({ configDirs: [h], stateDir, since: 0, windowS: 7 * 86400 }).step(T + 20)];
    writeFileSync(join(h, "projects", "p", `${S}.jsonl`), [...LEAD, ...STOP].join("\n") + "\n");
    const late = T + 5 + BG_MAX_S + 60, g2 = new Gatherer({ configDirs: [h], stateDir, since: T + 8, windowS: 7 * 86400 });
    for (let k = 0; k < 3; k++) evs.push(...await g2.step(late + k));
    expect(jobEnds(evs)).toEqual([]);
  });
  it(`both readers agree on the lead after DELEGATE_S: its sub-agent only waiting, its launch alive, working`, async () => {
    const h = home([...LEAD, ...STOP], SUB), g = new Gatherer({ configDirs: [h], stateDir: mkdtempSync(join(SCRATCH, "g-")), since: 0, windowS: 7 * 86400 });
    const evs = await g.step(NOW);
    expect([fileAt(h, NOW).activity, contractAt(evs, NOW).activity]).toEqual(["working", "working"]);
  });
});
