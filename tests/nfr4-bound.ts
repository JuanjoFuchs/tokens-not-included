// HOW FAR A RUN'S OWN PACE MAY MOVE NFR4'S 2 s (tests/slow/contract.test.ts): the bound is scaled by how much slower the
// machine ran a fixed piece of work meanwhile, never under 1 and never over 2, and given twice the lateness of the test's
// own 50 ms timer. That lateness is the timer's p95, never its worst, and never over a quarter second: taken at its worst
// and uncapped, one pause of 3 s anywhere in the run let a p95 of 8 s pass, so a single stall loosened the rule for all
// fifty lines. The widest the bound can be is 4.5 s.

export const NFR4_S = 2, LATE_CAP_MS = 250;

/** The 95th percentile of `xs` (the value 95% of them are at or under), 0 for none. */
export function p95(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)];
}

/** NFR4's bound in seconds for a run whose yardstick ran `pace` times its calm duration and whose 50 ms timer was each
 *  of `lates` ms late. */
export function nfr4Bound(pace: number, lates: number[]): number {
  const slow = Math.min(2, Math.max(1, pace));
  return NFR4_S * slow + 2 * Math.min(LATE_CAP_MS, Math.max(0, p95(lates))) / 1000;
}
