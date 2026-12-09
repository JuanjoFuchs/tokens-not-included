// A BACKGROUND SUB-AGENT'S END READ BEFORE ITS LAUNCH: three background sub-agents finished inside the turn that launched
// them, and the harness wrote their notices (a queued enqueue, its removal, the attachment that delivers it) BEFORE that
// turn's own records, the launches and their receipts. The file side ended a notice's job through the task id its receipt
// maps, not yet read, so the receipt read next opened a job that only a later line could end; in this log none does, and
// an agent with a job open is at work, never thinking. Now a notice for a task id no receipt has named yet is kept, and
// the receipt opens no job. The log below is in that order, its records shaped as the harness writes them.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { gather } from "../src/server/agents";
import { Reader } from "../src/server/reader";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
mkdirSync(join(REPO, ".vitest", "tmp"), { recursive: true });
const SCRATCH = mkdtempSync(join(REPO, ".vitest", "tmp", "early-notice-"));
afterAll(() => rmSync(SCRATCH, { recursive: true, force: true, maxRetries: 5 }));

const T = Math.floor(Date.now() / 1000) - 3600, iso = (t: number) => new Date(t * 1000).toISOString(), j = (o: object) => JSON.stringify(o);
const S = "e0e0e0e0-0000-4000-8000-000000000001";
const AGENTS = ["a1111111111111111", "a2222222222222222", "a3333333333333333"];
const notice = (a: string, k: number) => `<task-notification>\n<task-id>${a}</task-id>\n<tool-use-id>toolu_bg${k}</tool-use-id>\n<output-file>out</output-file>\n<status>completed</status>\n<summary>Agent finished</summary>\n</task-notification>`;
// (as the harness writes a queued notice: enqueued, removed once delivered, and the attachment that delivered it)
const queued = (a: string, k: number, t: number) => [
  j({ type: "queue-operation", operation: "enqueue", timestamp: iso(t), sessionId: S, content: notice(a, k) }),
  j({ type: "queue-operation", operation: "remove", timestamp: iso(t + 4), sessionId: S, content: notice(a, k) }),
  j({ type: "attachment", timestamp: iso(t), sessionId: S, attachment: { type: "queued_command", prompt: notice(a, k) } }),
];
const launch = (a: string, k: number, t: number) => [
  j({ type: "assistant", timestamp: iso(t), message: { content: [{ type: "tool_use", id: `toolu_bg${k}`, name: "Agent", input: { description: `shard ${k}`, prompt: "p", run_in_background: true } }] } }),
  j({ type: "user", timestamp: iso(t + 0.05), message: { content: [{ type: "tool_result", tool_use_id: `toolu_bg${k}`, content: `Async agent launched successfully.\nagentId: ${a} (internal ID)` }] } }),
];
const read = (t: number) => j({ type: "assistant", timestamp: iso(t), message: { content: [{ type: "tool_use", id: "toolu_read", name: "Read", input: { file_path: "D:/w/repo/notes.md" } }] } });
const readRes = (t: number) => j({ type: "user", timestamp: iso(t), message: { content: [{ type: "tool_result", tool_use_id: "toolu_read", content: "x" }] } });
const close = (t: number) => [j({ type: "assistant", timestamp: iso(t), message: { stop_reason: "end_turn", content: [{ type: "text", text: "done" }] } }),
  j({ type: "system", subtype: "turn_duration", timestamp: iso(t + 0.5), durationMs: 500 })];
const head = [j({ type: "agent-name", agentName: "orion" }), j({ type: "user", timestamp: iso(T), message: { content: "go" } })];
// the three launched 15 s apart, each done within half a minute; then the agent reads a file and ends its turn
const launches = AGENTS.flatMap((a, k) => launch(a, k, T + 1 + 15 * k));
const notices = AGENTS.flatMap((a, k) => queued(a, k, T + 21 + 6 * k));
const tail = [read(T + 60), readRes(T + 60.5), ...close(T + 62)];

const fileAt = (lines: string[], now: number) => {
  const h = mkdtempSync(join(SCRATCH, "home-")), p = join(h, "projects", "p");
  mkdirSync(p, { recursive: true });
  writeFileSync(join(p, `${S}.jsonl`), lines.join("\n") + "\n");
  const r = new Reader([h], async () => ({}));
  r.scan(now, 8 << 20);
  return gather({ now, sessions: r.sessions.values(), herdr: null, bridge: null }).agents.find((a) => a.lane === "orion")!;
};
const NOW = T + 62 + 600;

describe("background sub-agents whose notices are written before their launches", () => {
  it("leave no job open: ten minutes after its turn ended the agent is idle, with no job", () => {
    const o = fileAt([...head, ...notices, ...launches, ...tail], NOW);
    expect(o.jobs).toEqual([]);
    expect(o.activity).toBe("idle");
  });
  it("read in the usual order (each notice after its launch) the same: no job, idle", () => {
    const o = fileAt([...head, ...launches, ...notices, ...tail], NOW);
    expect(o.jobs).toEqual([]);
    expect(o.activity).toBe("idle");
  });
  it("a sub-agent still running (its notice not yet written) stays a job", () => {
    const o = fileAt([...head, ...notices.slice(0, 6), ...launches, ...tail], NOW);
    expect(o.jobs.map((x) => x.tool)).toEqual(["Agent"]);
  });
});
