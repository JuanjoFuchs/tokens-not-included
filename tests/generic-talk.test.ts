// A GENERIC WORKER TALKS WITH ITS OWN ROWS (JJ, on the sprite redraw choices: "Yes, go."):
// the four generic looks have a talk sheet now (talk-<look>.webp: talking, nodding, standing still, side on). Before it a
// generic worker with no talk art held its walk row's first frame for talk, nod, radio and think (the stopgap for JJ's
// "[the worker] still talks in a running position"). With the sheet it talks and nods, a radio to the user uses talk and nod as a
// character without radio rows does, and its other stand-ins stand still on the sheet's third row.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { genericTalkRow, GENERIC_TALK_ROWS, orNullAfter, STAND_IN } from "../src/web/layout";

describe("a sheet that hangs degrades like a missing one", () => {
  it("answers in time: its value", async () => {
    expect(await orNullAfter(Promise.resolve("tex"), 50)).toBe("tex");
  });
  it("never answers: null after the bound, so ready isn't held", async () => {
    expect(await orNullAfter(new Promise<string>(() => {}), 50)).toBeNull();
  });
  it("the page's generic looks go through it; its floor sheets wait no longer than that either (colony.ts)", () => {
    const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
    expect(src).toMatch(/new LookBook\([^;]*orNullAfter\(load\(n\), REST_LOAD_MS\)/);
    // (a floor sheet later than the bound is still drawn when it comes: tests/load-order.test.ts)
    expect(src).toMatch(/restLoaded = [^\n]*\r?\n\s*\.then\(\(\) => Promise\.all\([^\n]*sheetLoad\(\(\) => load\(n\), [^\n]*, REST_LOAD_MS\)/);
  });
});

describe("a generic worker's row on its talk sheet", () => {
  it("the sheet's rows, in order", () => expect(GENERIC_TALK_ROWS).toEqual(["talk", "nod", "still"]));
  it("talks and nods in a meeting", () => {
    expect(genericTalkRow("talk", true)).toBe("talk");
    expect(genericTalkRow("nod", true)).toBe("nod");
  });
  it("on its radio: talk while it speaks to the user, nod while it listens", () => {
    expect(genericTalkRow("radio_talk", true)).toBe("talk");
    expect(genericTalkRow("radio_listen", true)).toBe("nod");
  });
  it("every other pose it stood in for stands still, side on", () => {
    for (const p of [...STAND_IN].filter((p) => !["talk", "nod", "radio_talk", "radio_listen"].includes(p))) expect(genericTalkRow(p, true), p).toBe("still");
  });
  it("a pose it has art for elsewhere isn't its: fix, walk, sleep stay on the still atlas", () => {
    for (const p of ["fix", "walk", "sleep", "coffee", "handup", "climb"]) expect(genericTalkRow(p, true), p).toBeNull();
  });
  it("without the sheet loaded, nothing: the stand-in rule holds, as before", () => {
    expect(genericTalkRow("talk", false)).toBeNull();
  });
});
