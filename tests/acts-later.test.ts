// NO RUN OR ACTION SHEET BEFORE THE FIRST AGENT IS DRAWN (the app.js card): a phone's cold boot drew
// its first agent once the floors' 951 KB and its still were in, while mount had also sent the up agents' run and action
// sheets (about 2.7 MB) at high priority down the same link. Rooms first stays as JJ asked (colony.ts: the rooms, then the
// rest); only the cast's run and actions wait, until anyone is drawn. The decision is clock.ts's `sheetsToAsk`; the page's
// wiring is pinned below, since only a browser run (cold_boot's request order) shows it working end to end.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sheetsFor, sheetsToAsk } from "../src/web/clock";

const named = new Set(["vega", "rigel"]), acts = new Set(["vega"]);
const keys = (s: [string, string][]) => s.map(([k]) => k);

describe("which of a lane's sheets the page asks for now", () => {
  it("before anyone is drawn: only an awake agent's still, never its run or its actions", () => {
    expect(keys(sheetsToAsk("vega", true, named, acts, false))).toEqual(["c-vega"]);
    expect(keys(sheetsToAsk("rigel", true, named, acts, false))).toEqual(["c-rigel"]);
  });
  it("once anyone is drawn: everything the lane is drawn from, as sheetsFor says", () => {
    expect(sheetsToAsk("vega", true, named, acts, true)).toEqual(sheetsFor("vega", true, named, acts));
    expect(keys(sheetsToAsk("vega", true, named, acts, true))).toEqual(["c-vega", "cm-vega", "ca-vega"]);
  });
  it("a sleeper: its still either way; a generic worker: nothing either way", () => {
    for (const drawn of [false, true]) {
      expect(keys(sheetsToAsk("vega", false, named, acts, drawn))).toEqual(["c-vega"]);
      expect(sheetsToAsk("altair", true, named, acts, drawn)).toEqual([]);
    }
  });
  it("a staged scene's cast (full): everything at once, before anyone is drawn", () => {
    expect(sheetsToAsk("vega", true, named, acts, false, true)).toEqual(sheetsFor("vega", true, named, acts));
  });
});

describe("the page asks through it, and flips once the first agent is placed", () => {
  const colony = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
  it("wantArt asks for what sheetsToAsk names, by whether anyone is drawn yet", () => {
    expect(colony).toContain("const need = sheetsToAsk(lane, awake, charOf, actsOf, firstDrawn, full);");
    expect(colony).not.toMatch(/\bsheetsFor\(/);
  });
  it("the first agent placed flips it, asks again for everyone on the model, and lets the rest load", () => {
    // (other first-placement lines may sit between, frames-after-agent's anyoneDrawn among them, merged)
    expect(colony).toMatch(/if \(placed\.length\) mark\("agent"\);[^\n]*\r?\n(?:\s*if \(placed\.length\)[^\n]*\r?\n)*\s*if \(placed\.length && !firstDrawn\) \{ firstDrawn = true; for \(const w of model\.workers\) wantArt\(characterOf\(w\), w\.at\.room !== "sleep"\); restDue\(\); \}/);
  });
  it("the sleepers' sheets wait for the floors, every floor sheet and the first draw", () => {
    expect(colony).toContain("function restDue() { if (isReady && restIn && firstDrawn && !restStarted) { restStarted = true; void loadTheRest(); } }");
    expect([...colony.matchAll(/void loadTheRest\(\)/g)]).toHaveLength(1);
  });
  it("a staged scene asks for its cast whole", () => {
    expect(colony).toContain("for (const c of cast) wantArt(characterOf(c), c.awake, true);");
  });
});
