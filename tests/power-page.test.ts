// OVERLAY 8 AS THE PAGE DRAWS IT (src/web/power.ts; JJ's rulings on the mock, v13): the
// overlay toggle, the colour scale, each floor's one cable and its stations' terminations, and the socket card. Every
// decision the page makes about the picture is here; colony.ts only applies them (the wiring checks at the end).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cableRuns, dropRuns, floorCable, nextOverlay, onOverlayKey, overlayView, perHour, powerColor, POWER_GREEN, POWER_RED, POWER_YELLOW, socketCard, unpricedLine, type PagePower } from "../src/web/power";
import { parseWorld, worldModel } from "../src/web/world";

const S = { amber: 2, red: 6 };
const POWER = { window_s: 900, stations: {
  "a|o|x.ts": { usd: 0.25, calls: 5, by: { vega: 0.2, rigel: 0.05 } },     // $1/h
  "a|o|y.ts": { usd: 1.5, calls: 3, by: { vega: 1.5 } },                   // $6/h
  "a|o|z.ts": { usd: 0, calls: 0, by: {} },
} };

// SPEND WITH NO PRICE IS SAID, NEVER LEFT OUT IN SILENCE: a model missing from the price list leaves its spend out of the
// overlay, and the page must say the figures are short
describe("the line for spend that has no price", () => {
  const with_ = (unpriced: Record<string, number>) => ({ ...POWER, unpriced });
  it("names the model and its new tokens, and says the figures leave them out", () => {
    expect(unpricedLine(with_({ "claude-new-9": 142_300 }))).toBe("Not in these figures: 142k tokens of claude-new-9, which has no price yet");
  });
  it("the most tokens first, two models named and the rest counted", () => {
    expect(unpricedLine(with_({ a: 900, b: 2_500_000, c: 40_000, d: 10 }))).toBe("Not in these figures: 2.5M tokens of b, c and 2 more, which have no price yet");
    expect(unpricedLine(with_({ a: 900, b: 2_000 }))).toBe("Not in these figures: 2.9k tokens of b and a, which have no price yet");
  });
  it("nothing when every model has its price, or the server is older and doesn't say", () => {
    expect(unpricedLine(with_({}))).toBeNull();
    expect(unpricedLine(with_({ a: 0 }))).toBeNull();
    expect(unpricedLine(POWER as PagePower)).toBeNull();
    expect(unpricedLine(undefined)).toBeNull();
  });
  it("the page shows it with overlay 8 only, on every draw of the overlay", () => {
    const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
    expect(src).toMatch(/const short = on \? unpricedLine\(model\.power\) : null;\s*note\.textContent = short \?\? "";\s*note\.style\.display = short \? "" : "none";/);
  });
});

