// OVERLAY 9 AS THE PAGE DRAWS IT (src/web/gitchart.ts; JJ on the mock): each bin a thin bar at its
// place in time, the bin now running centred on the now axis at the right end, 8 h at the left; green up and red down by the
// square root of its lines against the one shared scale; a floor's hover its last 8 h; and colony.ts only applying them.
// A review round named each gap a plant passed: W8 a red bar drawn up, G4 a bin not begun, G8 a bin over the
// scale, G10 the chart on with 8, W5 a floor with no room, W6 a hover at any height, W7 bars left of the axis.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AXIS_CLEAR, axisAgents, axisRects, BAR_K, barRects, barsOf, chartFloors, floorAtY, floorText, GIT_ORDER, GIT_Z, GREEN, heightOf, MIN_K, RED, STATION_Z } from "../src/web/gitchart";
import { fillOrder, HEAT_LABEL_ORDER, HEAT_ORDER } from "../src/web/heat";
import { colonyOrders } from "../src/web/orders";
import { POWER_ORDER } from "../src/web/power";
import { parseWorld, worldModel } from "../src/web/world";

const NOW = 1584774000, GIT = { now: NOW, bin_s: 300, span_s: 8 * 3600, big: 100 };     // (NOW a multiple of 300)
type B = [number, number, number, number];
const floor = (bins: B[]) => ({ bins, commits: bins.reduce((n, b) => n + b[3], 0), added: 0, removed: 0 });
const per = 960 / GIT.span_s, w = 300 * per * BAR_K;

