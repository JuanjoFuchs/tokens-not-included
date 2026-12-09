// THE CLOCK BELOW EACH STATION IN USE, AS THE PAGE HAS IT (JJ: a dark plate with no border; dots ahead of the
// number for background jobs only): what a plate reads, its colour by how long it has
// run, its dots, where it stands, and the world's clock carried onto the page's clock.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { labelLine } from "../src/web/layout";
import { CLOCK_DOT_R, CLOCK_DROP, CLOCK_RING, CLOCK_RING_PX, CLOCK_TEXT, DOT_FALLBACK, LABEL_TEXT, clockAt, clockColor, clockFace, clockHeightFor, clockInk, clockLayout, clockText, contrast, showClocks } from "../src/web/runclock";
import { parseWorld, worldModel, type World } from "../src/web/world";

describe("a station's clock plate", () => {
  it("reads m:ss under an hour and h:mm:ss past it, never below 0:00", () => {
    expect([0, 9.9, 72, 599, 3599, 3600, 4027, 36000, -3].map(clockText)).toEqual(["0:00", "0:09", "1:12", "9:59", "59:59", "1:00:00", "1:07:07", "10:00:00", "0:00"]);
  });
  // (JJ, overlay 6's colours for the live clocks: "keep this perfect and use these colours for the live
  // clocks"; the user's colours and edges as literals, not the module's constants, so a moved edge or colour goes red here)
  it("takes its run's band colour: green under 1 s, green-yellow to 10 s, yellow to a minute, orange to 10 minutes, red past", () => {
    expect([0, 0.99, 1, 9.99, 10, 59.9, 60, 599, 600, 4 * 3600].map(clockColor)).toEqual(
      ["#a6f5b4", "#a6f5b4", "#c2d230", "#c2d230", "#d99a00", "#d99a00", "#df5d18", "#df5d18", "#bb2621", "#bb2621"]);
  });
  it("counts from its start on the page's clock, a dot per background job in its lane's colour, in order", () => {
    expect(clockFace({ at: 100, jobs: [] }, 112, {})).toEqual({ text: "0:12", color: "#d99a00", dots: [] });
    expect(clockFace({ at: 100, jobs: ["vega", "nobody"] }, 294, { vega: "#123456" })).toEqual({ text: "3:14", color: "#df5d18", dots: ["#123456", DOT_FALLBACK] });
  });
  it("a held clock reads its held seconds whatever the page's clock says, its agent thinking between calls", () => {
    for (const now of [100, 160, 4000]) expect(clockFace({ at: 0, jobs: [], held: 12 }, now, {})).toEqual({ text: "0:12", color: "#d99a00", dots: [] });
  });
  // (JJ, choosing the coloured pill: "go with two. Love it."; the user's inks per band as literals: dark on the first
  // four, white on red, and every number past the 4.5:1 that a red number on a dark plate, 3.3:1, failed)
  it("is a pill in its band's colour, its number dark on the first four bands and white on red, each past 4.5:1", () => {
    const plates = ["#a6f5b4", "#c2d230", "#d99a00", "#df5d18", "#bb2621"];
    expect(plates.map(clockInk)).toEqual(["#05070b", "#05070b", "#05070b", "#05070b", "#ffffff"]);
    for (const p of plates) expect(contrast(p, clockInk(p)), p).toBeGreaterThanOrEqual(4.5);
    // (the measure itself, on known pairs: black on white 21, a colour on itself 1)
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 6);
    expect(contrast("#bb2621", "#bb2621")).toBe(1);
  });
  // (a job dot on the pill: an orange lane on the amber pill was colour distance 3; "readability, not a new look")
  it("rings each job dot in the dark ink: the ring reads on every band, and every lane's dot inside it as on the dark plate", () => {
    const bands = ["#a6f5b4", "#c2d230", "#d99a00", "#df5d18", "#bb2621"];
    expect(CLOCK_RING).toBe("#05070b");
    for (const b of bands) expect(contrast(CLOCK_RING, b), b).toBeGreaterThanOrEqual(3);
    // (every lane's colour, the roster's and the fallback: no worse against its ring than it was on the dark plate,
    // the darkest blue the floor at 2.9)
    const roster: Record<string, string> = JSON.parse(readFileSync(join(__dirname, "..", "web", "cast", "roster.json"), "utf8"));
    for (const [lane, c] of [...Object.entries(roster), ["fallback", DOT_FALLBACK]]) expect(contrast(c, CLOCK_RING), lane).toBeGreaterThanOrEqual(2.9);
  });
  it("the page draws each dot's ring first, CLOCK_RING_PX wider, then the dot in its lane's colour", () => {
    const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
    expect(src).toMatch(/g\.fillStyle = CLOCK_RING; g\.beginPath\(\); g\.arc\(L\.dotX\[i\], CLOCK_PX \/ 2, CLOCK_DOT_R \+ CLOCK_RING_PX, 0, 7\); g\.fill\(\);\r?\n\s*g\.fillStyle = d; g\.beginPath\(\); g\.arc\(L\.dotX\[i\], CLOCK_PX \/ 2, CLOCK_DOT_R, 0, 7\); g\.fill\(\);/);
    expect(CLOCK_RING_PX).toBe(2);
  });
  it("the page fills the plate with the band colour and writes the number in its ink", () => {
    const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
    expect(src).toContain("g.fillStyle = f.color; g.beginPath(); g.roundRect(L.x0, 2, L.w, CLOCK_PX - 4, 12); g.fill();");
    expect(src).toContain("g.fillStyle = clockInk(f.color); g.fillText(f.text, L.textX, CLOCK_PX / 2 + 2);");
    expect(src).not.toContain('g.fillStyle = "rgba(5,7,11,0.85)"; g.beginPath(); g.roundRect(L.x0, 2, L.w, CLOCK_PX - 4');
  });
  // (JJ: "Can we make it the same size as the station titles?" · "and the agent names")
  it("its number stands as tall as a station title's text", () => {
    expect(LABEL_TEXT).toBe(62 / 96);
    for (const line of [12, 34, 80]) expect(clockHeightFor(line, 50) * CLOCK_TEXT).toBeCloseTo(line * 62 / 96, 9);
  });
  // WITH NO STATION TITLE SHOWN, AN AGENT'S TAG'S SIZE, BY THE TAGS' OWN RULE (JJ: "the live timers ... Whenever I zoom
  // out, they grow too too big. I think they should follow the same logic as the sizing for the agent labels and station
  // labels."). Zoomed out past where a title can be read there is no title's line to take, and the plate then kept its
  // number a fixed height ON SCREEN whatever the zoom: twice as far out, twice as big in the building, with no end to it,
  // over the stations and the agents. A tag grows to stay readable only up to its cap (layout's labelLine); so does the plate
  it("with no title shown, its number is an agent's tag's text: grown to stay readable, and no further than a tag grows", () => {
    const tag = (k: number) => labelLine({ kind: "worker", base: 30, minPx: 15, k, grow: 2.4 });
    for (const k of [1, 0.4, 0.2, 0.1, 0.05]) expect(clockHeightFor(0, tag(k)) * CLOCK_TEXT, `k ${k}`).toBeCloseTo(tag(k) * LABEL_TEXT, 9);
    // (close up, the tag's own size; further out it grows with the tag; past the tag's cap it grows no more, so on
    // screen it shrinks with the building as the tags do)
    expect(clockHeightFor(0, tag(1))).toBeCloseTo(30 * LABEL_TEXT / CLOCK_TEXT, 9);
    expect(clockHeightFor(0, tag(0.3))).toBeGreaterThan(clockHeightFor(0, tag(1)));
    expect(clockHeightFor(0, tag(0.05))).toBe(clockHeightFor(0, tag(0.1)));
    expect(clockHeightFor(0, tag(0.05)) * 0.05).toBeLessThan(clockHeightFor(0, tag(0.1)) * 0.1);
  });
  it("the page sizes each plate from the line the station titles share this frame, else from a tag's line at this zoom", () => {
    const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
    expect(src).toMatch(/const line = bestStationLine\(view\.k, MIN_PX, bands, lost\);\r?\n\s*stationLineNow = line;/);
    expect(src).toContain("h = clockHeightFor(stationLineNow, labelLine({ kind: \"worker\", base: TAG_BASE, minPx: minPx(), k: view ? view.k : 1, grow: TAG_GROW }));");
    // (the very size a tag is made and placed at: one base, one cap, for the tags and for this)
    expect(src).toContain(": addLabel(w.lane, w.color, TAG_BASE, true, true); tag.lane = w.lane;");
    expect(src).toContain("const line = labelLine({ kind, base: l.base, minPx: MIN_PX, k: view.k, grow: l.worker ? TAG_GROW : LABEL_GROW });");
    // (the titles are laid out before the clocks each frame, so the clocks read this frame's line)
    expect(src).toMatch(/placeLabels\(\);\r?\n\s*placeTotals\(\);\r?\n\s*placeClocks\(now\);/);
  });
  // (JJ: hide the clocks in the git time-lapse scene)
  it("shows live and at a scene's own pace, never in a time-lapse", () => {
    expect(showClocks(1)).toBe(true);
    for (const lapse of [600, 2, 1.5]) expect(showClocks(lapse), String(lapse)).toBe(false);
  });
  it("the page decides once from its own lapse, hides the clock layer, and draws no plate in a time-lapse", () => {
    const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
    expect(src).toContain('const clocksShown = showClocks(lapseAt(typeof location !== "undefined" ? location.search : "", staged));');
    expect(src).toMatch(/clockG\.visible = clocksShown;\r?\n  function placeClocks\(now\) \{\r?\n    if \(!clocksShown\) return;/);
  });
  // (JJ: "I would like the dots to be ahead of the number")
  it("lays its dots ahead of the number, each wholly left of where the number starts, the plate centred in its canvas", () => {
    for (const dots of [0, 1, 3]) {
      const L = clockLayout(120, dots, 640);
      expect(L.dotX).toHaveLength(dots);
      for (const x of L.dotX) expect(x + CLOCK_DOT_R).toBeLessThanOrEqual(L.textX);
      expect(L.x0 + L.w / 2).toBe(320);
      expect(L.textX + 120).toBeLessThan(L.x0 + L.w);
    }
  });
  it("stands under its station, on the floor band below the walking line, and hangs from that line once taller than the band", () => {
    expect(clockAt(420, -1000)).toEqual({ x: 420, y: -1000 - CLOCK_DROP });
    expect(CLOCK_DROP).toBeGreaterThan(0);
    expect(clockAt(420, -1000, 100)).toEqual({ x: 420, y: -1050 });
  });
});

