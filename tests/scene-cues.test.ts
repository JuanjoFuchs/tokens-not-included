// A STAGED SCENE'S PINNED CARD AND TIME-LAPSE (JJ, "the stations where we zoom in show the hover screen
// of that overlay"; the git scene: "accelerate the timeline"): the cues read off the url, the card's last hour
// asked of the scene and never the live gatherer, and the lapse only on a staged scene.
import { describe, expect, it } from "vitest";
import { lapseAt } from "../src/web/clock";
import { pinAvoid, pinPlace } from "../src/web/insets";
import { BUILT, cardCuesOf, cardOnAt, cardScaleOf, cardUrl, panelKeys } from "../src/web/power";

describe("&card=: the pinned card's cues", () => {
  it("reads on and off cues in time order, dropping anything else", () => {
    expect(cardCuesOf("?card=off@20,on@6,maybe@3,on@x,on@")).toEqual([{ on: true, at: 6 }, { on: false, at: 20 }]);
    expect(cardCuesOf("?card=on")).toEqual([{ on: true, at: 0 }]);
    expect(cardCuesOf("?contract=x")).toEqual([]);
  });

  it("is pinned from an on cue to the next off, never before the first", () => {
    const cues = cardCuesOf("?card=on@6,off@20");
    expect([0, 5.99, 6, 19.99, 20, 30].map((t) => cardOnAt(cues, t))).toEqual([false, false, true, true, false, false]);
    expect(cardOnAt([], 10)).toBe(false);
  });
});

describe("&panel= and the pinned card's size (no worms icon in the set; the card readable on a phone)", () => {
  it("shows the buttons a staged scene names, in the panel's order; all of them without it, and always live", () => {
    expect(panelKeys("?contract=x&panel=9,7,8", true)).toEqual(["7", "8", "9"]);
    expect(panelKeys("?contract=x&panel=7,zero", true)).toEqual(["7"]);
    expect(panelKeys("?contract=x", true)).toEqual([...BUILT]);
    expect(panelKeys("?panel=7", false)).toEqual([...BUILT]);
  });

  it("draws a staged scene's pinned card twice the hover's size, and every other card as it was", () => {
    expect(cardScaleOf("?contract=x&card=on@8", true)).toBe(2);
    expect(cardScaleOf("?contract=x", true)).toBe(1);
    expect(cardScaleOf("?contract=x&card=off@3", true)).toBe(1);
    expect(cardScaleOf("?card=on@8", false)).toBe(1);
  });
});

describe("a pinned card stands beside its station, clear of the agent", () => {
  const card = { w: 400, h: 260 }, canvas = { w: 1920, h: 1080 };
  it("right of the station, its top at the station's top, never over the station's span", () => {
    const p = pinPlace({ x0: 800, x1: 1130, y: 330, y1: 690 }, card, canvas);
    expect(p.left).toBeGreaterThan(1130);
    expect(p.top).toBe(330);
  });
  it("left of it when the right has no room, still clear of the span; inside the canvas at every edge", () => {
    const p = pinPlace({ x0: 1300, x1: 1700, y: 1000, y1: 1080 }, card, canvas);
    expect(p.left + card.w).toBeLessThan(1300);
    expect(p.top + card.h).toBeLessThanOrEqual(canvas.h);
  });
});

describe("a pinned card takes the side clear of the floor's furniture (the heat card over the README bookcase)", () => {
  const card = { w: 400, h: 150 }, canvas = { w: 1920, h: 1080 };
  // (the heat still at 9.2 s: sirius's CLI.PY station, the README bookcase right of it, open wall left of it)
  const ST = { x0: 790, x1: 1130, y: 330, y1: 690 }, BOOKCASE = { x0: 1280, x1: 1600, y0: 320, y1: 690 };
  it("left when the right side holds a station and the left is clear", () => {
    const p = pinPlace(ST, card, canvas, [BOOKCASE]);
    expect(p.left + card.w).toBeLessThanOrEqual(ST.x0);
  });
  it("right when both sides are clear, or both covered as much", () => {
    expect(pinPlace(ST, card, canvas, []).left).toBeGreaterThanOrEqual(ST.x1);
    const mirror = { x0: 320, x1: 640, y0: 320, y1: 690 };
    expect(pinPlace(ST, card, canvas, [BOOKCASE, mirror]).left).toBeGreaterThanOrEqual(ST.x1);
  });
  it("the side covering less wins when both hold something", () => {
    const small = { x0: 700, x1: 760, y0: 330, y1: 400 };   // (a sliver left)
    expect(pinPlace(ST, card, canvas, [BOOKCASE, small]).left + card.w).toBeLessThanOrEqual(ST.x0);
  });
  it("what it keeps clear of: the floor's other stations and agents, never its own station or agent", () => {
    const b = { x0: 0, x1: 1, y0: 0, y1: 1 };
    const things = [{ key: "cli.py", floor: 2, ...b }, { key: "readme", floor: 2, ...b }, { key: "agent|sirius", floor: 2, ...b }, { key: "agent|vega", floor: 2, ...b }, { key: "model.ts", floor: 3, ...b }];
    expect(pinAvoid(things, 2, ["cli.py", "agent|sirius"])).toHaveLength(2);
  });
});

describe("a card's last hour comes from the scene drawn", () => {
  it("live, the url as it was", () => {
    expect(cardUrl("./power?station=a", "", 1_796_000_123)).toBe("./power?station=a");
    expect(cardUrl("./heat?agent=vega", "?agents=demo", 1_796_000_123)).toBe("./heat?agent=vega");
  });

  it("in a contract scene, that scene at the world's time, rounded down to 10 s so a held card asks again only as it moves", () => {
    expect(cardUrl("./heat?agent=sirius", "?contract=overlay-heat&follow=sirius@6", 1_796_000_017.5))
      .toBe("./heat?agent=sirius&contract=overlay-heat&t=1796000010");
    expect(cardUrl("./power?station=a", "?contract=overlay-power", null)).toBe("./power?station=a");
  });
});

describe("&lapse=: a staged scene's time-lapse", () => {
  it("its factor on a staged scene; 1 for none, a bad one, or live whatever the url says", () => {
    expect(lapseAt("?contract=overlay-git&lapse=600", true)).toBe(600);
    expect(lapseAt("?contract=overlay-git&lapse=0.5", true)).toBe(0.5);
    expect(["", "?lapse=", "?lapse=0", "?lapse=-3", "?lapse=x"].map((q) => lapseAt(q, true))).toEqual([1, 1, 1, 1, 1]);
    expect(lapseAt("?lapse=600", false)).toBe(1);
  });
});
