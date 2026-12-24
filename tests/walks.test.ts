// EVERY WALK ENDS WHEN THE WORLD SAYS, AT ONE PACE (JJ: "the agents speed up when they're close to wherever they're
// going"; "just accelerate the pace, the current pace, by fifty percent"). What the private meeting-pose check reads off the
// page, held here at the seam: the world's time (`moveS`, the live fold) against the page's way (measured,
// tests/fixtures/page-spots-nineteen-floors.json) and the page's walk (`walkPace`), a frame at a time.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { walkPace } from "../src/web/layout";
import { worldModel } from "../src/web/world";
import { moveS, WORK_SHARE, type Spot, type World } from "../src/server/world";
import { extremes, LONG_COMMANDS, MEETINGS, NOON, replay, TEARDOWN, type Case } from "./replays";

const RUN = 1020;
const page = JSON.parse(readFileSync(join(__dirname, "fixtures", "page-spots-nineteen-floors.json"), "utf8")) as { order: string[]; spots: Record<string, { dl: number; y: number; on: string }> };
const keys = Object.keys(page.spots);
const spot = (k: string): Spot => { const s = page.spots[k]; return { level: page.order.indexOf(s.on), side: s.dl < 0 ? 1 : 0, out: Math.round((Math.abs(s.dl) - 39) / 300) }; };
const way = (a: string, b: string) => {
  const p = page.spots[a], q = page.spots[b];
  return (p.on === q.on && Math.sign(p.dl) === Math.sign(q.dl) ? Math.abs(p.dl - q.dl) : Math.abs(p.dl) + Math.abs(q.dl)) + Math.abs(p.y - q.y);
};
const place = (k: string) => ({ floor: page.spots[k].on, station: k, pose: "vwrite" });
const given = (a: string, b: string) => moveS(place(a), place(b), (x) => spot((x as { station: string }).station));

/** The page's walk, a frame at a time, by its own rule: when it got there against the time given, and its last-fifth peak over
 * its median speed, the two things the meeting-pose check holds it to. `frame(i)`: each frame's length. */
function walk(units: number, secs: number, frame: (i: number) => number, airAfter = Infinity) {
  let left = units, t = 0, pace: number | null = null, i = 0;
  const speeds: [number, number][] = [];
  while (left > 0) {
    const dt = frame(i++);
    pace = walkPace(pace, left, secs - t > 0 ? secs - t : null, RUN, t >= airAfter);
    const step = Math.min(left, pace * dt);
    left -= step; t += dt;
    speeds.push([1 - left / units, step / dt]);
  }
  const sorted = speeds.filter(([f]) => f < 1).map(([, v]) => v).sort((a, b) => a - b), med = sorted[sorted.length >> 1] ?? 0;
  return { late: t - secs, burst: Math.max(0, ...speeds.filter(([f]) => f > 0.8 && f < 1).map(([, v]) => v)) / (med || 1) };
}
const pairs = keys.flatMap((a) => keys.filter((b) => b !== a).map((b) => [a, b] as const)).sort((x, y) => way(...x) - way(...y));
const longest = pairs[pairs.length - 1], shortest = pairs[0];

describe("a walk ends when the world says, at both extremes of the building (arrive against the page's way)", () => {
  it("has the extremes it says: the longest climb is sixteen floors and more, the shortest walk one station's width on a floor", () => {
    expect(page.spots[longest[0]].on).not.toBe(page.spots[longest[1]].on);
    expect(Math.abs(page.spots[longest[0]].y - page.spots[longest[1]].y)).toBeGreaterThan(16 * 389 - 1);
    expect(page.spots[shortest[0]].on).toBe(page.spots[shortest[1]].on);
    expect(way(...shortest)).toBeLessThanOrEqual(300);
  });
  for (const fps of [60, 30, 10]) {
    it(`the longest climb arrives within 0.5 s at ${fps} frames a second`, () => expect(walk(way(...longest), given(...longest), () => 1 / fps).late).toBeLessThanOrEqual(0.5));
    it(`the shortest walk arrives within 0.5 s at ${fps} frames a second`, () => expect(walk(way(...shortest), given(...shortest), () => 1 / fps).late).toBeLessThanOrEqual(0.5));
  }
  for (const [what, share] of [["", 1], [", on the way to work too, in half the time", WORK_SHARE]] as const) it(`every pair of places does${what}`, () => {
    const over = pairs.filter(([a, b]) => walk(way(a, b), share * given(a, b), () => 1 / 30).late > 0.5).map(([a, b]) => `${a} -> ${b}`);
    expect(over).toEqual([]);
    // (and with room left: under the page's four times its run, so a clip that comes up on the way can still hurry it)
    expect(Math.max(...pairs.map(([a, b]) => way(a, b) / (share * given(a, b))))).toBeLessThan(3600);
  });
  it("the walks are the world's pace, half as fast again as at first: no walk slower than the page's old run where it has the way", () => {
    // (JJ: the world's old times were 0.25, 0.375 and 0.5, the page's run 680)
    expect(way(...longest) / given(...longest)).toBeGreaterThan(680);
  });
});

