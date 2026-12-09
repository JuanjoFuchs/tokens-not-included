// OVERLAY 7, TOKEN HEAT: what the one attribution says, as tokens, in the world's own stations and agents (tests/heat.test.ts;
// JJ, "Yes, let's build it as is": the mock overlay-7-token-heat, heat pooling on each station
// and each agent, tokens a minute, names and numbers on hover only). The same attribution and the same drawn-station rule as
// overlay 8's power (power.ts drawnKey; the overlay design, JJ: "the math should be one"); only the unit differs.
import type { Attribution } from "./attribution.js";
import { drawnKey, drawnStations, lastHour, POWER_WINDOW_S, SERIES_STEP_S } from "./power.js";
import type { World } from "./world.js";

/** The overlay's window: overlay 8's, the trailing 15 minutes, the mock's too. */
export const HEAT_WINDOW_S = POWER_WINDOW_S;

export interface WorldHeat {
  window_s: number;
  /** New tokens by the world's station key, in the window. */
  stations: Record<string, number>;
  /** New tokens by lane, each agent's own (as the mock), for the lanes the world has. */
  agents: Record<string, number>;
  /** The world's agents' tokens at stations it draws nowhere now: never dropped, so the stations and this add up to the
   *  agents (a sub-agent's are its parent's lane's already: the attribution's laneOf). */
  elsewhere: number;
  /** Tokens of lanes not in the world (an agent gone from it within the window): on no station and no agent, never dropped
   *  (in the overlay's first build, a gone lane heated a station and no agent, and the sum above was false). */
  unseen: number;
}

/** The heat of each drawn station and each agent of the world, over `window_s` to `now`. */
export function heatOf(world: Pick<World, "floors" | "agents">, a: Pick<Attribution, "window">, now: number, window_s = HEAT_WINDOW_S): WorldHeat {
  const drawn = drawnStations(world), lanes = new Set(world.agents.map((x) => x.lane));
  const out: WorldHeat = { window_s, stations: {}, agents: {}, elsewhere: 0, unseen: 0 };
  for (const [key, sp] of a.window(now, window_s).stations) {
    const k = drawnKey(key, drawn);
    for (const [lane, t] of sp.tokensBy) {
      if (!lanes.has(lane)) { out.unseen += t; continue; }
      out.agents[lane] = (out.agents[lane] ?? 0) + t;
      if (k) out.stations[k] = (out.stations[k] ?? 0) + t;
      else out.elsewhere += t;
    }
  }
  return out;
}

/** THE HEAT CARD (JJ: "we should show the token consumption and maybe a spark line
 *  as well. Similar to what we do with the spend power on eight"): one drawn station's or one agent's last hour, its new
 *  tokens in each 5 minutes (oldest first), from overlay 8's very bucketing (power.ts lastHour). An agent's are its own
 *  tokens at every station, drawn or not, as its heat in /world is. */
export function heatSeriesOf(world: Pick<World, "floors">, a: Pick<Attribution, "window">, of: { station: string } | { agent: string }, now: number) {
  const tokens = "station" in of
    ? lastHour(world, a, now, (k, sp) => (k === of.station ? [...sp.tokensBy.values()].reduce((s, t) => s + t, 0) : 0))
    : lastHour(world, a, now, (_k, sp) => sp.tokensBy.get(of.agent) ?? 0);
  // (`now`: the moment its buckets end at, so a bucket opened later is asked for by the same five minutes: spike.ts)
  return { ...of, step_s: SERIES_STEP_S, now, tokens, tokens_total: tokens.reduce((s, t) => s + t, 0) };
}

/** THE WORLD /world SERVES, WITH ITS HEAT (main.ts), after `powered`, which settled the attribution to `now` already. */
export function heated<W extends Pick<World, "floors" | "agents">>(world: W, a: Pick<Attribution, "window">, now: number): W & { heat: WorldHeat } {
  return { ...world, heat: heatOf(world, a, now) };
}
