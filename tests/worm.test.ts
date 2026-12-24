// THE WORMS (src/web/worm.ts; JJ's mock rules): every agent's
// stamps kept as the page drew it, one agent shown at a time, its stations lit, no fade, over the last 15 minutes.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BUILT, nextOverlay } from "../src/web/power";
import { LIT_DWELL_S, litMeshes, sampleOf, stationShift, WORM_GAP, WORM_MAX_STAMPS, WORM_ORDER, WORM_SHADE_FULL_S, WORM_SHADE_MAX, WORM_WINDOW_S, WormBook, wormCuesOf, wormLane, wormPickAt, wormShade, wormShadeOrder, wormStampOrder, type WormSample } from "../src/web/worm";

const COLONY = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
const at = (t: number, x: number, thing: string | null = null, walking = false, awake = true, floor = 0): WormSample => ({ t, x, y: 0, floor, thing, walking, awake });

describe("a worm's stamps", () => {
  it("a stamp at the first frame, then each WORM_GAP of walk, each with the picture of that frame", () => {
    const b = new WormBook<string>();
    for (let i = 0; i <= 10; i++) b.record("vega", at(i * 0.1, i * (WORM_GAP / 4), null, true), () => `pic ${i}`);
    expect(b.stamps("vega", 1).map((s) => s.pic)).toEqual(["pic 0", "pic 4", "pic 8"]);
  });

  it("a stay is one stamp, its first frame, its seconds there kept as its stay (not a stack of copies)", () => {
    const b = new WormBook<number>();
    for (let t = 0; t <= 20; t += 0.5) b.record("vega", at(t, 100, "st"), () => t);
    const s = b.stamps("vega", 20);
    expect(s.map((x) => x.pic)).toEqual([0]);
    expect(s[0].stay).toBe(20);
    expect(s[0].until).toBe(20);
  });

  it("a stay's darkness grows with its seconds, none for a passing stamp, capped", () => {
    expect(wormShade(0)).toBe(0);
    expect(wormShade(WORM_SHADE_FULL_S / 2)).toBeCloseTo(WORM_SHADE_MAX / 2, 9);
    expect(wormShade(10 * WORM_SHADE_FULL_S)).toBe(WORM_SHADE_MAX);
    expect(wormShadeOrder(5)).toBeGreaterThan(wormStampOrder(5));
    expect(wormShadeOrder(5)).toBeLessThan(wormStampOrder(6));
  });

  it("a stamp's picture is let go once, when it leaves the window, passes the cap, or its agent goes", () => {
    const gone: number[] = [];
    const b = new WormBook<number>((p) => gone.push(p));
    b.record("vega", at(0, 0), () => 0);
    b.record("vega", at(10, WORM_GAP), () => 10);
    b.record("vega", at(WORM_WINDOW_S + 1, 2 * WORM_GAP), () => 901);
    expect(gone).toEqual([0]);
    for (let i = 3; i < WORM_MAX_STAMPS + 5; i++) b.record("vega", at(WORM_WINDOW_S + 1 + i * 0.01, i * WORM_GAP), () => i);
    expect(b.stamps("vega", WORM_WINDOW_S + 10).length).toBe(WORM_MAX_STAMPS);
    expect(gone.slice(0, 3)).toEqual([0, 10, 901]);
    const before = gone.length;
    b.forget("vega");
    expect(gone.length - before).toBe(WORM_MAX_STAMPS);
  });

  it("a frame as a sample: a station only at a station, up only out of bed, walking while its path lasts, on its floor", () => {
    expect(sampleOf(1, { x: 2, y: 3, floor: 1, place: "README.md", path: [] })).toEqual({ t: 1, x: 2, y: 3, floor: 1, thing: "README.md", walking: false, awake: true });
    expect(sampleOf(1, { x: 2, y: 3, floor: 0, place: "cafe", path: [{}] })).toMatchObject({ thing: null, walking: true, awake: true });
    expect(sampleOf(1, { x: 2, y: 3, floor: 0, place: "bed:4", path: [] })).toMatchObject({ thing: null, awake: false });
    expect(sampleOf(1, { x: 2, y: 3, floor: 0, path: [] })).toMatchObject({ thing: null, awake: true });
  });
});

