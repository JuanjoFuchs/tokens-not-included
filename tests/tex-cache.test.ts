// A LABEL'S TEXTURE IS KEPT WHILE IT IS IN USE, NOT FOR GOOD (src/web/tex-cache.ts): the label cache keeps about its cap
// of plates, lets the least recently used go first, disposes each one it lets go, never lets go of a plate on screen, and
// its cap follows the plates in use (capFor). Made-up labels only.
import { describe, expect, it } from "vitest";
import { capFor, holds, LABEL_FLOOR, lruCache } from "../src/web/tex-cache";

const plate = (key: string) => ({ key, disposed: 0, dispose() { this.disposed++; } });
type Plate = ReturnType<typeof plate>;

describe("the label cache", () => {
  it("a long run of distinct labels, a day's worth, stays at the cap, and each plate let go is disposed once", () => {
    const cache = lruCache<Plate>(LABEL_FLOOR), made: Plate[] = [];
    for (let i = 0; i < 2000; i++) cache.get(`label|station ${i}|null|false`, () => { const p = plate(`${i}`); made.push(p); return p; });
    expect(cache.size).toBe(LABEL_FLOOR);
    expect(made.filter((p) => p.disposed === 1).length).toBe(2000 - LABEL_FLOOR);
    expect(made.every((p) => p.disposed <= 1)).toBe(true);
    // (the newest kept, the oldest let go)
    expect([made[1999].disposed, made[2000 - LABEL_FLOOR].disposed, made[2000 - LABEL_FLOOR - 1].disposed]).toEqual([0, 0, 1]);
  });
  it("a label asked for again is the same plate, made once, and moves to the most recent", () => {
    const cache = lruCache<Plate>(3);
    let makes = 0;
    const get = (k: string) => cache.get(k, () => { makes++; return plate(k); });
    const a = get("a");
    get("b"); get("c");
    expect(get("a")).toBe(a);
    get("d");   // (b is now the least recently used, not a)
    expect([makes, a.disposed, cache.size]).toEqual([4, 0, 3]);
  });
  it("a label the view asks for on every rebuild is never let go, however many others come and go", () => {
    const cache = lruCache<Plate>(4);
    const shown = cache.get("shown", () => plate("shown"));
    for (let i = 0; i < 100; i++) { cache.get(`passing ${i}`, () => plate(`${i}`)); cache.get("shown", () => plate("again")); }
    expect([shown.disposed, cache.get("shown", () => plate("again"))]).toEqual([0, shown]);
  });
});

// THE CAP FOLLOWS THE VIEW: twice the plates on screen, never under the floor; a plate on screen is never let go.
describe("the label cache's cap and the plates on screen", () => {
  it("the cap for a view is twice its plates in use, never under the floor", () => {
    expect([capFor(0), capFor(64), capFor(65), capFor(99), capFor(300)]).toEqual([LABEL_FLOOR, 128, 130, 198, 600]);
  });
  it("a fleet growing past the cap: every plate on screen kept, none disposed, and the cap raised after the rebuild", () => {
    const shown = new Set<Plate>(), cache = lruCache<Plate>(4, () => shown);
    // (an agent's tag is made once and never asked for again: the oldest entries are the ones on screen)
    for (let i = 0; i < 10; i++) shown.add(cache.get(`agent ${i}`, () => plate(`agent ${i}`)));
    expect([cache.size, [...shown].filter((p) => p.disposed).length]).toEqual([10, 0]);
    cache.setCap(capFor(shown.size));
    expect([cache.cap, cache.size, [...shown].filter((p) => p.disposed).length]).toEqual([LABEL_FLOOR, 10, 0]);
  });
  it("past the cap, only plates off screen go, the least recently used first, even when the ones on screen are older", () => {
    const shown = new Set<Plate>(), cache = lruCache<Plate>(6, () => shown);
    for (let i = 0; i < 3; i++) shown.add(cache.get(`tag ${i}`, () => plate(`tag ${i}`)));
    const passing: Plate[] = [];
    for (let i = 0; i < 10; i++) passing.push(cache.get(`refit ${i}`, () => plate(`refit ${i}`)));
    expect(cache.size).toBe(6);
    expect([...shown].map((p) => p.disposed)).toEqual([0, 0, 0]);
    // (the three newest refits kept beside the three tags; the seven older ones disposed once each)
    expect(passing.map((p) => p.disposed)).toEqual([1, 1, 1, 1, 1, 1, 1, 0, 0, 0]);
  });
  it("it shrinks only by letting plates off screen go, never below the plates in use", () => {
    const shown = new Set<Plate>(), cache = lruCache<Plate>(100, () => shown), made: Plate[] = [];
    for (let i = 0; i < 20; i++) made.push(cache.get(`p ${i}`, () => plate(`p ${i}`)));
    for (const i of [0, 1, 2, 10, 19]) shown.add(made[i]);
    cache.setCap(8);
    expect([cache.size, made.filter((p) => p.disposed).length, [...shown].filter((p) => p.disposed).length]).toEqual([8, 12, 0]);
    cache.setCap(2);
    expect([cache.size, [...shown].filter((p) => p.disposed).length]).toEqual([shown.size, 0]);
    expect(made.every((p) => p.disposed <= 1)).toBe(true);
  });
});

// WHAT THE COLONY HOLDS (`holds`, window.__tni.holds()): counts only, for a soak's check and Command Bridge's page.
describe("what the colony holds", () => {
  const CANVAS = { canvas: true }, ART = { bitmap: true };
  const isCanvas = (img: unknown) => img === CANVAS;
  const tex = (image: unknown) => ({ image, disposed: 0, dispose() { this.disposed++; } });
  it("counts the canvases across every place it keeps one, not a texture over the art, the label cache against its cap, and the plates in use", () => {
    const labels = lruCache<ReturnType<typeof tex>>(3);
    for (let i = 0; i < 5; i++) labels.get(`label ${i}`, () => tex(CANVAS));
    labels.setCap(4);   // (a cap apart from the size, so each is read from its own place)
    const fixed = [tex(CANVAS), tex(ART), tex(ART)], power = [tex(CANVAS)], clocks = [tex(CANVAS), tex(CANVAS)];
    expect(holds([fixed, labels.values(), power, clocks], isCanvas, labels, 2))
      .toEqual({ liveCanvases: 1 + 3 + 1 + 2, labelCache: { size: 3, cap: 4 }, labelsInUse: 2 });
  });
  it("a label let go by the cache is no longer counted", () => {
    const labels = lruCache<ReturnType<typeof tex>>(2);
    labels.get("a", () => tex(CANVAS)); labels.get("b", () => tex(CANVAS));
    expect(holds([labels.values()], isCanvas, labels, 0).liveCanvases).toBe(2);
    labels.get("c", () => tex(CANVAS));
    expect([...labels.values()].length).toBe(2);
    expect(holds([labels.values()], isCanvas, labels, 0).liveCanvases).toBe(2);
  });
});
