// /world SAYS WHEN IT FALLS BACK (slice 2): with the contract the setting and the follower not caught up, /world
// answers from the file reader. No notice for JJ (the file's view is correct data, a banner would be noise), but a
// `fallback` field the checks and agents can read: why, how far (N of M) and since when.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fallbackOf } from "../src/server/follow";

const behind = { ready: false, seq: 2, target: 3, since: 1793740000 };

describe("a world served from the file reader says why", () => {
  it("contract the setting, served from the file while not caught up: the reason, N of M and since", () => {
    expect(fallbackOf("contract", "file", behind)).toEqual({ reason: `gatherer not caught up: 2 of 3, since ${new Date(1793740000 * 1000).toISOString()}`,
      seq: 2, target: 3, since: 1793740000 });
  });
  it("with no snapshot naming a seq: catching up", () => {
    expect(fallbackOf("contract", "file", { ...behind, target: null })?.reason).toBe("catching up on the gatherer's stream");
  });
  it("the file asked for by name under the contract setting: no fallback, it's what was asked for", () => {
    expect(fallbackOf("contract", "file", behind, "file")).toBeNull();
    expect(fallbackOf("contract", "file", behind, null)).not.toBeNull();
  });
  it("served from its setting, or the file the setting: no fallback", () => {
    expect(fallbackOf("contract", "contract", { ...behind, ready: true })).toBeNull();
    expect(fallbackOf("file", "file", behind)).toBeNull();
  });
  it("main.ts puts it on the live /world it serves", () => {
    const src = readFileSync(join(__dirname, "..", "src", "server", "main.ts"), "utf8");
    expect(src).toMatch(/fallbackOf\(SOURCE, from, follower\.status\(\), askedFor/);
  });
});
