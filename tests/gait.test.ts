// THE RUN AND THE CLIMB FRAMED BY THE WAY MOVED (src/web/gait.ts): a step of the run covers the stride its sheet draws and a
// climb frame CLIMB_RUNGS rungs at any pace the walk is given, where frames a second fixed while the pace rose up to four
// times made the feet skate and the climber slide past the rungs; colony.ts only applies them.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CLIMB_RUNGS, climbFrame, passingOf, runFrame, STEP_FRAMES, strideOf } from "../src/web/gait";

const RUN = 1020, RUNG = 32, STRIDE = 130;
/** Frames drawn at 60 a second for `secs` at `pace` world units a second: how many frames of a `cycle` the drawing moved on
 *  (a fast walk moves on more than one between two drawings). */
function changes(frame: (moved: number) => number, pace: number, cycle: number, secs = 2) {
  let moved = 0, n = 0, last = frame(0);
  for (let t = 0; t < secs * 60; t++) {
    moved += pace / 60;
    const f = frame(moved);
    n += (f - last + cycle) % cycle; last = f;
  }
  return { n, moved };
}

describe("the run framed by the way run", () => {
  // (the measured fault: at the run's pace a cast stride of about 130 was walked in 170 world units a step, and four times
  // that hurried; the slide is the way walked a step over the stride)
  it("a step covers one stride at the run's pace and at two and four times it: the feet stay where they land", () => {
    for (const pace of [RUN, 2 * RUN, 4 * RUN]) {
      const { n, moved } = changes((m) => runFrame(m, STRIDE), pace, 8);
      const slide = moved / (n / STEP_FRAMES) / STRIDE;
      expect(slide, `pace ${pace}`).toBeGreaterThan(0.97);
      expect(slide, `pace ${pace}`).toBeLessThan(1.03);
    }
  });
  it("plays the eight frames in order, round and round", () => {
    const seen = Array.from({ length: 17 }, (_, k) => runFrame((k * STRIDE) / STEP_FRAMES + 1, STRIDE));
    expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 0, 1, 2, 3, 4, 5, 6, 7, 0]);
    expect(runFrame(STRIDE / STEP_FRAMES - 0.01, STRIDE)).toBe(0);
  });
  it("a longer stride takes longer steps: the frames follow each sheet's own stride", () => {
    expect(runFrame(100, 200)).toBe(2);
    expect(runFrame(100, 100)).toBe(4);
  });
});

describe("the climb framed by the way climbed", () => {
  it("a frame shows for CLIMB_RUNGS rungs at any pace, never the 2.7 rungs a frame of the fixed rate", () => {
    for (const pace of [RUN, 4 * RUN]) {
      const { n, moved } = changes((m) => climbFrame(m, RUNG), pace, 4);
      expect(moved / n / RUNG).toBeGreaterThan(CLIMB_RUNGS * 0.97);
      expect(moved / n / RUNG).toBeLessThan(CLIMB_RUNGS * 1.03);
    }
    expect(CLIMB_RUNGS).toBeLessThanOrEqual(2);
    expect([0, 1, 2, 3, 4].map((k) => climbFrame(k * CLIMB_RUNGS * RUNG + 1, RUNG))).toEqual([0, 1, 2, 3, 0]);
  });
});

describe("a move sheet's passing frame and stride, from its run frames' feet", () => {
  it("the passing frame is the narrowest feet, the first on a tie, frames with none left out, frame 0 with none", () => {
    expect(passingOf([80, 30, 60, 90, 75, 30, 61, 88])).toBe(1);
    expect(passingOf([null, 50, null, 20])).toBe(3);
    expect(passingOf([null, null])).toBe(0);
  });
  it("the stride is the widest feet, at the width the page draws the cell", () => {
    expect(strideOf([80, 30, 120, null], 240, 144)).toBeCloseTo(72);
    expect(strideOf([null, 0], 240, 144)).toBeNull();
  });
});

describe("colony.ts applies them", () => {
  const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
  it("frames the run and the climb by the way moved, never by the clock", () => {
    expect(src).toContain("const fr = pose === \"climb\" ? climbFrame(o.climbed || 0, RUNG) : runFrame(o.walked || 0, strideFor(o));");
    expect(src).toMatch(/if \(pose === "climb"\) o\.climbed = \(o\.climbed \|\| 0\) \+ o\.moved;\r?\n\s+else if \(pose === "walk"\) o\.walked = \(o\.walked \|\| 0\) \+ o\.moved;/);
    expect(src).not.toMatch(/FPS\.(run|climb)\b/);
  });
  it("reads each sheet's stride with its passing frame, once, and the ladder's rungs at the pitch the climb counts", () => {
    expect(src).toContain("if (r.feet) strideByArt.set(o.move.uuid, strideOf(r.feet, r.cw, moveDims(o)[0]) || MCW);");
    expect(src).toContain("return r.feet == null ? 1 : passingOf(r.feet);");
    expect(src).toContain(": readMove(o));");
    expect(src).toContain("for (let y = 10; y < h; y += RUNG) {");
  });
});
