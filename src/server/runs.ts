// HOW LONG EACH STATION'S CALLS RUN, OVER A WEEK: overlay 6's data (JJ: "like the durations of scripts or of
// commands" · "like the historical and accumulated way so that I can spot scripts that run long"). Fed the gatherer's stream
// in order, as the station counter and the attribution are (counts.ts `liveFeeds`): each call's stations by the one rule
// (attribution.ts `callStations`), and its duration from the result that ends it (`duration_s`, spec 005).
import { callStations } from "./attribution.js";
import type { ContractEvent } from "./builder.js";
import type { FileFacts } from "./agents.js";
import { splitWait, type PendingSpan } from "./permission.js";
import { drawnKey, drawnStations } from "./power.js";
import type { World } from "./world.js";
// (the five bands, one source for the server's runs, the page's overlay and the station clocks)
import { bandOf, RUN_EDGES_S } from "../web/run-bands.js";

/** The window, seconds: a week (JJ: "I agree with one week."). */
export const RUNS_WINDOW_S = 7 * 24 * 3600;
const PRUNE_S = 60;
const LAUNCHERS = new Set(["Agent", "Task"]);
/** THE ENDS THAT ARE A RUN: done, failed, or stopped by the user after running that long. An abandoned call (its end never
 *  written: the session stopped or the log was cut) ran for an unknown part of its time, so a 3 h abandoned test would
 *  paint its station red for a week. */
export const RUN_OUTCOMES: ReadonlySet<string> = new Set(["ok", "error", "interrupted"]);

/** One finished call at one station: its start and how long it ran, seconds. */
interface Run { t: number; s: number }
/** A drawn station's runs in the window: how many, their seconds in all, the median, 9-in-10 and longest, and its seconds in
 *  each band (`bands_s`, fastest first, one a band). */
export interface StationRuns { n: number; total_s: number; p50_s: number; p90_s: number; max_s: number; bands_s: number[] }
export interface WorldRuns { window_s: number; edges_s: readonly number[]; stations: Record<string, StationRuns> }

export class Runs {
  /** Each call begun and not yet ended, by its id. */
  private open = new Map<string, { t: number; keys: string[] }>();
  /** Each run by its station's key, in the order they ended, with the `seq` of the event that ended it. */
  private runs: { key: string; run: Run; seq: number }[] = [];
  private pruned = -Infinity;
  /** Each agent's stretches pending a person (its `waiting_person` states, the live permission prompt among them), the last
   *  one open while it still is. */
  private pending = new Map<string, PendingSpan[]>();

  /** `keep_s`: the longest window it is asked for. */
  constructor(private files: FileFacts, private keep_s = RUNS_WINDOW_S) {}

  /** (the stream's snapshot: nothing here needs who is who) */
  snapshot(): void {}

  /** One event of the stream, in its order: any session's call, a sub-agent's too (a stuck script is stuck whoever ran it).
   *  A call that only waits (on a person, an agent, or nothing sent: a watch, a Monitor) and a sub-agent's launch are no run:
   *  their time is waiting, not a script running. Each of a chain's stations gets the whole call's time. */
  event(e: ContractEvent): void {
    if (e.kind === "state" && e.agent) return this.state(e.agent, e.t, e.state === "waiting_person");
    if (!e.agent || !e.call) return;
    if (e.kind === "call") {
      if (e.waits || LAUNCHERS.has(e.tool ?? "")) return;
      this.open.set(e.call, { t: e.t, keys: callStations(e, this.files) });
      return;
    }
    // (a background job's receipt is not its end: its end carries `duration_s`, with `job: ended`)
    if (e.kind !== "result" || typeof e.duration_s !== "number") return;
    const c = this.open.get(e.call);
    if (!c) return;
    this.open.delete(e.call);
    if (!RUN_OUTCOMES.has(e.outcome ?? "")) return;
    // A CALL A PERSON LET THROUGH RAN ONLY FOR WHAT IS LEFT AFTER ITS WAIT ON THEM (a 27 min `rm` behind a dialog was a hand
    // up, not a red run): the stretches its agent was seen pending a person inside the call are the wait; with none seen,
    // from the log alone, no wait was measured and all of it ran; seen over the whole call, it is no run (permission.ts)
    const s = e.permission === "person"
      ? splitWait({ t: c.t, duration_s: e.duration_s, permission: "person" }, this.pending.get(e.agent) ?? []).run_s
      : e.duration_s;
    if (e.permission === "person" && s <= 0) return;
    const run = { t: c.t, s };
    for (const key of c.keys) this.runs.push({ key, run, seq: e.seq });
    this.prune(e.t);
  }

