// THE ONE ATTRIBUTION (the overlay Decision, JJ: "the math should be one, right? ... it's just how do
// we represent it is what changes between overlays"; then: "let us begin implementation of eight"). Ported from the
// mock the owner ruled on: every assistant message's cost lands on the station call it ends in, split evenly
// over its calls; a message with no call (or none anything can place) is carried to the agent's next placed call; what is
// still carried is unplaced, never dropped. Agents own no spend. Each share keeps its message's time, so a window counts spend
// when it was spent. Fed the gatherer's stream, in order, as the station counter is.
import { describe, expect, it } from "vitest";
import { Attribution, priceOf, SETTLE_S } from "../src/server/attribution";
import type { ContractEvent } from "../src/server/builder";
import { scratchId } from "../src/server/kinds";

const T = 1793740000;
const files = (p: string) => (p.startsWith("D:/w/shop/") ? { repo: "shop", note: null, rel: p.slice("D:/w/shop/".length) } : { repo: null, note: null });
let seq = 0;
const tok = (input: number, output = 0, cache_read = 0, w5 = 0, w1h = 0) => ({ input, output, cache_read, cache_write_5m: w5, cache_write_1h: w1h });
const spend = (agent: string, t: number, msg: string, tokens = tok(1_000_000), model = "claude-opus-5-5"): ContractEvent =>
  ({ seq: ++seq, t, agent, name: agent === "S1" ? "vega" : null, parent: agent === "A1" ? "S1" : null, kind: "spend", msg, model, tokens });
const read = (agent: string, t: number, msg: string, file: string, call = `c${seq + 1}`): ContractEvent =>
  ({ seq: ++seq, t, agent, name: agent === "S1" ? "vega" : null, parent: agent === "A1" ? "S1" : null, kind: "call", tool: "Read", op: "read", path: `D:/w/shop/${file}`, runs: [], call, msg });
const git = (agent: string, t: number, msg: string, sub: string): ContractEvent =>
  ({ seq: ++seq, t, agent, name: "vega", parent: null, kind: "call", tool: "Bash", op: "run", path: null, cmd: "git", sub, runs: [["git", sub]], call: `g${seq + 1}`, msg });
const OPUS_1M_IN = 4;   // Opus 5.5's list price, a million input tokens: 4 dollars

