// OVERLAY 8'S SCALE FROM A SPAN OF SPEND (src/server/power-scale.ts): the one attribution run over
// a stream, read every 5 minutes, each station that drew in a window one sample of $ an hour; amber and red its 75th and 95th
// percentile.
import { describe, expect, it } from "vitest";
import type { ContractEvent } from "../src/server/builder";
import { heatSamples, heatTopOf, quantile, SAMPLE_S, scaleOf, stationSamples } from "../src/server/power-scale";

const T = 1584774000;
let seq = 0;
const files = (p: string) => (p.startsWith("D:/w/shop/") ? { repo: "shop", note: null, rel: p.slice("D:/w/shop/".length) } : { repo: null, note: null });
const spend = (t: number, msg: string): ContractEvent => ({ seq: ++seq, t, agent: "S1", name: "vega", parent: null, kind: "spend", msg, model: "claude-opus-5-5", tokens: { input: 250_000, output: 0, cache_read: 0, cache_write_5m: 0, cache_write_1h: 0 } });
const read = (t: number, msg: string, file: string): ContractEvent => ({ seq: ++seq, t, agent: "S1", name: "vega", parent: null, kind: "call", tool: "Read", op: "read", path: `D:/w/shop/${file}`, runs: [], call: `r${seq + 1}`, msg });

describe("the scale from a span of spend", () => {
  it("a quantile is linear between the nearest ranks", () => {
    expect(quantile([1, 2, 3, 4, 5], 0.5)).toBe(3);
    expect(quantile([1, 2, 3, 4], 0.75)).toBeCloseTo(3.25);
    expect(quantile([10, 0, 5], 0.95)).toBeCloseTo(9.5);
    expect(quantile([], 0.5)).toBeNaN();
  });

  it("each window read every 5 minutes; each station that drew in it is one $-an-hour sample", () => {
    // ($1 at a.ts at T, then $1 at b.ts at T+600: windows to T+900 hold a.ts, from T+600 b.ts too, past T+900 only b.ts)
    const events = [spend(T, "m1"), read(T, "m1", "a.ts"), spend(T + 600, "m2"), read(T + 600, "m2", "b.ts"), spend(T + 2000, "m3")];
    const s = stationSamples(events, files, T - 900 + SAMPLE_S, T + 1500);
    // a window is (now - 900, now]: reads at T+300 (a), T+600 (a, b), T+900 (b; a's T is 900 back, out), T+1200 (b), T+1500
    // (none; b's T+600 is 900 back): $1 in 15 min is $4 an hour
    expect(s).toHaveLength(5);
    expect(s.every((x) => Math.abs(x - 4) < 1e-9)).toBe(true);
    expect(scaleOf([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21])).toEqual({ amber_per_h: 16, red_per_h: 20, samples: 21 });
  });
});

// OVERLAY 7'S SCALE, THE SAME WAY (slice 4: tests on fixtures only): the one attribution read every 5 minutes, each agent
// that spent in a window one sample of its own tokens a minute, at every station together; full heat at the top, so the
// hottest agent tops out and the rest glow by how near they come
describe("overlay 7's top from a span of tokens", () => {
  const spendAs = (t: number, msg: string, agent: string, name: string, input: number): ContractEvent =>
    ({ seq: ++seq, t, agent, name, parent: null, kind: "spend", msg, model: "claude-opus-5-5", tokens: { input, output: 0, cache_read: 0, cache_write_5m: 0, cache_write_1h: 0 } });
  const readAs = (t: number, msg: string, agent: string, name: string, file: string): ContractEvent =>
    ({ seq: ++seq, t, agent, name, parent: null, kind: "call", tool: "Read", op: "read", path: `D:/w/shop/${file}`, runs: [], call: `r${seq + 1}`, msg });
  it("each agent that spent in a window: one sample of its tokens a minute, its stations summed", () => {
    // (vega 90k at a.ts and 90k at b.ts at T; rigel 45k at a.ts at T: read at T+300 and T+600, both windows hold them all)
    const events = [spendAs(T, "v1", "S1", "vega", 90_000), readAs(T, "v1", "S1", "vega", "a.ts"), spendAs(T, "v2", "S1", "vega", 90_000), readAs(T, "v2", "S1", "vega", "b.ts"),
      spendAs(T, "r1", "S2", "rigel", 45_000), readAs(T, "r1", "S2", "rigel", "a.ts")];
    const s = heatSamples(events, files, T - 900 + SAMPLE_S, T + 600);
    // (180k in 15 minutes is 12k a minute; 45k is 3k)
    expect([...s].sort((a, b) => a - b)).toEqual([3000, 3000, 12000, 12000]);
  });
  // (the top, not a percentile: a percentile sits under the busiest agents when a few run hot)
  it("the top: the hottest agent-window, to the hundred tokens a minute", () => {
    expect(heatTopOf(Array.from({ length: 21 }, (_, i) => (i + 1) * 1000))).toEqual({ top_per_min: 21000, samples: 21 });
    expect(heatTopOf([1234, 5678]).top_per_min).toBe(5700);
    expect(heatTopOf([]).top_per_min).toBe(0);
  });
});
