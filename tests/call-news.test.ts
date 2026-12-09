// WHETHER A CALL IS NEWS TO THE WORLD (the late-call card; the ruling: "a call seen late in a live
// stream still takes its place in her queue, while a replay of old work at start-up still drops; whatever tells those two
// apart is a pure helper with its own tests"). src/server/queue.ts callIsNews(t0, t, lastT).
import { describe, expect, it } from "vitest";
import { CALL_LATE_S, callIsNews } from "../src/server/queue";

const T = 1793740000;

describe("callIsNews", () => {
  it("seen within CALL_LATE_S of its start: news, at the first document too", () => {
    expect(CALL_LATE_S).toBe(2);
    expect(callIsNews(T - 2, T, null)).toBe(true);
    expect(callIsNews(T - 1, T, T - 1)).toBe(true);
  });
  it("the world's first document: anything seen later is a replay of what came before it", () => {
    expect(callIsNews(T - 2.4, T, null)).toBe(false);
    expect(callIsNews(T - 3600, T, null)).toBe(false);
  });
  it("seen late in a live stream, started after the last look: news (a recorded Read, 2.4 s late)", () => {
    expect(callIsNews(T + 2.6, T + 5, T)).toBe(true);
    expect(callIsNews(T + 30, T + 41, T + 1)).toBe(true);    // (a 40 s gap between documents: the call is still news)
  });
  it("started up to CALL_LATE_S before the last look, which missed it: news; any earlier: old work", () => {
    expect(callIsNews(T - 1.9, T + 5, T)).toBe(true);
    expect(callIsNews(T - 2, T + 5, T)).toBe(false);
    expect(callIsNews(T - 8, T + 2, T)).toBe(false);         // (a first look read in slices: older than the look before)
  });
});
