// POKE AN AGENT AND IT REACTS (JJ: "if I click on you I poke you and you react"): a click or a tap on an agent makes it hop
// once; one asleep stirs under its blanket and sleeps on. THE VIEWER'S OWN CLICK IS THE REAL EVENT, on the page it was made
// on and nowhere else: nothing is sent to the agent or the server. Only its sprite moves, for `POKE_S`: where it stands, its
// pose, its name and its icon stay the world's, and the click still does all it did (it follows the agent, holds its card).
export const POKE_S = 0.4;
/** How high it hops and how far a sleeper stirs either way, in world units (an agent is drawn 185 tall or so). */
export const HOP = 26, STIR = 4;

/** How far off its place a poked agent is drawn `since` seconds after the poke, or null once it is over: up and down one arc,
 *  or, `asleep`, a shake from side to side that dies away. */
export function pokeOffset(since: number, asleep: boolean): { x: number; y: number } | null {
  if (!(since >= 0 && since < POKE_S)) return null;
  const p = since / POKE_S;
  return asleep ? { x: Math.sin(p * Math.PI * 4) * STIR * (1 - p), y: 0 } : { x: 0, y: 4 * HOP * p * (1 - p) };
}

/** When the poke an agent is reacting to began, after a click at `now`: a click while it still reacts starts nothing new, so
 *  it never jumps back mid-hop; none for a viewer who asked their system for reduced motion. */
export const pokedAt = (was: number | null, now: number, reduced: boolean): number | null =>
  reduced || (was !== null && now >= was && now - was < POKE_S) ? was : now;

/** Whether the viewer's system asks for reduced motion, as it is set at the click. */
export const reducedMotion = (): boolean =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
