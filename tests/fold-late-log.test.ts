// A LOG READ LATE IS DATED BY ITS OWN RECORDS, NOT BY HOW FAR THE OTHERS HAD GOT (the switch frame's item 2; JJ approved the
// switch "after both fixes"). The gatherer reads its logs a budget at a time, so at a start one step can hold a
// whole log's last ten minutes and a later step another's. In each step the fold works in time order, but its clock had
// already gone past the later log's records, and every state that log set was dated at that clock instead
// (`when = max(at, clock)`). AC11 chunk 2 (fr2): a lane's "working" was dated the moment its log was reached,
// where the file reader, from the same records, had it 575 s before.
//
// Two logs, as two steps: castor's whole log first, then vega's, which began before castor's last record.
import { describe, expect, it } from "vitest";
import { apply, build, newMemory, type ContractEvent } from "../src/server/builder";
import type { Draft } from "../src/server/contract";
import { Fold } from "../src/server/fold";

const T = 1793740000;
const who = (agent: string) => ({ agent, name: agent, parent: null });
const start = (agent: string, t: number) => ({ ...who(agent), t, kind: "agent_start", type: null, desc: null }) as Draft;
const call = (agent: string, t: number, id: string) => ({ ...who(agent), t, kind: "call", tool: "Read", op: "read", path: "D:\\x\\a.ts", cmd: null, sub: null, runs: [], chars: 1, call: id, bg: false }) as Draft;
const result = (agent: string, t: number, id: string) => ({ ...who(agent), t, kind: "result", call: id, ok: true }) as Draft;
const CASTOR = [start("castor", T), call("castor", T + 1, "a1"), result("castor", T + 2, "a1"), call("castor", T + 500, "a2")];
// (vega starts at T + 90 and works from T + 100: its result hands the turn back, so it stays working past NOW)
const VEGA = [start("vega", T + 90), call("vega", T + 100, "b1"), result("vega", T + 110, "b1")];
const NOW = T + 505;

/** Each step as the gatherer's: its drafts in time order, the clock's changes before each moment, then the moment. */
function steps(...batches: Draft[][]): Draft[] {
  const fold = new Fold(1e12), out: Draft[] = [];
  for (const b of batches) {
    for (const d of [...b].sort((x, y) => x.t - y.t)) { out.push(...fold.advance(d.t)); fold.apply(d); out.push(d); out.push(...fold.advance(d.t)); }
  }
  out.push(...fold.advance(NOW));
  return out;
}
const states = (out: Draft[], agent: string) => out.filter((d) => d.kind === "state" && d.agent === agent).map((d) => [(d as { state: string }).state, d.t - T]);

describe("a log read in a later step is dated by its own records", () => {
  it("read together or apart, vega's states are the same, each at its own time", () => {
    const together = states(steps([...CASTOR, ...VEGA]), "vega");
    expect(together).toEqual([["idle", 90], ["working", 100]]);
    expect(states(steps(CASTOR, VEGA), "vega")).toEqual(together);
  });

  it("and the builder, from that stream, has vega working since its own first call", () => {
    const mem = newMemory();
    steps(CASTOR, VEGA).forEach((d, i) => apply(mem, { seq: i + 1, harness: "claude-code", schema: 1, ...d } as ContractEvent));
    expect(build(mem, { now: NOW, bridge: null }).agents.find((a) => a.lane === "vega")).toMatchObject({ activity: "working", since: T + 100 });
  });

  it("castor, read first, is as it was", () => {
    expect(states(steps(CASTOR, VEGA), "castor")).toEqual(states(steps([...CASTOR, ...VEGA]), "castor"));
  });
});