describe("the one attribution", () => {
  it("prices a message by its model's list price, every token kind its own rate", () => {
    expect(priceOf("claude-opus-5-5", tok(1e6, 1e6, 1e6, 1e6, 1e6))).toBeCloseTo(4 + 20 + 0.2 + 5 + 8);
    expect(priceOf("claude-sonnet-5-5", tok(1e6, 1e6, 1e6))).toBeCloseTo(2 + 10 + 0.1);
    expect(priceOf("claude-fable-5-2", tok(1e6, 1e6))).toBeCloseTo(8 + 40);
    // (Haiku 5.5 by its prompt's length: up to 100K tokens, and over)
    expect(priceOf("claude-haiku-5-5", tok(50_000, 1e6, 50_000))).toBeCloseTo(0.005 + 0.5 + 0.0005);
    expect(priceOf("claude-haiku-5-5", tok(50_000, 1e6, 60_000))).toBeCloseTo(0.025 + 2.5 + 0.003);
  });

  // NO MODEL PRICED AS ANOTHER: a model the table doesn't price is reported, by model, as
  // tokens unpriced; it is never charged at Opus' price, nor at any station
  it("a model with no price is reported unpriced, its tokens by model, and charged nowhere", () => {
    const a = new Attribution(files);
    a.event(spend("S1", T, "m1", tok(1_000_000, 500), "claude-new-9"));
    a.event(read("S1", T, "m1", "src/a.ts"));
    a.event(spend("S1", T + 1, "m2", tok(1_000_000)));
    a.event(read("S1", T + 1, "m2", "src/b.ts"));
    a.settle(T + 1 + SETTLE_S + 1);
    const w = a.window(T + 60, 900);
    expect(priceOf("claude-new-9", tok(1e6))).toBeNull();
    expect(w.stations.get("shop|o|src/a.ts")).toBeUndefined();
    expect(w.stations.get("shop|o|src/b.ts")?.usd).toBeCloseTo(OPUS_1M_IN);
    expect(w.unpriced.get("claude-new-9")).toBe(1_000_500);
    expect(w.unplacedUsd).toBe(0);
  });

  it("a message's cost lands on the station its call works, split evenly over its calls", () => {
    const a = new Attribution(files);
    a.event(spend("S1", T, "m1"));
    a.event(read("S1", T, "m1", "src/a.ts"));
    a.event(read("S1", T, "m1", "src/b.ts"));
    a.settle(T + SETTLE_S + 1);
    const w = a.window(T + 60, 900);
    expect(w.stations.get("shop|o|src/a.ts")?.usd).toBeCloseTo(OPUS_1M_IN / 2);
    expect(w.stations.get("shop|o|src/b.ts")?.usd).toBeCloseTo(OPUS_1M_IN / 2);
    expect(w.stations.get("shop|o|src/a.ts")?.by.get("vega")).toBeCloseTo(OPUS_1M_IN / 2);
    expect(w.unplacedUsd).toBe(0);
  });

  it("a message with no call is carried to the agent's next placed call, at its own time; none is ever lost", () => {
    const a = new Attribution(files);
    a.event(spend("S1", T, "m1"));                                   // plain text: no call
    a.event(spend("S1", T + 30, "m2", tok(500_000)));
    a.event(git("S1", T + 30, "m2", "log"));
    a.settle(T + 30 + SETTLE_S + 1);
    const st = a.window(T + 60, 900).stations.get("$ git|m|log")!;
    expect(st.usd).toBeCloseTo(OPUS_1M_IN + OPUS_1M_IN / 2);
    // (the carried share keeps its own time: a window that starts after it leaves it out)
    // (from T+15: the carried message at T is out, the call's own at T+30 in)
    expect(a.window(T + 15 + 900, 900).stations.get("$ git|m|log")?.usd).toBeCloseTo(OPUS_1M_IN / 2);
  });

  it("a sub-agent's message lands on its own calls' stations, for its main session's lane", () => {
    const a = new Attribution(files);
    a.event(spend("S1", T, "m0", tok(0)));   // (the main session is known by name first)
    a.event(spend("A1", T, "m1"));
    a.event(read("A1", T, "m1", "src/sub.ts"));
    a.settle(T + SETTLE_S + 1);
    expect(a.window(T + 60, 900).stations.get("shop|o|src/sub.ts")?.by.get("vega")).toBeCloseTo(OPUS_1M_IN);
  });

  it("what is still carried (no call came after it) is unplaced and reported, never dropped", () => {
    const a = new Attribution(files);
    a.event(spend("S1", T, "m1"));
    a.settle(T + SETTLE_S + 1);
    const w = a.window(T + 60, 900);
    expect(w.stations.size).toBe(0);
    expect(w.unplacedUsd).toBeCloseTo(OPUS_1M_IN);
  });

  // POWER'S OWN STATIONS (the placement breakdown): a call nothing places costs at its tool on the `$ tools`
  // floor, and a brief at Command Bridge's `brief`; the world draws neither, and the watch keeps only its own
  it("a call nothing places is at its tool on the tools floor, a brief at command-bridge's brief; neither carried", () => {
    const a = new Attribution(files);
    a.event(spend("S1", T, "m1"));
    a.event({ seq: ++seq, t: T, agent: "S1", name: "vega", parent: null, kind: "call", tool: "Write", op: "write", path: "elsewhere/x.ts", runs: [], call: "u1", msg: "m1" });
    a.event(spend("S1", T + 1, "m2"));
    a.event({ seq: ++seq, t: T + 1, agent: "S1", name: "vega", parent: null, kind: "call", tool: "Bash", op: "run", path: null, cmd: "command-bridge", sub: "brief", runs: [["command-bridge", "brief"]], call: "b1", msg: "m2" });
    a.event(spend("S1", T + 2, "m3"));
    a.event(git("S1", T + 2, "m3", "log"));
    a.settle(T + 2 + SETTLE_S + 1);
    const w = a.window(T + 60, 900);
    expect(w.stations.get("$ tools|m|Write")?.usd).toBeCloseTo(OPUS_1M_IN);
    expect(w.stations.get("$ command-bridge|m|brief")?.usd).toBeCloseTo(OPUS_1M_IN);
    expect(w.stations.get("$ git|m|log")?.usd).toBeCloseTo(OPUS_1M_IN);
    expect(w.unplacedUsd).toBe(0);
  });

  // SCRATCH IS A PLACE (the scratch floor, src/server/kinds.ts): a file outside every repository costs at its own key on
  // that floor, by its whole path, no longer at its tool; whether that is its box or the pile is the world's (power.ts drawnKey)
  it("a write of a file outside every repo costs on the scratch floor, by its path, not at its tool", () => {
    const a = new Attribution(files);
    a.event(spend("S1", T, "m1"));
    a.event({ seq: ++seq, t: T, agent: "S1", name: "vega", parent: null, kind: "call", tool: "Write", op: "write", path: "C:\\tmp\\pad\\x.ts", runs: [], call: "s1", msg: "m1" });
    a.settle(T + SETTLE_S + 1);
    const w = a.window(T + 60, 900);
    expect(w.stations.get(`~ scratch|o|${scratchId("C:/tmp/pad/x.ts")}`)?.usd).toBeCloseTo(OPUS_1M_IN);
    expect([w.stations.has("$ tools|m|Write"), w.unplacedUsd]).toEqual([false, 0]);
  });

  it("a read of a background job's output is placed where the call that launched the job was", () => {
    const a = new Attribution(files);
    a.event(spend("S1", T, "m1"));
    a.event({ ...git("S1", T, "m1", "log"), call: "launch1", bg: true });
    a.event(spend("S1", T + 60, "m2"));
    a.event({ seq: ++seq, t: T + 60, agent: "S1", name: "vega", parent: null, kind: "call", tool: "Read", op: "read", path: "C:/tmp/tasks/b1.output", runs: [], call: "r1", msg: "m2", output_of: "launch1" });
    a.settle(T + 60 + SETTLE_S + 1);
    expect(a.window(T + 120, 900).stations.get("$ git|m|log")?.usd).toBeCloseTo(2 * OPUS_1M_IN);
  });

  // ONE MESSAGE, ONE COST, HOWEVER OFTEN ITS SPEND COMES (two points): the gatherer's once-only
  // memory can lose a message mid-way across a restart, so its spend can come again; and a harness that streamed growing
  // usage would send a larger one. Kept by message id, the largest: a repeat never counts twice
  it("a message's spend that comes again (a gatherer restart), before or after it settled, is counted once", () => {
    const a = new Attribution(files);
    a.event(spend("S1", T, "m1"));
    a.event(read("S1", T, "m1", "src/a.ts"));
    a.event(spend("S1", T, "m1"));                                   // again, before it settled: it settles nothing
    a.event(spend("S1", T + 2, "m2"));
    a.event(read("S1", T + 2, "m2", "src/b.ts"));
    a.settle(T + 2 + SETTLE_S + 1);
    a.event(spend("S1", T, "m1"));                                   // again, after (a restart's replay)
    a.settle(T + 2 * SETTLE_S + 10);
    const w = a.window(T + 60, 900);
    expect(w.stations.get("shop|o|src/a.ts")?.usd).toBeCloseTo(OPUS_1M_IN);
    expect(w.stations.get("shop|o|src/b.ts")?.usd).toBeCloseTo(OPUS_1M_IN);
    expect(w.unplacedUsd).toBe(0);
  });

  it("a message whose usage grows is counted at its largest, before or after it settled", () => {
    const a = new Attribution(files);
    a.event(spend("S1", T, "m1", tok(1_000_000)));
    a.event(read("S1", T, "m1", "src/a.ts"));
    a.event(spend("S1", T, "m1", tok(2_000_000)));
    a.settle(T + SETTLE_S + 1);
    expect(a.window(T + 60, 900).stations.get("shop|o|src/a.ts")?.usd).toBeCloseTo(2 * OPUS_1M_IN);
    a.event(spend("S1", T, "m1", tok(3_000_000)));                    // larger still, once settled
    a.event(spend("S1", T, "m1", tok(1_000_000)));                    // a smaller repeat changes nothing
    expect(a.window(T + 60, 900).stations.get("shop|o|src/a.ts")?.usd).toBeCloseTo(3 * OPUS_1M_IN);
  });

  // FOUR MORE (slice 2 verification): a chain's part split over its stages; a new message settles the
  // agent's previous one at once; a station's calls count a call once, however many stages it has, and a carried share none
  it("a chain's part is split evenly over its stages, and counts as one call at all of them together", () => {
    const a = new Attribution(files);
    a.event(spend("S1", T, "m1"));
    a.event({ ...git("S1", T, "m1", "status"), runs: [["git", "status"], ["git", "log"]] });
    a.event(read("S1", T, "m1", "src/a.ts"));
    a.settle(T + SETTLE_S + 1);
    const w = a.window(T + 60, 900);
    expect(w.stations.get("$ git|m|status")?.usd).toBeCloseTo(OPUS_1M_IN / 4);
    expect(w.stations.get("$ git|m|log")?.usd).toBeCloseTo(OPUS_1M_IN / 4);
    expect(w.stations.get("shop|o|src/a.ts")?.usd).toBeCloseTo(OPUS_1M_IN / 2);
    expect((w.stations.get("$ git|m|status")?.calls ?? 0) + (w.stations.get("$ git|m|log")?.calls ?? 0)).toBeCloseTo(1);
  });

  it("an agent's new message settles its previous one at once, before SETTLE_S", () => {
    const a = new Attribution(files);
    a.event(spend("S1", T, "m1"));
    a.event(read("S1", T, "m1", "src/a.ts"));
    a.event(spend("S1", T + 1, "m2"));
    expect(a.window(T + 1, 900).stations.get("shop|o|src/a.ts")?.usd).toBeCloseTo(OPUS_1M_IN);
  });

  // A MESSAGE'S RECORDS SPREAD, AND OTHER AGENTS WORK MEANWHILE (measured: median 2.2 s, p95 13.3 s, max 34 s on
  // the recorded logs): it settles when its own agent moves past it, a result of one of its calls or its next message, never
  // because another agent's event came along
  it("a message whose call comes 20 s after its usage, another agent busy meanwhile, still pays its call", () => {
    const a = new Attribution(files);
    a.fed(spend("S1", T, "m1"));
    for (let s = 1; s < 20; s += 2) { a.fed(spend("S2", T + s, `o${s}`)); a.fed({ ...git("S2", T + s, `o${s}`, "status"), agent: "S2", name: "rigel" }); }
    a.fed(read("S1", T + 20, "m1", "src/a.ts", "late1"));
    a.fed({ seq: ++seq, t: T + 21, agent: "S1", name: "vega", parent: null, kind: "result", call: "late1", outcome: "ok" } as ContractEvent);
    const w = a.window(T + 22, 900);
    expect(w.stations.get("shop|o|src/a.ts")?.usd).toBeCloseTo(OPUS_1M_IN);
    expect(w.unplacedUsd).toBe(0);
  });

  it("a result of one of its calls settles the message at once; a text-only one waits for its agent's next, or the fallback", () => {
    const a = new Attribution(files);
    a.fed(spend("S1", T, "m1"));
    a.fed(read("S1", T, "m1", "src/a.ts", "c1"));
    expect(a.window(T + 1, 900).stations.size).toBe(0);
    a.fed({ seq: ++seq, t: T + 1, agent: "S1", name: "vega", parent: null, kind: "result", call: "c1", outcome: "ok" } as ContractEvent);
    expect(a.window(T + 1, 900).stations.get("shop|o|src/a.ts")?.usd).toBeCloseTo(OPUS_1M_IN);
    // (text only: nobody else's event settles it; its own next message, or SETTLE_S, does)
    a.fed(spend("S1", T + 2, "m2"));
    a.fed(spend("S2", T + 40, "x1"));
    expect(a.window(T + 40, 900).unplacedUsd).toBe(0);
    a.settle(T + 2 + SETTLE_S);
    expect(a.window(T + 70, 900).unplacedUsd).toBeCloseTo(OPUS_1M_IN);
  });

  // (review round 3, gap b: a call event that comes again, a gatherer restart's replay, is one call)
  it("a call id that comes again is counted once, in its cost's split and its station's calls", () => {
    const a = new Attribution(files);
    a.fed(spend("S1", T, "m1"));
    a.fed(read("S1", T, "m1", "src/a.ts", "c1"));
    a.fed(read("S1", T, "m1", "src/a.ts", "c1"));
    a.fed(read("S1", T, "m1", "src/b.ts", "c2"));
    a.fed(spend("S1", T + 1, "m2"));
    const w = a.window(T + 2, 900);
    expect(w.stations.get("shop|o|src/a.ts")?.usd).toBeCloseTo(OPUS_1M_IN / 2);
    expect(w.stations.get("shop|o|src/a.ts")?.calls).toBe(1);
    expect(w.stations.get("shop|o|src/b.ts")?.usd).toBeCloseTo(OPUS_1M_IN / 2);
  });

  it("a carried message lands once: on the next placed call, never again on the call after it", () => {
    const a = new Attribution(files);
    a.event(spend("S1", T, "m1"));                                   // plain text: carried
    a.event(spend("S1", T + 1, "m2"));
    a.event(read("S1", T + 1, "m2", "src/a.ts"));
    a.event(spend("S1", T + 2, "m3"));
    a.event(read("S1", T + 2, "m3", "src/b.ts"));
    a.settle(T + 2 + SETTLE_S + 1);
    const w = a.window(T + 70, 900);
    expect([w.stations.get("shop|o|src/a.ts")?.usd, w.stations.get("shop|o|src/b.ts")?.usd]).toEqual([expect.closeTo(2 * OPUS_1M_IN), expect.closeTo(OPUS_1M_IN)]);
  });
  it("a carried share is no call at the station it lands on", () => {
    const a = new Attribution(files);
    a.event(spend("S1", T, "m1"));
    a.event(spend("S1", T + 1, "m2"));
    a.event(read("S1", T + 1, "m2", "src/a.ts"));
    a.settle(T + 1 + SETTLE_S + 1);
    const st = a.window(T + 60, 900).stations.get("shop|o|src/a.ts")!;
    expect(st.usd).toBeCloseTo(2 * OPUS_1M_IN);
    expect(st.calls).toBe(1);
  });

  it("a message's calls that arrive on later records still share its cost, once", () => {
    const a = new Attribution(files);
    a.event(spend("S1", T, "m1"));
    a.event(read("S1", T, "m1", "src/a.ts"));
    a.event(read("S1", T + 1, "m1", "src/b.ts"));   // (the same message's next record)
    a.event(read("S1", T + 2, "m1", "src/b.ts"));
    a.settle(T + 2 + SETTLE_S + 1);
    const w = a.window(T + 60, 900);
    expect(w.stations.get("shop|o|src/a.ts")?.usd).toBeCloseTo(OPUS_1M_IN / 3);
    expect(w.stations.get("shop|o|src/b.ts")?.usd).toBeCloseTo((2 * OPUS_1M_IN) / 3);
    expect(w.stations.get("shop|o|src/b.ts")?.calls).toBe(2);
  });
});

