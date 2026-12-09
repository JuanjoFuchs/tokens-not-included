// EACH AGENT'S SEAT AT A SPOT IS THE WORLD'S ORDER, AND IT KEEPS IT (layout.ts keepSeats; colony.ts gives it every agent the
// world has, drawn yet or not). Seated only once its art had loaded, the first art to load took the first seat: two agents
// at one station swapped seats from one load to the next, and fixture_render failed life-bars and the cafe queue on main.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fixedMeetings, keepSeats, meetingsChanged } from "../src/web/layout";

const COLONY = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");

describe("the seats at a spot", () => {
  it("are the world's order at first sight", () => {
    const seats = {};
    keepSeats(seats, { "1,2": ["worker-a", "worker-b", "worker-c"] });
    expect(seats).toEqual({ "1,2": ["worker-a", "worker-b", "worker-c"] });
  });
  it("are kept: one leaving frees its seat and moves nobody, a newcomer takes the first free one", () => {
    const seats = {};
    keepSeats(seats, { "1,2": ["worker-a", "worker-b", "worker-c"] });
    keepSeats(seats, { "1,2": ["worker-a", "worker-c"] });
    expect(seats).toEqual({ "1,2": ["worker-a", null, "worker-c"] });
    keepSeats(seats, { "1,2": ["worker-d", "worker-a", "worker-c"] });
    expect(seats).toEqual({ "1,2": ["worker-a", "worker-d", "worker-c"] });
  });
  it("a spot nobody is at any more is let go", () => {
    const seats = {};
    keepSeats(seats, { "1,2": ["worker-a"], "3,4": ["worker-b"] });
    keepSeats(seats, { "3,4": ["worker-b"] });
    expect(seats).toEqual({ "3,4": ["worker-b"] });
  });
});

// A MEETING'S FIRST UPDATE MOVES WHOEVER IT PASSES OVER: everyone but the walkers is laid before the meetings are fixed,
// so the cafe queue, laid with no meeting to pass over, stood in one until the next document (fixture_render, cafe-queue)
describe("the meetings fixed, before and after an update's meetings are worked out", () => {
  it("are the keys with a spot, never one still waiting for its host", () => {
    expect(fixedMeetings(new Map<string, unknown>([["d|a", { x: 1 }], ["e|b", null]]))).toEqual(new Set(["d|a"]));
  });
  it("changed when one is fixed or one ends, and not when the same ones stay", () => {
    expect(meetingsChanged(new Set(), new Set(["d|a"]))).toBe(true);
    expect(meetingsChanged(new Set(["d|a"]), new Set())).toBe(true);
    expect(meetingsChanged(new Set(["d|a"]), new Set(["e|b"]))).toBe(true);
    expect(meetingsChanged(new Set(["d|a"]), new Set(["d|a"]))).toBe(false);
  });
});

describe("colony.ts lays everyone but the walkers again once a meeting is fixed or ends", () => {
  it("takes the meetings before laying anyone, and after fixing them lays the rest again, from a fresh aside count, before the walkers go", () => {
    // (line ends as git stores them: a checkout here is CRLF)
    const src = COLONY.replace(/\r\n/g, "\n");
    const at = (s: string) => { const i = src.indexOf(s); expect(i, s).toBeGreaterThan(-1); return i; };
    const before = at("const fixedBefore = fixedMeetings(meetFixed);");
    const firstLay = at("for (const [w, sp0] of placed) if (!walks(w)) stand(w, sp0, null);\n    const meeting = new Set();");
    const ended = at("for (const key of meetFixed.keys()) if (!meeting.has(key)) meetFixed.delete(key);");
    const again = at("if (meetingsChanged(fixedBefore, fixedMeetings(meetFixed))) {\n      for (const k of Object.keys(asideN)) delete asideN[k];\n      for (const [w, sp0] of placed) if (!walks(w)) stand(w, sp0, null);\n    }");
    const walkers = at("for (const [w, sp0] of placed) if (walks(w)) stand(w, sp0, meetAt[w.lane] || null);");
    expect([before < firstLay, firstLay < ended, ended < again, again < walkers]).toEqual([true, true, true, true]);
  });
});

describe("colony.ts seats every agent the world has, art loaded or not", () => {
  it("builds the seats from all the model's workers, and only the drawing from those whose art is ready", () => {
    expect(COLONY).toMatch(/const all = model\.workers\.map\(\(w\) => \[w, placeFor\(w, idx\)\]\);/);
    expect(COLONY).toMatch(/for \(const \[w, sp\] of all\) if \(sp\) \(here\[/);
    expect(COLONY).toMatch(/keepSeats\(seats, here\);/);
  });
});
