// A REARRANGE SHIFTS AT ONCE (JJ: "when we rearrange the stations, I just saw them walk,
// move slowly to their position. I don't like it. This should just shift immediately. I don't like that walking."): a
// frecency reorder moves its stations, and anyone standing at one, to the new place in the same frame. A real event (an
// agent going to another station) still walks. A station in use still holds still until free (`assignSlots`).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { rearranged, rearrangeShift } from "../src/web/layout";

describe("an agent at a station the reorder moved goes with it, in the same frame", () => {
  const P = (x: number) => ({ x, y: -500, floor: 2 });
  it("standing at it: its place and its goal move by the station's shift, so it has nowhere to walk", () => {
    expect(rearrangeShift({ x: 1300, path: [], goal: P(1300) }, 220)).toEqual({ x: 1520, path: [], goal: P(1520) });
  });
  it("on its way to it: only where it's going moves, its way there is its own walk", () => {
    expect(rearrangeShift({ x: 900, path: [P(1100), P(1300)], goal: P(1300) }, -220)).toEqual({ x: 900, path: [P(1100), P(1080)], goal: P(1080) });
  });
  it("a station that didn't move moves nobody", () => {
    const o = { x: 1300, path: [], goal: P(1300) };
    expect(rearrangeShift(o, 0)).toEqual(o);
  });
});

// WHO SHIFTS, AND BY HOW MUCH (the page's choice was untested, a plant moving every worker stayed green): a
// floor's slots before and after the reorder, each turned into x's by today's layout (`xsOf`), so a re-lay alone moves nobody
describe("who a reorder moves", () => {
  const P = (x: number, floor = 2) => ({ x, y: -500, floor });
  // (slot i at x 1000 + 100 i: the layout of today, for both lists)
  const xsOf = (slots: readonly string[]) => Object.fromEntries(slots.map((k, i) => [k, 1000 + 100 * i]));
  const w = (lane: string, place: string | null, x: number, floor = 2, path: ReturnType<typeof P>[] = [], goal = P(x, floor)) => ({ lane, place, x, floor, path, goal });
  const moved = (ws: ReturnType<typeof w>[], was: string[], now: string[]) =>
    Object.fromEntries(rearranged(ws, 2, was, now, xsOf).map(([o, s]) => [o.lane, s]));
  it("only those whose place is a station that moved, by its shift; the rest stay", () => {
    const ws = [w("a", "s1", 1000), w("b", "s2", 1100), w("c", "s3", 1200), w("d", "cafe", 1000)];
    // s1 and s2 swap; s3 stays
    expect(moved(ws, ["s1", "s2", "s3"], ["s2", "s1", "s3"])).toEqual({ a: { x: 1100, path: [], goal: P(1100) }, b: { x: 1000, path: [], goal: P(1000) } });
  });
  it("two seats at one station keep their offsets", () => {
    const ws = [w("a", "s1", 990), w("b", "s1", 1015)];
    expect(moved(ws, ["s1", "s2"], ["s2", "s1"])).toEqual({ a: { x: 1090, path: [], goal: P(1090) }, b: { x: 1115, path: [], goal: P(1115) } });
  });
  it("the same slots on a new layout move nobody: a re-lay is carry's, never counted twice", () => {
    expect(moved([w("a", "s1", 1000), w("b", "s2", 1100)], ["s1", "s2"], ["s1", "s2"])).toEqual({});
  });
  it("one climbing to a moved station from another floor gets its walk's end moved, so it doesn't arrive at the old x", () => {
    const climbing = w("a", "s1", 300, 1, [P(300, 1), P(300, 2), P(1000)], P(1000));
    expect(moved([climbing], ["s1", "s2"], ["s2", "s1"])).toEqual({ a: { x: 300, path: [P(300, 1), P(300, 2), P(1100)], goal: P(1100) } });
  });
  it("one on another floor whose place is a station of this floor's name elsewhere isn't touched", () => {
    expect(moved([w("a", "s1", 1000, 3, [], P(1000, 3))], ["s1", "s2"], ["s2", "s1"])).toEqual({});
  });
});

describe("the page draws a moved station at its new slot at once", () => {
  // (a scan of the page: the slide's per-frame tween was `sliding`, at `SLIDE_UPS`; code only, comments taken out)
  const code = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  it("has no station tween", () => {
    expect(code.match(/\bSLIDE_UPS\b|\bsliding\b/g) ?? []).toEqual([]);
  });
});
