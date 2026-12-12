// A GENERIC WORKER WORKS EACH COMMAND BRIDGE STATION ON ITS OWN ROW, AND TALKS TO THE USER WITH ITS RADIO: the pose census
// found the four generic looks borrowing these rows, so a brief drew rummaging in a box, pointing the spotlight pulled a
// lever, drawing on the canvas and taking a shot swung a wrench, the reload wheel pulled a lever, and on its radio to the
// user it talked and nodded empty-handed. A look whose talk sheet carries the row (colony.json `talk_rows`, from
// <row>-<look>.png, drawn by the art pipeline; the art ships built) draws it; a look without goes on as before.
// (how the page's pose reaches these rows: tests/generic-radio-pose.test.ts; the builder's row order runs the art pipeline,
// which the public copy drops, so it is kept with the art pipeline's own tests)
import { describe, expect, it } from "vitest";
import { genericTalkRow, GENERIC_TALK_ROWS, stillRow } from "../src/web/layout";

const BEFORE = [...GENERIC_TALK_ROWS, "think", "read", "listen", "write"] as const;
const STATIONS = ["post", "aim", "draw", "photograph", "crank"] as const;
const RADIO = ["radio_talk", "radio_listen"] as const;
const ALL = [...BEFORE, ...STATIONS, ...RADIO];
const atlas = (r: string) => ["fix", "hammer", "lever", "rummage", "handup", "sleep", "coffee", "walk"].includes(r);

describe("a generic worker's station rows", () => {
  it("each Command Bridge station's own pose draws its own row once the sheet has it", () => {
    expect(STATIONS.map((p) => genericTalkRow(p, true, ALL))).toEqual([...STATIONS]);
  });
  it("without the row, the still atlas's borrowed row as before", () => {
    expect(STATIONS.map((p) => genericTalkRow(p, true, BEFORE))).toEqual([null, null, null, null, null]);
    expect(STATIONS.map((p) => stillRow(p, atlas, false).row)).toEqual(["rummage", "lever", "fix", "fix", "lever"]);
  });
});

describe("a generic worker's radio rows", () => {
  it("on its radio to the user it talks and listens with the radio once the sheet has the rows", () => {
    expect(RADIO.map((p) => genericTalkRow(p, true, ALL))).toEqual([...RADIO]);
  });
  it("without them, it talks and nods empty-handed as before", () => {
    expect(RADIO.map((p) => genericTalkRow(p, true, BEFORE))).toEqual(["talk", "nod"]);
  });
  it("a meeting's talk and nod keep their rows", () => {
    expect([genericTalkRow("talk", true, ALL), genericTalkRow("nod", true, ALL)]).toEqual(["talk", "nod"]);
  });
});
