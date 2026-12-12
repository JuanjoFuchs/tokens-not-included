// A GENERIC WORKER READS AND LISTENS ON ITS OWN ROWS (the owner: "others that don't work well"): a file read, the commonest
// thing an agent does at a station, drew rummage, which reads as searching; listening and speaking to the user drew fix, a bench
// job with its back turned. A look whose talk sheet carries a `read` row and a `listen` row (colony.json `talk_rows`, from
// read-<look>.png and listen-<look>.png, drawn by the art pipeline; the art ships built) draws them; a look without goes on as before. On the
// talk sheet, not the still atlas: every still atlas, the named cast's too, is cut by one `rows` list. Named characters are
// untouched: the page asks the talk sheet only for a generic worker (colony.ts `!o.own`).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { genericTalkRow, GENERIC_OWN_ROW, GENERIC_TALK_ROWS, stillRow, talkCell } from "../src/web/layout";

const SIX = [...GENERIC_TALK_ROWS, "think", "read", "listen"] as const;

describe("a generic worker's read and listen rows", () => {
  it("a file read, and a status or describe read, draw the read row once the sheet has it", () => {
    expect(genericTalkRow("vread", true, SIX)).toBe("read");
    expect(genericTalkRow("read", true, SIX)).toBe("read");
  });
  it("listening and speaking to the user draw the listen row once the sheet has it", () => {
    expect(genericTalkRow("listen", true, SIX)).toBe("listen");
    expect(genericTalkRow("speak", true, SIX)).toBe("listen");
  });
  it("without the row, or the sheet not loaded, the still atlas's fallback as before: rummage and fix", () => {
    // (the radio's poses fall back to the talk and nod rows instead: tests/generic-stations.test.ts)
    for (const pose of Object.keys(GENERIC_OWN_ROW).filter((p) => !p.startsWith("radio_"))) {
      expect(genericTalkRow(pose, true, GENERIC_TALK_ROWS), pose).toBeNull();
      expect(genericTalkRow(pose, false, SIX), pose).toBeNull();
    }
    const atlas = (r: string) => ["fix", "hammer", "lever", "rummage", "handup", "sleep", "coffee", "walk"].includes(r);
    expect([stillRow("vread", atlas, false).row, stillRow("listen", atlas, false).row]).toEqual(["rummage", "fix"]);
  });
  it("each row only for its own poses: a look with a read row but no listen row reads on it and listens at the bench", () => {
    const readOnly = [...GENERIC_TALK_ROWS, "read"];
    expect([genericTalkRow("vread", true, readOnly), genericTalkRow("listen", true, readOnly)]).toEqual(["read", null]);
    expect(genericTalkRow("hammer", true, SIX)).toBeNull();
  });
  it("the rows it had keep their places and their poses", () => {
    expect([genericTalkRow("talk", true, SIX), genericTalkRow("radio_listen", true, SIX), genericTalkRow("think", true, SIX), genericTalkRow("stand", true, SIX)])
      .toEqual(["talk", "nod", "think", "still"]);
  });
});

describe("the cell the page draws from a six-row sheet", () => {
  const fps = () => 1;
  it("the read row is the fifth sixth, the listen row the bottom sixth", () => {
    const r = talkCell("vread", true, SIX, 1.5, fps)!;
    expect([r.row, r.ti, r.fr, r.rep, r.off]).toEqual(["read", 4, 1, [1 / 4, 1 / 6], [1 / 4, 1 - 5 / 6]]);
    const l = talkCell("speak", true, SIX, 0, fps)!;
    expect([l.row, l.ti, l.rep, l.off[1]]).toEqual(["listen", 5, [1 / 4, 1 / 6], 0]);
  });
});

// WHAT colony.ts ONLY APPLIES: a generic worker's pose goes through talkCell, with its look's sheet and the sheet's rows
describe("the page asks the talk sheet for a generic worker's pose", () => {
  const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
  it("for a generic worker only, standing, with the sheet's rows from colony.json", () => {
    expect(src).toContain("const TALK_ROWS = talkRowsOf(meta);");
    expect(src).toContain("const gt = !o.own && !o.path.length && (!o.waiting || o.meet)");
    // (the rows' rates by name, `talkFps`, which the frame also asks its next step by)
    expect(src).toContain("const talkFps = (r) => (r === \"still\" ? FPS.sleep : FPS[r] || FPS.fix);");
    expect(src).toContain("? talkCell(pose, !!talks[o.look], TALK_ROWS, now + o.t0, talkFps) : null;");
  });
});
