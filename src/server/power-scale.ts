// OVERLAY 8'S SCALE FROM A SPAN OF EVENTS (tests/power-scale.test.ts): the one attribution is run over the events as the
// server runs it (each event fed, settling at its time); every SAMPLE_S its window (the overlay's 15 minutes) is read, and
// each station that drew in it is one sample of $ an hour. The 75th and 95th percentiles of those samples are amber and red.
// src/web/power-scale.json holds the shipped defaults, plain round numbers; a fork can run this over its own events and
// write its own there.
import { Attribution, SETTLE_S } from "./attribution.js";
import type { ContractEvent } from "./builder.js";
import type { FileFacts } from "./agents.js";
import { POWER_WINDOW_S } from "./power.js";

/** How often the window is read, seconds. */
export const SAMPLE_S = 300;

/** The `q` quantile (0..1) of `xs`, linear between the two nearest ranks; NaN for none. */
export function quantile(xs: readonly number[], q: number): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b), at = (s.length - 1) * q, lo = Math.floor(at), hi = Math.ceil(at);
  return s[lo] + (s[hi] - s[lo]) * (at - lo);
}

/** Every station's $ an hour in each window that it drew in, read every SAMPLE_S over [from, to], from `events` in time order. */
export function stationSamples(events: readonly ContractEvent[], files: FileFacts, from: number, to: number): number[] {
  const a = new Attribution(files), out: number[] = [];
  let next = from + POWER_WINDOW_S;
  const read = (t: number) => { for (const s of a.window(t, POWER_WINDOW_S).stations.values()) if (s.usd > 0) out.push((s.usd * 3600) / POWER_WINDOW_S); };
  for (const e of events) {
    // (each window read once everything up to it is in: its messages settled by their own agents, or the fallback)
    while (e.t > next + SETTLE_S && next <= to) { a.settle(next + SETTLE_S); read(next); next += SAMPLE_S; }
    a.fed(e);
  }
  for (; next <= to; next += SAMPLE_S) { a.settle(next + SETTLE_S); read(next); }
  return out;
}

/** OVERLAY 7'S SAMPLES (slice 4): every agent's own tokens a minute, its stations summed, in each window it spent
 *  in, read every SAMPLE_S over [from, to] as stationSamples reads them (the same attribution, the same window). */
export function heatSamples(events: readonly ContractEvent[], files: FileFacts, from: number, to: number): number[] {
  const a = new Attribution(files), out: number[] = [];
  let next = from + POWER_WINDOW_S;
  const read = (t: number) => {
    const lanes = new Map<string, number>();
    for (const s of a.window(t, POWER_WINDOW_S).stations.values()) for (const [lane, n] of s.tokensBy) lanes.set(lane, (lanes.get(lane) ?? 0) + n);
    for (const n of lanes.values()) if (n > 0) out.push((n * 60) / POWER_WINDOW_S);
  };
  for (const e of events) {
    while (e.t > next + SETTLE_S && next <= to) { a.settle(next + SETTLE_S); read(next); next += SAMPLE_S; }
    a.fed(e);
  }
  for (; next <= to; next += SAMPLE_S) { a.settle(next + SETTLE_S); read(next); }
  return out;
}

/** Overlay 7's top: the hottest of the agents' samples (each agent's tokens a minute in a window), to the hundred tokens a
 *  minute, with how many (the top, not a percentile: a percentile sits under the busiest agents when a few run hot). */
export function heatTopOf(samples: readonly number[]): { top_per_min: number; samples: number } {
  return { top_per_min: Math.round(samples.reduce((m, s) => Math.max(m, s), 0) / 100) * 100, samples: samples.length };
}

/** Amber and red: the 75th and 95th percentile of the samples, in cents rounded, with how many samples they came from. */
export function scaleOf(samples: readonly number[]): { amber_per_h: number; red_per_h: number; samples: number } {
  const r = (x: number) => Math.round(x * 100) / 100;
  return { amber_per_h: r(quantile(samples, 0.75)), red_per_h: r(quantile(samples, 0.95)), samples: samples.length };
}
