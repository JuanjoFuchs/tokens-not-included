// A DIALOG ON A PANE, BOTH WAYS (src/server/dialog.ts): a session whose last turn is recorded over, now sitting on a Claude
// Code dialog (a resumed session's trust dialog writes nothing to its log) while herdr says idle. The screen's word reaches
// both readers: the agent-state document raises its hand, and the stream's fold says it waits for a person, as a
// permission prompt does, though no call of its own is open.
import { describe, expect, it } from "vitest";
import { gather } from "../src/server/agents";
import { adaptLine, newLogState } from "../src/server/claude-code";
import { apply, build, newMemory, type ContractEvent } from "../src/server/builder";
import { DIALOG } from "../src/server/dialog";
import { Fold } from "../src/server/fold";
import { newSession, readLine } from "../src/server/reader";

const T = 1793740000, iso = (t: number) => new Date(t * 1000).toISOString(), j = (o: object) => JSON.stringify(o);
const LOG = [
  j({ type: "agent-name", agentName: "vega" }),
  j({ type: "user", timestamp: iso(T), message: { content: "go" } }),
  j({ type: "assistant", timestamp: iso(T + 1), message: { content: [{ type: "tool_use", id: "toolu_r", name: "Read", input: { file_path: "D:/repo/a.ts" } }] } }),
  j({ type: "user", timestamp: iso(T + 2), message: { content: [{ type: "tool_result", tool_use_id: "toolu_r", content: "ok" }] } }),
  j({ type: "assistant", timestamp: iso(T + 3), message: { stop_reason: "end_turn", content: [{ type: "text", text: "done" }] } }),
  j({ type: "system", subtype: "turn_duration", timestamp: iso(T + 3.5), durationMs: 3500 }),
];
const NOW = T + 300;

function fileSays(word: string) {
  const s = newSession("/logs/s1.jsonl");
  for (const l of LOG) readLine(s, l, NOW);
  return gather({ now: NOW, sessions: [s], herdr: { vega: word }, bridge: null }).agents.find((a) => a.lane === "vega")!;
}
function contractSays(word: string) {
  const st = newLogState("s1"), mem = newMemory(), fold = new Fold(1e12), stream = [];
  for (const e of LOG.flatMap((l) => adaptLine(st, l))) { stream.push(...fold.advance(e.t), e); fold.apply(e); }
  // (the gatherer's step: herdr's word for each named session, src/server/gatherer.ts)
  for (const s of fold.sessions()) if (s.name) fold.setBlocked(s.id, word === "blocked", word === DIALOG);
  stream.push(...fold.advance(NOW));
  stream.forEach((e, i) => apply(mem, { seq: i + 1, harness: "claude-code", schema: 1, ...e } as ContractEvent));
  return build(mem, { now: NOW, bridge: null }).agents.find((a) => a.lane === "vega")!;
}

describe("a dialog on a quiet pane, both ways", () => {
  it("herdr's idle alone: idle both ways", () => {
    expect([fileSays("idle").activity, contractSays("idle").activity]).toEqual(["idle", "idle"]);
  });
  it("a dialog on its screen: waiting both ways, its hand up", () => {
    const f = fileSays(DIALOG), c = contractSays(DIALOG);
    expect([f.activity, c.activity]).toEqual(["waiting", "waiting"]);
    expect(f.up).toBe(true);
  });
});
