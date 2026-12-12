// A MADE-UP SESSION'S CLOCK: its gaps are drawn, by a seed, from four short lists. A scenario says only what comes after what,
// and which kind of gap it needs; a test's expected times are worked out from the layout that comes out.

/** A sub-agent's first record after its launch; one call after another in a turn (longer than any such call takes, and under
 *  the 20 s an agent is still at work after one); a wait; a wait long enough for a turn to lapse. In milliseconds, none on a
 *  quarter second: a duration of no binary fraction shows a rule that rounds it, or forgets to. */
const SOON = [613, 1187, 1741], SHORT = [4219, 5683, 7451, 9337, 11823], MIDDLE = [17293, 23671, 31459, 42187], LONG = [64331, 81547, 103879, 127613];

export interface Clock {
  soon(): number; short(): number; middle(): number; long(): number;
  /** No earlier than `t`: what comes next waits for another agent's. */
  after(t: number): Clock;
  now(): number;
}
/** Each call moves on by one gap of its kind and gives the moment reached. */
export function clock(seed: number, from: number): Clock {
  let x = seed >>> 0, ms = Math.round(from * 1000);
  const on = (gaps: readonly number[]) => {
    x = (Math.imul(x ^ (x >>> 15), 0x2c1b3c6d) + 0x297a2d39) >>> 0;
    ms += gaps[Math.floor(((x ^ (x >>> 12)) >>> 0) / 2 ** 32 * gaps.length)];
    return ms / 1000;
  };
  const c: Clock = { soon: () => on(SOON), short: () => on(SHORT), middle: () => on(MIDDLE), long: () => on(LONG), after: (t) => { ms = Math.max(ms, Math.round(t * 1000)); return c; }, now: () => ms / 1000 };
  return c;
}
