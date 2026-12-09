// A FILE DOCUMENT'S CONTRACT WAITS FOR THE STREAM'S READ (AC11 chunk 1: an agent's `say`, read from the log by
// the file at its 712.473 document, reached the stream's follower only after the contract of that time was built, so the
// pair differed by latency alone). The contract for a file document at `t` is built only once the stream has read the logs
// at or after `t`: then everything the file had read is in the stream (the follower's hold keeps what came after `t` out).
// A gatherer that sends no reads (an older one) falls back to the hold alone, as before.
// ...AND NEVER WAITS FOREVER: a stalled stream loop or a quiet follower leaves the read below every new file
// document, and /both froze with no contract document at all. Past READ_MAX_S behind, the contract is built anyway and the
// pair says it wasn't covered, so the comparison sees a gap, not nothing.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { coverage, pairTarget, READ_MAX_S } from "../src/server/follow";

const T = 1584774000.473;

describe("the stream's read and a file document's time", () => {
  it("a read at or after the document's time covers it", () => {
    expect(coverage(T + 0.03, T)).toBe("covered");
    expect(coverage(T, T)).toBe("covered");
  });
  it("a read before it waits: what the file read may still be on its way", () => {
    expect(coverage(T - 0.6, T)).toBe("waiting");
    expect(coverage(T - READ_MAX_S, T)).toBe("waiting");
  });
  it("a read more than READ_MAX_S behind is given up on: built, and the pair says it wasn't covered", () => {
    expect(READ_MAX_S).toBe(10);
    expect(coverage(T - READ_MAX_S - 0.5, T)).toBe("uncovered");
  });
  it("no read ever heard (a gatherer that sends none): covered, the hold alone as before", () => {
    expect(coverage(null, T)).toBe("covered");
  });
  it("main.ts builds the contract at the file document its read covers, holds the follower there, and the pair says so", () => {
    const main = readFileSync(join(__dirname, "..", "src", "server", "main.ts"), "utf8");
    expect(/pairTarget\(seen\.map\(\(e\) => e\.doc\.t\), follower\.status\(\)\.readAt, built\?\.doc\.t \?\? -Infinity\)/.test(main), "the build asks the read, over the documents kept").toBe(true);
    expect(/follower\.holdUntil\(target\.t\)/.test(main), "held at the document it builds").toBe(true);
    expect(/covered: builtCovered/.test(main), "the pair says whether it was covered").toBe(true);
    // (found: built at an older document than the newest, the pair's file world is the one stepped at that
    // document, kept beside it, never the file's newest world)
    expect(/worlds: \{ contract: lanes\.contract\.last!, file: at\.world \}/.test(main), "the pair's file world is its own document's").toBe(true);
    expect(/seen\.push\(\{ doc: fileDoc, world: lanes\.file\.last \}\)/.test(main), "each document kept with the world stepped at it").toBe(true);
  });
});

// THE NEWEST DOCUMENT THE READ COVERS, NOT THE NEWEST (AC11: 11 of 19 uncredited samples).
// Built only at the newest file document, and only once the read covered it, the contract waited while the file's tick and
// the stream's step ran once a second each, the step a fraction before the tick: every newest document was just past the
// read, so nothing was built (holes of 3-19 s, the file building one a second), and never READ_MAX_S behind, so never given
// up on either. The contract dated what changed in the hole late. Now it is built at the newest kept document the read
// covers, so in step it is one document behind, never none.
describe("which file document a contract is built at", () => {
  // twelve documents a second apart, the stream's step 0.1 s before each tick: the read always just short of the newest
  const ring = Array.from({ length: 12 }, (_, k) => T + k), locked = ring.at(-1)! - 0.1;
  it("phase-locked: the newest one the read covers, one behind the newest, never none", () => {
    expect(coverage(locked, ring.at(-1)!)).toBe("waiting");                 // (the old rule, the newest only: waits forever)
    expect(pairTarget(ring, locked, -Infinity)).toEqual({ t: ring.at(-2), read: "covered" });
  });
  it("only one newer than the last built: the next one, or wait for it", () => {
    expect(pairTarget(ring, locked, ring.at(-2)!)).toEqual({ t: ring.at(-1), read: "waiting" });
    expect(pairTarget(ring, ring.at(-1)!, ring.at(-2)!)).toEqual({ t: ring.at(-1), read: "covered" });
  });
  it("none covered and the read more than READ_MAX_S behind the newest: the newest, uncovered", () => {
    expect(pairTarget(ring, T - 0.5, -Infinity)).toEqual({ t: ring.at(-1), read: "uncovered" });
  });
  it("none covered, the read within READ_MAX_S: wait, at the oldest one still to build (so the hold never runs past it)", () => {
    expect(pairTarget(ring.slice(5), T + 4.5, -Infinity)).toEqual({ t: T + 5, read: "waiting" });
  });
  it("no read ever heard: the newest, covered (the hold alone, as before)", () => {
    expect(pairTarget(ring, null, -Infinity)).toEqual({ t: ring.at(-1), read: "covered" });
  });
  it("nothing newer than the last built: none", () => {
    expect(pairTarget(ring, ring.at(-1)!, ring.at(-1)!)).toBeNull();
  });
});
