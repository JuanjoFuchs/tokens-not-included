// OVERLAY 6 ON THE PAGE (src/web/runs.ts; JJ on the mock overlay-6-bands: "Yeah, [let us] keep this perfect"): each
// station a donut, its slices the share of its hours by band in the bands' colours, clockwise from twelve, sized by its hours
// against the busiest's by area, its hours in the centre; the page reads `runs` from /world and only applies these.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BUILT, nextOverlay, overlayView } from "../src/web/power";
import { RUN_COLORS } from "../src/web/run-bands";
import { donutOf, donutsOf, durationLabel, labelPlace, RUNS_LABEL, RUNS_ORDER, RUNS_WORLD, runsProblem, type PageRuns } from "../src/web/runs";
import { parseWorld } from "../src/web/world";

const st = (bands_s: number[]) => ({ n: 1, total_s: bands_s.reduce((a, b) => a + b, 0), p50_s: 1, p90_s: 1, max_s: 1, bands_s });
const RUNS: PageRuns = { window_s: 604800, edges_s: [1, 10, 60, 600], stations: { "f|m|npm": st([0, 3600, 0, 3600, 0]), "f|o|a.ts": st([900, 0, 0, 0, 0]) } };

describe("a station's donut", () => {
  it("its slices are its hours by band, in the bands' colours, clockwise from twelve, an empty band left out", () => {
    expect(donutOf(st([0, 3600, 0, 3600, 0]), 7200)!.slices).toEqual([
      { color: RUN_COLORS[1], from: 0, to: 0.5 }, { color: RUN_COLORS[3], from: 0.5, to: 1 }]);
  });
  it("sized by its hours against the busiest's, by area, never under the floor that holds its hours", () => {
    expect(donutOf(st([7200, 0, 0, 0, 0]), 7200)!.r).toBe(RUNS_WORLD.r);
    // (0.64 of the busiest's hours is 0.8 of its radius by area, above the floor: linear would give 0.64)
    expect(donutOf(st([4608, 0, 0, 0, 0]), 7200)!.r).toBeCloseTo(RUNS_WORLD.r * 0.8);
    expect(donutOf(st([1800, 0, 0, 0, 0]), 7200)!.r).toBe(Math.max(RUNS_WORLD.minR, RUNS_WORLD.r * 0.5));
    expect(donutOf(st([1, 0, 0, 0, 0]), 7200)!.r).toBe(RUNS_WORLD.minR);
  });
  it("its ring 0.3 of its radius, never under its floor; its hours in the centre as the mock's", () => {
    const d = donutOf(st([7200, 0, 0, 0, 0]), 7200)!;
    expect(d.ring).toBeCloseTo(RUNS_WORLD.r * RUNS_WORLD.ring);
    expect(donutOf(st([1, 0, 0, 0, 0]), 7200)!.ring).toBe(Math.max(RUNS_WORLD.minRing, RUNS_WORLD.minR * RUNS_WORLD.ring));
    expect(d.label).toBe("2.0h");
    expect(durationLabel(122_160)).toBe("33.9h");
  });
  // (JJ: "Why only some donuts have the number in the middle of the overall duration?")
  it("every donut says its total, in the unit that fits: seconds under a minute, minutes under a tenth of an hour", () => {
    expect(durationLabel(0.2)).toBe("1s");
    expect(durationLabel(45)).toBe("45s");
    expect(durationLabel(240)).toBe("4m");
    expect(durationLabel(359)).toBe("6m");
    expect(durationLabel(360)).toBe("0.1h");
    expect(donutOf(st([45, 0, 0, 0, 0]), 7200)!.label).toBe("45s");
    expect(donutOf(st([240, 0, 0, 0, 0]), 7200)!.label).toBe("4m");
  });
  it("its total scaled to the ring, in the hole when it fits there, else just under the ring", () => {
    const big = donutOf(st([7200, 0, 0, 0, 0]), 7200)!, small = donutOf(st([1, 0, 0, 0, 0]), 7200)!;
    const pb = labelPlace(big), ps = labelPlace(small);
    expect(pb.inside).toBe(true); expect(pb.dy).toBe(0);
    expect(ps.inside).toBe(true);
    expect(pb.h / ps.h).toBeCloseTo(big.r / small.r);
    const thick = labelPlace({ r: RUNS_WORLD.minR, ring: RUNS_WORLD.minR * 0.8, label: "33.9h" });
    expect(thick.inside).toBe(false);
    expect(thick.dy).toBeCloseTo(-(RUNS_WORLD.minR + thick.h / 2));
  });
  it("no time run, no donut", () => {
    expect(donutOf(st([0, 0, 0, 0, 0]), 7200)).toBeNull();
  });
  it("every station's, against the busiest of them", () => {
    const all = donutsOf(RUNS);
    expect([...all.keys()]).toEqual(["f|m|npm", "f|o|a.ts"]);
    expect(all.get("f|m|npm")!.r).toBe(RUNS_WORLD.r);
    expect(all.get("f|o|a.ts")!.r).toBe(Math.max(RUNS_WORLD.minR, RUNS_WORLD.r * Math.sqrt(900 / 7200)));
    expect(donutsOf(undefined).size).toBe(0);
  });
});

