// NO PICTURE BEFORE THE FIRST AGENT (src/web/frames.ts; on the cold-boot trace): a picture reads the
// WebGL canvas back from the GPU on the page's thread, 245 ms under a 4x CPU, and its first tick fell 1 s after mount, so
// on a phone about two landed inside the boot. Held here with a stand-in view and fake timers: the second-by-second record
// runs from the start; a picture is taken once an agent is drawn (or 30 s on), then every 5 s of the clock; and the colony
// says when one is.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startFrames } from "../src/web/frames";

describe("the picture record waits for the first agent", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("location", { search: "" });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true })));
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("no picture while nobody is drawn; the first tick after one is, then every 5 s of the clock", () => {
    let drawn = false, snaps = 0, pictures = 0;
    const view = {
      snapshot: () => { snaps++; return { order: [], view: null, workers: [] }; },
      capture: () => { pictures++; return null; },
      takeRetargets: () => [],
      drawnYet: () => drawn,
    };
    const rec = startFrames(view);
    vi.advanceTimersByTime(7_000);           // seconds 1-7: the record each second, no picture
    expect([snaps, pictures]).toEqual([7, 0]);
    drawn = true;
    vi.advanceTimersByTime(1_000);           // second 8: the first tick after an agent is drawn, the first picture
    expect([snaps, pictures]).toEqual([8, 1]);
    vi.advanceTimersByTime(4_000);           // seconds 9-12: under 5 s since it
    expect(pictures).toBe(1);
    vi.advanceTimersByTime(1_000);           // second 13: 5 s on
    expect(pictures).toBe(2);
    rec.pause();
  });
  // (the picture-pace card: on a busy 4x CPU the one-second timer fell behind, five ticks taking 16 s, and a
  // count of ticks spread the pictures that far apart; by the clock they stay 5 s apart however late the ticks run)
  it("ticks that run late: a picture on the first tick 5 s or more after the last, not every fifth tick", () => {
    let pictures = 0;
    const view = { snapshot: () => ({ order: [], view: null, workers: [] }), capture: () => { pictures++; return null; },
                   takeRetargets: () => [], drawnYet: () => true };
    const rec = startFrames(view);
    for (let i = 0; i < 10; i++) {           // ten ticks, each 3.2 s after the one before on the clock
      vi.setSystemTime(Date.now() + 2_200);
      vi.advanceTimersByTime(1_000);
    }
    expect(pictures).toBe(5);                // ticks 1, 3, 5, 7, 9 (a fifth-tick count gave 2)
    rec.pause();
  });

  // (a review's question: a colony nobody is in never draws an agent, and its record would hold no picture)
  it("nobody ever drawn: no picture before 30 s, then the tick at 30 s takes one", () => {
    let pictures = 0;
    const view = { snapshot: () => ({ order: [], view: null, workers: [] }), capture: () => { pictures++; return null; },
                   takeRetargets: () => [], drawnYet: () => false };
    const rec = startFrames(view);
    vi.advanceTimersByTime(29_000);          // seconds 1-29: before 30 s
    expect(pictures).toBe(0);
    vi.advanceTimersByTime(1_000);           // second 30: due
    expect(pictures).toBe(1);
    vi.advanceTimersByTime(5_000);
    expect(pictures).toBe(2);
    rec.pause();
  });
  it("the 30 s is the clock's, not the ticks': a tick that runs late still sees the time that passed", () => {
    let pictures = 0;
    const view = { snapshot: () => ({ order: [], view: null, workers: [] }), capture: () => { pictures++; return null; },
                   takeRetargets: () => [], drawnYet: () => false };
    const rec = startFrames(view);
    vi.setSystemTime(Date.now() + 40_000);   // (the clock moves on, the page too busy for its ticks)
    vi.advanceTimersByTime(1_000);           // its first tick: 41 s on the clock
    expect(pictures).toBe(1);
    rec.pause();
  });

  it("the colony says when an agent is first placed, and main.ts hands the view itself to the record", () => {
    const colony = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
    const main = readFileSync(join(__dirname, "..", "src", "web", "main.ts"), "utf8");
    expect(colony).toMatch(/if \(placed\.length\) mark\("agent"\);[^\n]*\r?\n\s*if \(placed\.length\) anyoneDrawn = true;/);
    expect(colony).toContain("drawnYet() { return anyoneDrawn; },");
    expect(colony.match(/anyoneDrawn = true/g)).toHaveLength(1);
    expect(main).toContain("startFrames(view)");
  });
});
