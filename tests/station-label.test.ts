// A STATION KEEPS ONE NAME, TOUCHED OR ONLY LIT (the story's busy scene: README.md read README while an agent was at it and
// README.md once it left, flipping at each arrival): the world names each station once, its `label`, the same in every
// world whoever stands there; the page draws that label alone (tests/page-rules.test.ts holds it to that).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readContract, withOverlays } from "../src/server/contract-fixture";
import { transform } from "../src/server/world";

const DEMO = join(__dirname, "..", "web", "fixtures", "demo");
const scene = (name: string) => {
  const fx = readContract(DEMO, name)!;
  return withOverlays(transform(fx.docs, JSON.parse(readFileSync(join(DEMO, name, "roster.json"), "utf8"))), fx);
};

describe("a station's name in the world", () => {
  it("is the same in every world of the busy scene, touched or only lit, and keeps its extension", () => {
    const names = new Map<string, Set<string>>(), touched = new Set<string>();
    for (const w of scene("overlay-busy")) for (const s of w.floors.flatMap((f) => f.stations)) {
      (names.get(s.key) ?? names.set(s.key, new Set()).get(s.key)!).add(s.label);
      if (s.touching) touched.add(s.key);
    }
    const readme = "command-bridge|o|README.md";
    expect(touched.has(readme), "README.md is touched in the scene").toBe(true);
    expect([...names.get(readme)!]).toEqual(["README.md"]);
    expect([...names].filter(([, n]) => n.size > 1).map(([k]) => k)).toEqual([]);
  });
});
