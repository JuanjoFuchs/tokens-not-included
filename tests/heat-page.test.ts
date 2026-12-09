// OVERLAY 7 ON THE PAGE, ITS DECISIONS (src/web/heat.ts). Built from the mock as is (JJ); REVISED by
// JJ, in these words: "The overlay must always render on top of everything" · "Right now the
// overlay or heatmap is not rendering on top of the agents. It is like behind them. I do not like that. Also the stations, the
// heat map is a very small dot ... the size should be proportional to the size of the station or the agent" · "if it
// can trace the shape of the station or the agent instead of just being a circle, that would be great" · "what
// determines intensity is the colour. how bright or how red is it?" · "the name of the agent is already
// shown on top on its live bar ... we should show the token consumption and maybe a spark line as well. Similar to what we do
// with the spend power on eight". So: each hot sprite's own silhouette, at its size, tinted on a dim-to-bright-red ramp,
// drawn over every station and agent, under the names; the hover card no name, tokens a minute and the last hour.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { OVERLAY_DIM, OVERLAY_DIM_ORDER } from "../src/web/dim";
import { fillOrder, HEAT_LABEL_ORDER, HEAT_MIN_PER_MIN, HEAT_ORDER, HEAT_RAMP, HEAT_TOP_PER_MIN, HEAT_CORE_AT, HEAT_KNEE, HEAT_LEAST, HEAT_STRENGTH_POW, heatCard, heatColor, heatHit, heatLevel, heatRate, heatStrength, heatTints, heatView, labelOrder, perMin, spriteUv, tintMeshes, tintPartKey, TintParts } from "../src/web/heat";
import { COLONY_ORDER } from "../src/web/orders";
import { BUILT, nextOverlay, onOverlayKey, overlayView, sparkOf } from "../src/web/power";
import { parseWorld, worldModel } from "../src/web/world";

const COLONY = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");

describe("how hot", () => {
  it("tokens a minute over the window", () => expect(perMin(45_000, 900)).toBe(3000));
  // (a log scale from the floor to the top, each tenfold the same step, eased past a
  // knee rather than clamped; a spread fixture read 100 to 80,000 a minute as one pink-red on the old linear scale)
  it("a level from 0 to 1: the log of tokens a minute from the floor (40) to the top, none at none", () => {
    expect(heatLevel(0, 100_000)).toBe(0);
    expect(heatLevel(40 * 10, 40 * 1e4)).toBeCloseTo(0.25, 9);        // (one tenfold of four: a quarter)
    expect(heatLevel(40 * 1e3, 40 * 1e4)).toBeCloseTo(0.75, 9);
    // (each tenfold the same step; from 400, since at the floor itself an agent takes the least level, not none)
    expect(heatLevel(40_000, 4_000_000) - heatLevel(4000, 4_000_000)).toBeCloseTo(heatLevel(4000, 4_000_000) - heatLevel(400, 4_000_000), 9);
  });
  it("an agent under the floor: the least level, never none; at the top and past it, eased toward 1, still rising", () => {
    expect(heatLevel(10, 100_000)).toBe(HEAT_LEAST);
    const at = heatLevel(100_000, 100_000), past = heatLevel(300_000, 100_000);
    expect(at).toBeGreaterThan(HEAT_KNEE);
    expect(at).toBeLessThan(1);
    expect(past).toBeGreaterThan(at);
    expect(past).toBeLessThan(1);
    // (no corner at the knee: just under and just over it, the same step)
    const k = 40 * Math.pow(100_000 / 40, HEAT_KNEE);
    expect(heatLevel(k * 1.001, 100_000) - heatLevel(k, 100_000)).toBeCloseTo(heatLevel(k, 100_000) - heatLevel(k / 1.001, 100_000), 5);
  });
  it("how strongly a tint shows rises with its level: none at none, all at the top", () => {
    expect(heatStrength(0)).toBe(0);
    expect(heatStrength(1)).toBe(1);
    expect(heatStrength(0.5)).toBeCloseTo(Math.pow(0.5, HEAT_STRENGTH_POW), 9);
    expect(heatStrength(0.2)).toBeLessThan(0.2);
  });
});

