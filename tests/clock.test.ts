// The page's clock (src/web/clock.ts): live it's the real one; under `?shot=` it's a fixed step a frame from the start,
// stopping at the shot's time, so a staged scene is the same picture on every run.
import { describe, expect, it } from "vitest";
import { makeClock, phaseOf, recAt, shotAt, STEP_S } from "../src/web/clock";

describe("?shot= on the url", () => {
  it("reads a time in seconds, and nothing else", () => {
    expect(shotAt("?state=meetings&shot=12")).toBe(12);
    expect(shotAt("?shot=0.5")).toBe(0.5);
    expect(shotAt("?shot=0")).toBe(0);
    for (const s of ["", "?state=x", "?shot=", "?shot=abc", "?shot=-1", "?shot=Infinity"]) expect(shotAt(s)).toBeNull();
  });
});

describe("the page's clock", () => {
  it("is the real clock live, and never done", () => {
    let real = 100;
    const c = makeClock(() => real, null);
    c.start(); c.tick();
    expect(c.now()).toBe(100);
    real = 107.5;
    expect(c.now()).toBe(107.5);
    expect(c.done()).toBe(false);
  });

  it("in a shot, stands at 0 until started, whatever the real clock does", () => {
    let real = 0;
    const c = makeClock(() => real, 2);
    for (let i = 0; i < 10; i++) { real += 5; c.tick(); }
    expect(c.now()).toBe(0);
    expect(c.done()).toBe(false);
  });

  it("in a shot, moves one step a frame and stops at the shot's time", () => {
    const c = makeClock(() => { throw new Error("a shot never reads the real clock"); }, 1);
    c.start();
    c.tick();
    expect(c.now()).toBeCloseTo(STEP_S, 12);
    for (let i = 0; i < 28; i++) c.tick();
    expect(c.now()).toBeCloseTo(29 * STEP_S, 12);
    expect(c.done()).toBe(false);
    c.tick();
    expect(c.now()).toBe(1);
    expect(c.done()).toBe(true);
    for (let i = 0; i < 50; i++) c.tick();
    expect(c.now()).toBe(1);
  });

  it("in a shot, frame n is n steps exactly, the same on every run", () => {
    const run = () => { const c = makeClock(() => 0, 30); c.start(); const ts: number[] = []; for (let i = 0; i < 400; i++) { c.tick(); ts.push(c.now()); } return ts; };
    const a = run(), b = run();
    expect(a).toEqual(b);
    expect(a[299]).toBe(300 * STEP_S);
  });

  it("a shot at 0 is done as soon as it starts", () => {
    const c = makeClock(() => 0, 0);
    expect(c.done()).toBe(false);
    c.start();
    expect(c.done()).toBe(true);
  });
});

describe("a lane's animation phase", () => {
  it("in a shot, comes from its name: the same every run, different lanes apart", () => {
    const never = () => { throw new Error("no random in a shot"); };
    expect(phaseOf("vela", 3, never)).toBe(phaseOf("vela", 3, never));
    expect(phaseOf("vela", 3, never)).not.toBe(phaseOf("magnus", 3, never));
    for (const l of ["a", "vela", "worker-b", ""]) { const p = phaseOf(l, 3, never); expect(p).toBeGreaterThanOrEqual(0); expect(p).toBeLessThan(10); }
  });

  it("live, stays random", () => {
    expect(phaseOf("vela", null, () => 0.25)).toBe(2.5);
  });
});

// a recording (`&rec=1`, scripts/record.py): one picture a step, however long each picture takes to take
describe("a held clock", () => {
  it("moves only the steps it is given, frames or no frames", () => {
    const c = makeClock(() => 0, 10, true);
    c.start();
    for (let i = 0; i < 50; i++) c.tick();
    expect(c.now()).toBe(0);
    c.advance(3);
    for (let i = 0; i < 50; i++) c.tick();
    expect(c.now()).toBeCloseTo(3 * STEP_S, 12);
  });
  it("still stops at the shot's time", () => {
    const c = makeClock(() => 0, 1, true);
    c.start(); c.advance(1000);
    for (let i = 0; i < 100; i++) c.tick();
    expect(c.now()).toBe(1);
    expect(c.done()).toBe(true);
  });
  it("is asked for by &rec=1 only", () => {
    expect(recAt("?agents=demo-rogue&shot=20&rec=1")).toBe(true);
    for (const s of ["?shot=20", "?rec=0", "?rec=yes"]) expect(recAt(s)).toBe(false);
  });
});
