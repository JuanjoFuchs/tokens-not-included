// OVERLAY 8, SPEND POWER: what the one attribution says, in the world's own stations (tests/power.test.ts; JJ:
// "let us begin implementation of eight"; the overlay Decision: one attribution, the page only draws). The attribution
// keys a station by its touch (`<floor>|o|<file>`, `<floor>|m|<sub>`); the world draws a command with no floor of its own
// as one station on `$ commands` (world.ts drawnAt's rule), so its subcommands' spend sums there, and a scratch file nobody
// stands at on the scratch floor's pile, so the pile carries their spend. What the world draws nowhere (a file not lit now,
// `$ tools`, a brief) is `elsewhere`, never dropped.
import type { Attribution, StationSpend } from "./attribution.js";
import { SCRATCH_FLOOR, SHARED_FLOOR } from "./kinds.js";
import { SCRATCH_PILE_KEY, type World } from "./world.js";

/** The overlay's window, seconds: the trailing 15 minutes. */
export const POWER_WINDOW_S = 900;
/** The socket card's series: the last hour, by 5 minutes. */
export const SERIES_STEP_S = 300, SERIES_N = 12;

export interface StationPower { usd: number; calls: number; by: Record<string, number> }
export interface WorldPower {
  window_s: number;
  /** By the world's station key. */
  stations: Record<string, StationPower>;
  /** By the world's floor key: its stations' sum. */
  floors: Record<string, number>;
  /** Spent at stations the world draws nowhere now. */
  elsewhere_usd: number;
  /** Spent in messages no call has taken yet. */
  unplaced_usd: number;
  /** New tokens of models with no price, by model. */
  unpriced: Record<string, number>;
}

/** The world's station keys, each with its floor's key. */
export const drawnStations = (world: Pick<World, "floors">): Map<string, string> =>
  new Map(world.floors.flatMap((f) => f.stations.map((s) => [s.key, f.key] as const)));

/** Where the world draws an attribution station: as itself, a command's on `$ commands`, or a scratch file with no box of its
 * own on the scratch floor's pile (world.ts SCRATCH_PILE_KEY: the pile is every scratch file nobody stands at), a script's
 * subcommand folded into the script's one station (world.ts `step`: `notes.py search` is drawn as `notes.py` while it is the only
 * one showing); null where nothing draws it. */
export function drawnKey(key: string, drawn: { has(k: string): boolean }): string | null {
  if (drawn.has(key)) return key;
  if (key.startsWith(`${SCRATCH_FLOOR}|o|`)) return drawn.has(SCRATCH_PILE_KEY) ? SCRATCH_PILE_KEY : null;
  const sub = key.indexOf(" ", key.indexOf("|m|"));
  if (key.includes("|m|") && sub > 0 && drawn.has(key.slice(0, sub))) return key.slice(0, sub);
  const m = /^\$ (.+)\|m\|/.exec(key);
  const shared = m ? `${SHARED_FLOOR}|m|${m[1]}` : null;
  return shared && drawn.has(shared) ? shared : null;
}

/** The power of each station the world draws, over `window_s` to `now`. */
export function powerOf(world: Pick<World, "floors">, a: Pick<Attribution, "window">, now: number, window_s = POWER_WINDOW_S): WorldPower {
  const drawn = drawnStations(world), w = a.window(now, window_s);
  const out: WorldPower = { window_s, stations: {}, floors: {}, elsewhere_usd: 0, unplaced_usd: w.unplacedUsd, unpriced: Object.fromEntries(w.unpriced) };
  for (const [key, sp] of w.stations) {
    const k = drawnKey(key, drawn);
    if (!k) { out.elsewhere_usd += sp.usd; continue; }
    add(out.stations[k] ??= { usd: 0, calls: 0, by: {} }, sp);
    out.floors[drawn.get(k)!] = (out.floors[drawn.get(k)!] ?? 0) + sp.usd;
  }
  return out;
}

/** THE WORLD /world SERVES, WITH ITS POWER (main.ts): the attribution settled to `now` only once the stream has caught up
 * (before, a catch-up's open messages would settle at the wall clock, their calls still to come). */
export function powered<W extends Pick<World, "floors">>(world: W, a: Pick<Attribution, "window" | "settle">, now: number, caughtUp: boolean): W & { power: WorldPower } {
  if (caughtUp) a.settle(now);
  return { ...world, power: powerOf(world, a, now) };
}

/** THE CARDS' LAST HOUR, ONE BUCKETING FOR BOTH (overlay 8's socket card, overlay 7's heat card: the
 *  bucketing code /power uses, one helper for both, not a copy): each 5 minutes of the last hour, oldest first, what
 *  `take` reads off that window's stations, each as the world draws it (its drawn key, or null where nothing draws it). */
export function lastHour(world: Pick<World, "floors">, a: Pick<Attribution, "window">, now: number,
                         take: (drawn: string | null, sp: StationSpend) => number): number[] {
  const drawn = drawnStations(world), out: number[] = [];
  for (let i = SERIES_N - 1; i >= 0; i--) {
    let v = 0;
    for (const [key, sp] of a.window(now - i * SERIES_STEP_S, SERIES_STEP_S).stations) v += take(drawnKey(key, drawn), sp);
    out.push(v);
  }
  return out;
}

/** The socket card: one drawn station's last hour, its spend in each 5 minutes (oldest first), with its calls and spend. */
export function seriesOf(world: Pick<World, "floors">, a: Pick<Attribution, "window">, station: string, now: number) {
  let calls = 0;
  const usd = lastHour(world, a, now, (k, sp) => { if (k !== station) return 0; calls += sp.calls; return sp.usd; });
  const total = usd.reduce((s, u) => s + u, 0);
  return { station, step_s: SERIES_STEP_S, usd, calls, usd_total: total, per_call: calls ? total / calls : null };
}

function add(to: StationPower, sp: StationSpend): void {
  to.usd += sp.usd; to.calls += sp.calls;
  for (const [lane, u] of sp.by) to.by[lane] = (to.by[lane] ?? 0) + u;
}