describe("the world's clock on the page", () => {
  const station = (clock?: unknown) => ({ key: "f|m|npm", art: "machine:npm", label: "npm", lit: true, touching: null, shares: {}, ...(clock === undefined ? {} : { clock }) });
  const world = (clock?: unknown): World => ({ t: 1000, beds: 0, agents: [], floors: [{ key: "f", label: "f", stations: [station(clock) as World["floors"][0]["stations"][0]] }] });
  it("moves its start onto the page's clock and keeps its job lanes", () => {
    const m = worldModel(parseWorld(world({ since: 940, jobs: ["vega"] })), 50);
    expect(m.floors[0].things[0].clock).toEqual({ at: -10, jobs: ["vega"] });
  });
  it("has none for a station with a null or absent clock", () => {
    expect(worldModel(parseWorld(world(null)), 50).floors[0].things[0].clock).toBeUndefined();
    expect(worldModel(parseWorld(world()), 50).floors[0].things[0].clock).toBeUndefined();
  });
  it("keeps a held clock's seconds, so the plate stands still", () => {
    const m = worldModel(parseWorld(world({ since: 988, held: 12, jobs: [] })), 50);
    expect(m.floors[0].things[0].clock).toEqual({ at: 38, jobs: [], held: 12 });
  });
  it("refuses a malformed clock", () => {
    for (const bad of [{ since: "x", jobs: [] }, { since: 1 }, { since: 1, jobs: [3] }, { since: 1, jobs: [], held: "12" }]) expect(() => parseWorld(world(bad))).toThrow(/malformed/);
  });
});

