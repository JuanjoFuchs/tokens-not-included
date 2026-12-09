// A GENERIC WORKER THINKS TOO (JJ: "others that don't work well or don't think in the right pose"): an
// agent thinking with no tool running drew its think row only if it had a character of its own (`act_have`, filled only for
// the named cast), so a generic worker kept its last station's work pose, or its coffee. A look whose talk sheet carries a
// fourth row, `think` (colony.json `talk_rows`, from think-<look>.png, made by the art pipeline), draws it while it
// thinks; a look without one goes on as before.
import { describe, expect, it } from "vitest";
import { genericTalkRow, GENERIC_TALK_ROWS, poseOf, talkCell, talkRowsOf, thinksAs } from "../src/web/layout";

const WITH_THINK = [...GENERIC_TALK_ROWS, "think"] as const;

describe("a generic worker's think row", () => {
  it("the talk sheet's rows come from colony.json, the original three without it", () => {
    expect(talkRowsOf({})).toEqual(["talk", "nod", "still"]);
    expect(talkRowsOf({ talk_rows: ["talk", "nod", "still", "think"] })).toEqual(["talk", "nod", "still", "think"]);
  });

  it("thinking, a generic look with a think row draws it; without one it stands still as before", () => {
    expect(genericTalkRow("think", true, WITH_THINK)).toBe("think");
    expect(genericTalkRow("think", true, GENERIC_TALK_ROWS)).toBe("still");
    expect(genericTalkRow("think", true)).toBe("still");
    // (its sheet not loaded: the still atlas, as before)
    expect(genericTalkRow("think", false, WITH_THINK)).toBeNull();
    // (the other rows are where they were)
    expect(genericTalkRow("talk", true, WITH_THINK)).toBe("talk");
    expect(genericTalkRow("radio_listen", true, WITH_THINK)).toBe("nod");
  });

  it("thinks as: a named character by its own act rows, a generic worker by its look's think row", () => {
    const have = { altair: ["think", "talk"], vega: ["talk"] };
    // a named character: its own rows decide, as before
    expect(thinksAs(true, "altair", have, true, GENERIC_TALK_ROWS)).toBe(true);
    expect(thinksAs(true, "vega", have, true, WITH_THINK)).toBe(false);
    // a generic worker: its look's sheet decides
    expect(thinksAs(true, "worker-x", have, false, WITH_THINK)).toBe(true);
    expect(thinksAs(true, "worker-x", have, false, GENERIC_TALK_ROWS)).toBe(false);
    // not thinking: never
    expect(thinksAs(false, "worker-x", have, false, WITH_THINK)).toBe(false);
  });
});

// WHAT colony.ts ONLY APPLIES (three plants in its wiring stayed green): the pose it queues (`poseOf`) and the
// cell of the talk sheet it draws (`talkCell`), so the page decides nothing of its own here
describe("the pose and the talk-sheet cell the page applies", () => {
  const at = { room: "floor", pose: "hammer" };
  it("a thinking generic worker is queued thinking when its look has the row, else keeps its station's pose", () => {
    expect(poseOf({ lane: "worker-x", thinking: true, at }, false, {}, WITH_THINK)).toBe("think");
    expect(poseOf({ lane: "worker-x", thinking: true, at }, false, {}, GENERIC_TALK_ROWS)).toBe("hammer");
    expect(poseOf({ lane: "altair", thinking: true, at }, true, { altair: ["think"] }, GENERIC_TALK_ROWS)).toBe("think");
    expect(poseOf({ lane: "worker-x", thinking: false, at: { room: "cafe" } }, false, {}, WITH_THINK)).toBe("coffee");
    expect(poseOf({ lane: "worker-x", thinking: false, at: { room: "sleep" } }, false, {}, WITH_THINK)).toBe("sleep");
  });
  it("an agent drawn as a character it was given thinks by that character's rows, not by its own name's", () => {
    const have = { altair: ["think"], vega: ["talk"] };
    expect(poseOf({ lane: "shop-api a1b2", face: "altair", thinking: true, at }, true, have, GENERIC_TALK_ROWS)).toBe("think");
    expect(poseOf({ lane: "shop-api a1b2", face: "vega", thinking: true, at }, true, have, GENERIC_TALK_ROWS)).toBe("hammer");
  });
  it("a four-row sheet is cut in four: the think row is the bottom quarter, every row a quarter high", () => {
    const fps = () => 1;
    const c = talkCell("think", true, WITH_THINK, 2.5, fps)!;
    expect(c.row).toBe("think");
    expect(c.ti).toBe(3);
    expect(c.fr).toBe(2);
    expect(c.rep).toEqual([1 / 4, 1 / 4]);
    expect(c.off).toEqual([2 / 4, 0]);
    // the original three-row sheet, its still row the bottom third
    const s = talkCell("think", true, GENERIC_TALK_ROWS, 0, fps)!;
    expect(s.row).toBe("still");
    expect(s.rep).toEqual([1 / 4, 1 / 3]);
    expect(s.off[1]).toBeCloseTo(0);
    expect(talkCell("hammer", true, WITH_THINK, 0, fps)).toBeNull();
  });
});
