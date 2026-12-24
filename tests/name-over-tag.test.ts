// A STATION'S NAME IS NEVER UNDER THE NAME OF THE ONE WORKING THERE (src/web/layout.ts clearOfTags; JJ: "the agent label and
// the station label should be visible"). A tag never moves off its head and is drawn over every other label, so where the
// two met the station's name was covered. The name moves up over the tag; the tag stays.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { clearOfTags, NAME_OVER_TAG, type Plate } from "../src/web/layout";

const plate = (x: number, w: number, y0: number, h: number): Plate => ({ x, w, y0, y1: y0 + h });
const name = plate(100, 80, 230, 27), CEIL = 330;

describe("a station's name and the tags of those standing there", () => {
  it("keeps its place and its size with no tag, one beside it, and one wholly under or over it", () => {
    for (const tags of [[], [plate(190, 80, 230, 27)], [plate(100, 80, 200, 30)], [plate(100, 80, 257, 30)]])
      expect(clearOfTags(name, tags, CEIL, 0.5)).toEqual({ y0: 230, k: 1 });
  });
  it("stands just over a tag that would cover any of it, at its own size where the wall allows", () => {
    for (const x of [100, 60, 140]) expect(clearOfTags(name, [plate(x, 80, 210, 40)], CEIL, 0.5), String(x)).toEqual({ y0: 250 + NAME_OVER_TAG, k: 1 });
  });
  it("and over the next tag too, where the first sends it into that one; never moved for one it doesn't meet", () => {
    expect(clearOfTags(name, [plate(100, 80, 210, 30), plate(110, 80, 262, 20)], CEIL, 0.5)).toEqual({ y0: 282 + NAME_OVER_TAG, k: 1 });
    expect(clearOfTags(name, [plate(100, 80, 210, 30), plate(110, 80, 290, 20)], CEIL, 0.5).y0).toBe(240 + NAME_OVER_TAG);
  });
  it("is drawn smaller to stay under the ceiling, and keeps its place where it would be too small to read", () => {
    const tag = [plate(100, 80, 210, 40)], y0 = 250 + NAME_OVER_TAG;
    const low = clearOfTags(name, tag, y0 + 27 * 0.6, 0.5);
    expect(low.y0).toBe(y0);
    expect(low.k).toBeCloseTo(0.6);
    expect(clearOfTags(name, tag, y0 + 27 * 0.4, 0.5)).toEqual({ y0: 230, k: 1 });
    expect(clearOfTags(name, tag, y0 - 10, 0.5)).toEqual({ y0: 230, k: 1 });
  });
});

describe("the page", () => {
  const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
  it("stands every station's name by it, in its row and whole over its station, under that floor's ceiling", () => {
    expect(src.match(/clearOfTags\(\{/g)).toHaveLength(1);
    expect(src.match(/ standName\([lt]\.m, /g)).toHaveLength(2);
    expect(src).toMatch(/standName\(l\.m, l\.bx, l\.station\.top \+ STATION_GAP, .*, l\.station\.ceil, line, 6\);/);
    expect(src).toMatch(/standName\(t\.m, .*, floorTop\[s\.floor\] - CEIL_IN, line, 7\);/);
    expect(src).toContain("Math.min(1, STATION_MIN_PX / (line * view.k))");
  });
  it("reads each frame's tags afresh, only of those standing still, and moves no tag", () => {
    expect(src).toMatch(/nameRight = \{\}; nameLeft = \{\};\r?\n\s*tagsNow = \[\];/);
    expect(src).toContain("if (!workers.get(l.lane)?.path.length) {");
    expect(src.match(/tagsNow\.push\(/g)).toHaveLength(1);
    expect(src).toContain("l.m.position.set(l.bx, y0, 7); l.m.renderOrder = COLONY_ORDER.tag;");
  });
});
