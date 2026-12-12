// A GENERIC WORKER WRITES ON ITS OWN ROW: a file write, one of the commonest things an agent does at a station, drew the
// still atlas's fix row, a wrench swung at whatever the file's station is, so at a shelf of documents it looked like it was
// hammering the shelf (the owner: "hammering at a bookshelf"). A look whose talk sheet carries a `write` row (colony.json
// `talk_rows`, from write-<look>.png, drawn by the art pipeline; the art ships built) writes on it; a look without goes on
// as before. Named characters are untouched: they write on their own acts row.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { drawnPose, filePose, genericTalkRow, GENERIC_TALK_ROWS, stillRow, talkCell } from "../src/web/layout";

const SEVEN = [...GENERIC_TALK_ROWS, "think", "read", "listen", "write"] as const;
const SIX = [...GENERIC_TALK_ROWS, "think", "read", "listen"] as const;

describe("a generic worker's write row", () => {
  it("a file write draws the write row once the sheet has it", () => {
    expect(genericTalkRow("vwrite", true, SEVEN)).toBe("write");
  });
  it("without the row, or the sheet not loaded, the still atlas's fix row as before", () => {
    expect(genericTalkRow("vwrite", true, SIX)).toBeNull();
    expect(genericTalkRow("vwrite", false, SEVEN)).toBeNull();
    const atlas = (r: string) => ["fix", "hammer", "lever", "rummage", "handup", "sleep", "coffee", "walk"].includes(r);
    expect(stillRow("vwrite", atlas, false).row).toBe("fix");
  });
  it("the write row takes only a file write: the bench jobs and the reads keep their rows", () => {
    expect([genericTalkRow("fix", true, SEVEN), genericTalkRow("hammer", true, SEVEN), genericTalkRow("vread", true, SEVEN),
      genericTalkRow("speak", true, SEVEN), genericTalkRow("think", true, SEVEN)]).toEqual([null, null, "read", "listen", "think"]);
  });
  it("the cell the page draws: the write row is the bottom seventh of a seven-row sheet", () => {
    const w = talkCell("vwrite", true, SEVEN, 2.5, () => 1)!;
    expect([w.row, w.ti, w.fr, w.rep, w.off]).toEqual(["write", 6, 2, [1 / 4, 1 / 7], [2 / 4, 0]]);
  });
});

describe("the pose a file read or write is drawn in", () => {
  it("a generic worker keeps the file pose, so its sheet's own row can draw it", () => {
    expect([filePose("vwrite", [], false), filePose("vread", [], false)]).toEqual(["vwrite", "vread"]);
  });
  it("a character without its own rows reads and writes on its station rows; with them, on its own", () => {
    expect([filePose("vwrite", ["talk"], true), filePose("vread", ["talk"], true)]).toEqual(["draw", "read"]);
    expect([filePose("vwrite", ["vwrite"], true), filePose("vread", ["vread"], true)]).toEqual(["vwrite", "vread"]);
  });
  it("every other pose passes through", () => {
    expect([filePose("hammer", [], true), filePose("fix", [], false)]).toEqual(["hammer", "fix"]);
  });
  it("a generic writer without the write row still draws the wrench, as before", () => {
    const atlas = (r: string) => ["fix", "hammer", "lever", "rummage", "handup", "sleep", "coffee", "walk"].includes(r);
    expect(genericTalkRow(filePose("vwrite", [], false), true, SIX)).toBeNull();
    expect(stillRow(filePose("vwrite", [], false), atlas, false).row).toBe("fix");
  });
});

// WHAT colony.ts ONLY APPLIES: the file pose comes from filePose, through layout's drawnPose, before the talk sheet is asked
// (drawnPose's own cases and the page's call: tests/generic-radio-pose.test.ts)
describe("the page takes a file pose from filePose", () => {
  const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
  it("through drawnPose, with the agent's rows and whether it has art of its own, and decides nothing of its own", () => {
    expect([drawnPose("vwrite", [], false), drawnPose("vwrite", ["talk"], true)]).toEqual([filePose("vwrite", [], false), filePose("vwrite", ["talk"], true)]);
    expect(src).toContain("pose = drawnPose(pose, o.have || [], !!o.own);");
    expect(src).not.toMatch(/pose === "vwrite"/);
    expect(src).not.toMatch(/pose === "vread"/);
  });
});

// (the write sheet's check and the builder's row order run the art pipeline, which the public copy drops, so they are kept
// with the art pipeline's own tests)