// THE SPREAD, WHAT THE USER SEES (the rule: "10x apart reads visibly different, and 100/min near the bare sprite"): what a tint
// adds to the frame's red is its colour's red times its strength (the shader: its colour, its sprite's alpha times its
// strength, added)
describe("the spread: each tenfold reads apart, a cool machine near its bare sprite", () => {
  const red = (c: string) => parseInt(c.slice(1, 3), 16);
  const added = (perMinute: number, top: number) => { const l = heatLevel(perMinute, top); return l > 0 ? red(heatColor(l)!) * heatStrength(l) : 0; };
  for (const top of [100_000, HEAT_TOP_PER_MIN]) it(`at a top of ${top} a minute`, () => {
    const a = [100, 1000, 10_000, 100_000].map((pm) => added(pm, top));
    for (let i = 1; i < a.length; i++) expect(a[i] - a[i - 1], `${10 ** (i + 1)} against ${10 ** (i + 2)}`).toBeGreaterThanOrEqual(30);
    expect(a[0], "100 a minute, near its bare sprite").toBeLessThanOrEqual(8);
  });
});

// "what determines intensity is the colour. how bright or how red is it?": the colour is the heat, never size
describe("heat as colour alone", () => {
  it("the ramp: a dim red at the first heat, a bright red at HEAT_CORE_AT, the mock's pale-yellow core at the top", () => {
    // (as values, not against the constant itself: two colours swapped went green, a review round)
    expect(HEAT_RAMP).toEqual({ dim: "#4a0d1c", bright: "#ff2a3c", core: "#ffe08a" });
    expect(HEAT_CORE_AT).toBe(0.85);
    expect(heatColor(1e-9)).toBe("#4a0d1c");
    expect(heatColor(HEAT_CORE_AT)).toBe("#ff2a3c");
    expect(heatColor(1)).toBe("#ffe08a");
    expect(heatColor(5)).toBe("#ffe08a");          // (past the top, the top)
  });
  it("hotter is brighter, step by step: redder up to the bright red, never less red past it, then toward white-hot", () => {
    const ch = (c: string, i: number) => parseInt(c.slice(1 + 2 * i, 3 + 2 * i), 16);
    const cs = [0.01, 0.1, 0.25, 0.5, 0.85, 0.9, 0.95, 1].map((l) => heatColor(l)!);
    const reds = cs.map((c) => ch(c, 0)), light = cs.map((c) => ch(c, 0) + ch(c, 1) + ch(c, 2));
    expect(reds).toEqual([...reds].sort((a, b) => a - b));
    expect(light).toEqual([...light].sort((a, b) => a - b));
    expect(new Set(light).size).toBe(cs.length);
    expect(heatColor(0.25)).toBe("#7f1625");        // (0.25 of 0.85 of the way to the bright red)
  });
  // (the rule: "Test that 50k vs 106k differ clearly (in green and blue too, not only red)"; on red alone 67.4k and 106k
  // differed by 3, in an ov7-scale frame)
  it("the hot end reads apart: 50,000 a minute against 106,000, in green and in blue", () => {
    const ch = (c: string, i: number) => parseInt(c.slice(1 + 2 * i, 3 + 2 * i), 16);
    for (const top of [40_000, HEAT_TOP_PER_MIN]) {
      const a = heatColor(heatLevel(50_000, top))!, b = heatColor(heatLevel(106_000, top))!;
      expect(ch(b, 1) - ch(a, 1), `green at a top of ${top}`).toBeGreaterThanOrEqual(30);
      expect(ch(b, 2) - ch(a, 2), `blue at a top of ${top}`).toBeGreaterThanOrEqual(10);
    }
  });
  it("nothing at no heat", () => expect(heatColor(0)).toBeNull());
  it("a station under 40 tokens a minute isn't tinted; an agent at any heat is", () => {
    expect(HEAT_MIN_PER_MIN).toBe(40);
  });
});