describe("no end burst (JJ), at the pace half as fast again", () => {
  const stalled = (at: number) => (i: number) => (i === at ? 0.25 : 1 / 30);
  it("the longest climb and a station's walk keep one pace, frame after frame", () => {
    expect(walk(way(...longest), given(...longest), () => 1 / 30).burst).toBeLessThanOrEqual(1.25);
    expect(walk(600, 1, () => 1 / 30).burst).toBeLessThanOrEqual(1.25);
  });
  it("a slow frame on the way doesn't turn into a sprint at the end, wherever it falls", () => {
    const units = way(...longest), secs = given(...longest);
    const frames = Math.floor(secs * 30);
    const bursts = Array.from({ length: frames }, (_, at) => walk(units, secs, stalled(at)).burst);
    expect(Math.max(...bursts)).toBeLessThanOrEqual(1.25);
  });
  it("a slow frame on a short walk doesn't either, wherever it falls: a walk a little behind stays a little behind", () => {
    for (const [units, secs] of [[600, 1], [300, 0.42], [1200, 1.5]]) {
      const frames = Math.floor(secs * 30);
      for (let at = 0; at < frames; at++) {
        const r = walk(units, secs, stalled(at));
        expect(r.burst, `${units} units, the frame after ${at}`).toBeLessThanOrEqual(1.25);
        expect(r.late, `${units} units, the frame after ${at}`).toBeLessThanOrEqual(0.5);
      }
    }
  });
  it("one the world gave too short a time keeps one pace too: the world asks four times the run at most", () => {
    expect(walk(3245, 0.96, () => 1 / 30).burst).toBeLessThanOrEqual(1.25);
    expect(walk(3245, 0.96, () => 1 / 30).late).toBeLessThanOrEqual(0.5);
  });
  it("...though its words come up near its end (the briefer's walk back, which burst 1.5-2x at twice the run)", () => {
    for (const air of [0.5, 0.75, 0.9]) {
      const r = walk(3245, 0.96, () => 1 / 30, air);
      expect(r.burst, `its words at ${air} s`).toBeLessThanOrEqual(1.25);
      expect(r.late, `its words at ${air} s`).toBeLessThanOrEqual(0.5);
    }
  });
});

// A WALK THE WORLD TIMES IS AHEAD OF WHEN IT IS FIRST SERVED (found in review: arrivals seconds old, walked at the page's own run
// and late; the second brief's walker, 3.9 s). Replayed as the live /world answers, half a second late, every agent's
// every place change: the arrival is still ahead when the page first hears of it, by as long as the move takes
// A SERVER RESTART MID-WALK (the page stays open, its poll failing and then answered by a world with no memory). That world
// has seen nobody move: its `arrive` is the agent's `since`, up to minutes old. Read as a time, each walk the page then made to
// a place it held differently was "155 s late" (the meeting-pose check across a restart, at made-up times 65 s apart, red). It is
// no time: the page's own run. The walk under way goes on to where it was going, by the time it was given, and the next
// moves are timed as ever
describe("a server restart mid-walk", () => {
  const c: Case = { ...MEETINGS, from: MEETINGS.from + 60, restart: MEETINGS.from + 335 };
  const frames = replay(c, 0, 4, c.to, 0.5).frames, R = c.restart!;
  it("gives no walk a time at the restart's first world, and the page takes it so", () => {
    // (each document answered half a second late)
    const first = frames.find((f) => f.t >= R + 0.5)!.w;
    for (const a of first.agents) expect(a.arrive, a.lane).toBe(a.since);
    for (const m of worldModel(first, 1000).workers) expect(m.arriveAt, m.lane).toBeUndefined();
  });
  it("times every move after it, ahead of when it is first served", () => {
    const was = new Map<string, string>(), past: string[] = [];
    let moved = 0;
    for (const { t, w } of frames) for (const a of w.agents) {
      const k = JSON.stringify(a.at), before = was.get(a.lane);
      if (t > R + 1 && before !== undefined && before !== k) { moved++; if (a.arrive <= t || a.arrive <= a.since) past.push(`${a.lane} ${t - R}`); }
      was.set(a.lane, k);
    }
    expect(moved).toBeGreaterThanOrEqual(3);
    expect(past).toEqual([]);
  });
  it("a world that has timed a move still gives the page its time", () => {
    const a = frames.find(({ t, w }) => t > R + 1 && w.agents.some((x) => x.arrive > t))!;
    const lane = a.w.agents.find((x) => x.arrive > a.t)!;
    expect(worldModel(a.w, 1000).workers.find((m) => m.lane === lane.lane)!.arriveAt).toBeCloseTo(1000 - (a.w.t - lane.arrive), 6);
  });
});

