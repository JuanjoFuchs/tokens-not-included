// THE USER'S WORDS IN A REPLAY ARE MADE UP (a release review: a recorded speaking schedule, its durations and pauses beside
// the agents' own, could be matched against the original): every case's dictation turn starts on a five-second mark, whole
// seconds, so a span copied from a recording, to the millisecond, fails here.
import { describe, expect, it } from "vitest";
import { LONG_COMMANDS, MEETINGS, NOON, TEARDOWN } from "./replays";

describe("a replay's user turns are made up", () => {
  it("every dictation span starts on a five-second mark and ends on a whole second", () => {
    const cases = { MEETINGS, NOON, TEARDOWN, LONG_COMMANDS };
    const spans = Object.entries(cases).flatMap(([n, c]) => (c.dictation?.spans ?? []).map(([a, b]) => [n, a, b] as const));
    expect(spans.length).toBeGreaterThan(0);
    expect(spans.filter(([, a, b]) => a % 5 !== 0 || !Number.isInteger(b)).map(([n, a, b]) => `${n} ${new Date(a * 1000).toISOString()} to ${new Date(b * 1000).toISOString()}`)).toEqual([]);
  });
});