// THE SCALE'S TOP IS CONFIG DATA (slice 4): a plain round number a fork sets for itself; the page reads it, never a
// number of its own
describe("the scale", () => {
  it("its top is heat-scale.json's", () => {
    const s = JSON.parse(readFileSync(join(__dirname, "..", "src", "web", "heat-scale.json"), "utf8"));
    expect(HEAT_TOP_PER_MIN).toBe(s.top_per_min);
    expect(s.top_per_min).toBeGreaterThan(HEAT_MIN_PER_MIN);
    expect(heatTints({ window_s: 900, stations: {}, agents: { v: s.top_per_min * 15 }, elsewhere: 0, unseen: 0 })[0].color).toBe(heatColor(heatLevel(s.top_per_min, s.top_per_min)));
  });
  // (a measured number and how it was measured, a sample count or the week of logs it came from, describe the owner's own
  // use, so the shipped files carry only round numbers and what they mean; the scale script prints its basis instead)
  it("both scale files carry only their round numbers and what they mean, never how they were measured", () => {
    const keys = { "heat-scale.json": ["_", "top_per_min"], "power-scale.json": ["_", "amber_per_h", "red_per_h"] };
    for (const [f, want] of Object.entries(keys)) {
      const s = JSON.parse(readFileSync(join(__dirname, "..", "src", "web", f), "utf8"));
      expect(Object.keys(s), f).toEqual(want);
      expect(s._, f).not.toMatch(/\b(?:logs|session logs?|week|days?|samples?|percentiles?|measured|last)\b/i);
      for (const k of want.slice(1)) expect(Number(s[k].toPrecision(2)), `${f} ${k}: two significant figures at most`).toBe(s[k]);
    }
  });
  // (the owner's ruling on the scale files: "As long as those are just numbers and not specifics about the work, yeah, I am
  // fine leaving those": their numbers stay, a date of the week they came from doesn't)
  it("both scale files carry numbers and their method, never a date or a time", () => {
    for (const f of ["heat-scale.json", "power-scale.json"]) {
      const text = readFileSync(join(__dirname, "..", "src", "web", f), "utf8");
      expect(text, f).not.toMatch(/\b20\d\d-\d\d-\d\d|\bT?\d\d:\d\d(:\d\d)?|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d|\b\d\d? (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i);
    }
  });
});

// "the name of the agent is already shown on top on its live bar ... show the token consumption and maybe a spark line"
describe("the hover card", () => {
  it("no name: its tokens a minute, whole under a thousand, from a thousand one decimal of k", () => {
    expect([0, 38, 999, 1000, 3300].map(heatRate)).toEqual(["0 tokens/min", "38 tokens/min", "999 tokens/min", "1.0k tokens/min", "3.3k tokens/min"]);
    expect(heatRate(999.6)).toBe("1.0k tokens/min");     // (rounds to a thousand: said as one)
  });
  it("its last hour as a sparkline, in its own heat's colour, by the socket card's own sparkOf", () => {
    const series = { step_s: 300, tokens: [0, 500, 1000, 250], tokens_total: 1750 };
    const c = heatCard(3000, series, 6000);
    expect(c.title).toBeNull();
    expect(c.rate).toBe("3.0k tokens/min");
    expect(c.spark).toEqual(sparkOf(series.tokens));
    expect(c.spark).toEqual([0, 0.5, 1, 0.25]);
    expect(c.sparkColor).toBe(heatColor(heatLevel(3000, 6000)));
    expect(heatCard(3000, null, 6000).spark).toEqual([]);   // (before the series comes, the rate alone)
  });
  // (a tinted sprite is hit by the box it traces: the shape, not a circle round it)
  const targets = [
    { id: "st", kind: "station" as const, x0: 60, x1: 140, y0: 0, y1: 120 },
    { id: "ag", kind: "agent" as const, x0: 90, x1: 130, y0: 0, y1: 150 },
    { id: "far", kind: "station" as const, x0: 360, x1: 440, y0: 0, y1: 120 },
  ];
  it("an agent standing at a station wins the pointer, as in the mock", () => expect(heatHit({ x: 105, y: 50 }, targets)?.id).toBe("ag"));
  it("a station alone is hit within its sprite's box", () => expect(heatHit({ x: 420, y: 10 }, targets)?.id).toBe("far"));
  it("nothing outside every box", () => expect(heatHit({ x: 250, y: 0 }, targets)).toBeNull());
  it("a box's edges hit, a hair outside misses", () => {
    const one = [{ id: "solo", kind: "station" as const, x0: 0, x1: 80, y0: 0, y1: 120 }];
    expect(heatHit({ x: 80, y: 120 }, one)?.id).toBe("solo");
    expect(heatHit({ x: 80.5, y: 60 }, one)).toBeNull();
    expect(heatHit({ x: 40, y: -0.5 }, one)).toBeNull();
  });
  // (the whole quad was hit, so a pointer just beside an agent, on its sprite's empty corner, hit it)
  it("within the box, only where the sprite is drawn: its own alpha, asked at the point's place in the sprite", () => {
    const asked: [string, number, number][] = [];
    // (an agent drawn only in its middle third across, standing in front of a station drawn whole)
    const drawn = (t: { id: string }, uv: { u: number; v: number }) => { asked.push([t.id, uv.u, uv.v]); return t.id === "st" || (uv.u > 1 / 3 && uv.u < 2 / 3); };
    expect(heatHit({ x: 110, y: 75 }, targets, drawn)?.id).toBe("ag");     // (u 0.5: on the agent)
    expect(heatHit({ x: 92, y: 75 }, targets, drawn)?.id).toBe("st");      // (u 0.05: beside the agent, on the station)
    expect(heatHit({ x: 250, y: 0 }, targets, drawn)).toBeNull();
    expect(asked[0]).toEqual(["ag", 0.5, 0.5]);
    expect(spriteUv({ x: 90, y: 0 }, targets[1])).toEqual({ u: 0, v: 0 });
    expect(spriteUv({ x: 130, y: 150 }, targets[1])).toEqual({ u: 1, v: 1 });
    expect(spriteUv({ x: 131, y: 0 }, targets[1])).toBeNull();
  });
});

// SLICE 3, ON THE PAGE: 7 is built, its tint and its hover only with 7 on and heat to draw; what's tinted, from /world's heat
describe("overlay 7 on the page", () => {
  const HEAT = { window_s: 900, stations: { "a|o|x.ts": 45_000, "a|o|y.ts": 30_000 }, agents: { vega: 90_000, rigel: 0 }, elsewhere: 0, unseen: 0 };
  it("7 is built: its key shows it, again hides it, and it swaps with 8 and 9", () => {
    expect(BUILT).toContain("7");
    expect(nextOverlay(null, "7")).toBe("7");
    expect(nextOverlay("7", "7")).toBeNull();
    expect(nextOverlay("8", "7")).toBe("7");
    expect(onOverlayKey({ key: "7" }, null)).toBe("7");
  });
  it("its tint and hover only with 7 on and heat to draw; 8's and 9's never with 7", () => {
    expect(heatView("7", HEAT)).toEqual({ glow: true, tip: true });
    expect(heatView("8", HEAT)).toEqual({ glow: false, tip: false });
    expect(heatView(null, HEAT)).toEqual({ glow: false, tip: false });
    expect(heatView("7", undefined)).toEqual({ glow: false, tip: false });
    expect(overlayView("7", { window_s: 900, stations: {} }, { floors: {} })).toEqual({ power: false, card: false, git: false, runs: false });
  });
  it("what's tinted: a station from 40 tokens a minute, an agent at any heat, nothing at none; each its colour, no size", () => {
    const g = heatTints(HEAT, 6000);
    // (x.ts 3000/min, y.ts 2000/min: both over 40; vega 6000/min, the top; rigel none)
    expect(g.map((x) => [x.id, x.kind, x.key, Math.round(x.perMinute)])).toEqual([
      ["station|a|o|x.ts", "station", "a|o|x.ts", 3000], ["station|a|o|y.ts", "station", "a|o|y.ts", 2000], ["agent|vega", "agent", "vega", 6000]]);
    expect(g[2].color).toBe(heatColor(heatLevel(6000, 6000)));
    expect(g[0].color).toBe(heatColor(heatLevel(3000, 6000)));
    expect(g[0].strength).toBe(heatStrength(heatLevel(3000, 6000)));
    expect(g[2].strength).toBeGreaterThan(g[0].strength);
    expect(Object.keys(g[0]).sort()).toEqual(["color", "id", "key", "kind", "perMinute", "strength"]);   // (no size anywhere: the sprite's own)
    const cold = heatTints({ ...HEAT, stations: { "a|o|x.ts": 39 * 15 } }, 6000);    // (39 a minute)
    expect(cold.filter((x) => x.kind === "station")).toEqual([]);
  });
  it("the world's heat reaches the model; a malformed one is refused where it enters", () => {
    const base = { t: 1, floors: [], agents: [], beds: 0 };
    expect(worldModel(parseWorld({ ...base, heat: HEAT })).heat).toEqual(HEAT);
    expect(worldModel(parseWorld(base)).heat).toBeUndefined();
    expect(() => parseWorld({ ...base, heat: { ...HEAT, stations: { k: "1" } } })).toThrow("heat at");
    expect(() => parseWorld({ ...base, heat: { window_s: 900 } })).toThrow("heat malformed");
  });
});

// "The overlay must always render on top of everything" · "not rendering on top of the agents ... I do not like
// that" · asked whether the names stay over it: "No, every overlay is truly an overlay.": the tints over every sprite, name,
// hand, tip and tag; only the dim under the names and the agents' marks, which stay lit
describe("on top of everything, the names and the agents' marks included", () => {
  // (every order the colony draws with is ./orders.ts's COLONY_ORDER; tests/orders.test.ts holds each overlay against all)
  const sprites = [COLONY_ORDER.clock, COLONY_ORDER.pathShadow, COLONY_ORDER.pathLine, COLONY_ORDER.agent, COLONY_ORDER.blanket, COLONY_ORDER.prop];
  it("the dim and the tints over every station and every agent, and over every sprite the page draws (to 10.7)", () => {
    expect([COLONY_ORDER.agent, COLONY_ORDER.name, OVERLAY_DIM]).toEqual([10.5, 10, 0.6]);
    expect(Math.max(...sprites)).toBe(10.7);
    expect(OVERLAY_DIM_ORDER).toBeGreaterThan(Math.max(...sprites));
    expect(HEAT_ORDER.tint).toBeGreaterThan(OVERLAY_DIM_ORDER);
  });
  it("the tints over the names while it shows, a raised hand, the tip, and a name tag and its bar fill (11 to 12.05)", () => {
    expect([labelOrder(true), labelOrder(false)]).toEqual([HEAT_LABEL_ORDER, COLONY_ORDER.name]);
    expect(HEAT_ORDER.tint).toBeGreaterThan(Math.max(fillOrder(HEAT_LABEL_ORDER), COLONY_ORDER.hand, COLONY_ORDER.tip, fillOrder(COLONY_ORDER.tag)));
  });
  it("the dim under them: the names, raised while it shows, and the agents' marks stay lit", () => {
    expect(HEAT_LABEL_ORDER).toBeGreaterThan(OVERLAY_DIM_ORDER);
    expect(OVERLAY_DIM_ORDER).toBeLessThan(Math.min(COLONY_ORDER.hand, COLONY_ORDER.tip, COLONY_ORDER.tag));
  });
});

// A STATION'S TINT TRACES WHAT IS SHOWN (after the station-loops work: "make the tint trace whatever is
// visible, the still or the playing loop with its current frame (spots[key].loop), with a test across both")
describe("a station's tint, on its still or its working loop", () => {
  const still = { id: "still", visible: true }, loop = { id: "loop", visible: false };
  it("its still while nobody works at it, its loop while the loop plays, and back", () => {
    const spot = { art: still, loop, boxes: [still] };
    expect(tintMeshes(spot)).toEqual([still]);
    loop.visible = true; still.visible = false;            // (someone works at it: colony.ts shows the loop for the still)
    expect(tintMeshes(spot)).toEqual([loop]);
    loop.visible = false; still.visible = true;            // (the work stops)
    expect(tintMeshes(spot)).toEqual([still]);
  });
  it("a station with no loop: its still; no station: nothing", () => {
    expect(tintMeshes({ art: still })).toEqual([still]);
    expect(tintMeshes(undefined)).toEqual([]);
  });
});

// A HOT PILE IS HOT ALL OVER: a scratch pile is several boxes (the scratch floor's `stack`, ./layout.ts thingBoxes), and
// overlay 7 tints every one, not its first box alone among plain ones
describe("a scratch pile's tint, on every box of it", () => {
  const boxes = [1, 2, 3, 4, 5, 6].map((n) => ({ id: `box${n}`, visible: true }));
  it("every box of the pile, in the order drawn, each its own sprite", () => {
    expect(tintMeshes({ art: boxes[0], boxes })).toEqual(boxes);
    expect(new Set(tintMeshes({ art: boxes[0], boxes })).size).toBe(6);
  });
  it("a loose box, one box: that box", () => expect(tintMeshes({ art: boxes[0], boxes: [boxes[0]] })).toEqual([boxes[0]]));
  it("each box's tint has a key of its own, the first the tint's id, and the record leads each back to its tint", () => {
    const id = "station|~ scratch|o|pile", parts = new TintParts(), keys = boxes.map((_, n) => parts.add(id, n));
    expect(keys[0]).toBe(id);
    expect(new Set(keys).size).toBe(6);
    expect(keys.map((k) => parts.tintOf(k))).toEqual(Array(6).fill(id));
    expect(boxes.map((_, n) => tintPartKey(id, n))).toEqual(keys);
    expect(parts.tintOf("station|elsewhere")).toBeNull();
  });
  it("a station whose own key looks like a pile's box is its own tint, and no box's key is another tint's id", () => {
    // (a file named `notes#2` or `2|x` is a station like any other: the record says whose a key is, never its text)
    const parts = new TintParts(), pile = "station|~ scratch|o|notes", odd = ["station|~ scratch|o|notes#2", "station|2|station|~ scratch|o|notes"];
    const boxKeys = [0, 1, 2, 3].map((n) => parts.add(pile, n)), oddKeys = odd.map((id) => parts.add(id, 0));
    expect(oddKeys).toEqual(odd);
    expect(new Set([...boxKeys, ...oddKeys]).size).toBe(6);
    expect(oddKeys.map((k) => parts.tintOf(k))).toEqual(odd);
    expect(boxKeys.map((k) => parts.tintOf(k))).toEqual(Array(4).fill(pile));
  });
});

// THE PAGE ONLY APPLIES THEM (decisions in pure helpers, plant the wiring)
describe("colony.ts applies them", () => {
  it("each tint traces its sprite: the sprite's own texture and frame uniforms, added, at its order", () => {
    // (a tint mesh for every sprite the tint traces, each under its own id: every box of a scratch pile)
    expect(COLONY).toMatch(/for \(const h of heatTints\(model\.heat\)\) tintSources\(h\)\.forEach\(\(src, n\) => \{/);
    // (each key recorded as its tint's while the meshes are made, and the record made anew with them)
    expect(COLONY).toMatch(/heatMeshes\.set\(heatParts\.add\(h\.id, n\), m\);/);
    expect(COLONY).toMatch(/heatMeshes = new Map\(\); heatLast = new Map\(\); heatParts = new TintParts\(\);/);
    // (a hovered box opens its pile's card, and heatDebug says each sprite's tint, both from the record)
    expect(COLONY).toMatch(/const id = heatParts\.tintOf\(hit\.id\) \?\? hit\.id, g = heatLast\.get\(hit\.id\), url = heatUrl\(id\);/);
    expect(COLONY).toMatch(/\.map\(\(\[id, m\]\) => \[id, heatParts\.tintOf\(id\) \?\? id, m\]\)\.map\(\(\[id, tint, m\]\) => \(\{\r?\n\s*id, tint, kind: tint\.split\("\|"\)\[0\], key: tint\.slice\(tint\.indexOf\("\|"\) \+ 1\)/);
    expect(COLONY).toMatch(/uniforms: \{ map: u\.map, uOff: u\.uOff, uRep: u\.uRep, uFlip: u\.uFlip, uColor: \{ value: new THREE\.Color\(color\) \}, uStrength: \{ value: strength \} \}/);
    // (the alpha read, nothing drawn where the sprite isn't, and the alpha the tint's own: a planted tint that set it
    // to 1 painted the whole quad and this stayed green when it only looked for the read)
    // (and facing as the sprite faces: an agent walking left is drawn flipped, so its tint must be too; a plant showed it)
    expect(COLONY).toMatch(/uniform float uFlip; uniform vec3 uColor;[\s\S]{0,80}?vec2 uv = vec2\(uFlip > 0\.5 \? 1\.0 - vUv\.x : vUv\.x, vUv\.y\);\r?\n\s*float a = texture2D/);
    expect(COLONY).toMatch(/float a = texture2D\(map, uOff \+ uv \* uRep\)\.a;\r?\n\s*if \(a < 0\.02\) discard;\r?\n\s*gl_FragColor = vec4\(uColor, a \* uStrength\);/);
    expect(COLONY).toMatch(/if \(h\.kind === "agent"\) \{ const o = workers\.get\(h\.key\); return o \? \[\{ mesh: o\.mesh, u: o\.mat\.uniforms \}\] : \[\]; \}/);
    expect(COLONY).toMatch(/return tintMeshes\(spots\[h\.key\]\)\.filter\(\(m\) => m\.material\?\.map\)\.map\(\(m\) => \{/);
    // (the spot carries every sprite it is drawn as, the pile's boxes included, and its still the first of them)
    expect(COLONY).toMatch(/const boxes = drawn\.boxes\.map\(\(b\) => dim\(sprite\(tex, b\.w, b\.h, b\.x, b\.yBase\), t\.lit\)\), still = boxes\[0\];/);
    expect(COLONY).toMatch(/spots\[key\] = \{ [^}]*label, art: still, boxes \};\r?\n\s*if \(loopMesh\) spots\[key\]\.loop = loopMesh;/);
    expect(COLONY).toMatch(/const m = new THREE\.Mesh\(UNIT_PLANE, tintMaterial\(src\.u, h\.color, h\.strength\)\); m\.renderOrder = HEAT_ORDER\.tint;/);
    expect(COLONY).toMatch(/blending: THREE\.AdditiveBlending/);
  });
  // (JJ, the story's heat zoom: "The station live bars are not colored": the names were
  // raised over the heat and their fills left under its dim)
  it("a name's bar fill draws over its plate wherever the plate is: raised with it over the heat, and made over it while 7 shows", () => {
    expect(fillOrder(labelOrder(true))).toBeGreaterThan(OVERLAY_DIM_ORDER);
    expect(fillOrder(labelOrder(true))).toBeGreaterThan(HEAT_LABEL_ORDER);
    expect(fillOrder(labelOrder(false))).toBe(10.05);
    expect(COLONY).toContain("c.renderOrder = fillOrder(l.worker ? COLONY_ORDER.tag : l.m.renderOrder);");
  });
  it("each frame each tint stands where its sprite is, at its size and facing, shown only while the sprite is", () => {
    // (each of a tint's sprites in turn, under its own id: a pile's every box placed, not its first alone)
    expect(COLONY).toMatch(/const srcs = tintSources\(h\);\r?\n\s*for \(let n = 0; n < srcs\.length; n\+\+\) \{/);
    expect(COLONY).toMatch(/const id = tintPartKey\(h\.id, n\), m = heatMeshes\.get\(id\), s = srcs\[n\]\.mesh;/);
    expect(COLONY).toMatch(/m\.visible = s\.visible;/);
    expect(COLONY).toMatch(/m\.position\.set\(s\.position\.x, s\.position\.y, s\.position\.z\); m\.scale\.copy\(s\.scale\);/);
    // (a station's texture and frame read again each frame, so a loop that swaps its map is followed: the station-loops work)
    expect(COLONY).toMatch(/if \(h\.kind === "station"\) \{ const tex = s\.material\.map; m\.material\.uniforms\.map\.value = tex; m\.material\.uniforms\.uOff\.value = tex\.offset; m\.material\.uniforms\.uRep\.value = tex\.repeat; \}/);
    expect(COLONY).toMatch(/placeHeat\(\);/);
  });
  it("the layer redrawn with each build, over the one dim every overlay lays (tests/dim.test.ts)", () => {
    expect(COLONY).toMatch(/const on = heatView\(overlay, model\.heat\)\.glow;\r?\n    heatG\.visible = on;/);
    expect(COLONY).toMatch(/\r?\n    drawPower\(\);\r?\n    drawGit\(\);\r?\n    drawHeat\(\);\r?\n    drawRuns\(\);\r?\n    drawDim\(\);\r?\n  \}/);
  });
  it("the hover: the tinted sprite hit, its card from heatCard laid out by the socket card's own paintCard and its last hour from /heat", () => {
    expect(COLONY).toMatch(/if \(heatView\(overlay, model\.heat\)\.tip\) \{ showHeat\(px, py\); return; \}/);
    // (or, a scene's pinned card, the agent it names: `pinned`, JJ)
    expect(COLONY).toMatch(/const hit = pinned \? \(heatLast\.get\(pinned\) \? \{ id: pinned \} : null\) : heatHit\(toWorld\(px, py\), heatTargets\(\), \(t, uv\) => \{/);
    expect(COLONY).toMatch(/return !!u && alphaAt\(u\.map\.value, u\.uOff\.value, u\.uRep\.value, \(u\.uFlip\.value > 0\.5\) !== \(m\.scale\.x < 0\), uv\.u, uv\.v\);/);
    expect(COLONY).toMatch(/paintCard\(heatCard\(g\.perMinute, seriesOf\.get\(url\)\?\.series \?\? null\)\);/);
    expect(COLONY).toMatch(/const paint = \(series\) => paintCard\(socketCard\(/);
    // (in a contract scene, that scene's own last hour: ./power.ts cardUrl)
    expect(COLONY).toMatch(/return cardUrl\(`\.\/heat\?\$\{kind === "agent" \? "agent" : "station"\}=\$\{encodeURIComponent\(rest\.join\("\|"\)\)\}`, location\.search, worldT\(\)\);/);
    expect(COLONY).not.toMatch(/heatTip|heatGlows|softDisc/);
  });
});
