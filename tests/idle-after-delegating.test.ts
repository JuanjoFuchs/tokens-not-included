// AN IDLE LEAD IS IDLE SINCE ITS SUB-AGENTS' LAST WORK, NOT ITS OWN LAST CALL (the rule: "one shared
// rule like carriedSince, an idle lead's since never predates its sub-agents' last work (their last write or the ending
// notice), in both readers"). With the idle grace dated by the record's since (the world), a lead whose own last
// call was minutes back, and whose sub-agent wrote its final answer just now, would head for coffee the moment it went idle.
// The same log through both readers: a lead launches a background sub-agent and waits; the sub-agent calls once, then
// writes its answer a minute later; the lead's notice comes, and it replies and goes idle.
import { describe, expect, it } from "vitest";
import { gather } from "../src/server/agents";
import { adaptLine, newLogState } from "../src/server/claude-code";
import { apply, build, newMemory, type ContractEvent } from "../src/server/builder";
import { Fold } from "../src/server/fold";
import { newSession, readLine } from "../src/server/reader";

const T = 1793740000, iso = (t: number) => new Date(t * 1000).toISOString(), j = (o: object) => JSON.stringify(o);
const use = (t: number, id: string, name: string, input: object, side = false) => j({ type: "assistant", timestamp: iso(t), ...(side ? { isSidechain: true } : {}), message: { content: [{ type: "tool_use", id, name, input }] } });
const res = (t: number, id: string, content: string, side = false) => j({ type: "user", timestamp: iso(t), ...(side ? { isSidechain: true } : {}), message: { content: [{ type: "tool_result", tool_use_id: id, content }] } });
// (a turn's closing text, as the harness writes it: `stop_reason: end_turn`)
const text = (t: number, side = false) => j({ type: "assistant", timestamp: iso(t), ...(side ? { isSidechain: true } : {}), message: { stop_reason: "end_turn", content: [{ type: "text", text: "done" }] } });
const LEAD = [
  j({ type: "user", timestamp: iso(T), message: { content: "go" } }),
  use(T + 1, "toolu_r", "Read", { file_path: "D:/repo/a.ts" }), res(T + 2, "toolu_r", "ok"),
  use(T + 5, "toolu_ag", "Agent", { description: "x", prompt: "y", run_in_background: "true" }),
  res(T + 6, "toolu_ag", "Async agent launched successfully.\nagentId: a1 (internal ID)"),
  text(T + 7),
  // the sub-agent's end: its notice, then the lead's reply
  j({ type: "user", timestamp: iso(T + 71), message: { content: "<task-notification>\n<task-id>a1</task-id>\n<tool-use-id>toolu_ag</tool-use-id>\n<status>completed</status>\n</task-notification>" } }),
  text(T + 75),
  // (the harness's own end of turn, as every turn's last record)
  j({ type: "system", subtype: "turn_duration", timestamp: iso(T + 75.5), durationMs: 4500 }),
];
const SUB = [use(T + 10, "toolu_s", "Edit", { file_path: "D:/repo/b.ts", old_string: "a", new_string: "b" }, true), res(T + 11, "toolu_s", "ok", true), text(T + 70, true)];
const NOW = T + 80;

function fileSays() {
  const s = newSession("/logs/s1.jsonl");
  readLine(s, j({ type: "agent-name", agentName: "vega" }), NOW);
  for (const l of LEAD) readLine(s, l, NOW);
  for (const l of SUB) readLine(s, l, NOW, true);
  return gather({ now: NOW, sessions: [s], herdr: null, bridge: null }).agents.find((a) => a.lane === "vega")!;
}
function contractSays() {
  // (the sub-agent's id is its agentId, the one its launch's result and its notice name)
  const st = newLogState("s1"), sub = newLogState("a1", { parent: "s1" }), mem = newMemory(), fold = new Fold(1e12), stream = [];
  const evs = [...[j({ type: "agent-name", agentName: "vega" }), ...LEAD].flatMap((l) => adaptLine(st, l)), ...SUB.flatMap((l) => adaptLine(sub, l))];
  for (const e of [...evs].sort((x, y) => x.t - y.t)) { stream.push(...fold.advance(e.t), e); fold.apply(e); }
  stream.push(...fold.advance(NOW));
  stream.forEach((e, i) => apply(mem, { seq: i + 1, harness: "claude-code", schema: 1, ...e } as ContractEvent));
  return build(mem, { now: NOW, bridge: null }).agents.find((a) => a.lane === "vega")!;
}

describe("a lead idle after delegating", () => {
  it("is idle since its sub-agent's end, both ways, not its own last call", () => {
    const f = fileSays(), c = contractSays();
    expect([f.activity, c.activity]).toEqual(["idle", "idle"]);
    // its end, T+71: the contract's agent_end, the file's notice (both readers' last word on it; its answer's text at T+70 is
    // no event of its own). Before the rule both said T+11, its last call's result
    expect(c.since).toBe(T + 71);
    expect(f.since).toBe(T + 71);
  });
});