describe("a re-lay carries the stamps (dexter's stay left by README and test_fleet as server.py moved)", () => {
  it("a stamp stood at a station moves with that station's shift on its floor; walking, another floor, or another station, it stays", () => {
    const b = new WormBook<string>();
    b.record("dexter", at(0, 100, "server.py"), () => "stay");
    b.record("dexter", at(1, 300, "server.py", true), () => "walk");
    b.record("rigel", at(0, 100, "server.py", false, true, 1), () => "upstairs");
    b.record("vega", at(0, 500, "cli.py"), () => "cli");
    b.move(stationShift(0, { "server.py": 100, "cli.py": 500 }, { "server.py": 260, "cli.py": 500 }));
    expect(b.stamps("dexter", 1).map((s) => [s.pic, s.x])).toEqual([["stay", 260], ["walk", 300]]);
    expect(b.stamps("rigel", 1)[0].x).toBe(100);
    expect(b.stamps("vega", 1)[0].x).toBe(500);
  });

  it("a station a stamp stood at that the re-lay dropped or never had: the stamp stays", () => {
    const b = new WormBook<string>();
    b.record("dexter", at(0, 100, "gone.py"), () => "x");
    b.move(stationShift(0, { "gone.py": 100 }, {}));
    expect(b.stamps("dexter", 1)[0].x).toBe(100);
  });

  it("floors re-ordered: every stamp carried to its floor's new place, and a stay goes on adding to the carried stamp", () => {
    const b = new WormBook<string>();
    for (let t = 0; t <= 4; t++) b.record("dexter", at(t, 100, "server.py", false, true, 2), () => "stay");
    b.move((s) => ({ x: s.x + 7, y: s.y - 50, floor: 0 }));
    expect(b.stamps("dexter", 4).map((s) => [s.x, s.y, s.floor, s.stay])).toEqual([[107, -50, 0, 4]]);
    for (let t = 5; t <= 9; t++) b.record("dexter", at(t, 107, "server.py", false, true, 0), () => "again");
    expect(b.stamps("dexter", 9).map((s) => [s.pic, s.stay])).toEqual([["stay", 9]]);
  });

  it("asleep is not working: no stamp in a bed", () => {
    const b = new WormBook<number>();
    for (let t = 0; t < 20; t++) b.record("vega", at(t, 0, null, false, false), () => t);
    expect(b.stamps("vega", 20)).toEqual([]);
  });

  it("no fade: every stamp in the window is whole; one last there before WORM_WINDOW_S is gone", () => {
    const b = new WormBook<number>();
    b.record("vega", at(0, 0), () => 0);
    b.record("vega", at(10, 5 * WORM_GAP), () => 10);
    expect(b.stamps("vega", WORM_WINDOW_S).map((s) => s.pic)).toEqual([10]);
    expect(b.stamps("vega", 11).map((s) => s.pic)).toEqual([0, 10]);
  });

  it("a stay still going shows however long ago it began", () => {
    const b = new WormBook<number>();
    for (let t = 0; t <= WORM_WINDOW_S + 100; t += 10) b.record("vega", at(t, 0, "st"), () => t);
    expect(b.stamps("vega", WORM_WINDOW_S + 100).map((s) => s.pic)).toEqual([0]);
  });

  it("the newest drawn on top: each stamp's order over the one before, all over the lit stations", () => {
    expect(wormStampOrder(2)).toBeGreaterThan(wormStampOrder(1));
    expect(wormStampOrder(1)).toBeGreaterThan(WORM_ORDER.lit);
    expect(WORM_ORDER.lit).toBeGreaterThan(WORM_ORDER.veil);
  });
});

describe("its lit stations", () => {
  it("a station it stood still at for LIT_DWELL_S or more; walked past, or a moment's stop, stays under the veil", () => {
    const b = new WormBook<null>();
    let t = 0;
    for (; t <= LIT_DWELL_S + 1; t += 0.25) b.record("vega", at(t, 0, "README.md"), () => null);
    for (let i = 0; i < 4; i++, t += 0.25) b.record("vega", at(t, 50, "cli.py", true), () => null);
    for (let i = 0; i < 4; i++, t += 0.25) b.record("vega", at(t, 90, "fleet.py"), () => null);
    expect([...b.lit("vega", t)]).toEqual(["README.md"]);
  });

  it("each agent its own: another's stations are not lit in this one's worm", () => {
    const b = new WormBook<null>();
    for (let t = 0; t <= 5; t += 0.5) { b.record("vega", at(t, 0, "a"), () => null); b.record("rigel", at(t, 0, "b"), () => null); }
    expect([...b.lit("vega", 5)]).toEqual(["a"]);
    expect([...b.lit("rigel", 5)]).toEqual(["b"]);
  });

  it("an agent gone from the world: its worm goes with it", () => {
    const b = new WormBook<null>();
    b.record("vega", at(0, 0), () => null);
    b.forget("vega");
    expect(b.stamps("vega", 1)).toEqual([]);
  });
});

