// A FLOOR'S NAME IS ALWAYS SHOWN (JJ: "Also for TNI, I would like the floor names
// to always be visible."). Until now a floor's name plate hid on a phone unless tapped (the 11-0x rule, made for
// agents, machines and floors alike) and, zoomed out, whenever even its capped size would be under the readable minimum.
// Floor plates now skip both; an agent's tag and every other label keep their rules.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { labelLine, labelShown, placeFloorPlate, placePlate, placePlateRight, plateLeft, STATION_MIN_PX } from "../src/web/layout";

const base = { narrow: false, followed: false, revealed: false, hovered: false };

describe("a floor's name plate is always shown", () => {
  it("on a phone, never tapped", () => {
    expect(labelShown({ ...base, kind: "plate", narrow: true, linePx: 20 })).toBe(true);
  });
  it("zoomed far out: shown, at a readable size, not at its cap", () => {
    const k = 0.01, line = labelLine({ kind: "plate", base: 34, minPx: 15, k, grow: 4.5 });
    expect(line * k).toBeGreaterThanOrEqual(15);
    expect(labelShown({ ...base, kind: "plate", linePx: line * k })).toBe(true);
  });
});

describe("where a plate is drawn, and where its floor's station row starts", () => {
  const base = { wall: 100, right: 1500, width: 200, viewLeft: 40, margin: 8 };
  it("never past the floor's right end: a view panned beyond the building keeps the plate on its floor", () => {
    expect(placePlate({ ...base, viewLeft: 2000 }).left).toBe(1300);
  });
  it("the station row starts after the plate at its wall, wherever the plate is drawn: panning doesn't move the row", () => {
    expect(placePlate({ ...base, viewLeft: 40 }).rowStart).toBe(300);
    expect(placePlate({ ...base, viewLeft: 600 }).rowStart).toBe(300);
  });
  it("zoomed far out, the row starts after the plate's capped width, the room it takes in the layout; the rest draws on top", () => {
    expect(placePlate({ ...base, width: 900, rowWidth: 200 }).rowStart).toBe(300);
  });
  it("a plate wider than its floor is drawn from the wall, never outside the building on the left", () => {
    expect(placePlate({ ...base, width: 1600, viewLeft: 600 }).left).toBe(100);
  });
  it("its centre, for the sprite, is half its width in from its left", () => {
    expect(placePlate({ ...base, viewLeft: 600 }).x).toBe(608 + 100);
  });
  it("the page draws plates through placeFloorPlate (colony.ts placeLabels), by each plate's own side", () => {
    const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
    expect(src).toContain('const fp = l.plate ? placeFloorPlate(l.plateSide === "right" ? "right" : "left", { left: l.left, right: l.right, width: w * l.frac,');
    expect(src).toContain("viewLeft: view.cx - CWpx / 2 / view.k, viewRight: view.cx + CWpx / 2 / view.k, margin: 8 / view.k, rowWidth }) : null;");
    expect(src).toContain("const bx = fp ? fp.x : l.bx;");
    expect(src).toContain('if (fp?.side === "left") { plateEnd[l.floor] = fp.row; nameRight[l.floor] = fp.edge; }');
    expect(src).toContain('if (fp?.side === "right") { plateEndRight[l.floor] = fp.row; nameLeft[l.floor] = fp.edge; }');
    expect(src).toMatch(/l\.right = X_R \+ rooms\[k\]\.w - 30/);
    expect(src).toMatch(/const rowWidth = Math\.min\(line, l\.base \* LABEL_GROW\)/);
  });
});

