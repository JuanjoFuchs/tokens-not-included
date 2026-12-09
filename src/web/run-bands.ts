// HOW LONG A RUN TOOK, IN FIVE BANDS: the one source for overlay 6's runs (the server's and the page's) and the colour of a
// station's live clock (JJ, approving overlay 6's colours for the clocks: "keep this perfect and use these
// colours for the live clocks"). Each band's upper edge in seconds, the last band open; its colour, fastest first.

/** Each band's upper edge, seconds: under 1 s, 1-10 s, 10 s to a minute, 1-10 minutes, and over 10 minutes (open). */
export const RUN_EDGES_S: readonly number[] = [1, 10, 60, 600];

/** Each band's colour, fastest first: green, green-yellow, yellow, orange, red. */
export const RUN_COLORS: readonly string[] = ["#a6f5b4", "#c2d230", "#d99a00", "#df5d18", "#bb2621"];

/** Each band's name, fastest first, for a legend. */
export const RUN_LABELS: readonly string[] = ["under 1 s", "1-10 s", "10 s-1 min", "1-10 min", "over 10 min"];

/** The band a run of `s` seconds falls in, 0 the fastest to 4 the slowest. An edge belongs to the band above it: a run of
 *  exactly 1 s is band 1. */
export function bandOf(s: number): number {
  let b = 0;
  while (b < RUN_EDGES_S.length && s >= RUN_EDGES_S[b]) b++;
  return b;
}
