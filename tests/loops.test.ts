// THE MACHINES' WORKING LOOPS (JJ: "I would like all of those things live"; the press and the
// radio mast approved). The server says a station is worked at (`Station.working`, tests/world.test.ts);
// the page plays the machine's loop then, lined up with its still, and loads the sheets without making the floors wait.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { floorSheets, loopOf, loopSheets } from "../src/web/clock";
import { COLONY_ORDER } from "../src/web/orders";
import { loopFrame, loopIndex } from "../src/web/layout";
import { parseWorld, worldModel } from "../src/web/world";

const toModel = (w: unknown) => worldModel(parseWorld(w));

const META = JSON.parse(readFileSync(join(__dirname, "..", "web", "art", "colony.json"), "utf8"));

describe("the loop sheets", () => {
  // (JJ: "don't wait for me for animating the remaining stations. Just do it.")
  it("are every machine's, each a sheet that exists, and none of them holds up the floors", () => {
    const machines = ["bridge", "deploy", "git", "herdr", "other", "script", "search", "web"];
    expect(Object.keys(META.machine_loops).sort()).toEqual(machines);
    const stations = ["shot", "status"];
    expect(Object.keys(META.station_loops).sort()).toEqual(stations);
    const sheets = loopSheets(META);
    expect(sheets).toEqual({ ...Object.fromEntries(machines.map((m) => [`ml-${m}`, `machine-${m}-loop.webp`])),
                             ...Object.fromEntries(stations.map((s) => [`sl-${s}`, `station-${s}-loop.webp`])) });
    for (const f of Object.values(sheets)) expect(() => readFileSync(join(__dirname, "..", "web", "art", f))).not.toThrow();
    expect(Object.values(floorSheets(META)).some((f) => /-loop\.webp$/.test(f))).toBe(false);
    expect(loopSheets({})).toEqual({});
  });
});

describe("loopOf: which loop a drawn thing plays", () => {
  // (a station and a machine can share a name: both have an `other`)
  const meta = { machine_loops: { other: "engine", git: "press" }, station_loops: { watch: "listening post" } };
  it("a machine plays its machine loop, a station its station loop, by its own name", () => {
    expect(loopOf(meta, "machine", "other")).toEqual({ key: "ml-other", loop: "engine" });
    expect(loopOf(meta, "station", "watch")).toEqual({ key: "sl-watch", loop: "listening post" });
  });
  it("a station never plays a machine's loop of the same name, and a vault station or a thing with none plays nothing", () => {
    expect(loopOf(meta, "station", "other")).toBeNull();
    expect(loopOf(meta, "vstation", "watch")).toBeNull();
    expect(loopOf(meta, "station", "brief")).toBeNull();
    expect(loopOf(meta, "station", "toString")).toBeNull();
    expect(loopOf({}, "machine", "git")).toBeNull();
  });
  it("colony.ts draws every loop through it", () => {
    const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
    expect(src).toMatch(/const lo = loopOf\(meta, kind, name\), lf = lo \? loopTexOf\(lo\.key, lo\.loop\) : null;/);
    expect(src).not.toMatch(/kind === "machine" \? loopTexOf/);
  });
});

describe("loopFrame: a loop frame lines up with its still", () => {
  it("puts the still's pixels where the still is drawn, so the machine doesn't jump when the loop starts", () => {
    // the mast: a 202 x 372 px still at (21, 27) inside a 242 x 403 px frame, drawn 126 world units wide
    const l = META.machine_loops.web, [w, h] = META.machine_size.web;
    const g = loopFrame(w, h, 1000, 50, l), k = w / l.still[0];
    expect(g.w).toBeCloseTo(l.frame[0] * k, 9);
    expect(g.h).toBeCloseTo(l.frame[1] * k, 9);
    // the still's left and bottom edges, worked back from the frame, land where the still itself is drawn
    const frameLeft = g.x - g.w / 2;
    expect(frameLeft + l.still_at[0] * k).toBeCloseTo(1000 - w / 2, 9);
    expect(g.yBase + (l.frame[1] - l.still_at[1] - l.still[1]) * k).toBeCloseTo(50, 9);
  });
});

describe("a station's loop is drawn over its still, only what changes", () => {
  // (the still stays loaded and showing, so the loop carries only its changed pixels: a station's sheet of whole frames
  // was 187 KB, the gauge board's cut one is about 11 KB)
  const l = META.station_loops.status, [w, h] = META.station_size.status;
  it("is marked `over`, its box inside the still, where the build cut it", () => {
    expect(l.over).toBe(true);
    expect(l.still_at[0]).toBeLessThanOrEqual(0);
    expect(l.still_at[1]).toBeLessThanOrEqual(0);
    expect(-l.still_at[0] + l.frame[0]).toBeLessThanOrEqual(l.still[0]);
    expect(-l.still_at[1] + l.frame[1]).toBeLessThanOrEqual(l.still[1]);
  });
  it("loopFrame puts the box over the part of the still it was cut from", () => {
    const g = loopFrame(w, h, 1000, 50, l), k = w / l.still[0];
    // the box's left and bottom edges, in the still's own pixels from its left and its bottom
    expect((g.x - g.w / 2 - (1000 - w / 2)) / k).toBeCloseTo(-l.still_at[0], 9);
    expect((g.yBase - 50) / k).toBeCloseTo(l.still[1] - (-l.still_at[1] + l.frame[1]), 9);
  });
  it("the page leaves the still showing under a loop drawn over it, and draws the loop after it", () => {
    const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
    expect(src).toMatch(/d\.still\.visible = !w \|\| d\.over; d\.loop\.visible = w;/);
    expect(src).toMatch(/if \(lo\.loop\.over\) m\.renderOrder = COLONY_ORDER\.stationOver;/);
    // (above its still, which draws at the default 0, and below every plate and agent)
    expect(COLONY_ORDER.stationOver).toBeGreaterThan(0);
    expect(COLONY_ORDER.stationOver).toBeLessThan(COLONY_ORDER.clock);
    expect(src).toMatch(/over: !!lo\.loop\.over \}\);/);
  });
});

describe("loopIndex", () => {
  it("is the frame of the clock, round and round, 0.15 s each", () => {
    expect([0, 0.149, 0.15, 0.3, 0.45, 0.6, 0.61].map((t) => loopIndex(t, 4, 0.15))).toEqual([0, 0, 1, 2, 3, 0, 0]);
  });
});

describe("the page's model carries `working`", () => {
  const world = (station: Record<string, unknown>) => ({ t: 1, beds: 0, agents: [],
    floors: [{ key: "$ git", label: "$ git", stations: [{ key: "$ git|m|status", art: "machine:git", label: "status", lit: true, touching: null, shares: {}, ...station }] }] });
  it("true when the world says so, false when it says not or says nothing (a fixture, an older server)", () => {
    expect(toModel(world({ working: true })).floors[0].things[0].working).toBe(true);
    expect(toModel(world({ working: false })).floors[0].things[0].working).toBe(false);
    expect(toModel(world({})).floors[0].things[0].working).toBe(false);
  });
  it("refuses a world whose `working` is not a boolean", () => {
    expect(() => toModel(world({ working: "yes" }))).toThrow(/malformed/);
  });
});
