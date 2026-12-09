// THE COLONY'S DRAWING ORDERS, EVERY ONE IN ONE PLACE (JJ: "whenever an overlay is displayed, the overlay takes
// the front ... That's why it's called an overlay."): the order of every mesh the colony draws comes from here, the overlays'
// from their own modules, so a test can hold every overlay in front of every order the colony can take on every commit, not
// only before a deploy (scripts/power_check.py reads the scene as drawn). colony.ts sets a renderOrder only from these.
import { OVERLAY_DIM_ORDER } from "./dim";
import { GIT_ORDER } from "./gitchart";
import { fillOrder, HEAT_ORDER, labelOrder } from "./heat";
import { POWER_ORDER } from "./power";
import { RUNS_ORDER } from "./runs";

/** Each thing the colony draws, by its drawing order, lowest first. */
export const COLONY_ORDER = {
  stationOver: 0.5,  // a station's working loop, drawn over its still (which draws at 0): only the pixels that change
  clock: 9.05,       // a station's clock plate, on the floor under it
  name: 10,          // a station's or a floor's name plate, under the agents (labelOrder(false))
  pathShadow: 10.2,  // the followed agent's path: its dark edge
  pathLine: 10.3,    // and its line
  agent: 10.5,       // an agent's sprite
  blanket: 10.6,     // a sleeper's blanket, over its body
  prop: 10.7,        // what an agent holds or uses at its station
  hand: 11,          // a raised hand, over everything the agent is
  tip: 11.5,         // the hover tip
  tag: 12,           // an agent's name tag
} as const;

/** Every order a colony mesh can take: the table's, a name's while an overlay's dim shows, and the bar fill over each plate
 *  that carries one (a name, a tag), at every order that plate can have (fillOrder). */
export function colonyOrders(): { what: string; order: number }[] {
  const table = Object.entries(COLONY_ORDER).map(([what, order]) => ({ what, order }));
  const barred = [{ what: "name", order: labelOrder(false) }, { what: "name, an overlay on", order: labelOrder(true) }, { what: "tag", order: COLONY_ORDER.tag }];
  return [...table, barred[1], ...barred.map((p) => ({ what: `${p.what}'s bar fill`, order: fillOrder(p.order) }))];
}

/** Each overlay's lowest piece, which must be in front of every colony order and of the dim. */
export const OVERLAY_FRONT = {
  runs: RUNS_ORDER.donut,
  heat: HEAT_ORDER.tint,
  power: Math.min(...Object.values(POWER_ORDER)),
  git: Math.min(GIT_ORDER.axis, GIT_ORDER.bar),
} as const;

/** WHAT THE ONE DIM LEAVES LIT (./dim.ts): a name raised while it shows and its bar fill, a raised hand, the tip, a name tag
 *  and its fill. Nothing stays over an overlay itself (JJ, asked whether the names stay over the heat: "No, every overlay is
 *  truly an overlay."): each overlay's pieces draw over these too, as over every colony order; only the dim, which darkens
 *  the rooms, the stations and the agents so the overlay reads as light, lies under them. */
export const OVER_DIM: readonly string[] = ["name, an overlay on", "name, an overlay on's bar fill", "hand", "tip", "tag", "tag's bar fill"];

/** THE DIM AGAINST THE COLONY: over every colony order it darkens (all but what it leaves lit), under those. */
export const DIM_ORDER = { order: OVERLAY_DIM_ORDER, darkens: (what: string) => !OVER_DIM.includes(what) } as const;
