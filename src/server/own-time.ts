// A PIECE OF WORK'S OWN TIME, ITS WAITS LEFT OUT. What a server spends on an answer is its own running, never the time
// it stood waiting on another program: a round trip timed by a client is two processes and the machine's scheduling
// between them, and says nothing of the server once the machine is busy. The work is timed where it runs, stopped
// across each wait, and told beside the counts (`/follow`), so a check holds the server to its own work.

/** A stopwatch for one piece of work, started as it is made: `pause` before a wait, `resume` after it, `end` for the
 *  milliseconds the work itself took. A second `pause` or `resume` in a row changes nothing. */
export function ownTime(now: () => number = () => performance.now()): { pause(): void; resume(): void; end(): number } {
  let total = 0, since: number | null = now();
  const pause = () => { if (since !== null) { total += now() - since; since = null; } };
  return { pause, resume: () => { if (since === null) since = now(); }, end: () => { pause(); return total; } };
}

/** How many times a piece of work ran and what it took: the last, the longest, and all of them together, in ms. */
export type Tally = { n: number; last: number; max: number; total: number };

export const tallied = (t: Tally, ms: number): Tally => ({ n: t.n + 1, last: ms, max: Math.max(t.max, ms), total: t.total + ms });
