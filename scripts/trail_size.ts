// HOW MUCH THE TRAIL HOLDS ON A REAL STREAM (src/server/spike.ts Trail: the last two hours' calls and turns, kept in the
// server beside the attribution). Fed a gatherer's own event log, one or more days of it in order, through the real Trail
// and the real Attribution, it says the most calls and turns the trail held at once, when, and what that cost in memory,
// measured: the heap holding a copy of what the trail held at its fullest, against the heap once that is let go.
// It prints numbers only: a count, a time, bytes. No path, name or word of the log is printed.
//
// Usage (node 22, from the repository's root):
//   npx esbuild scripts/trail_size.ts --bundle --platform=node --format=esm --outfile=<tmp>/trail_size.mjs
//   node --expose-gc <tmp>/trail_size.mjs <events/2026-12-05.jsonl> [<another day> ...]
import { readFileSync } from "node:fs";
import { Attribution } from "../src/server/attribution";
import type { ContractEvent } from "../src/server/builder";
import { Trail, TRAIL_MAX_CALLS, TRAIL_MAX_TURNS } from "../src/server/spike";

/** The log's events, in order (a line that is no JSON is skipped and counted). */
export function eventsOf(text: string): { events: ContractEvent[]; skipped: number } {
  const events: ContractEvent[] = [];
  let skipped = 0;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try { events.push(JSON.parse(line)); } catch { skipped++; }
  }
  return { events, skipped };
}

/** Feed `events` through a new attribution and trail, up to and including index `until` (all of them by default); the
 *  trail, and where it was fullest: the event's index and time, and what it held. */
export function fedTo(events: readonly ContractEvent[], until = events.length - 1) {
  // (no repository is known here: every file is placed as scratch work, which changes a station's key, not how many there are)
  const a = new Attribution(() => ({ repo: null, note: null })), trail = new Trail((e) => a.stationsOf(e));
  const peak = { at: -1, t: 0, calls: 0, turns: 0 };
  for (let i = 0; i <= until && i < events.length; i++) {
    a.fed(events[i]); trail.fed(events[i]);
    const s = trail.size();
    if (s.calls > peak.calls) Object.assign(peak, { at: i, t: events[i].t, ...s });
  }
  return { trail, peak };
}

function main(paths: string[]): void {
  if (!paths.length) { console.error("usage: node --expose-gc trail_size.mjs <events.jsonl> [...]"); process.exit(2); }
  const gc = (globalThis as { gc?: () => void }).gc;
  if (!gc) { console.error("run node with --expose-gc: the memory is measured, not guessed"); process.exit(2); }
  const { events, skipped } = eventsOf(paths.map((p) => readFileSync(p, "utf8")).join("\n"));
  // (a log's lines are in the stream's order, which is not always time's: a restart replays older work)
  const calls = events.filter((e) => e.kind === "call").length;
  let lo = Infinity, hi = -Infinity;
  for (const e of events) if (Number.isFinite(e.t)) { lo = Math.min(lo, e.t); hi = Math.max(hi, e.t); }
  const span = hi > lo ? hi - lo : 0;
  const first = fedTo(events);
  // (again, stopping at the fullest moment; what the trail holds then is copied out whole, the trail and the attribution
  // fed beside it are let go, and the heap is read with the copy alone, then without it: the trail's own cost)
  const again = fedTo(events, first.peak.at), size = again.trail.size();
  let kept: unknown = structuredClone({ calls: again.trail.callsIn(-Infinity, Infinity), turns: again.trail.turnsIn(-Infinity, Infinity) });
  (again as { trail: unknown }).trail = null;
  gc(); const withTrail = process.memoryUsage().heapUsed;
  kept = null;
  gc(); const without = process.memoryUsage().heapUsed;
  console.log(JSON.stringify({
    events: events.length, skipped, calls, hours: +(span / 3600).toFixed(2), calls_an_hour: span ? Math.round(calls / (span / 3600)) : null,
    peak: { calls: first.peak.calls, turns: first.peak.turns, at: new Date(first.peak.t * 1000).toISOString() },
    held_when_measured: size,
    bytes: withTrail - without, kept: kept === null,
    caps: { calls: TRAIL_MAX_CALLS, turns: TRAIL_MAX_TURNS }, peak_share_of_cap: +(first.peak.calls / TRAIL_MAX_CALLS).toFixed(3),
  }));
}

if (process.argv[1]?.endsWith("trail_size.mjs")) main(process.argv.slice(2));
