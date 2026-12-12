// THE POSE THE PAGE DRAWS, ONE FUNCTION: a generic worker's acts list is the cast's first ten act rows (no look has an
// act_have entry), which hold talk and no radio row; a rename of the radio to talk and nod meant for a lead without its
// radio rows, run on that list, turned every generic radio pose into talk or nod before the talk sheet was asked, so the
// radio rows were built and never drawn. layout's actsHave gives the list, drawnPose the pose (radioPose, then filePose),
// and colony.ts only calls them.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { actsHave, drawnPose, genericTalkRow, GENERIC_TALK_ROWS, radioPose } from "../src/web/layout";

const ROOT = join(__dirname, "..");
const cast = JSON.parse(readFileSync(join(ROOT, "web", "cast", "colony.json"), "utf8")) as { act_rows: string[]; act_have: Record<string, string[]> };
const RADIO = ["radio_talk", "radio_listen"] as const;
const BEFORE = [...GENERIC_TALK_ROWS, "think", "read", "listen", "write"];
const ALL = [...BEFORE, "post", "aim", "draw", "photograph", "crank", ...RADIO];

describe("a generic worker's acts list", () => {
  it("is the cast's first ten act rows, which hold talk and no radio row", () => {
    const have = actsHave("a", cast);
    expect(have).toEqual(cast.act_rows.slice(0, 10));
    expect(have).toContain("talk");
    expect(RADIO.filter((p) => have.includes(p))).toEqual([]);
  });
  it("a character with an entry of its own gets that entry", () => {
    const [name, rows] = Object.entries(cast.act_have)[0];
    expect(actsHave(name, cast)).toEqual(rows);
  });
});

describe("the pose the page draws", () => {
  const generic = actsHave("a", cast);
  it("a generic worker's radio pose reaches the talk sheet's radio rows", () => {
    expect(RADIO.map((p) => genericTalkRow(drawnPose(p, generic, false), true, ALL))).toEqual([...RADIO]);
  });
  it("without the radio rows on its sheet it talks and nods, as before", () => {
    expect(RADIO.map((p) => genericTalkRow(drawnPose(p, generic, false), true, BEFORE))).toEqual(["talk", "nod"]);
  });
  it("a character without its radio rows talks and nods on its own rows", () => {
    expect(RADIO.map((p) => drawnPose(p, ["talk", "nod"], true))).toEqual(["talk", "nod"]);
  });
  it("a character whose atlas has the radio rows keeps them", () => {
    expect(RADIO.map((p) => drawnPose(p, ["talk", ...RADIO], true))).toEqual([...RADIO]);
  });
  it("a character with no talk row keeps the radio pose, for the still atlas's fallback", () => {
    expect(drawnPose("radio_talk", [], true)).toBe("radio_talk");
  });
  it("a file read or write takes filePose's pose in the same call", () => {
    expect([drawnPose("vwrite", generic, false), drawnPose("vwrite", ["talk"], true), drawnPose("vread", ["talk"], true)])
      .toEqual(["vwrite", "draw", "read"]);
  });
  it("every other pose passes through", () => {
    expect(["post", "hammer", "talk"].map((p) => drawnPose(p, generic, false))).toEqual(["post", "hammer", "talk"]);
    expect(radioPose("hammer", ["talk"], true)).toBe("hammer");
  });
});

// WHAT colony.ts ONLY APPLIES: a worker's acts list from actsHave and its pose from drawnPose, before the talk sheet is asked
describe("the page takes the acts list and the pose from layout", () => {
  const src = readFileSync(join(ROOT, "src", "web", "colony.ts"), "utf8");
  it("calls actsHave for a worker's acts list and drawnPose for its pose, before the talk sheet", () => {
    expect(src).toContain("have: actsHave(art, meta) };");
    expect(src).toContain("pose = drawnPose(pose, o.have || [], !!o.own);");
    expect(src.indexOf("pose = drawnPose(")).toBeLessThan(src.indexOf("? talkCell(pose,"));
  });
});
