// A STAGED SCENE'S PRE-ROLL (src/web/clock.ts prerollAt, colony.ts preroll, main.ts: off by default, null
// live like onlyAt, pinned by a test that live never steps). The page steps through a scene's first seconds undrawn,
// so its worms and walks hold that history at its second 0; the open page never does, whatever its url says.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeClock, PREROLL_STEP_S, prerollAt, STEP_S } from "../src/web/clock";

const src = (f: string) => readFileSync(join(__dirname, "..", "src", "web", f), "utf8");
const MAIN = src("main.ts"), COLONY = src("colony.ts");

describe("the pre-roll is a staged scene's only", () => {
  it("live (no fixture) never pre-rolls, whatever the url says", () => {
    expect(prerollAt("?preroll=960", false)).toBeNull();
    expect(prerollAt("?contract=x&preroll=960", false)).toBeNull();
  });

  it("a staged scene's seconds; absent, empty, zero, negative or not a number is none", () => {
    expect(prerollAt("?contract=x&preroll=960", true)).toBe(960);
    for (const q of ["?contract=x", "?contract=x&preroll=", "?contract=x&preroll=0", "?contract=x&preroll=-5", "?contract=x&preroll=abc"]) expect(prerollAt(q, true), q).toBeNull();
  });

  it("main.ts asks for it with whether a scene is staged, and steps only when it has one", () => {
    expect(MAIN).toMatch(/const pre = prerollAt\(location\.search, scene !== null\), steps = scenePick;/);
    expect(MAIN).toMatch(/if \(pre !== null && steps\) await view!\.preroll\(pre, \(\) => take\(steps\(\)\)\);\r?\n\s*view!\.startScene\(\);/);
  });
});

describe("its clock and frames", () => {
  it("a skip moves the clock on at once, live and in a shot; a shot's own time still counts from its start", () => {
    let real = 100;
    const live = makeClock(() => real, null);
    live.skip(30);
    expect(live.now()).toBe(130);
    real = 101;
    expect(live.now()).toBe(131);
    const shot = makeClock(() => 0, 1);
    shot.start(); shot.skip(960);
    expect(shot.now()).toBe(960);
    expect(shot.done()).toBe(false);
    for (let i = 0; i < Math.round(1 / STEP_S); i++) shot.tick();
    expect(shot.done()).toBe(true);
    expect(shot.skipped()).toBe(960);
  });

  it("held, the live clock moves by the pre-roll's skips alone, however long the steps take; let go, it runs on from there", () => {
    let real = 1000;
    const c = makeClock(() => real, null);
    c.hold();
    for (let i = 0; i < 10; i++) { real += 3; c.skip(PREROLL_STEP_S); }   // (each step taking 3 real seconds)
    expect(c.now()).toBeCloseTo(1000 + 10 * PREROLL_STEP_S, 9);
    c.release();
    expect(c.now()).toBeCloseTo(1000 + 10 * PREROLL_STEP_S, 9);
    real += 2;
    expect(c.now()).toBeCloseTo(1002 + 10 * PREROLL_STEP_S, 9);
    c.hold(); real += 50; c.release();   // (a second hold loses its time too)
    expect(c.now()).toBeCloseTo(1002 + 10 * PREROLL_STEP_S, 9);
  });

  it("colony.ts holds the clock through the pre-roll, waits while paused, and a resume mid pre-roll schedules no frame", () => {
    expect(COLONY).toMatch(/cancelAnimationFrame\(raf\); prerolling = true; clock\.hold\(\);/);
    expect(COLONY).toMatch(/while \(paused && !disposed\) await new Promise\(\(r\) => setTimeout\(r, 100\)\);\r?\n\s*clock\.skip\(PREROLL_STEP_S\);/);
    expect(COLONY).toMatch(/finally \{ clock\.release\(\);/);
    expect(COLONY).toMatch(/if \(!prerolling\) raf = requestAnimationFrame\(frame\); \},/);
  });

  it("a shot's scene, and its cues, start at the pre-roll's end, not at the clock's 0", () => {
    expect(COLONY).toMatch(/if \(sceneT0 === null && sceneOn\) sceneT0 = clock\.shot !== null \? clock\.skipped\(\) : now;/);
  });

  it("a step is a frame's longest dt, so a walk stepped through it never jumps", () => {
    expect(PREROLL_STEP_S).toBeLessThanOrEqual(0.1);
    expect(COLONY).toMatch(/dt = Math\.min\(0\.1, rdt\)/);
  });

  it("colony.ts: a pre-roll's frame ticks no shot, draws nothing, schedules nothing; the frames run on after it", () => {
    expect(COLONY).toMatch(/if \(!prerolling\) clock\.tick\(\);/);
    expect(COLONY).toMatch(/if \(prerolling\) return;[^\n]*\r?\n\s*renderer\.render\(scene, camera\);/);
    expect(COLONY).toMatch(/clock\.skip\(PREROLL_STEP_S\); before\(\); frame\(\);/);
    expect(COLONY).toMatch(/prerolling = false; last = clock\.now\(\); if \(!paused && !disposed\) raf = requestAnimationFrame\(frame\); \}/);
  });
});