// A TURN THAT ENDS WITH NO LATER CALL (the owner: "if the session ends and there's no next tool call, it right now goes to an
// unplaced bucket that is not represented on the colony" · "for users without Command Bridge, yes, we would need to draw
// something"): its closing answer to a person, or the session's end, lands what it carried on the last station its calls
// were placed at, where the world draws an agent with no call of its own, so the stations add up to the bill
describe("a turn's last words", () => {
  const reply = (agent: string, t: number): ContractEvent =>
    ({ seq: ++seq, t, agent, name: agent === "S1" ? "vega" : null, parent: null, kind: "message", channel: "reply", to: ["person"], chars: 40 } as unknown as ContractEvent);
  const end = (agent: string, t: number): ContractEvent =>
    ({ seq: ++seq, t, agent, name: agent === "S1" ? "vega" : null, parent: agent === "A1" ? "S1" : null, kind: "agent_end" } as unknown as ContractEvent);

  it("an answer that closes the turn lands on the last station its calls were placed at, as no call of its own", () => {
    const a = new Attribution(files);
    a.event(spend("S1", T, "m1", tok(500_000)));
    a.event(read("S1", T, "m1", "src/a.ts"));
    a.event(spend("S1", T + 5, "m2", tok(500_000)));
    a.event(git("S1", T + 5, "m2", "status"));
    a.event(spend("S1", T + 10, "m3"));                              // the closing text: no call
    a.event(reply("S1", T + 10));
    const w = a.window(T + 11, 900), st = w.stations.get("$ git|m|status")!;
    expect(st.usd).toBeCloseTo(OPUS_1M_IN / 2 + OPUS_1M_IN);
    expect(st.by.get("vega")).toBeCloseTo(OPUS_1M_IN / 2 + OPUS_1M_IN);
    expect(st.calls).toBe(1);                                         // (git status's own call; the answer is none)
    expect(w.stations.get("shop|o|src/a.ts")?.usd).toBeCloseTo(OPUS_1M_IN / 2);
    expect(w.unplacedUsd).toBe(0);
  });
  it("a call with several stations shares the closing answer evenly between them", () => {
    const a = new Attribution(files);
    a.event(spend("S1", T, "m1", tok(0)));
    a.event({ ...git("S1", T, "m1", "status"), runs: [["git", "status"], ["git", "log"]] });
    a.event(spend("S1", T + 5, "m2"));
    a.event(reply("S1", T + 5));
    const w = a.window(T + 6, 900);
    expect([w.stations.get("$ git|m|status")?.usd, w.stations.get("$ git|m|log")?.usd]).toEqual([expect.closeTo(OPUS_1M_IN / 2), expect.closeTo(OPUS_1M_IN / 2)]);
  });
  it("a session's end does the same, a sub-agent's for its main session's lane", () => {
    const a = new Attribution(files);
    a.event(spend("S1", T, "m0", tok(0)));
    a.event(spend("A1", T, "m1", tok(0)));
    a.event(read("A1", T, "m1", "src/sub.ts"));
    a.event(spend("A1", T + 5, "m2"));
    a.event(end("A1", T + 6));
    const w = a.window(T + 7, 900);
    expect([w.stations.get("shop|o|src/sub.ts")?.by.get("vega"), w.unplacedUsd]).toEqual([expect.closeTo(OPUS_1M_IN), 0]);
  });
  it("an agent that never placed a call keeps it unplaced: there is no station it stands at", () => {
    const a = new Attribution(files);
    a.event(spend("S1", T, "m1"));
    a.event(reply("S1", T));
    const w = a.window(T + 1, 900);
    expect([w.stations.size, w.unplacedUsd]).toEqual([0, expect.closeTo(OPUS_1M_IN)]);
  });
  it("lands once: the same answer's spend seen again, or a second end, moves nothing", () => {
    const a = new Attribution(files);
    a.event(spend("S1", T, "m1", tok(0)));
    a.event(read("S1", T, "m1", "src/a.ts"));
    a.event(spend("S1", T + 5, "m2"));
    a.event(reply("S1", T + 5));
    a.event(spend("S1", T + 5, "m2"));                               // (a repeat of its usage)
    a.event(end("S1", T + 6));
    a.settle(T + 6 + SETTLE_S + 1);
    const w = a.window(T + 70, 900);
    expect([w.stations.get("shop|o|src/a.ts")?.usd, w.unplacedUsd]).toEqual([expect.closeTo(OPUS_1M_IN), 0]);
  });
  it("only the agent whose turn ended: another agent's carried message waits for its own next call", () => {
    const a = new Attribution(files);
    a.event(spend("S1", T, "m1", tok(0)));
    a.event(read("S1", T, "m1", "src/a.ts"));
    a.event(spend("S2", T + 1, "n1"));                               // another session's plain text
    a.event(spend("S1", T + 2, "m2"));
    a.event(reply("S1", T + 2));
    const w = a.window(T + 3, 900);
    expect([w.stations.get("shop|o|src/a.ts")?.usd, w.unplacedUsd]).toEqual([expect.closeTo(OPUS_1M_IN), 0]);
    a.settle(T + 1 + SETTLE_S + 1);
    expect(a.window(T + 70, 900).unplacedUsd).toBeCloseTo(OPUS_1M_IN);
  });
});
