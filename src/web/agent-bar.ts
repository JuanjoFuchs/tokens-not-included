// THE AGENT BAR'S ANSWERS (JJ: "I would like the bottom bar that has the Agent buttons to kind of display the context
// window. Replacing the colored circle line"; "I would like to differentiate who is idle [vs who] was working"; "move the
// camera to focus on the ones that are working and switch between them as they work. And only on them"): the ring round
// each face, the mark on it, and which agent the follow-the-working view is on. Each is worked out here from what the world
// already says (`context`, `working`, `waiting`, where it is), so the bar (./roster.ts) only applies them.

/** The ring's empty part: the bar's own green, faint. */
export const RING_TRACK = "rgba(166, 255, 196, 0.16)";

/** THE RING IS THE CONTEXT WINDOW: the agent's hue, filled clockwise from the top to how full its window is, over a faint
 *  track; the track alone when the world doesn't know (`null`, or a world recorded before it was carried). A CSS background. */
export function ringOf(color: string, context: number | null | undefined): string {
  if (typeof context !== "number" || !Number.isFinite(context)) return `conic-gradient(${RING_TRACK} 0 100%)`;
  const pct = Math.round(Math.min(1, Math.max(0, context)) * 1000) / 10;
  return `conic-gradient(${color} 0 ${pct}%, ${RING_TRACK} ${pct}% 100%)`;
}

/** The mark on a face: `work` at work now, `hand` its hand up (its turn waits on the user), `rest` between tasks, `none`
 *  asleep (the face is dimmed already). */
export type Mark = "work" | "hand" | "rest" | "none";

export function markOf(w: { working?: boolean; waiting: boolean; at: { room: string } }): Mark {
  if (w.at.room === "sleep") return "none";
  if (w.waiting) return "hand";
  return w.working ? "work" : "rest";
}

/** HOW BRIGHT A FACE IS DRAWN: AN AGENT THAT IS UP IS DRAWN WHOLE, AT WORK OR BETWEEN TASKS, AND ONLY ITS DOT TELLS THE
 *  TWO APART, SO A DIMMED FACE MEANS ASLEEP AND NOTHING ELSE (JJ: "if the agent is up and not sleeping, should stay light
 *  ... Only the dot on the top right. That should be dimmed if they are idle. That is how we distinguish from sleeping.
 *  Versus instantiated."). An asleep face keeps the bar's own sleep look ("": nothing set here). */
export function faceOpacity(mark: Mark): string {
  return mark === "none" ? "" : "1";
}

/** THE SLEEPERS LEAVE THE BAR (JJ, "Yes." to: sleeping agents leave the bar and sit behind one counter at its end, opening
 *  in up to three rows): the bar holds the agents up, the list those asleep, each in the order given (the bar's). A sleeper
 *  that wakes is back in the bar the next time this is asked. */
export function shelfOf(order: readonly { lane: string; at: { room: string } }[]): { bar: string[]; asleep: string[] } {
  return { bar: order.filter((w) => w.at.room !== "sleep").map((w) => w.lane), asleep: order.filter((w) => w.at.room === "sleep").map((w) => w.lane) };
}

/** The sleepers' list: faces a row, and rows shown before it scrolls. */
export const SLEEPERS_ROW = 5, SLEEPERS_ROWS = 3;

/** How many rows the list shows for `n` asleep, and whether it scrolls past them. */
export function sleepersRows(n: number): { rows: number; scrolls: boolean } {
  return { rows: Math.min(SLEEPERS_ROWS, Math.ceil(n / SLEEPERS_ROW)), scrolls: n > SLEEPERS_ROW * SLEEPERS_ROWS };
}

/** WHERE A PORTRAIT COMES FROM, AND EVERY PORTRAIT LOOKS THREE-QUARTER TO THE FRONT (JJ: "Some are looking diagonally to
 *  the front and some are just looking to the right ... I'd like all the agents to look diagonally to the front"):
 *  a character's is cut from its still sheet's walk row, its idle stand, three-quarter front (`cut`: the
 *  row, first frame); no generic look's row turns three-quarter (its walk is side on, its coffee full front), so a look's is
 *  its own portrait file, drawn three-quarter for the bar and framed as the cast's, drawn whole. */
export type Portrait = { file: string; cut: number | null };
const STILL_ROWS = ["fix", "hammer", "lever", "rummage", "handup", "sleep", "coffee", "walk"];
export const PORTRAIT_ROW = "walk";
export const portraitOf = (own: boolean, character: string, look: string, still: (file: string) => string): Portrait =>
  own ? { file: `./cast/${still(`char-${character}.webp`)}`, cut: STILL_ROWS.indexOf(PORTRAIT_ROW) } : { file: `./art/face-${look}.webp`, cut: null };

/** How long the follow-the-working view stays on one agent while others are at work too, before it moves on (JJ: "Maybe
 *  we can iterate over that when I see it"). */
export const TOUR_DWELL_S = 15;

/** The follow-the-working view: the lane it is on (null: none at work, the view at the fit), and since when (page seconds). */
export interface Tour { lane: string | null; since: number }

/** WHO THE FOLLOW-THE-WORKING VIEW IS ON at `now`, only ever an agent at work: it stays on the one it is on while that one
 *  works, for `dwell` when others work too (for good when it is the only one); then the next at work after it in the bar's
 *  `order`, round to the first; one that stopped is left at once for the next; nobody at work, nobody. The same tour back
 *  when nothing changes, so the caller moves the camera only on a new lane. */
export function tourStep(tour: Tour, order: readonly string[], working: ReadonlySet<string>, now: number, dwell = TOUR_DWELL_S): Tour {
  const atWork = order.filter((l) => working.has(l));
  if (!atWork.length) return tour.lane === null ? tour : { lane: null, since: now };
  if (tour.lane !== null && working.has(tour.lane) && (atWork.length === 1 || now - tour.since < dwell)) return tour;
  const from = tour.lane === null ? -1 : order.indexOf(tour.lane);
  const next = atWork.find((l) => order.indexOf(l) > from) ?? atWork[0];
  return next === tour.lane ? tour : { lane: next, since: now };
}