describe("overlay 8 on the page", () => {
  it("one overlay at a time: its key shows it, again hides it; a key not built changes nothing", () => {
    expect(nextOverlay(null, "8")).toBe("8");
    expect(nextOverlay("8", "8")).toBeNull();
    expect(nextOverlay(null, "7")).toBe("7");     // (7, token heat, built since: tests/heat-page.test.ts)
    expect(nextOverlay("8", "9")).toBe("9");     // (9, the git chart, built since: it swaps)
    expect(nextOverlay("8", "x")).toBe("8");
  });

  // (the key and the view were decided in the page, unguarded)
  it("a key press: 8 shows, 8 again hides; a held modifier, typing in a field, or another key changes nothing", () => {
    expect(onOverlayKey({ key: "8" }, null)).toBe("8");
    expect(onOverlayKey({ key: "8" }, "8")).toBeNull();
    expect(onOverlayKey({ key: "8", ctrlKey: true }, null)).toBeUndefined();
    expect(onOverlayKey({ key: "8", metaKey: true }, null)).toBeUndefined();
    expect(onOverlayKey({ key: "8", altKey: true }, null)).toBeUndefined();
    expect(onOverlayKey({ key: "8", target: { tagName: "INPUT" } }, null)).toBeUndefined();
    expect(onOverlayKey({ key: "8", target: { tagName: "textarea" } }, null)).toBeUndefined();
    expect(onOverlayKey({ key: "a" }, "8")).toBeUndefined();
    expect(onOverlayKey({ key: "8", repeat: true }, "8")).toBeUndefined();   // (a held 8 doesn't flicker the layer)
    expect(onOverlayKey({ key: "7" }, null)).toBe("7");      // (7 built since, overlay-heat slice 3)
  });

  it("the layer and its card draw only with 8 on and power to draw", () => {
    expect(overlayView("8", POWER)).toEqual({ power: true, card: true, git: false, runs: false });
    expect(overlayView(null, POWER)).toEqual({ power: false, card: false, git: false, runs: false });
    expect(overlayView("9", POWER)).toEqual({ power: false, card: false, git: false, runs: false });
    expect(overlayView("9", POWER, { floors: {} })).toEqual({ power: false, card: false, git: true, runs: false });
    expect(overlayView("8", undefined)).toEqual({ power: false, card: false, git: false, runs: false });
    expect(overlayView("8", POWER, { floors: {} }).git).toBe(false);     // (G10: the chart never on with 8)
  });

  // (JJ: "should go green, yellow, red." · "Like no hills in between.": three flat steps)
  it("colours on one scale, three flat steps: green under the first step, yellow from it, red from the second", () => {
    expect([0, 1, 1.99].map((p) => powerColor(p, S))).toEqual([POWER_GREEN, POWER_GREEN, POWER_GREEN]);
    expect([2, 4, 5.99].map((p) => powerColor(p, S))).toEqual([POWER_YELLOW, POWER_YELLOW, POWER_YELLOW]);
    expect([6, 60].map((p) => powerColor(p, S))).toEqual([POWER_RED, POWER_RED]);
    expect(new Set([POWER_GREEN, POWER_YELLOW, POWER_RED]).size).toBe(3);
    expect(perHour(0.25, 900)).toBeCloseTo(1);
  });

  it("no hue between the three anywhere: every run of a cable and of a termination is one of them", () => {
    const steps = [POWER_GREEN, POWER_YELLOW, POWER_RED];
    const many = { window_s: 900, stations: { "a|o|p.ts": { usd: 1, calls: 1, by: {} }, "a|o|q.ts": { usd: 0.5, calls: 1, by: {} }, "a|o|r.ts": { usd: 0.1, calls: 1, by: {} } } };
    const c = floorCable([{ key: "a|o|p.ts", x: 300 }, { key: "a|o|q.ts", x: 500 }, { key: "a|o|r.ts", x: 700 }], many, 100, S, false)!;
    // (stretches carry $6.40, $2.40 and $0.40 an hour, red, yellow and green, so every junction crosses a step; the
    // stations draw $4.00, $2.00 and $0.40)
    expect(c.stops.map((s) => s.color).filter((v, i, a) => a.indexOf(v) === i)).toEqual([POWER_RED, POWER_YELLOW, POWER_GREEN]);
    expect(c.drops.map((d) => d.color)).toEqual([POWER_YELLOW, POWER_YELLOW, POWER_GREEN]);
    for (const r of cableRuns(c)) expect(steps).toContain(r.color);
    for (const d of c.drops) for (const col of dropRuns(d, 4)) expect(steps).toContain(col);
  });

  it("a floor's cable carries everything drawn past each stretch, its colour held to the station it feeds", () => {
    // (with idle stations left out, the switch off: the cable's arithmetic alone; idle sockets are power-size's)
    const c = floorCable([{ key: "a|o|y.ts", x: 500 }, { key: "a|o|x.ts", x: 300 }, { key: "a|o|z.ts", x: 700 }], POWER, 100, S, false)!;
    expect([c.feedX, c.endX, c.perH]).toEqual([100, 500, 7]);
    // (the station that drew nothing has no termination; the cable ends at the last that drew)
    expect(c.drops.map((d) => [d.key, d.x, d.label])).toEqual([["a|o|x.ts", 300, "$1.00/h"], ["a|o|y.ts", 500, "$6.00/h"]]);
    // feed to x.ts carries $7 (red) up to x.ts; past it, $6 (red), so no cooler than y.ts
    expect(c.stops.filter((s) => s.x <= 300).every((s) => s.color === powerColor(7, S))).toBe(true);
    expect(c.stops.find((s) => s.x === 500)!.color).toBe(powerColor(6, S));
    // (each stretch its colour whole: the one past x.ts starts at the junction, no fade)
    expect(c.stops).toEqual([{ x: 100, color: powerColor(7, S) }, { x: 300, color: powerColor(7, S) }, { x: 300, color: powerColor(6, S) }, { x: 500, color: powerColor(6, S) }]);
    expect(c.drops[0]).toMatchObject({ color: powerColor(1, S) });
    expect(floorCable([{ key: "a|o|z.ts", x: 700 }], POWER, 100, S, false)).toBeNull();
  });

  it("the cable as solid runs, one a stretch in its colour, end to end; a termination its station's own colour", () => {
    const c = floorCable([{ key: "a|o|x.ts", x: 300 }, { key: "a|o|y.ts", x: 500 }], POWER, 100, { amber: 2, red: 6.5 }, false)!;
    // ($7 an hour to x.ts, red; $6 past it, yellow on this scale: the switch at the junction)
    expect(cableRuns(c)).toEqual([{ x0: 100, x1: 300, color: POWER_RED }, { x0: 300, x1: 500, color: POWER_YELLOW }]);
    const d = c.drops[0];
    expect(dropRuns(d, 4)).toEqual(Array(4).fill(d.color));
  });

  // THE PAGE ONLY APPLIES THEM (the page's own wiring went unguarded twice): colony.ts takes each floor's cable,
  // its runs and terminations, the toggle and the card from these helpers, and redraws the layer with every build
  it("colony.ts draws the layer from these helpers alone, and redraws it with every build", () => {
    const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
    expect(src).toMatch(/const cable = floorCable\([^;]*model\.power, feed, POWER_SCALE, UNSPENT_SOCKETS\)/);
    // (each station's power at its socket, at the station's centre: socketX, JJ; power-size tests it)
    expect(src).toMatch(/const cable = floorCable\(fl\.things\.filter\(\(t\) => spots\[t\.key\]\)\.map\(\(t\) => \(\{ key: t\.key, x: socketX\(spots\[t\.key\]\.x\) \}\)\), model\.power, feed, POWER_SCALE, UNSPENT_SOCKETS\);/);
    // (the cable's runs, the drops and the plates are powerPieces' now, one mesh a piece, since a review round; their places are
    // tested in power-size, which runs cableRuns and dropRuns through it)
    expect(src).toMatch(/floors\.push\(\{ floor: fl\.key, pieces: powerPieces\(fl\.key, fy, cable, lay, z\) \}\)/);
    // (each plate floorPlates gives, a station's or its floor's total: JJ, option b; power-size tests them)
    expect(src).toMatch(/powerLabel\(p\.plate\.key, p\.plate\.label, p\.plate\.color\)/);
    expect(src).toMatch(/function setOverlay\(key\) \{ showOverlay\(nextOverlay\(overlay, key\)\); \}/);
    expect(src).toMatch(/function showOverlay\(next\) \{\r?\n    overlay = next;[\s\S]{0,400}?\r?\n    drawPower\(\);\r?\n    drawGit\(\);\r?\n    drawHeat\(\);\r?\n    drawRuns\(\);\r?\n    drawDim\(\);\r?\n  \}/);
    // (the one key listener: a held heat card's Escape first, tests/spike-page.test.ts, then the overlays' keys)
    expect(src).toMatch(/const onKey = \(e\) => \{ if \(hold\.key\(e\.key\)\) letGo\(\); const next = onOverlayKey\(e, overlay\); if \(next !== undefined\) showOverlay\(next\); \};/);
    expect(src).toMatch(/\n  window\.addEventListener\("keydown", onKey\);/);
    // (C6: turning 8 off hides its card; C9: a disposed colony takes its key listener with it)
    expect(src).toMatch(/overlay = next;[\s\S]{0,300}?if \(!overlayView\(overlay, model\.power\)\.card\) card\.style\.display = "none";/);
    expect(src).toMatch(/dispose\(\) \{[^\n]*window\.removeEventListener\("keydown", onKey\);/);
    expect(src).toMatch(/const on = overlayView\(overlay, model\.power\)\.power;\r?\n    powerG\.visible = on;/);
    expect(src).toMatch(/if \(!overlayView\(overlay, model\.power\)\.card \|\| !key/);
    // (the card laid out by paintCard, shared with overlay 7's heat card, and its series by its URL: JJ)
    expect(src).toMatch(/const paint = \(series\) => paintCard\(socketCard\(/);
    // (in a contract scene, that scene's own last hour: ./power.ts cardUrl, JJ)
    expect(src).toMatch(/const powerUrl = \(key\) => cardUrl\(`\.\/power\?station=\$\{encodeURIComponent\(key\)\}`, location\.search, worldT\(\)\);/);
    expect(src).toMatch(/showCard\(hoverThing, e\.clientX, e\.clientY\)/);
    expect(src).toMatch(/\r?\n    drawPower\(\);\r?\n    drawGit\(\);\r?\n    drawHeat\(\);\r?\n    drawRuns\(\);\r?\n    drawDim\(\);\r?\n  \}\r?\n\r?\n  \/\/ OVERLAY 6/);
  });

  it("the world's power reaches the model; a malformed one is refused where it enters", () => {
    const base = { t: 1, floors: [], agents: [], beds: 0 };
    expect(worldModel(parseWorld({ ...base, power: POWER })).power).toEqual(POWER);
    expect(worldModel(parseWorld(base)).power).toBeUndefined();
    expect(() => parseWorld({ ...base, power: { window_s: 900, stations: { k: { usd: "1" } } } })).toThrow("power at");
  });

  it("the socket card: its rate, calls and cost a call, who drew most first, its last hour as heights", () => {
    const series = { station: "a|o|x.ts", step_s: 300, usd: [0, 0.1, 0.2, 0], calls: 9, usd_total: 0.3, per_call: 0.033 };
    const card = socketCard("x.ts", POWER, "a|o|x.ts", series, { vega: "#f00" }, S);
    expect([card.title, card.rate, card.calls]).toEqual(["x.ts", "$1.00/h", "5 calls in 15 min · 5.0¢ a call"]);
    expect(card.who).toEqual([{ lane: "vega", color: "#f00", usd: "$0.20" }, { lane: "rigel", color: "#888", usd: "$0.05" }]);
    expect(card.spark).toEqual([0, 0.5, 1, 0]);
    expect(socketCard("z", POWER, "a|o|z.ts", null, {}, S).calls).toBe("0 calls in 15 min · no calls");
  });
});
