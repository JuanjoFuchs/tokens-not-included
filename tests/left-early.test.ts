// A GATHERER'S START IS MADE AGAIN ONLY WHEN IT LEFT BEFORE ANY FOLLOWER REACHED IT (tests/left-early.ts, used by
// tests/slow/gatherer-exit.test.ts). A retry on any failure hid an early exit up to five times and swallowed a refused
// follow; here each thing that is not "left at its grace, with nobody on it" is held to fail the case at once.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { leftBeforeFollowed } from "./left-early";

const LEFT = "tni-agents: no server for 2 s, and a server started this gatherer: leaving\n";

describe("whether a gatherer left before a follower reached it", () => {
  it("yes: the follow failed with nobody on it yet, and the gatherer ended by its own rule, exit 0 with its word for why", () => {
    expect(leftBeforeFollowed({ followFailed: true, held: 0, exitCode: 0, out: `http://127.0.0.1:1/\n${LEFT}` })).toBe(true);
  });
  it("no: it left while every follower held it, which is the fault the case is there to catch", () => {
    expect(leftBeforeFollowed({ followFailed: false, held: 2, exitCode: 0, out: LEFT })).toBe(false);
  });
  it("no: it left with one follower of two on it, the second refused: it left while followed all the same", () => {
    expect(leftBeforeFollowed({ followFailed: true, held: 1, exitCode: 0, out: LEFT })).toBe(false);
  });
  it("no: it ended any other way, a crash or a loop gone, whatever it had said", () => {
    expect(leftBeforeFollowed({ followFailed: true, held: 0, exitCode: 3, out: LEFT })).toBe(false);
    expect(leftBeforeFollowed({ followFailed: true, held: 0, exitCode: null, out: LEFT })).toBe(false);
  });
  it("no: it ended with exit 0 and never said it was leaving for want of a server", () => {
    expect(leftBeforeFollowed({ followFailed: true, held: 0, exitCode: 0, out: "http://127.0.0.1:1/\n" })).toBe(false);
  });
  // (the rule is only as good as what it is told: the slow case must hand it the followers it really had on, and the
  // process's own exit code and words, never a number written in)
  it("the slow case hands the rule how many followers were on the gatherer", () => {
    const slow = readFileSync(join(import.meta.dirname, "slow", "gatherer-exit.test.ts"), "utf8");
    expect(slow).toContain("leftBeforeFollowed({ followFailed: true, held: held.length, exitCode: g.proc.exitCode, out: g.out() })");
  });
});
