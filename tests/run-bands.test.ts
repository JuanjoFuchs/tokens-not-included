// THE RUN BANDS, THE ONE SOURCE (src/web/run-bands.ts): overlay 6's runs and the live clocks' colour read the same edges
// and colours (JJ: "keep this perfect and use these colours for the live clocks"). The user's bands as literals here.
import { describe, expect, it } from "vitest";
import { bandOf, RUN_COLORS, RUN_EDGES_S, RUN_LABELS } from "../src/web/run-bands";

describe("the run bands", () => {
  it("are five: under 1 s, 1-10 s, 10 s-1 min, 1-10 min, over 10 min, in these colours, fastest first", () => {
    expect(RUN_EDGES_S).toEqual([1, 10, 60, 600]);
    expect(RUN_COLORS).toEqual(["#a6f5b4", "#c2d230", "#d99a00", "#df5d18", "#bb2621"]);
    expect(RUN_LABELS).toEqual(["under 1 s", "1-10 s", "10 s-1 min", "1-10 min", "over 10 min"]);
    expect(RUN_COLORS).toHaveLength(RUN_EDGES_S.length + 1);
    expect(RUN_LABELS).toHaveLength(RUN_COLORS.length);
  });
  it("put an edge in the band above it: exactly 1 s is band 1, exactly 10 minutes band 4", () => {
    expect([0, 0.999, 1, 9.999, 10, 59.999, 60, 599.999, 600, 86400].map(bandOf)).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4]);
  });
  it("a run of no time, or one not a number, is the fastest band", () => {
    expect(bandOf(-5)).toBe(0);
    expect(bandOf(Number.NaN)).toBe(0);
  });
});
