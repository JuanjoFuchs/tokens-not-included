// THE TWO TOOLS THAT READ A REAL EVENT LOG THROUGH THE SPIKE'S OWN CODE (scripts/spike_from_log.ts finds a real spike for
// a mock or a check; scripts/trail_size.ts measures what the trail holds). Held on a generated stream: the tools print
// numbers and station keys of the owner's own work, so what they pick and count must be right before anyone reads it.
import { describe, expect, it } from "vitest";
import type { ContractEvent } from "../src/server/builder";
import { spikeIn, wakings } from "../scripts/spike_from_log";
import { eventsOf, fedTo } from "../scripts/trail_size";

const T = 1584774000;
let seq = 0;
const spend = (t: number, tokens: number, file: string, agent = "S1", name = "vega"): ContractEvent[] => {
  const msg = `m${++seq}`;
  return [{ seq, t, agent, name, parent: null, kind: "spend", msg, model: "claude-opus-5-5", tokens: { input: tokens, output: 0, cache_read: 0, cache_write_5m: 0, cache_write_1h: 0 } },
    { seq: ++seq, t, agent, name, parent: null, kind: "call", tool: "Read", op: "read", path: `D:/x/${file}`, runs: [], call: `c${seq}`, msg }];
};
const prompt = (t: number, agent = "S1", name = "vega"): ContractEvent => ({ seq: ++seq, t, agent, name, parent: null, kind: "message", channel: "prompt", from: "person", to: [agent] });
/** Ninety minutes: vega spends a little every five minutes, then reads one file nine times in five; rigel only a little. */
function stream(): ContractEvent[] {
  const out: ContractEvent[] = [];
  for (let m = 0; m < 60; m += 5) { out.push(...spend(T + m * 60 + 30, 2000, "a.ts")); out.push(...spend(T + m * 60 + 40, 1000, "b.ts", "S2", "rigel")); }
  // (a smaller spike half an hour in, with its own turn: five times the usual, where the later one is ninety)
  out.push(prompt(T + 1805)); out.push(...spend(T + 1810, 8000, "c.ts"));
  out.push(prompt(T + 3605));
  for (let i = 0; i < 9; i++) out.push(...spend(T + 3610 + i * 20, 20_000, "build.log"));
  // (the stream runs on, so the bucket after the spike is seen ended and settled)
  for (let m = 65; m < 90; m += 5) out.push(...spend(T + m * 60 + 40, 1000, "b.ts", "S2", "rigel"));
  return out.sort((x, y) => x.t - y.t);
}

describe("the spike a stream holds", () => {
  it("is the bucket furthest over its usual that had a turn running, with its hour: the nine reads, not the steady work", () => {
    const found = spikeIn(stream());
    expect(found).not.toBeNull();
    const { spike, hour } = found!;
    expect(spike.agent).toBe("vega");
    expect(spike.spike).toBe(true);
    expect(Math.round(spike.tokens)).toBe(180_000);
    expect(spike.stations[0]).toMatchObject({ times: 9, tools: [{ tool: "Read", times: 9 }] });
    expect(spike.stations[0].key.endsWith("build.log")).toBe(true);
    expect(spike.turns[0].woke.by).toBe("prompt");
    // (its hour, read at that moment: twelve buckets, the last the spike's own; the smaller spike is one of the others)
    expect(hour).toHaveLength(12);
    expect(hour[11]).toBe(Math.round(spike.tokens));
    expect([...new Set(hour.slice(0, 11).filter((x) => x > 0))].sort((x, y) => x - y)).toEqual([2000, 10_000]);
  });
  it("is none for a stream with no spike, or with a spike no turn ran in", () => {
    const steady = stream().filter((e) => e.t < T + 1800);                       // (the steady half hour before either spike)
    expect(spikeIn(steady)).toBeNull();
    expect(spikeIn(stream().filter((e) => e.kind !== "message"))).toBeNull();
  });
});

describe("how often a waking lands mid-turn", () => {
  it("counts the turns begun while their agent's turn before still ran, by what woke them, and none that followed a reply", () => {
    const reply = (t: number): ContractEvent => ({ seq: ++seq, t, agent: "S1", name: "vega", parent: null, kind: "message", channel: "reply", from: "S1", to: ["person"] });
    const handed = (t: number): ContractEvent => ({ seq: ++seq, t, agent: "S1", name: "vega", parent: null, kind: "result", call: "w", job: "handed" as never });
    const note = (t: number): ContractEvent => ({ seq: ++seq, t, agent: "S1", name: "vega", parent: null, kind: "message", channel: "note", from: "S2", to: ["S1"] });
    // (a prompt; a job handed back mid-turn; a reply; a prompt after the reply; a note mid-turn; and one in the same instant)
    const events = [prompt(T), handed(T + 10), reply(T + 20), prompt(T + 30), note(T + 40), handed(T + 40)];
    expect(wakings(events)).toEqual({ turns: 4, mid_turn: 2, by: { prompt: { turns: 2, mid_turn: 0 }, job: { turns: 1, mid_turn: 1 }, message: { turns: 1, mid_turn: 1 } } });
  });
});

describe("what the trail held on a stream", () => {
  it("reads a log's lines in order and counts the ones that are no JSON", () => {
    const text = stream().slice(0, 4).map((e) => JSON.stringify(e)).join("\n") + "\nnot json\n\n";
    expect(eventsOf(text)).toMatchObject({ skipped: 1, events: { length: 4 } });
  });
  it("says where it was fullest: the most calls at once, and stopping there holds exactly that many", () => {
    const events = stream(), all = fedTo(events), calls = events.filter((e) => e.kind === "call").length;
    // (ninety minutes is inside the two hours kept: fullest at the last call, holding every one)
    expect(all.peak.calls).toBe(calls);
    expect(events[all.peak.at].kind).toBe("call");
    expect(fedTo(events, all.peak.at).trail.size().calls).toBe(calls);
    expect(fedTo(events, 9).trail.size().calls).toBe(events.slice(0, 10).filter((e) => e.kind === "call").length);
  });
  it("the fullest moment is not the last: ten calls, then one three hours on, was fullest at the tenth", () => {
    const events = [...Array.from({ length: 10 }, (_, i) => spend(T + i, 100, "a.ts")).flat(), ...spend(T + 3 * 3600, 100, "a.ts")];
    const { peak, trail } = fedTo(events);
    expect([peak.calls, peak.t, trail.size().calls]).toEqual([10, T + 9, 1]);
  });
});
