// A PIECE OF WORK'S OWN TIME (src/server/own-time.ts): the stopwatch the server times each live world with, on a clock the
// test moves. What it must leave out is the wait: the server's time on a /world is its own two halves around the read of
// Command Bridge's voice, never that read. The real server's use of it is held by tests/slow/agents.test.ts (AC7), where
// the voice read is made slow and the time told must not grow with it.
import { describe, expect, it } from "vitest";
import { ownTime, tallied } from "../src/server/own-time";

function clock() {
  let t = 1000;
  return { now: () => t, pass: (ms: number) => { t += ms; } };
}

describe("a piece of work's own time", () => {
  it("counts from its making to its end, and nothing of a wait between a pause and a resume", () => {
    const c = clock(), w = ownTime(c.now);
    c.pass(3);
    w.pause();
    c.pass(500);      // (the wait)
    w.resume();
    c.pass(4);
    expect(w.end()).toBe(7);
  });

  it("counts everything when nothing was waited on, and several waits are each left out", () => {
    const c = clock(), plain = ownTime(c.now);
    c.pass(12);
    expect(plain.end()).toBe(12);
    const w = ownTime(c.now);
    for (const [work, wait] of [[1, 100], [2, 200], [3, 300]]) { c.pass(work); w.pause(); c.pass(wait); w.resume(); }
    expect(w.end()).toBe(6);
  });

  it("a pause or a resume twice in a row changes nothing, and an end while paused adds nothing", () => {
    const c = clock(), w = ownTime(c.now);
    c.pass(5);
    w.pause(); c.pass(50); w.pause(); c.pass(50);
    w.resume(); c.pass(2); w.resume(); c.pass(1);
    w.pause(); c.pass(1000);
    expect(w.end()).toBe(8);
    c.pass(1000);
    expect(w.end()).toBe(8);     // (ended: time passing after it is not its work)
  });

  it("tallies each run: how many, the last, the longest and the sum", () => {
    const t = [4, 9, 2].reduce(tallied, { n: 0, last: 0, max: 0, total: 0 });
    expect(t).toEqual({ n: 3, last: 2, max: 9, total: 15 });
  });
});
