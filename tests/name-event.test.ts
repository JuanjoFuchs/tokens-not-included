// A SESSION'S NAME REACHES THE STREAM WHEN ITS LOG NAMES IT (AC11 chunk 1: a session's log named it in an
// untimestamped agent-name line, then its main session wrote nothing of its own for 7.5 min while a sub-agent worked;
// the contract carried a name only on a session's next event, so all that time it listed the session by its id and the
// file by its name, and when the name came it was a new lane, its since dated afresh). The name line is its own event now.
import { describe, expect, it } from "vitest";
import { adaptLine, newLogState } from "../src/server/claude-code";
import { apply, build, newMemory, type ContractEvent } from "../src/server/builder";

const T = 1793740000, iso = (t: number) => new Date(t * 1000).toISOString();
const callLine = (t: number, id: string) => JSON.stringify({ type: "assistant", timestamp: iso(t), message: { content: [{ type: "tool_use", id, name: "Bash", input: { command: "git status" } }] } });
const nameLine = (n: string) => JSON.stringify({ type: "agent-name", agentName: n, sessionId: "s1" });

describe("the adapter: an agent-name line is a name event", () => {
  it("a main session named after its first records: one name event, at its last record's time", () => {
    const st = newLogState("s1");
    adaptLine(st, callLine(T, "toolu_1"));
    const out = adaptLine(st, nameLine("vega"));
    expect(out.map((e) => [e.kind, e.name, e.t])).toEqual([["name", "vega", T]]);
  });
  it("the same name again says nothing; a new name says it", () => {
    const st = newLogState("s1");
    adaptLine(st, callLine(T, "toolu_1"));
    adaptLine(st, nameLine("vega"));
    expect(adaptLine(st, nameLine("vega"))).toEqual([]);
    expect(adaptLine(st, nameLine("rigel")).map((e) => [e.kind, e.name])).toEqual([["name", "rigel"]]);
  });
  it("a name before any timestamped record waits for one (its time is that record's): no event of no time", () => {
    const st = newLogState("s1");
    expect(adaptLine(st, nameLine("vega"))).toEqual([]);
    expect(adaptLine(st, callLine(T, "toolu_1")).every((e) => e.name === "vega")).toBe(true);
  });
  it("a sub-agent's log never names its parent", () => {
    const st = newLogState("a1", { parent: "s1" });
    adaptLine(st, callLine(T, "toolu_1"));
    expect(adaptLine(st, nameLine("vega"))).toEqual([]);
  });
});

describe("the builder lists the session by its name as soon as the stream names it", () => {
  it("named at once, not on its next call", () => {
    const mem = newMemory(), ev = (seq: number, e: Partial<ContractEvent>) => ({ seq, harness: "claude-code", schema: 1, parent: null, ...e }) as ContractEvent;
    apply(mem, ev(1, { t: T, agent: "s1", name: null, kind: "call", tool: "Bash", call: "toolu_1", runs: [["git", "status"]], cmd: "git", sub: "status", op: "run" }));
    apply(mem, ev(2, { t: T, agent: "s1", name: "vega", kind: "name" as ContractEvent["kind"] }));
    const doc = build(mem, { now: T + 30, bridge: null });
    expect(doc.agents.map((a) => a.lane)).toEqual(["vega"]);
  });
});
