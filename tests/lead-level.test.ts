// A LEAD IS NEVER FOLDED AHEAD OF ITS OWN SUB-AGENTS (AC11 chunk 3): a catch-up reads each step up to a byte
// budget, so a session's log can be read through a moment its sub-agents' logs are not yet read to. Folded then, the lead's
// states for that stretch were worked out with no sub-agent at work, and stayed in the stream: the lead idle while its
// sub-agent committed. Read in budgeted steps, the lead's states must be the ones one unbudgeted read gives.
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import type { GenericEvent } from "../src/server/contract";
import { Gatherer } from "../src/server/gatherer";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
mkdirSync(join(REPO, ".vitest", "tmp"), { recursive: true });
const SCRATCH = mkdtempSync(join(REPO, ".vitest", "tmp", "lead-level-"));
afterAll(() => rmSync(SCRATCH, { recursive: true, force: true, maxRetries: 5 }));

const END = Date.parse("2026-11-05T00:00:00Z") / 1000, T0 = END - 3600;
const S = "11111111-2222-3333-4444-777777777777", A = "a0000000000000007";
const iso = (s: number) => new Date((T0 + s) * 1000).toISOString();

/** The shape: a lead launches an async sub-agent, which reports at 12 (its notice reaches the lead at 13); at 20 the
 * lead's SendMessage continues it, and it works from 21 s to 131 s; its second notice reaches the lead at 140, and the
 * lead takes a prompt at 200. Real-shaped records, as the harness writes them. */
function home(): string {
  const h = mkdtempSync(join(SCRATCH, "home-")), proj = join(h, "projects", "p");
  mkdirSync(join(proj, S, "subagents"), { recursive: true });
  const write = (f: string, recs: object[]) => writeFileSync(f, recs.map((o) => JSON.stringify(o) + "\n").join(""));
  const notice = (s: number) => ({ type: "user", timestamp: iso(s), message: { content: `<task-notification>\n<task-id>${A}</task-id>\n<tool-use-id>toolu_launch</tool-use-id>\n<status>completed</status>\n<summary>x</summary>\n</task-notification>` } });
  const reply = (s: number, text: string) => [{ type: "assistant", timestamp: iso(s), message: { stop_reason: "end_turn", content: [{ type: "text", text }] } },
    { type: "system", subtype: "turn_duration", timestamp: iso(s) }];
  write(join(proj, `${S}.jsonl`), [
    { type: "agent-name", agentName: "lead-a" },
    { type: "user", timestamp: iso(0), message: { content: "go" } },
    { type: "assistant", timestamp: iso(0.5), message: { content: [{ type: "tool_use", id: "toolu_launch", name: "Agent", input: { description: "d", prompt: "x", run_in_background: true } }] } },
    { type: "user", timestamp: iso(1), message: { content: [{ type: "tool_result", tool_use_id: "toolu_launch", content: `Async agent launched successfully.\nagentId: ${A}` }] } },
    ...reply(3, "launched"),
    notice(13),
    { type: "assistant", timestamp: iso(20), message: { content: [{ type: "tool_use", id: "toolu_send", name: "SendMessage", input: { to: A, message: "more" } }] } },
    { type: "user", timestamp: iso(20.5), message: { content: [{ type: "tool_result", tool_use_id: "toolu_send", content: "sent" }] } },
    ...reply(21, "continued"),
    notice(140),
    ...reply(142, "done"),
    { type: "user", timestamp: iso(200), message: { content: "next" } },
    ...reply(201, "ok"),
  ]);
  const work = (from: number, to: number) => Array.from({ length: Math.floor((to - from) / 10) + 1 }, (_, i) => from + i * 10).flatMap((s) => [
    { type: "assistant", timestamp: iso(s), message: { content: [{ type: "tool_use", id: `toolu_w${s}`, name: "Bash", input: { command: "git status" } }] } },
    // (a long output, as a real one is: a step's budget holds only a few of them)
    { type: "user", timestamp: iso(s + 1), message: { content: [{ type: "tool_result", tool_use_id: `toolu_w${s}`, content: "o".repeat(1500) }] } },
  ]);
  write(join(proj, S, "subagents", `agent-${A}.jsonl`), [
    { type: "user", timestamp: iso(2), message: { content: "x" } }, ...work(5, 5),
    { type: "assistant", timestamp: iso(12), message: { content: [{ type: "text", text: "report" }] } },
    { type: "user", timestamp: iso(20.2), message: { content: "more" } }, ...work(21, 131),
    { type: "assistant", timestamp: iso(135), message: { content: [{ type: "text", text: "report 2" }] } },
  ]);
  writeFileSync(join(proj, S, "subagents", `agent-${A}.meta.json`), JSON.stringify({ agentType: "general-purpose", description: "d", toolUseId: "toolu_launch" }));
  return h;
}

/** Every state the stream says the lead had, oldest first, read in steps of `budget` bytes (the clock still: a catch-up). */
async function leadStates(budget?: number): Promise<[number, string][]> {
  const h = home();
  // (the budget past the lead's whole log: it is read through in the first step, its sub-agent's over several)
  const readBudget = budget === undefined ? undefined : statSync(join(h, "projects", "p", `${S}.jsonl`)).size + budget;
  const g = new Gatherer({ configDirs: [h], stateDir: mkdtempSync(join(SCRATCH, "state-")), since: 0, windowS: END, ...(readBudget ? { readBudget } : {}) });
  const evs: GenericEvent[] = [];
  for (let i = 0; i < 60; i++) evs.push(...await g.step(END));  return evs.filter((e) => e.agent === S && e.kind === "state").map((e) => [Math.round((e.t - T0) * 1000) / 1000, e.state!] as [number, string]).sort((a, b) => a[0] - b[0]);
}

describe("a budgeted catch-up folds a lead level with its sub-agents (AC11 chunk 3)", () => {
  it("the lead's states read in small steps are the ones one read gives: waiting on its sub-agent while it works", async () => {
    const whole = await leadStates();
    // (the shape itself: from its turn's end to its sub-agent's notice it waits on it)
    // (the shape itself: from 20 s after its SendMessage to its sub-agent's second notice it waits on it)
    expect(whole).toEqual([[0, "working"], [40.5, "waiting_agent"], [140, "working"], [142, "idle"], [200, "working"], [201, "idle"]]);
    // the lead's log read through in the first step, its sub-agent's a few records a step
    for (const extra of [300, 1700, 3500]) expect([extra, await leadStates(extra)]).toEqual([extra, whole]);
    // A BACKSTOP, NOT A MEASURE (caught as "Test timed out in 5000ms"): the work is fixed and
    // the clock is END, so nothing here waits on time; four gatherers of 60 steps on new files took 235 ms warm but passed
    // vitest's 5 s default on a fresh worktree's first full run, the fast tier beside it and Windows scanning each new file
  }, 60_000);
});