describe("no walk sets off long after its own arrive", () => {
  const key = (a: World["agents"][number]) => JSON.stringify(a.at);
  const cases: [string, Case, number?][] = [["meetings", { ...MEETINGS, from: MEETINGS.from + 60 }], ["long", { ...LONG_COMMANDS, from: LONG_COMMANDS.from + 570, to: LONG_COMMANDS.from + 1290 }],
    ["noon", NOON], ["teardown", TEARDOWN]];
  for (const [name, c] of cases) it(name, () => {
    const was = new Map<string, string>(), past: string[] = [];
    for (const { t, w } of replay(c, 0, 4, c.to, 0.5).frames) for (const a of w.agents) {
      const k = key(a), before = was.get(a.lane);
      if (before !== undefined && before !== k && a.arrive <= t) past.push(`${new Date(t * 1000).toISOString().slice(11, 22)} ${a.lane}: arrive ${(a.arrive - t).toFixed(2)}`);
      was.set(a.lane, k);
    }
    expect(past).toEqual([]);
  });
  // ONE MOVE AT A TIME, FROM THE WORLD'S SIDE: the page finishes the walk under way before it sets off again, so a new place
  // can't be due before that walk is. In the fixture, the person's words to worker-a cut its meeting and the fold sent worker-b home
  // (due +2.92 s); a quarter second later its own call moved it to `python`, timed from the meeting's spot (+1.67 s), and the
  // page got there 3.68 s late (measured on the page)
  for (const [name, c] of cases) it(`${name}: a new place is never due before the walk under way`, () => {
    const was = new Map<string, string>(), due = new Map<string, number>(), early: string[] = [];
    const at = (t: number) => new Date(t * 1000).toISOString().slice(11, 22);
    for (const { t, w } of replay(c, 0, 4, c.to, 0.5).frames) for (const a of w.agents) {
      const k = key(a), before = was.get(a.lane), d = due.get(a.lane) ?? -Infinity;
      if (before !== undefined && before !== k && t < d && a.arrive < d) early.push(`${at(t)} ${a.lane}: due ${(a.arrive - t).toFixed(2)}, its walk under way ${(d - t).toFixed(2)}`);
      // ...nor pulled sooner on the way, but by the user's radio's hurry (the next document forgot the walk home: due +0.67 s
      // after +4.08 s)
      // (a clip that comes up on the way hurries the rest of it: the teardown's second clip, worker-a. Only while the case has
      // someone speak, since a lead in its watch loop holds its radio whether or not anyone does; and only shown as it is, its
      // radio in hand, but on its way to a station's work, where its own call's pose comes first)
      const in_ = (s?: [number, number][]) => !!s?.some(([x, y]) => t >= x && t < y);
      const spoken = in_(c.clips[a.lane]) || (c.dictation?.lane === a.lane && in_(c.dictation.spans));
      const toWork = typeof a.at === "object" && "pose" in a.at && a.at.pose !== "listen" && a.at.pose !== "stand";
      const radio = spoken && (a.action?.kind === "talk" || a.action?.kind === "listen" || a.hold || toWork);
      if (before === k && t < d && a.arrive < d - 0.01 && !radio) early.push(`${at(t)} ${a.lane}: due ${(a.arrive - t).toFixed(2)}, sooner than the ${(d - t).toFixed(2)} it had`);
      was.set(a.lane, k);
      if (a.arrive > d || before !== k) due.set(a.lane, a.arrive);
    }
    expect(early).toEqual([]);
  });
  it("the walks of the extremes too", () => {
    const was = new Map<string, string>(), past: string[] = [];
    let moved = 0;
    for (const w of extremes()) for (const a of w.agents) {
      const k = key(a), before = was.get(a.lane);
      if (before !== undefined && before !== k) { moved++; if (a.arrive <= w.t) past.push(`${a.lane} ${(a.arrive - w.t).toFixed(2)}`); }
      was.set(a.lane, k);
    }
    expect(moved).toBeGreaterThanOrEqual(6);
    expect(past).toEqual([]);
  });
});