describe("one agent at a time", () => {
  it("the worms show a scene's pick, else the agent followed, only with the layer on", () => {
    expect(wormLane("0", null, "vega")).toBe("vega");
    expect(wormLane("0", "rigel", "vega")).toBe("rigel");
    expect(wormLane("7", "rigel", "vega")).toBeNull();
    expect(wormLane("0", null, null)).toBeNull();
  });

  it("a scene's picks (&worm=), on its clock: the newest due, none before the first; a bad time passed by", () => {
    const cues = wormCuesOf("?contract=x&worm=sirius@13,dexter@1,vega@,rigel@x");
    expect(cues).toEqual([{ lane: "dexter", at: 1 }, { lane: "sirius", at: 13 }]);
    expect(wormPickAt(cues, 0.5)).toBeNull();
    expect(wormPickAt(cues, 1)).toBe("dexter");
    expect(wormPickAt(cues, 20)).toBe("sirius");
    expect(wormCuesOf("?worm=vega")).toEqual([{ lane: "vega", at: 0 }]);
  });

  it("the fourth layer: key 0, one at a time with the others", () => {
    expect(BUILT).toEqual(["6", "7", "8", "9", "0"]);
    expect(nextOverlay("7", "0")).toBe("0");
    expect(nextOverlay("0", "0")).toBeNull();
  });

  it("colony.ts applies them: every frame kept, then the layer laid out; a stamp is the sprite's material copied, at its place and size", () => {
    // (between the layout and the path, only the layer's own pacing: a frame every refresh while a worm shows)
    expect(COLONY).toMatch(/recordWorms\(now\);\r?\n\s*placeWorms\(now\);\r?\n(?:\s*\/\/[^\n]*\r?\n|\s*if \(wormG\.visible\) pace\.always\(\);\r?\n)*\s*drawPath/);
    // (its place less a poked one's hop, the viewer's click and no part of its way: src/web/poke.ts)
    expect(COLONY).toMatch(/\(\) => \(\{ mat: o\.mat\.clone\(\), dx: o\.mesh\.position\.x - o\.x - \(o\.hop\?\.x \?\? 0\), dy: o\.mesh\.position\.y - o\.y - \(o\.hop\?\.y \?\? 0\), z: o\.mesh\.position\.z, sx: o\.mesh\.scale\.x, sy: o\.mesh\.scale\.y \}\)/);
    expect(COLONY).toMatch(/for \(const x of \[e\.m, e\.shade\]\) x\.position\.set\(s\.x \+ s\.pic\.dx, s\.y \+ s\.pic\.dy, s\.pic\.z\);/);
    // (both re-lays carry the stamps: the floors' carry, and each station's shift)
    expect(COLONY).toMatch(/o\.goal = keep\(o\.goal\); o\.pending = keep\(o\.pending\);\r?\n\s*\}\r?\n[^\n]*\r?\n\s*worms\.move\(\(s\) => keep\(s\)\);/);
    expect(COLONY).toMatch(/worms\.move\(stationShift\(rooms\[fk\]\.floor, slotXs\(was, STATIONS\), slotXs\(slots\[fk\], STATIONS\)\)\);/);
    // (the book readable for checks and the space-time mock: the stamps the layer draws, never another list)
    expect(COLONY).toMatch(/wormsDebug: \(lane\) => worms\.stamps\(lane, clock\.now\(\)\)\.map\(/);
    expect(COLONY).toMatch(/const lane = wormLane\(overlay, wormPicked, followLane\);/);
    expect(COLONY).toMatch(/const shotWorms = staged \? wormCuesOf\(location\.search\) : \[\];/);
    expect(COLONY).toMatch(/wormPicked = shotWorms\.length && sceneT0 !== null \? wormPickAt\(shotWorms, now - sceneT0\) : null;/);
    expect(COLONY).toMatch(/for \(const s of worms\.stamps\(lane, now\)\)/);
    expect(COLONY).toMatch(/const lit = worms\.lit\(lane, now\)/);
    // (a gone agent's stamps go with its body; an agent made again for a changed face is the same agent, and keeps them)
    expect(COLONY).toMatch(/if \(!seen\.has\(lane\)\) \{ dropWorker\(lane, o\); worms\.forget\(lane\); \}/);
    expect(COLONY.match(/worms\.forget\(/g)).toHaveLength(1);
    expect(COLONY).toMatch(/worms\.record\(o\.lane, sampleOf\(now, o\),/);
    expect(COLONY).toMatch(/const worms = new WormBook\(\(p\) => p\.mat\.dispose\(\)\);/);
    expect(COLONY).toMatch(/e\.shade\.material\.uniforms\.uStrength\.value = wormShade\(s\.stay\);/);
    // (a rebuild never frees a stamp's own material: only its shade's)
    expect(COLONY).toMatch(/function dropStamp\(e\) \{ wormG\.remove\(e\.m\); wormG\.remove\(e\.shade\); e\.shade\.material\.dispose\(\); \}/);
    // (each lit station raised over the veil by litMeshes, every box of a pile with it)
    expect(COLONY).toMatch(/for \(const k of lit\) for \(const m of litMeshes\(spots\[k\]\)\) \{/);
  });
});

// A PILE UNDER A WORM IS LIT WHOLE: a scratch pile is several boxes (./layout.ts thingBoxes), and the worm raises every one
// over its veil, not its first alone among dark ones
describe("a lit station's sprites (litMeshes)", () => {
  const still = { id: "still" }, loop = { id: "loop" }, boxes = [1, 2, 3, 4, 5, 6].map((n) => ({ id: `box${n}` }));
  it("a station: its still, and its loop where it has one", () => {
    expect(litMeshes({ art: still })).toEqual([still]);
    expect(litMeshes({ art: still, loop, boxes: [still] })).toEqual([still, loop]);
  });
  it("a scratch pile: every box of it", () => {
    expect(litMeshes({ art: boxes[0], boxes })).toEqual(boxes);
  });
  it("no station: nothing", () => expect(litMeshes(undefined)).toEqual([]));
});