describe("the world's runs, as the page takes them", () => {
  const world = (runs: unknown) => ({ t: 1, floors: [], agents: [], beds: 0, runs });
  it("a well-formed one passes, and reaches the model", () => {
    expect(runsProblem(RUNS)).toBeNull();
    expect(parseWorld(world(RUNS)).runs).toEqual(RUNS);
  });
  it("a station whose bands don't match the edges, or a runs with no edges, is refused", () => {
    expect(runsProblem({ ...RUNS, stations: { x: st([1, 2]) } })).toMatch(/runs at "x" malformed/);
    expect(runsProblem({ window_s: 1, stations: {} })).toBe("runs malformed");
    expect(() => parseWorld(world({ window_s: 1, stations: {} }))).toThrow(/runs malformed/);
  });
});

describe("key 6", () => {
  it("is built, first in the panel's order, and one at a time with the others", () => {
    expect(BUILT[0]).toBe("6");
    expect(nextOverlay(null, "6")).toBe("6");
    expect(nextOverlay("6", "6")).toBeNull();
    expect(nextOverlay("6", "8")).toBe("8");
  });
  it("shows the donuts only with runs to draw, and nothing of the other layers", () => {
    expect(overlayView("6", undefined, undefined, RUNS)).toEqual({ power: false, card: false, git: false, runs: true });
    expect(overlayView("6", undefined, undefined, undefined).runs).toBe(false);
    expect(overlayView("8", undefined, undefined, RUNS).runs).toBe(false);
  });
  it("draws in front of the colony and of the one dim every overlay lays (tests/dim.test.ts)", () => {
    expect(RUNS_ORDER.donut).toBeGreaterThan(12.05);
    expect(RUNS_ORDER.label).toBeGreaterThan(RUNS_ORDER.donut);
  });
});

describe("colony.ts draws overlay 6 from these alone", () => {
  const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
  it("the donuts from donutsOf, each over its station, the layer on with overlayView's runs", () => {
    expect(src).toMatch(/const on = overlayView\(overlay, model\.power, model\.git, model\.runs\)\.runs;/);
    expect(src).toMatch(/for \(const \[key, d\] of donutsOf\(model\.runs\)\) \{/);
    expect(src).toMatch(/m\.position\.set\(sp\.x, \(sp\.y \+ sp\.top\) \/ 2, POWER_Z\); m\.renderOrder = RUNS_ORDER\.donut;/);
  });
  it("drawn again with every update and every overlay change", () => {
    expect(src.match(/drawHeat\(\);\r?\n\s+drawRuns\(\);/g)?.length).toBe(2);
  });
  it("the total written as RUNS_LABEL says: its outline stroked under its ink, round every letter", () => {
    expect(src).toMatch(/g\.lineJoin = "round"; g\.lineWidth = RUNS_LABEL\.outlinePx; g\.strokeStyle = RUNS_LABEL\.outline; g\.strokeText\(text, w \/ 2, h \/ 2\);\r?\n\s+g\.fillStyle = RUNS_LABEL\.ink; g\.fillText\(text, w \/ 2, h \/ 2\);/);
  });
  it("on every donut, its own quad as labelPlace sizes and places it, in front of the donut", () => {
    expect(src).toMatch(/const p = labelPlace\(d\), lt = labelTex\(d\.label\);/);
    expect(src).toMatch(/const lm = quad\(lt\.t, p\.w, p\.h, POWER_Z, \{ depthTest: false \}\);/);
    expect(src).toMatch(/lm\.position\.set\(sp\.x, \(sp\.y \+ sp\.top\) \/ 2 \+ p\.dy, POWER_Z\); lm\.renderOrder = RUNS_ORDER\.label;/);
    expect(src).not.toMatch(/if \(d\.label\)/);
  });
});

// THE HOURS READ ON ANY SPRITE (the lead: "the 0.2h duration label sits inside the donut over the agent head, tiny and low
// contrast"): the ink against its outline holds a picture part's 3:1 many times over, so what is under the label never
// decides whether it reads
describe("the hours in a donut's centre", () => {
  const lum = (hex: string) => {
    const [red, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * red + 0.7152 * g + 0.0722 * b;
  };
  it("light ink on a dark outline, at least 7:1 between them", () => {
    const [a, b] = [lum(RUNS_LABEL.ink), lum(RUNS_LABEL.outline)];
    expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toBeGreaterThanOrEqual(7);
  });
  it("an outline wide enough to stand round the letters' strokes (at least a fifth of the letters' height)", () => {
    expect(RUNS_LABEL.outlinePx).toBeGreaterThanOrEqual(RUNS_LABEL.fontPx / 5);
  });
});
