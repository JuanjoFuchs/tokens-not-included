// EACH AGENT DRAWS WHEN ITS OWN SHEET IS IN (JJ: "why does the colony take so long to render? Initially, when I
// switched tabs ... I have noticed it in the phone and in the computer"). CB's colony_switch log, its recorded days: a cold
// switch spent a steady 2-3.5 s from TNI's boot to its first painted agent, on desktop and phone alike, because no worker
// was drawn until every generic sheet had landed: the four looks' worker, move and talk atlases (2.2 MB, 16.4 megapixels of
// the 3.2 MB and 21) among them, though an agent with a character of its own is never drawn from them. Now a generic look is
// fetched only when some agent is drawn as it, and an agent joins the floors once the sheet it is drawn from is in.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { canDraw, floorSheets, looksNeeded } from "../src/web/clock";

const named = new Set(["vega", "rigel"]);
/** A texture table: a key with a value has landed, `null` failed, absent is still loading. */
const tex = (t: Record<string, unknown>) => (k: string) => (k in t ? t[k] : undefined);

describe("which generic looks the world needs", () => {
  it("none, when every agent has a character of its own (a named fleet): the 2.2 MB of looks are never fetched", () => {
    expect(looksNeeded([{ lane: "vega", look: "a" }, { lane: "rigel", look: "c" }], named, tex({}))).toEqual([]);
    expect(looksNeeded([{ lane: "vega", look: "a" }], named, tex({ "c-vega": {} }))).toEqual([]);
  });
  it("the look of each agent without a character, once each", () => {
    expect(looksNeeded([{ lane: "worker-x", look: "b" }, { lane: "worker-y", look: "b" }, { lane: "vega", look: "a" }, { lane: "worker-z", look: "d" }], named, tex({})))
      .toEqual(["b", "d"]);
  });
  it("and the look of a named agent whose own still sheet failed, since it is then drawn as that look", () => {
    expect(looksNeeded([{ lane: "vega", look: "a" }], named, tex({ "c-vega": null }))).toEqual(["a"]);
  });
});

describe("whether an agent can be drawn yet", () => {
  it("a named agent draws once its own still sheet is in, with no generic look loaded", () => {
    expect(canDraw("vega", "a", named, tex({ "c-vega": {} }))).toBe(true);
  });
  it("not while its own sheet is still loading", () => {
    expect(canDraw("vega", "a", named, tex({ "w-a": {} }))).toBe(false);
  });
  it("its own sheet failed: drawn as its look once that is in", () => {
    expect(canDraw("vega", "a", named, tex({ "c-vega": null }))).toBe(false);
    expect(canDraw("vega", "a", named, tex({ "c-vega": null, "w-a": {} }))).toBe(true);
  });
  it("an agent without a character draws once its look's still sheet is in", () => {
    expect(canDraw("worker-x", "b", named, tex({}))).toBe(false);
    expect(canDraw("worker-x", "b", named, tex({ "w-b": {} }))).toBe(true);
  });
});

describe("what the floors wait for", () => {
  it("every machine, station and prop of the real colony.json, and no generic look's sheet", () => {
    const meta = JSON.parse(readFileSync(join(__dirname, "..", "web", "art", "colony.json"), "utf8"));
    const files = Object.values(floorSheets(meta));
    expect(files.filter((f) => /^(workers|move|talk)-/.test(f))).toEqual([]);
    for (const m of meta.machines) expect(files).toContain(`machine-${m}.webp`);
    for (const s of meta.stations || []) expect(files).toContain(`station-${s}.webp`);
    expect(files).toContain("prop-cot.webp");
  });
});
