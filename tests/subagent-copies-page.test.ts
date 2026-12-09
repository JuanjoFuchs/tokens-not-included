// THE PAGE DRAWS A COPY AS THE WORLD SAYS (the page decides nothing): a copy is its parent's character, in its parent's
// hue, at the size the world gives it (`copy.scale`), with its tool, shown always (`copy.pinned`), and no name tag; a click
// on it follows the lane the world names (`copy.follow`). The page's own part is art only: which
// sheet and hue a lane is drawn in, so a copy takes its parent's (`copy.of`) where any other worker takes its own lane's.
import { describe, expect, it } from "vitest";
import { labelShown } from "../src/web/layout";
import { clickLane, lookOf, parseWorld, worldModel, type World } from "../src/web/world";

const T = 1793740000;
const world = (copy: object): World => ({
  t: T,
  floors: [{ key: "shop", label: "shop", stations: [{ key: "shop|o|src/cart.ts", art: "machine:script", label: "cart.ts", lit: true, touching: "cart.ts", shares: { vega: 1 } }] }],
  agents: [
    { lane: "vega", color: "#4f8fe0", at: "cafe", since: T - 40, arrive: T - 40, action: null, hold: false, waiting: false, thinking: false, context: null },
    { lane: "vega/a1", color: "#4f8fe0", at: { floor: "shop", station: "shop|o|src/cart.ts", pose: "vwrite" }, since: T - 1, arrive: T - 1, action: null, hold: false, waiting: false,
      thinking: false, context: null, copy } as World["agents"][number],
  ],
  beds: 2,
});
const COPY = { of: "vega", id: "a1", scale: 0.5, tool: "Edit", pinned: true, follow: "vega" };

describe("a sub-agent's copy on the page", () => {
  it("is drawn as its parent's character and hue, at the world's scale, with its tool", () => {
    const m = worldModel(parseWorld(world(COPY)), 0, { hues: { vega: "#123456" } });
    const c = m.workers.find((w) => w.lane === "vega/a1")! as (typeof m.workers)[number] & { copy?: object };
    expect(c.look).toBe(lookOf("vega"));
    expect(c.color).toBe("#123456");
    expect(c.copy).toEqual({ of: "vega", scale: 0.5, tool: "Edit", pinned: true, follow: "vega" });
  });
  // A CLICK ON A COPY FOLLOWS ITS PARENT (the roster has no copies, and a copy is gone when it ends): the
  // lane it follows is the world's (`copy.follow`), so the page decides nothing; any other agent a click follows itself
  it("follows the lane the world names for a copy on a click, and an agent itself otherwise", () => {
    const m = worldModel(parseWorld(world(COPY)));
    expect(m.workers.map(clickLane)).toEqual(["vega", "vega"]);
    expect(clickLane({ lane: "vega/a1", copy: { follow: "elsewhere" } })).toBe("elsewhere");
  });
  it("refuses a copy whose click follows no lane of the world, or another copy", () => {
    const { follow: _f, ...unsaid } = COPY;
    expect(() => parseWorld(world(unsaid))).toThrow(/vega\/a1: copy/);
    expect(() => parseWorld(world({ ...COPY, follow: "nobody" }))).toThrow(/vega\/a1: copy/);
    expect(() => parseWorld(world({ ...COPY, follow: "vega/a1" }))).toThrow(/vega\/a1: copy/);
  });
  // THE TOOL CHIP SHOWS ALWAYS (the owner's goal is transparency; the approved mock): a plate the world pins is shown with
  // no hover, on a phone too, where an agent's name plate waits for a hover or a tap. Whether it is pinned is the world's
  it("shows a pinned plate with no hover, where a name plate stays hidden", () => {
    const at = { kind: "worker" as const, followed: false, revealed: false, hovered: false, linePx: 20 };
    expect([labelShown({ ...at, narrow: false, pinned: true }), labelShown({ ...at, narrow: true, pinned: true })]).toEqual([true, true]);
    expect([labelShown({ ...at, narrow: false }), labelShown({ ...at, narrow: false, pinned: false })]).toEqual([false, false]);
  });
  it("refuses a copy that doesn't say whether its tool is pinned", () => {
    const { pinned: _p, ...unsaid } = COPY;
    expect(() => parseWorld(world(unsaid))).toThrow(/vega\/a1: copy/);
  });
  it("refuses a copy of a lane the world doesn't have, or a scale outside (0, 1]", () => {
    expect(() => parseWorld(world({ ...COPY, of: "nobody" }))).toThrow(/vega\/a1: copy/);
    expect(() => parseWorld(world({ ...COPY, scale: 0 }))).toThrow(/vega\/a1: copy/);
    expect(() => parseWorld(world({ ...COPY, scale: 2 }))).toThrow(/vega\/a1: copy/);
  });
});