// (the page draws a plate from these helpers alone, every frame: a plate nothing places, or one placed from the page's own
// sums, goes red here)
describe("colony.ts draws the clocks", () => {
  const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
  it("every frame, at the page's clock", () => {
    expect(src).toMatch(/\n {4}placeClocks\(now\);\r?\n/);
  });
  it("each plate's face from clockFace and its place from clockAt, under its station on its floor", () => {
    expect(src).toMatch(/const f = clockFace\(t\.clock, now, model\.colors \|\| \{\}\)/);
    expect(src).toMatch(/const a = clockAt\(spots\[t\.key\]\.x, floorY\(room\.floor\), h\);\r?\n\s+p\.mesh\.position\.set\(a\.x, a\.y, CLOCK_Z\);/);
  });
  it("each plate's dots and number where clockLayout puts them", () => {
    expect(src).toContain("const L = clockLayout(g.measureText(f.text).width, f.dots.length, CLOCK_W);");
    expect(src).toContain("g.arc(L.dotX[i], CLOCK_PX / 2, CLOCK_DOT_R, 0, 7)");
    expect(src).toContain("g.fillText(f.text, L.textX, CLOCK_PX / 2 + 2);");
  });
  it("each plate as tall as clockHeightFor says (the station titles' size, else an agent's tag's), its width in its canvas's proportion", () => {
    expect(src).toMatch(/const seen = new Set\(\), h = clockHeightFor\(stationLineNow, labelLine\(\{ kind: "worker", base: TAG_BASE,/);
    expect(src).toMatch(/p\.mesh\.scale\.set\(h \* CLOCK_W \/ CLOCK_PX, h, 1\);/);
  });
});
