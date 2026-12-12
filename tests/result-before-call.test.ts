// A RESULT READ BEFORE ITS CALL (AC11 chunk 2: the replay wrote an agent's say call after its own result; live logs
// keep the order, but a reader shouldn't leave a call open forever when they don't): the call, once read, is closed by the
// result already seen, so it never holds its agent at work for CALL_MAX_S.
import { describe, expect, it } from "vitest";
import { adaptLine, newLogState } from "../src/server/claude-code";
import { apply, build, newMemory, type ContractEvent } from "../src/server/builder";

const T = 1584774000, iso = (t: number) => new Date(t * 1000).toISOString();
const call = (t: number) => JSON.stringify({ type: "assistant", timestamp: iso(t), message: { content: [{ type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "git status" } }] } });
const result = (t: number) => JSON.stringify({ type: "user", timestamp: iso(t), message: { content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "ok" }] } });

describe("a result before its call", () => {
  it("in order: a call, then its result, closing it", () => {
    const st = newLogState("s1");
    const evs = [...adaptLine(st, call(T)), ...adaptLine(st, result(T + 3))];
    expect(evs.filter((e) => e.call === "toolu_1").map((e) => [e.kind, e.outcome ?? null])).toEqual([["call", null], ["result", "ok"]]);
  });
  it("out of order: the call, once read, is closed by the result seen before it", () => {
    const st = newLogState("s1");
    const evs = [...adaptLine(st, result(T + 3)), ...adaptLine(st, call(T))];
    // (its result as read first, for a reader with no call to close; then the call, and its end again, after it)
    const mine = evs.filter((e) => e.call === "toolu_1");
    expect(mine.map((e) => e.kind)).toEqual(["result", "call", "result"]);
    expect(mine[2].outcome).toBe("ok");
    expect(st.calls["toolu_1"]).toBeUndefined();          // not left open
  });
  it("and the builder reads that call closed: nothing of its own open, so not at work for it", () => {
    const st = newLogState("s1"), mem = newMemory();
    const evs = [...adaptLine(st, result(T + 3)), ...adaptLine(st, call(T))];
    evs.forEach((e, i) => apply(mem, { seq: i + 1, harness: "claude-code", schema: 1, ...e } as ContractEvent));
    const doc = build(mem, { now: T + 60, bridge: null });
    const a = doc.agents.find((x) => x.lane === "s1")!;
    expect(a.recent.every((d) => !d.open)).toBe(true);
  });
  it("a result whose call never comes (from before the window) is forgotten after a while", () => {
    const st = newLogState("s1");
    adaptLine(st, result(T));
    adaptLine(st, JSON.stringify({ type: "user", timestamp: iso(T + 700), message: { content: [{ type: "tool_result", tool_use_id: "toolu_2", content: "ok" }] } }));
    expect(Object.keys(st.early ?? {})).toEqual(["toolu_2"]);
  });
});