  /** RUNS COUNTED ELSEWHERE (the gatherer's tallies, a server's only source of them): `whole`, they replace every run held;
   *  otherwise they are added after them. `seq`: the newest event they cover; `now`: what is older than the window goes. */
  take(runs: readonly [string, number, number][], seq: number, whole: boolean, now: number): void {
    if (whole) this.runs = [];
    for (const [key, t, s] of runs) this.runs.push({ key, run: { t, s }, seq });
    this.prune(now);
  }

  /** Each run ended after `seq`, as [key, start, seconds], in the order they ended (the gatherer's tallies: a reader holding
   *  everything to `seq` takes only these). */
  added(seq: number): [string, number, number][] {
    let lo = 0, hi = this.runs.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (this.runs[mid].seq > seq) hi = mid; else lo = mid + 1; }
    return this.runs.slice(lo).map(({ key, run }) => [key, run.t, run.s]);
  }

  /** The runs of each station begun in the `s` seconds to `now`, by its touch key. */
  window(now: number, s: number): Map<string, Run[]> {
    const out = new Map<string, Run[]>();
    for (const { key, run } of this.runs) {
      if (run.t <= now - s || run.t > now) continue;
      const list = out.get(key) ?? [];
      list.push(run);
      out.set(key, list);
    }
    return out;
  }

  /** An agent's state at `t`: a stretch pending a person opens when it starts waiting on one and closes when it stops. */
  private state(agent: string, t: number, onPerson: boolean): void {
    const spans = this.pending.get(agent) ?? [], last = spans.at(-1), open = !!last && last.t1 === null;
    if (onPerson && !open) spans.push({ t0: t, t1: null });
    else if (!onPerson && open) last!.t1 = t;
    else return;
    this.pending.set(agent, spans);
  }

  private prune(now: number): void {
    // (once a minute at most: a first start replays the kept week, as the attribution's)
    if (now - this.pruned < PRUNE_S) return;
    this.pruned = now;
    const cut = now - this.keep_s;
    if (this.runs.length && this.runs.some((r) => r.run.t < cut)) this.runs = this.runs.filter((r) => r.run.t >= cut);
    for (const [id, c] of this.open) if (c.t < cut) this.open.delete(id);
    // (a stretch ended before the oldest call still open can't fall inside any call yet to end)
    let oldest = now;
    for (const c of this.open.values()) oldest = Math.min(oldest, c.t);
    for (const [agent, spans] of this.pending) {
      const kept = spans.filter((s) => s.t1 === null || s.t1 > oldest);
      if (kept.length) this.pending.set(agent, kept);
      else this.pending.delete(agent);
    }
  }
}

/** The nearest-rank quantile of sorted seconds. */
const rank = (sorted: number[], q: number) => sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)];

/** Each drawn station's runs over `window_s` to `now`, a command's subcommands summed where the world draws them on `$ commands`
 *  (power.ts drawnKey); a station the world draws nowhere now has none. */
export function runsOf(world: Pick<World, "floors">, r: Pick<Runs, "window">, now: number, window_s = RUNS_WINDOW_S): WorldRuns {
  const drawn = drawnStations(world), by = new Map<string, number[]>();
  for (const [key, list] of r.window(now, window_s)) {
    const k = drawnKey(key, drawn);
    if (!k) continue;
    const s = by.get(k) ?? [];
    for (const run of list) s.push(run.s);
    by.set(k, s);
  }
  const stations: Record<string, StationRuns> = {};
  for (const [k, s] of by) {
    s.sort((a, b) => a - b);
    const bands_s = RUN_EDGES_S.map(() => 0).concat(0);
    for (const x of s) bands_s[bandOf(x)] += x;
    stations[k] = { n: s.length, total_s: s.reduce((a, b) => a + b, 0), p50_s: rank(s, 0.5), p90_s: rank(s, 0.9), max_s: s[s.length - 1], bands_s };
  }
  return { window_s, edges_s: RUN_EDGES_S, stations };
}

/** THE WORLD /world SERVES, WITH ITS RUNS (main.ts). */
export function ran<W extends Pick<World, "floors">>(world: W, r: Pick<Runs, "window">, now: number): W & { runs: WorldRuns } {
  return { ...world, runs: runsOf(world, r, now) };
}
