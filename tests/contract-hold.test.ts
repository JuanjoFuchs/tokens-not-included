// WITH THE FILE THE SOURCE, THE CONTRACT IS THE STREAM AS OF EACH FILE DOCUMENT'S TIME (AC11 chunk 2: a
// file document read 4.8 s late was paired with a contract document holding a Read from 2.9 s after its date). The
// follower's hold is tested on a stub stream (tests/slow/contract.test.ts, "a follower held at a time"); these pin that
// main.ts holds it: from the start at the start, then at each file document's time, and lets go with no file document.
// The end-to-end check is AC11's both-ways replay of a recorded day (kept private), where the pairing ran.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const MAIN = readFileSync(join(__dirname, "..", "src", "server", "main.ts"), "utf8");

describe("main.ts holds the follower at the file's document time", () => {
  it("from the start, at the start, before the follower starts", () => {
    // (a boolean, so a miss names the rule rather than printing the whole file)
    expect(/if \(SOURCE === "file"\) follower\.holdUntil\(Date\.now\(\) \/ 1000\);\s*\n\s*follower\.start\(\);/.test(MAIN), "the start hold, just before follower.start()").toBe(true);
  });
  // (at the file document it is built at, `pairTarget`'s, the newest the read covers: AC11; tested in
  // tests/read-covers.test.ts)
  it("at the file document it builds at, or the newest, or not at all with none, before the contract is built", () => {
    const at = MAIN.indexOf("if (target) follower.holdUntil(target.t);"), none = MAIN.indexOf("else follower.holdUntil(fileDoc ? fileDoc.t : Infinity);");
    expect(at).toBeGreaterThan(0);
    expect(none).toBeGreaterThan(at);
    expect(none).toBeLessThan(MAIN.indexOf("const doc = build(follower.mem, { now: t, bridge,"));
  });
});