// THE FLOOR'S NAME AT BOTH ENDS (JJ: "I would like the labels of the floors to be visible at
// both sides of the floor, not just on the left."): a right-hand plate, placePlate mirrored
describe("the floor's right-hand name plate", () => {
  const base = { wall: 1500, left: 100, width: 200, viewRight: 1560, margin: 8 };
  it("at the right wall while the wall is in view", () => {
    expect(placePlateRight(base)).toEqual({ left: 1300, x: 1400, rowEnd: 1300 });
  });
  it("at the screen's right edge, less a margin, while the wall is off screen", () => {
    expect(placePlateRight({ ...base, viewRight: 1000 })).toMatchObject({ left: 992 - 200, x: 992 - 100 });
  });
  it("never left of the floor's left end: a view panned beyond the building keeps the plate on its floor", () => {
    expect(placePlateRight({ ...base, viewRight: -500 }).left).toBe(100);
  });
  it("a plate wider than its floor is drawn to the wall, never outside the building on the right", () => {
    expect(placePlateRight({ ...base, width: 1600, viewRight: 600 })).toMatchObject({ left: 1500 - 1600 });
  });
  it("the right-wing station row ends before the plate at its wall, wherever it's drawn; zoomed out, before its capped width", () => {
    expect(placePlateRight({ ...base, viewRight: 1000 }).rowEnd).toBe(1300);
    expect(placePlateRight({ ...base, width: 900, rowWidth: 200 }).rowEnd).toBe(1300);
  });
  it("the page makes a right-hand plate for every floor and places it through it, the stations and the total kept clear", () => {
    const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
    expect(src).toMatch(/for \(const side of \["left", "right"\]\) \{\r?\n\s*const l = addLabel\(NAMES\[k\] \|\| k, null, 34\);/);
    expect(src).toContain("l.plateSide = side;");
    expect(src).toContain("x1: left ? X_L - ROW_GAP : (plateEndRight[first.station.floor] ?? X_R + rooms[order[first.station.floor]].w + ROW_GAP) - ROW_GAP,");
    expect(src).toContain("roomRight: Math.min(t.roomRight, (nameLeft[t.floor] ?? Infinity) - t.gap)");
    // (each frame's names only, both ends cleared before the labels are placed: a plate hidden this frame, zoomed out past
    // reading, left its last end behind and the total was placed against it)
    expect(src).toMatch(/function placeLabels\(\) \{\r?\n\s*const MIN_PX = minPx\(\), plateEnd = \{\}, plateEndRight = \{\};\r?\n(\s*\/\/.*\r?\n)?\s*nameRight = \{\}; nameLeft = \{\};\r?\n(?:[^\n]*\r?\n)*?\s*for \(const l of labels\) \{/);
  });
});

// EACH PLATE AT ITS OWN END (M7, found: a right-hand plate drawn at the left end failed no test, since the side
// was decided in colony.ts and tested only as source text). placeFloorPlate decides it; these hold it by behaviour.
describe("a floor's plate placed by its side", () => {
  const floor = { left: 100, right: 1500, width: 200, viewLeft: 40, viewRight: 1560, margin: 8 };
  it("the right-hand plate at the right wall, its name's inner edge its left, its wing's row ending before it", () => {
    expect(placeFloorPlate("right", floor)).toEqual({ side: "right", x: 1400, edge: 1300, row: 1300 });
  });
  it("the left-hand plate at the left wall, its name's inner edge its right, its wing's row starting after it", () => {
    expect(placeFloorPlate("left", floor)).toEqual({ side: "left", x: 200, edge: 300, row: 300 });
  });
  it("the two never at the same end, at any pan inside the floor: the right one always right of the left one", () => {
    for (const pan of [-300, 0, 300, 600]) {
      const view = { viewLeft: floor.viewLeft + pan, viewRight: floor.viewRight + pan };
      const l = placeFloorPlate("left", { ...floor, ...view }), r = placeFloorPlate("right", { ...floor, ...view });
      expect(r.x, `pan ${pan}`).toBeGreaterThan(l.x);
      expect(r.edge, `pan ${pan}`).toBeGreaterThanOrEqual(l.edge);
    }
  });
  it("each is its side's own placement: the left placePlate's, the right placePlateRight's", () => {
    const v = { ...floor, viewLeft: 600, viewRight: 1000, rowWidth: 150 };
    const p = placePlate({ wall: v.left, right: v.right, width: v.width, viewLeft: v.viewLeft, margin: v.margin, rowWidth: v.rowWidth });
    const r = placePlateRight({ wall: v.right, left: v.left, width: v.width, viewRight: v.viewRight, margin: v.margin, rowWidth: v.rowWidth });
    expect(placeFloorPlate("left", v)).toEqual({ side: "left", x: p.x, edge: p.left + v.width, row: p.rowStart });
    expect(placeFloorPlate("right", v)).toEqual({ side: "right", x: r.x, edge: r.left, row: r.rowEnd });
  });
});

describe("a floor's name plate stays on screen", () => {
  // (a still at phone size: the view centres on the ladder, and every plate sat at the building's far-left wall, off
  // screen, so none showed though all were "shown")
  it("at its wall while the wall is in view", () => {
    expect(plateLeft({ wall: 100, viewLeft: 40, margin: 8 })).toBe(100);
  });
  it("at the screen's left edge, plus a margin, while the wall is off screen", () => {
    expect(plateLeft({ wall: 100, viewLeft: 500, margin: 8 })).toBe(508);
  });
});

describe("every other label keeps its rules", () => {
  it("an agent's tag: only followed, hovered or tapped", () => {
    expect(labelShown({ ...base, kind: "worker", linePx: 20 })).toBe(false);
    expect(labelShown({ ...base, kind: "worker", hovered: true, linePx: 20 })).toBe(true);
    expect(labelShown({ ...base, kind: "worker", narrow: true, hovered: true, linePx: 20 })).toBe(false);
    expect(labelShown({ ...base, kind: "worker", narrow: true, revealed: true, linePx: 20 })).toBe(true);
    expect(labelShown({ ...base, kind: "worker", narrow: true, followed: true, linePx: 20 })).toBe(true);
  });
  it("another label: hidden on a phone until tapped, and when too small to read", () => {
    expect(labelShown({ ...base, kind: "other", narrow: true, linePx: 20 })).toBe(false);
    expect(labelShown({ ...base, kind: "other", narrow: true, revealed: true, linePx: 20 })).toBe(true);
    expect(labelShown({ ...base, kind: "other", linePx: STATION_MIN_PX - 1 })).toBe(false);
    expect(labelShown({ ...base, kind: "other", linePx: STATION_MIN_PX })).toBe(true);
  });
  it("its size: grown to the readable minimum, but capped", () => {
    expect(labelLine({ kind: "other", base: 34, minPx: 15, k: 0.01, grow: 4.5 })).toBe(34 * 4.5);
    expect(labelLine({ kind: "worker", base: 34, minPx: 15, k: 1, grow: 2.4 })).toBe(34);
  });
});
