// THE LOOK BOOK (src/web/looks.ts): the page asks it whether an agent can be drawn, and reads each look's sheets and a shot's
// readiness from it alone. The plants on sheet-ready each land here now: W1 no look ever asked for, W2 a landed
// look never joining `looks`, W3 a shot not waiting for looks; and the edge: nothing asked for before the floors are drawn.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { castOf } from "../src/web/clock";
import { LookBook } from "../src/web/looks";
import { lookOf } from "../src/web/world";

const named = new Set(["vega"]);
function book(cells = { move: true, talk: true }, fails: string[] = []) {
  const tex: Record<string, unknown> = {}, asked: string[] = [];
  let redraws = 0;
  const b = new LookBook(tex, named, cells, (file) => { asked.push(file); return Promise.resolve(fails.includes(file) ? null : { file }); }, () => { redraws++; });
  return { b, tex, asked, redraws: () => redraws };
}
const settle = () => new Promise((r) => setTimeout(r, 0));
const gen = { lane: "worker-x", look: "b" }, vega = { lane: "vega", look: "a" };

describe("the look book", () => {
  it("asks for nothing before the floors are drawn: the rooms come first", async () => {
    const { b, asked } = book();
    expect(b.drawable(gen)).toBe(false);
    await settle();
    expect(asked).toEqual([]);
  });

  it("W1: once the floors are drawn, a generic agent's look is asked for, all its sheets, once", async () => {
    const { b, asked } = book();
    b.floorsDrawn([gen]);
    b.drawable(gen); b.drawable(gen);
    await settle();
    expect(asked).toEqual(["workers-b.webp", "move-b.webp", "talk-b.webp"]);
  });

  it("W1: a generic agent who comes in after the floors are drawn has its look asked for when the page asks to draw it", async () => {
    const { b, asked } = book();
    b.floorsDrawn([]);
    expect(b.drawable(gen)).toBe(false);
    await settle();
    expect(asked).toEqual(["workers-b.webp", "move-b.webp", "talk-b.webp"]);
  });

  it("W2: a landed look joins looks, moves and talks, the page is told to redraw, and the agent is drawable", async () => {
    const { b, redraws } = book();
    b.floorsDrawn([gen]);
    await settle();
    expect(b.looks.b).toEqual({ file: "workers-b.webp" });
    expect(b.moves.b).toEqual({ file: "move-b.webp" });
    expect(b.talks.b).toEqual({ file: "talk-b.webp" });
    expect(redraws()).toBe(3);
    expect(b.drawable(gen)).toBe(true);
  });

  it("W3: a shot waits until every look shown has settled, and a failed sheet counts as settled", async () => {
    const { b } = book(undefined, ["talk-b.webp"]);
    expect(b.settled([gen])).toBe(false);
    b.floorsDrawn([gen]);
    expect(b.settled([gen])).toBe(false);
    await settle();
    expect(b.settled([gen])).toBe(true);
    expect(b.talks.b).toBeUndefined();
  });

  it("a named agent never asks for a look: an all-named fleet fetches none", async () => {
    const { b, asked, tex } = book();
    tex["c-vega"] = {};
    b.floorsDrawn([vega]);
    expect(b.drawable(vega)).toBe(true);
    expect(b.settled([vega])).toBe(true);
    await settle();
    expect(asked).toEqual([]);
  });

  // A FACE (src/server/faces.ts): an agent with no character of its own, given one of the cast's to be drawn as
  it("an agent given a character's face is drawn from that character's sheet, and asks for no look", async () => {
    const { b, asked, tex } = book();
    const faced = { lane: "worker-x", look: "b", face: "vega" };
    b.floorsDrawn([faced]);
    expect(b.drawable(faced)).toBe(false);          // (the character's sheet still loading: never drawn as its look meanwhile)
    tex["c-vega"] = {};
    expect(b.drawable(faced)).toBe(true);
    expect(b.settled([faced])).toBe(true);
    await settle();
    expect(asked).toEqual([]);
  });

  it("and as its own look when that character's sheet fails: the look is asked for, and a shot waits for it", async () => {
    const { b, asked, tex } = book();
    const faced = { lane: "worker-x", look: "b", face: "vega" };
    b.floorsDrawn([]);
    tex["c-vega"] = null;
    expect(b.settled([faced])).toBe(false);
    expect(b.drawable(faced)).toBe(false);
    await settle();
    expect(asked).toEqual(["workers-b.webp", "move-b.webp", "talk-b.webp"]);
    expect(b.drawable(faced)).toBe(true);
    expect(b.settled([faced])).toBe(true);
  });

  it("a staged scene asks for the looks its cast is drawn as, and waits for them", async () => {
    const { b, asked } = book({ move: false, talk: false });
    const looksIn = b.forCast([gen, vega]);
    expect(looksIn()).toBe(false);
    await settle();
    expect(asked).toEqual([`workers-${lookOf("worker-x")}.webp`]);
    expect(looksIn()).toBe(true);
  });

  it("a named member whose own sheet then fails has its look asked for, and the scene waits for it", async () => {
    const { b, asked, tex } = book({ move: false, talk: false });
    const looksIn = b.forCast([vega]);
    expect(looksIn()).toBe(true);
    tex["c-vega"] = null;
    expect(looksIn()).toBe(false);
    await settle();
    expect(asked).toEqual([`workers-${lookOf("vega")}.webp`]);
    expect(looksIn()).toBe(true);
  });
});

// THE COLD BOOT'S RACE (cold_boot): in 3 of 5 runs all 12 generic sheets were fetched
// before the first agent drew, and all five were drawn later than before (784 -> 1725 ms). The scene's cast (castReady, at the
// page's `ready`) asked for EVERY look once any member had no character of its own, though each is drawn as the one look its
// lane fixes; whether those 12 fetches went out before the named sheets landed was the race. Here the named sheets are still
// loading when the cast is asked for, as in the runs that lost it.
describe("the cold-boot scene's cast", () => {
  it("asks for the one look its generic member is drawn as, not all twelve sheets", async () => {
    const root = join(__dirname, "..", "web");
    const scene = JSON.parse(readFileSync(join(root, "fixtures", "world", "cold-boot-cast.json"), "utf8"));
    const named = new Set<string>(JSON.parse(readFileSync(join(root, "cast", "colony.json"), "utf8")).characters);
    const meta = JSON.parse(readFileSync(join(root, "art", "colony.json"), "utf8"));
    const asked: string[] = [];
    const b = new LookBook({}, named, { move: !!meta.move_cell, talk: !!meta.talk_cell }, (f) => { asked.push(f); return Promise.resolve({}); }, () => {});
    b.floorsDrawn([]);
    const cast = castOf(scene);
    expect(cast.filter((c) => !named.has(c.lane)).map((c) => c.lane)).toEqual(["worker-x"]);
    b.forCast(cast);
    await settle();
    expect(asked.sort()).toEqual(b.sheetsOf(lookOf("worker-x")).map(([, f]) => f).sort());
  });
});
