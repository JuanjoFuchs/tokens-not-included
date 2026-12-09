// AN OPENED BUCKET FROM A REAL EVENT LOG (src/server/spike.ts spikeOf, src/web/heat.ts spikeRows): for a mock or a check
// of how a real spike reads. Fed a gatherer's event log through the real attribution and trail, it finds the hour-end
// moments where some agent's last bucket is marked a spike, takes the one furthest over its usual, and prints the
// server's answer and the rows the page would word from it.
// It prints station keys (a file's place inside its repository, a command's name), tool names and numbers: what the
// colony already draws. No repository is known here, so every file is keyed as scratch work by its name.
//
// Usage (node 22, from the repository's root):
//   npx esbuild scripts/spike_from_log.ts --bundle --platform=node --format=esm --outfile=<tmp>/spike_from_log.mjs
//   node <tmp>/spike_from_log.mjs <events/2026-12-05.jsonl>
import { readFileSync } from "node:fs";
import { Attribution, SETTLE_S } from "../src/server/attribution";
import type { ContractEvent } from "../src/server/builder";
import { spikeOf, Trail, type Spike } from "../src/server/spike";
import { spikeRows } from "../src/web/heat";

const STEP_S = 300;

/** THE SPIKE FURTHEST OVER ITS USUAL IN A STREAM, with the hour it stood in: every five minutes of the stream's own
 *  time, each lane's bucket that ended a settle ago is opened; of those marked spikes that had a turn running, the one
 *  most times its usual is kept, with its whole hour read then. Null: the stream has none. */
export function spikeIn(events: readonly ContractEvent[]): { spike: Spike; hour: number[] } | null {
  const a = new Attribution(() => ({ repo: null, note: null })), trail = new Trail((e) => a.stationsOf(e));
  const world = { floors: [] } as never;
  let best: Spike | null = null, edge = -Infinity, hour: number[] = [];
  const lanes = new Set<string>();
  for (const e of events) {
    a.fed(e); trail.fed(e);
    if (e.agent) lanes.add(a.laneOf(e.agent));
    if (!Number.isFinite(e.t) || e.t - edge < STEP_S) continue;
    // (every five minutes of the stream: each lane's bucket that ended a settle ago, so its messages have landed)
    edge = e.t;
    const now = e.t - SETTLE_S;
    for (const lane of lanes) {
      const s = spikeOf(world, a, trail, { agent: lane }, 11, now);
      if (s.spike && s.turns.length && (!best || (s.times_usual ?? 0) > (best.times_usual ?? 0))) {
        best = s;
        // (its whole hour, read now: two hours on, the attribution will have let it go)
        hour = Array.from({ length: 12 }, (_, b) => Math.round(spikeOf(world, a, trail, { agent: lane }, b, now).tokens));
      }
    }
  }
  return best ? { spike: best, hour } : null;
}

/** HOW OFTEN A WAKING LANDS MID-TURN: a turn ends at its agent's reply, its end, or its next waking, so a job handed
 *  back or a message arriving while the agent is still at work ends that turn and begins another, and one stretch of work
 *  reads as two. Of a stream's turns, how many began while their agent's turn before was still running, by what woke
 *  them. Read off the real trail as it is fed: a new turn for an agent that had one open just before. */
export function wakings(events: readonly ContractEvent[]): { turns: number; mid_turn: number; by: Record<string, { turns: number; mid_turn: number }> } {
  const a = new Attribution(() => ({ repo: null, note: null })), trail = new Trail((e) => a.stationsOf(e));
  const out = { turns: 0, mid_turn: 0, by: {} as Record<string, { turns: number; mid_turn: number }> };
  for (const e of events) {
    // (read before the event is fed: the trail ends the open turn in place when the new one begins)
    const before = e.agent ? trail.turnsIn(-Infinity, Infinity).filter((t) => t.agent === e.agent) : [];
    const mid = before.some((t) => t.t1 === null), had = before.length, sameInstant = before.some((t) => t.t0 === e.t);
    a.fed(e); trail.fed(e);
    if (!e.agent) continue;
    const after = trail.turnsIn(-Infinity, Infinity).filter((t) => t.agent === e.agent), born = after[after.length - 1];
    // (a turn begun by this very event: the agent has one more, begun now, and had none begun at this moment)
    if (!born || born.t0 !== e.t || sameInstant || after.length <= had - 1) continue;
    const by = (out.by[born.woke.by] ??= { turns: 0, mid_turn: 0 });
    out.turns++; by.turns++;
    if (mid) { out.mid_turn++; by.mid_turn++; }
  }
  return out;
}

function main(path: string): void {
  const events: ContractEvent[] = readFileSync(path, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
  const found = spikeIn(events);
  if (!found) { console.log(JSON.stringify({ found: false, wakings: wakings(events) })); return; }
  console.log(JSON.stringify({ found: true, wakings: wakings(events), at: new Date(found.spike.to * 1000).toISOString(), hour: found.hour, spike: found.spike, rows: spikeRows(found.spike) }, null, 1));
}

if (process.argv[1]?.endsWith("spike_from_log.mjs")) main(process.argv[2]);
