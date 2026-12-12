// WHY THE CONTRACT ISN'T SERVED YET, TRUE AT EVERY STEP: between the follower catching up and the
// first contract document being built, a ?source=contract ask was told "gatherer not caught up: 0 of 0", which was false
// then. Caught up, it says the first document is being built; before, how far it is and since when.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { notReady } from "../src/server/follow";

const T = 1584774000;

describe("the contract's 503 says why, truthfully", () => {
  it("caught up, before the first build: the first gatherer document is being built", () => {
    expect(notReady({ ready: true, seq: 0, target: 0, since: null })).toBe("caught up, the first gatherer document is being built");
  });
  it("not caught up: N of M, since when", () => {
    expect(notReady({ ready: false, seq: 2, target: 3, since: T })).toBe(`gatherer not caught up: 2 of 3, since ${new Date(T * 1000).toISOString()}`);
  });
  it("no snapshot naming a seq: catching up", () => {
    expect(notReady({ ready: false, seq: 0, target: null, since: T })).toBe("catching up on the gatherer's stream");
  });
  it("main.ts's 503 is worded by it", () => {
    const src = readFileSync(join(__dirname, "..", "src", "server", "main.ts"), "utf8");
    expect(src).toMatch(/agent state unavailable: \$\{notReady\(s\)\}/);
  });
});
