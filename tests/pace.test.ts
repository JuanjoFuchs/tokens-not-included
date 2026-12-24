// THE PAGE DRAWS WHEN THE PICTURE CHANGES (src/web/pace.ts): when a step animation next moves, what one frame asks of the
// next, and the bob of the z's and bubbles, smooth unless the url asks for it stepped. How colony.ts reports to it is held
// by tests/pace-wiring.test.ts.
import { describe, expect, it } from "vitest";
import { bob, bobStepped, bufferRatio, MAX_WAIT_S, nextStep, Pace, SMOOTH_FPS, SMOOTH_WAIT_MS } from "../src/web/pace";

describe("a step animation's next frame", () => {
  it("is the next multiple of its frame length, on the clock it runs on", () => {
    expect(nextStep(10.1, 4)).toBeCloseTo(10.25);
    expect(nextStep(0, 1.2)).toBeCloseTo(1 / 1.2);
  });
  it("on a frame's own start, is the frame after, never the same moment", () => {
    expect(nextStep(10.25, 4)).toBeCloseTo(10.5);
    // (a start that floating point lands a hair under is still that frame's start: 0.57 * 100 is 56.99999999999999)
    expect(nextStep(0.57, 100)).toBeCloseTo(0.58, 9);
  });
  it("changes exactly where the sprite's own frame index does", () => {
    for (const [t, fps] of [[3.33, 6], [7.9, 1.2], [100.01, 24]]) {
      const n = nextStep(t, fps), fr = (x: number) => Math.floor(x * fps);
      expect(fr(n - 1e-6)).toBe(fr(t));
      expect(fr(n + 1e-6)).toBe(fr(t) + 1);
    }
  });
});

describe("the pixels drawn for each CSS pixel", () => {
  it("a computer's screen: one, whatever its density", () => {
    for (const d of [1, 1.5, 2, 3]) expect(bufferRatio(d, false)).toBe(1);
  });
  it("a touch screen: its own density, up to three, and never under one", () => {
    expect(bufferRatio(2, true)).toBe(2);
    expect(bufferRatio(2.5, true)).toBe(2.5);
    expect(bufferRatio(3.5, true)).toBe(3);
    expect(bufferRatio(0.8, true)).toBe(1);
  });
});

describe("what a frame asks of the next", () => {
  it("nothing asked: the longest wait", () => {
    const p = new Pace();
    p.start();
    expect(p.waitMs(50)).toBe(MAX_WAIT_S * 1000);
  });
  it("the longest wait is one second: a change nothing reported still shows within it", () => {
    // (a literal, not the constant: a longer wait must fail here, since it is how late an unreported change can show)
    expect(MAX_WAIT_S).toBe(1);
    const p = new Pace();
    p.start(); p.at(1e9);
    expect(p.waitMs(0)).toBe(1000);
  });
  it("the earliest step asked for, from now, in ms", () => {
    const p = new Pace();
    p.start(); p.at(50.5); p.at(50.2); p.at(50.9);
    expect(p.waitMs(50)).toBe(200);
  });
  it("never longer than the longest wait, and never less than none", () => {
    const p = new Pace();
    p.start(); p.at(80);
    expect(p.waitMs(50)).toBe(MAX_WAIT_S * 1000);
    p.start(); p.at(49);
    expect(p.waitMs(50)).toBe(0);
  });
  it("anything that moves smoothly: 30 frames a second, whatever later step was asked", () => {
    // (a literal: 33 ms a frame less the 60 Hz refresh the request then waits for)
    expect(SMOOTH_FPS).toBe(30);
    expect(SMOOTH_WAIT_MS).toBe(17);
    const p = new Pace();
    p.start(); p.at(50.5); p.always();
    expect(p.waitMs(50)).toBe(17);
  });
  it("moving smoothly, a step due sooner than the smooth wait still comes at its time", () => {
    const p = new Pace();
    p.start(); p.always(); p.at(50.005);
    expect(p.waitMs(50)).toBe(5);
  });
  it("a staged scene, a shot or a boot: the next refresh, whatever else was asked", () => {
    const p = new Pace();
    p.start(); p.at(50.5); p.always(); p.everyRefresh();
    expect(p.waitMs(50)).toBe(0);
  });
  it("a new frame forgets the last one's asks", () => {
    const p = new Pace();
    p.start(); p.always(); p.everyRefresh(); p.at(50.1);
    p.start();
    expect(p.waitMs(50)).toBe(MAX_WAIT_S * 1000);
  });
});

describe("the bob of the z's and the talk bubble", () => {
  it("smooth by default: the same sine as before, and it changes every frame", () => {
    for (const t of [0, 1.234, 77.7]) {
      const b = bob(t, 2.6, 3, false, 1.2);
      expect(b.y).toBe(Math.sin(t * 2.6) * 3);
      expect(b.next).toBe(t);
    }
  });
  it("stepped: held at its step's start, and next changes with the sprite beside it", () => {
    const a = bob(10.1, 2.6, 3, true, 4), b = bob(10.2, 2.6, 3, true, 4);
    expect(a.y).toBe(b.y);
    expect(a.y).toBeCloseTo(Math.sin(10 * 2.6) * 3);
    expect(a.next).toBeCloseTo(10.25);
  });
  it("is stepped by default, and smooth only when the url says bob=smooth", () => {
    // The owner's call, watching both side by side: "stepped looks better in general because it matches how the
    // characters move ... No character moves smoothly."
    for (const s of ["", "?x=1", "?bob=step", "?bob=", "?bobs=smooth"]) expect(bobStepped(s), s).toBe(true);
    expect(bobStepped("?bob=smooth")).toBe(false);
    expect(bobStepped("?x=1&bob=smooth")).toBe(false);
  });
});