describe("overlay 9 on the page", () => {
  it("a bar's height: none for no lines, at least the shortest, by the square root against the shared scale, clamped (G8)", () => {
    expect(heightOf(0, 100, 40)).toBe(0);
    expect(heightOf(100, 100, 40)).toBeCloseTo(40);
    expect(heightOf(25, 100, 40)).toBeCloseTo(40 * (MIN_K + (1 - MIN_K) * 0.5));
    expect(heightOf(1, 100, 40)).toBeGreaterThanOrEqual(40 * MIN_K);
    expect(heightOf(500, 100, 40)).toBeCloseTo(40);
    expect(heightOf(5, 0, 40)).toBe(0);
  });

  it("each bin at its place in time, the bin now running centred on the now axis; one not begun (G4) or reaching left of the axis (W7) not drawn", () => {
    const bars = barsOf(floor([[NOW, 4, 0, 1], [NOW - 300, 100, 25, 2], [NOW - 4 * 3600, 0, 4, 1], [NOW + 300, 9, 9, 1], [NOW - 8 * 3600, 9, 9, 1]]), GIT, 0, 960, 40);
    expect(bars.map((b) => b.x)).toEqual([960, 960 - 300 * per, 960 - 4 * 3600 * per]);
    expect(bars[1]).toEqual({ x: 960 - 300 * per, w, up: 40, down: heightOf(25, 100, 40) });
    // (a moment into the bin: the same places, the chart steps once a bin)
    expect(barsOf(floor([[NOW, 4, 0, 1]]), { ...GIT, now: NOW + 120 }, 0, 960, 40)[0].x).toBe(960);
  });

  it("added lines green ABOVE the axis, removed red BELOW it (W8)", () => {
    const rects = barRects(floor([[NOW - 300, 100, 25, 2]]), GIT, { x0: 0, x1: 960, y: 500, half: 40 });
    const down = heightOf(25, 100, 40);
    expect(rects).toEqual([
      { x: 960 - 300 * per, y: 520, w, h: 40, color: GREEN },
      { x: 960 - 300 * per, y: 500 - down / 2, w, h: down, color: RED },
    ]);
    expect(rects[0].y - rects[0].h / 2).toBe(500);     // (green starts at the axis and goes up)
    expect(rects[1].y + rects[1].h / 2).toBeCloseTo(500);     // (red starts at the axis and goes down)
  });

  it("only floors with a room are charted (W5); the hover is the floor whose room spans the height, none between (W6)", () => {
    expect(chartFloors({ floors: { shop: floor([]), gone: floor([]) } }, (k) => k === "shop")).toEqual(["shop"]);
    const rooms = [{ key: "shop", bottom: 0, top: 300 }, { key: "docs", bottom: 400, top: 700 }];
    expect([floorAtY(150, rooms), floorAtY(650, rooms), floorAtY(350, rooms), floorAtY(-10, rooms)]).toEqual(["shop", "docs", null, null]);
    // (exactly on a room's ceiling or its floor: that room)
    expect([floorAtY(300, rooms), floorAtY(400, rooms), floorAtY(0, rooms)]).toEqual(["shop", "docs", "shop"]);
  });

  it("a floor's hover: its name and its last 8 h", () => {
    expect(floorText("shop", { bins: [], commits: 4, added: 150, removed: 29 })).toBe("shop · last 8 h: 4 commits +150 −29");
    expect(floorText("docs", { bins: [], commits: 1, added: 1200, removed: 0 })).toBe("docs · last 8 h: 1 commit +1,200 −0");
  });

  it("the world's chart reaches the model; a malformed one is refused where it enters", () => {
    const base = { t: 1, floors: [], agents: [], beds: 0 };
    const git = { ...GIT, floors: { shop: floor([[NOW, 1, 1, 1]]) } };
    expect(worldModel(parseWorld({ ...base, git })).git).toEqual(git);
    expect(() => parseWorld({ ...base, git: { ...GIT, floors: { shop: { bins: [[1, 2]], commits: 1 } } } })).toThrow("git at");
    expect(() => parseWorld({ ...base, git: { floors: {} } })).toThrow("git malformed");
  });

  it("colony.ts draws the chart from these helpers alone, only on 9, and its hover from floorText", () => {
    const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
    expect(src).toMatch(/const on = overlayView\(overlay, model\.power, model\.git\)\.git;\r?\n    gitG\.visible = on;\r?\n    if \(!on\) return;/);
    expect(src).toMatch(/for \(const k of chartFloors\(model\.git, \(key\) => !!rooms\[key\]\)\) \{/);
    expect(src).toMatch(/for \(const r of barRects\(model\.git\.floors\[k\], model\.git, g\)\) gitSolid\(r\.color, r\.w, r\.h, r\.x, r\.y, GIT_Z\.bar, gitG, GIT_ORDER\.bar\);/);
    expect(src).toMatch(/axisRects\(a\.g, agents\)\.map\(\(r\) => gitSolid\(r\.color, r\.w, r\.h, r\.x, r\.y, GIT_Z\.axis, gitAxisG, GIT_ORDER\.axis\)\)/);
    // (the bars and axis at GIT_ORDER, over everything, each given its order; the colony under them is darkened by the one dim
    // every overlay lays, tests/dim.test.ts)
    expect(src).toMatch(/const gitSolid = \(color, w, h, x, y, z, group, order\) => \{\r?\n    const m = quad\(null, w, h, z, \{ color: new THREE\.Color\(color\), depthTest: false \}\);\r?\n    m\.position\.set\(x, y, z\); m\.renderOrder = order; group\.add\(m\); return m;\r?\n  \};/);
    // (the axis's own group shown only with the chart's)
    expect(src).toMatch(/function placeGitAxis\(\) \{\r?\n    gitAxisG\.visible = gitG\.visible;/);
    expect(src).toMatch(/function sprite\(tex, w, h, x, yBase, z = STATION_Z\)/);
    // (its hover over a floor with a chart or a state, the state's numbers in it)
    expect(src).toMatch(/const gitFloorAt = \(p\) => floorAtY\(p\.y, gitFloors\(/);
    expect(src).toMatch(/card\.textContent = floorText\(k, f \|\| undefined, model\.git\.span_s, s \|\| undefined\)/);
    expect(src).toMatch(/if \(overlayView\(overlay, model\.power, model\.git\)\.git\) \{ showFloor\(px, py\); return; \}/);
  });

  it("the bars and the axis draw over every station, agent, name, tag and other layer (JJ: 'on top of everything ... even in front of the labels')", () => {
    // (every order a colony mesh can take, ./orders.ts, and the other overlays' own, against the chart's lowest; the worms'
    // 9000s left out: one overlay shows at a time, and the worms are their own)
    const others = [...colonyOrders().map((o) => o.order), ...Object.values(HEAT_ORDER), HEAT_LABEL_ORDER, fillOrder(HEAT_LABEL_ORDER), ...Object.values(POWER_ORDER)];
    expect(Math.min(GIT_ORDER.axis, GIT_ORDER.bar)).toBeGreaterThan(Math.max(...others));
    expect(GIT_ORDER.axis).toBeLessThan(GIT_ORDER.bar);
  });

});

describe("the centre line broken around each agent", () => {
  const F = { x0: -1000, x1: 1000, y: 165, half: 130 };
  const line = (rs: { w: number; h: number; x: number }[]) => rs.filter((r) => r.w > r.h).map((r) => [r.x - r.w / 2, r.x + r.w / 2]);
  const covers = (segs: number[][], x: number) => segs.some(([a, b]) => x >= a && x <= b);

  it("no agents: one line end to end, and the now line at the right end over the bars' reach", () => {
    const rs = axisRects(F, []);
    expect(line(rs)).toEqual([[F.x0, F.x1]]);
    const now = rs.find((r) => r.w <= r.h)!;
    expect(now.x).toBe(F.x1);
    expect(now.h).toBeGreaterThanOrEqual(2 * F.half);
  });
  it("each agent's body and AXIS_CLEAR either side left clear; the line runs everywhere else", () => {
    const agents = [{ x: 0, half: 30 }, { x: 500, half: 40 }];
    const segs = line(axisRects(F, agents));
    for (const a of agents) for (const x of [a.x - a.half - AXIS_CLEAR + 0.5, a.x, a.x + a.half + AXIS_CLEAR - 0.5]) expect(covers(segs, x)).toBe(false);
    for (const x of [-999, -100, 250, 999]) expect(covers(segs, x)).toBe(true);
    expect(segs).toHaveLength(3);
  });
  it("overlapping agents make one gap, and an agent past either end cuts the line short there", () => {
    expect(line(axisRects(F, [{ x: 100, half: 30 }, { x: 140, half: 30 }]))).toEqual([[F.x0, 100 - 30 - AXIS_CLEAR], [140 + 30 + AXIS_CLEAR, F.x1]]);
    expect(line(axisRects(F, [{ x: -1000, half: 30 }, { x: 1000, half: 30 }]))).toEqual([[-1000 + 30 + AXIS_CLEAR, 1000 - 30 - AXIS_CLEAR]]);
  });
  it("the agents it breaks for: drawn, on its floor; the key moves only when one moves a whole px", () => {
    const ws = [{ floor: 2, x: 10.2, half: 30, shown: true }, { floor: 3, x: 50, half: 30, shown: true }, { floor: 2, x: 90, half: 30, shown: false }, { floor: 2, x: 200, half: 25, shown: true }];
    const a = axisAgents(ws, 2, 69);
    expect(a.agents).toEqual([{ x: 10.2, half: 30 }, { x: 200, half: 25 }]);
    expect(axisAgents([{ ...ws[0], x: 10.4 }, ws[3]], 2, 69).key).toBe(a.key);
    expect(axisAgents([{ ...ws[0], x: 11.2 }, ws[3]], 2, 69).key).not.toBe(a.key);
  });
  it("a body not yet measured (its art loading, or just changed) is taken as the widest, never as none", () => {
    const unmeasured = [{ floor: 2, x: 0, shown: true }, { floor: 2, x: 400, half: undefined, shown: true }, { floor: 2, x: 800, half: 0, shown: true }];
    const a = axisAgents(unmeasured, 2, 69);
    expect(a.agents.map((g) => g.half)).toEqual([69, 69, 69]);
    // (and the line then clears the widest head there)
    const segs = line(axisRects(F, a.agents));
    for (const x of [-69, 0, 69, 331, 469]) expect(covers(segs, x)).toBe(false);
    // (measured, the key changes, so the page lays the axis out again at the real width)
    expect(axisAgents([{ ...unmeasured[0], half: 30 }], 2, 69).key).not.toBe(axisAgents([unmeasured[0]], 2, 69).key);
  });
  it("the page lays the axis out from axisAgents and axisRects, every frame", () => {
    const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
    expect(src).toMatch(/const \{ agents, key \} = axisAgents\(ws, a\.floor, MAX_HALF\);/);
    expect(src).toMatch(/a\.meshes = axisRects\(a\.g, agents\)\.map\(/);
    // (laid out again whenever the agents' key changes, and only then: G6)
    expect(src).toMatch(/if \(key === a\.key\) continue;\r?\n\s*for \(const m of a\.meshes\) drop\(scene, m\);\r?\n\s*a\.key = key;/);
    expect(src).toMatch(/placeHeat\(\);\s*placeGitAxis\(\);/);
  });
});
