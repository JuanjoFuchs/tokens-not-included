// A station's frecency (kinds.ts): JJ, "maybe we need to use an algorithm of frequency" · "Frequency and
// recency, maybe." Its touches, each worth half as much every HALF_LIFE_S; highest nearest the ladder.
import { describe, expect, it } from "vitest";
import { byScore, HALF_LIFE_S, QUIET_SCORE, scoreAt, touched } from "../src/server/kinds";

const T = 1584774000;
/** A station touched at these times, in this order, as the transform counts it. */
const at = (id: string, ...ts: number[]) => {
  const th = { id, n: 0, t: 0, f: undefined as number | undefined };
  for (const t of ts) { th.f = touched(th, t); th.t = Math.max(th.t, t); th.n++; }
  return th;
};

describe("a station's score", () => {
  it("is 1 for a touch just made, and halves every half-life", () => {
    expect(scoreAt(at("a", T), T)).toBe(1);
    expect(scoreAt(at("a", T), T + HALF_LIFE_S)).toBeCloseTo(0.5, 12);
    expect(scoreAt(at("a", T), T + 2 * HALF_LIFE_S)).toBeCloseTo(0.25, 12);
  });
  it("sums its touches, each by its own age", () => {
    expect(scoreAt(at("a", T, T + HALF_LIFE_S), T + HALF_LIFE_S)).toBeCloseTo(1.5, 12);
  });
  it("is the same whatever order its touches are counted in", () => {
    const now = T + 900;
    expect(scoreAt(at("a", T + 300, T, T + 600), now)).toBeCloseTo(scoreAt(at("b", T, T + 300, T + 600), now), 12);
  });
});

describe("most wanted first", () => {
  it("the newest render beats an older one touched once", () => {
    const now = T + 600;
    expect([at("old", T), at("new", T + 590)].sort(byScore(now)).map((x) => x.id)).toEqual(["new", "old"]);
  });
  it("a command used forty times in the last hour beats one used once just now (the user's most-used order)", () => {
    const busy = at("busy", ...Array.from({ length: 40 }, (_, i) => T + i * 90)), now = T + 3600;
    expect([at("once", now), busy].sort(byScore(now)).map((x) => x.id)).toEqual(["busy", "once"]);
  });
  it("after a night away the scores are near zero: the lifetime count orders them, not a shuffle of tiny numbers", () => {
    const now = T + 12 * 3600, many = at("many", T, T + 1, T + 2), few = at("few", T + 3000);
    expect(scoreAt(many, now)).toBeLessThan(QUIET_SCORE);
    expect([few, many].sort(byScore(now)).map((x) => x.id)).toEqual(["many", "few"]);
  });
  it("a tie goes by name, so the same floor always stands the same way", () => {
    expect([at("b", T), at("a", T)].sort(byScore(T)).map((x) => x.id)).toEqual(["a", "b"]);
  });
});

// A half-life of an hour passed every test. Ten minutes, pinned from both sides by what it was chosen for
describe("the ten-minute half-life", () => {
  it("the newest render beats a chart read twice twenty minutes ago (an hour's half-life puts the old one first)", () => {
    const now = T + 1200;
    expect([at("twice", T, T + 1), at("new", now)].sort(byScore(now)).map((x) => x.id)).toEqual(["new", "twice"]);
  });
  it("a command used forty times over the hour stays ahead of one just used (a one-minute half-life loses that)", () => {
    const now = T + 3600, busy = at("busy", ...Array.from({ length: 40 }, (_, i) => T + i * 90));
    expect([at("once", now), busy].sort(byScore(now)).map((x) => x.id)).toEqual(["busy", "once"]);
  });
});
