// A STATION'S BAR IS NEVER UNDER 3 PX ON SCREEN (spec 004 NFR2), and every bar that already was stays exactly as it is
// (a ruling: the bars at the sizes seen today stay as they are). A station's name shows down to 12 px, where its bar's
// inside, 20 of a line's 96 texture px, drew 2.5 px: fixture_render failed nineteen-floors on main. Below 3 px the bar's
// row grows, just enough (layout.ts barInner); the text never changes.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BAR_INNER, BAR_MIN_PX, barGrow, barInner, STATION_MIN_PX } from "../src/web/layout";

const COLONY = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
const onScreen = (linePx: number) => (linePx * barInner(linePx)) / 96;

describe("a bar's inside for a name's line size", () => {
  it("is unchanged wherever it was already BAR_MIN_PX or more on screen", () => {
    for (let px = 14.4; px <= 200; px += 0.1) expect(barInner(px), `${px} px`).toBe(BAR_INNER);
    expect(barGrow(BAR_INNER)).toBe(0);
  });
  it("gives a name at its smallest readable size, 12 px, a 3 px bar", () => {
    expect(STATION_MIN_PX).toBe(12);
    expect(onScreen(12)).toBe(BAR_MIN_PX);
  });
  it("is never under BAR_MIN_PX on screen for any name that shows, and grows no more than it must", () => {
    for (let px = STATION_MIN_PX; px < 14.4; px += 0.05) {
      expect(onScreen(px), `${px} px`).toBeGreaterThanOrEqual(BAR_MIN_PX);
      expect(((barInner(px) - 1) * px) / 96, `${px} px`).toBeLessThan(BAR_MIN_PX);
    }
  });
});

describe("colony.ts draws a bar at or over 3 px exactly as before", () => {
  it("keeps the plate's texture key and its drawing when the bar's inside is BAR_INNER", () => {
    // (the same cache key, so the same texture; a grown one has its own)
    expect(COLONY).toContain("`label|${lines.join(\"\\n\")}|${color}|${bar}${bar && inner !== BAR_INNER ? `|${inner}` : \"\"}`");
    // (no growth: the row and frame of before)
    expect(COLONY).toContain("const grow = bar ? inner_ - BAR_INNER : 0;");
    expect(COLONY).toContain("H = textH + (bar ? BAR_ROW_PX + grow : 0)");
    expect(COLONY).toContain("const f = grow ? { ...FRAME, h: FRAME.h + grow } : FRAME");
  });
  it("sizes each station's bar by its name's line on screen", () => {
    expect(COLONY).toContain("const inner = l.bar ? barInner(line * view.k) : BAR_INNER;");
    expect(COLONY).toContain("setLines(l, lines, inner);");
  });
  // (an agent's tag shrinks under 12 px far out, its line capped by TAG_GROW: its context bar drew 2.2 px there)
  it("sizes each agent's context bar by its tag's line on screen, the same rule", () => {
    expect(COLONY).toContain("if (l.worker && l.bar) setLines(l, l.lines, barInner(line * view.k));");
  });
});

describe("an agent's tag, smaller than any station's name", () => {
  it("still gets a bar of BAR_MIN_PX and no more than it needs, down to a tag a few px tall", () => {
    for (let px = 4; px < STATION_MIN_PX; px += 0.05) {
      expect(onScreen(px), `${px} px`).toBeGreaterThanOrEqual(BAR_MIN_PX);
      expect(((barInner(px) - 1) * px) / 96, `${px} px`).toBeLessThan(BAR_MIN_PX);
    }
    // (the far-out tag the labels scene showed: 2.2 px before)
    expect((10.5 * BAR_INNER) / 96).toBeLessThan(2.25);
    expect(onScreen(10.5)).toBeGreaterThanOrEqual(BAR_MIN_PX);
  });
});
