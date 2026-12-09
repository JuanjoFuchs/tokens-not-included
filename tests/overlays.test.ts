// THE OVERLAYS, ONCE PER STEPPED WORLD (src/server/overlays.ts onceEach, wired in main.ts): made at a world's first ask,
// stated as of its own moment, and served with every later ask of that world; a new world makes them again.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { onceEach } from "../src/server/overlays";

describe("onceEach: one make per world", () => {
  it("the same world asked again gets what its first ask made, and nothing is made again", () => {
    let made = 0;
    const of = onceEach((w: { t: number }) => ({ n: ++made, t: w.t }));
    const a = { t: 1 };
    expect(of(a)).toEqual({ n: 1, t: 1 });
    expect(of(a)).toEqual({ n: 1, t: 1 });
    expect(made).toBe(1);
  });
  it("a new world is made for, even one equal in content; two worlds asked in turn are each made once", () => {
    let made = 0;
    const of = onceEach((w: { t: number }) => ({ n: ++made, t: w.t }));
    const a = { t: 1 }, b = { t: 1 };
    expect(of(a).n).toBe(1);
    expect(of(b).n).toBe(2);
    expect([of(a).n, of(b).n, of(a).n]).toEqual([1, 2, 1]);
    expect(made).toBe(2);
  });
});

describe("main.ts serves each stepped world's overlays from onceEach", () => {
  const src = readFileSync(join(__dirname, "..", "src", "server", "main.ts"), "utf8");
  it("made once per stepped world, from the world as stepped, and spread after the voiced world in /world's answer", () => {
    expect(src).toMatch(/const overlaysOf = onceEach\(\(world: World\) => \{/);
    expect(src).toMatch(/body: JSON\.stringify\(\{ \.\.\.world, \.\.\.overlaysOf\(lane\.last!\), \.\.\.\(fallback \? \{ fallback \} : \{\}\) \}\) \};/);
  });
});
