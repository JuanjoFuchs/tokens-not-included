// WHO SPEAKS WHEN IN A REPLAY IS MADE UP FOR THE TESTS: every case's clip and dictation turn starts on a five-second mark, and a
// clip's length is one of four.
import { describe, expect, it } from "vitest";
import { LONG_COMMANDS, MEETINGS, NOON, TEARDOWN } from "./replays";

describe("a replay's clips and user turns are made up", () => {
  it("every clip starts on a five-second mark and lasts 8, 12, 16 or 20 s", () => {
    const cases = { MEETINGS, NOON, TEARDOWN, LONG_COMMANDS };
    const clips = Object.entries(cases).flatMap(([n, c]) => Object.values(c.clips).flat().map(([a, b]) => [n, a, b] as const));
    expect(clips.length).toBeGreaterThan(10);
    expect(clips.filter(([, a, b]) => a % 5 !== 0 || ![8, 12, 16, 20].includes(b - a)).map(([n, a, b]) => `${n} ${new Date(a * 1000).toISOString()}, ${b - a} s`)).toEqual([]);
  });
  it("every dictation span starts on a five-second mark and ends on a whole second", () => {
    const cases = { MEETINGS, NOON, TEARDOWN, LONG_COMMANDS };
    const spans = Object.entries(cases).flatMap(([n, c]) => (c.dictation?.spans ?? []).map(([a, b]) => [n, a, b] as const));
    expect(spans.length).toBeGreaterThan(0);
    expect(spans.filter(([, a, b]) => a % 5 !== 0 || !Number.isInteger(b)).map(([n, a, b]) => `${n} ${new Date(a * 1000).toISOString()} to ${new Date(b * 1000).toISOString()}`)).toEqual([]);
  });
});
