// OVERLAY 9'S REPO STATE AS THE PAGE DRAWS IT (src/web/gitchart.ts): a mark on each dirty station the page draws, a row of
// each floor's numbers, the hover's split of changed and untracked with "unpulled" as of the last fetch, and the state
// checked where it enters; colony.ts only laying them out.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { floorText, gitFloors, gitStateResized, gitStateSizes, MARK_COLOR, MARK_MIN_PX, MARK_PX, RED, ROW_WORLD, rowRightX, rowRoom, rowWidth, stateRow, stateRowCounts, stateRowFor, stateRowShort, stationMarks, type GitFloorState } from "../src/web/gitchart";
import { parseWorld, worldModel } from "../src/web/world";

const S = (over: Partial<GitFloorState> = {}): GitFloorState => ({ modified: 0, untracked: 0, conflicts: 0, ahead: 0, behind: 0, op: null, ...over });
const GIT = { now: 1584774000, bin_s: 300, span_s: 8 * 3600, big: 100 };

describe("the repo state on the page", () => {
  it("marks only the stations the page draws, each by its mark's colour; a conflict in the chart's red", () => {
    const state = { floors: {}, stations: { "shop|o|a.ts": "modified", "shop|o|b.ts": "untracked", "shop|o|c.ts": "conflict", "shop|o|gone.ts": "modified" } } as const;
    expect(stationMarks(state, (k) => k !== "shop|o|gone.ts")).toEqual([
      { key: "shop|o|a.ts", mark: "modified", color: MARK_COLOR.modified },
      { key: "shop|o|b.ts", mark: "untracked", color: MARK_COLOR.untracked },
      { key: "shop|o|c.ts", mark: "conflict", color: RED }]);
    expect(new Set(Object.values(MARK_COLOR)).size).toBe(3);
    expect(stationMarks(undefined, () => true)).toEqual([]);
  });

  it("a floor's row: dirty files (changed and untracked together), unpushed, unpulled, conflicts, every zero shown", () => {
    expect(stateRow(S())).toBe("0 dirty · ↑0 unpushed · ↓0 unpulled · 0 conflicts");
    expect(stateRow(S({ modified: 3, untracked: 2, ahead: 4, behind: 1, conflicts: 1, op: "rebase" }))).toBe("5 dirty · ↑4 unpushed · ↓1 unpulled · 1 conflict · rebase under way");
  });

  it("the hover splits changed from untracked and says unpulled is as of the last fetch; a floor with no commits still has one", () => {
    expect(floorText("shop", { bins: [], commits: 1, added: 2, removed: 0 }, 8 * 3600, S({ modified: 3, untracked: 2, ahead: 1 })))
      .toBe("shop · last 8 h: 1 commit +2 −0\n3 changed · 2 untracked · 1 unpushed · 0 unpulled (as of the last fetch) · 0 conflicts");
    expect(floorText("docs", undefined, 8 * 3600, S({ op: "merge" }))).toBe("docs · last 8 h: 0 commits +0 −0\n0 changed · 0 untracked · 0 unpushed · 0 unpulled (as of the last fetch) · 0 conflicts · a merge under way");
    expect(floorText("shop", { bins: [], commits: 4, added: 150, removed: 29 })).toBe("shop · last 8 h: 4 commits +150 −29");
  });

  it("draws on each floor with a chart or a state, once, and only where the building has a room", () => {
    const git = { floors: { shop: { bins: [], commits: 1, added: 0, removed: 0 } }, state: { floors: { shop: S(), docs: S(), gone: S() }, stations: {} } };
    expect(gitFloors(git, (k) => k !== "gone")).toEqual(["shop", "docs"]);
    expect(gitFloors({ floors: {} }, () => true)).toEqual([]);
  });

  it("the state reaches the model; a malformed one is refused where it enters", () => {
    const base = { t: 1, floors: [], agents: [], beds: 0 };
    const state = { floors: { shop: S({ modified: 1 }) }, stations: { "shop|o|a.ts": "modified" } };
    expect(worldModel(parseWorld({ ...base, git: { ...GIT, floors: {}, state } })).git?.state).toEqual(state);
    expect(() => parseWorld({ ...base, git: { ...GIT, floors: {}, state: { floors: {} } } })).toThrow("git state malformed");
    expect(() => parseWorld({ ...base, git: { ...GIT, floors: {}, state: { floors: { shop: { ...S(), ahead: "3" } }, stations: {} } } })).toThrow("git state at");
    expect(() => parseWorld({ ...base, git: { ...GIT, floors: {}, state: { floors: {}, stations: { "shop|o|a.ts": "zebra" } } } })).toThrow("git state mark at");
  });

  it("colony.ts draws the row and the marks from these helpers, in the chart's group and order, on stations it draws", () => {
    const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
    expect(src).toMatch(/    drawGitState\(\);\r?\n    placeGitAxis\(\);/);
    expect(src).toMatch(/for \(const k of gitFloors\(model\.git, \(key\) => !!rooms\[key\]\)\) \{\r?\n      const s = st\?\.floors\[k\];/);
    expect(src).toMatch(/const z = gitStateSizes\(view \? view\.k : 1, minPx\(\)\);/);
    expect(src).toMatch(/const text = stateRowFor\(s, avail, z\.rowH\);/);
    expect(src).toMatch(/const h = z\.rowH, w = gitRowWidth\(text\.length, h\);/);
    expect(src).toMatch(/top - z\.drop - h \/ 2/);
    expect(src).toMatch(/for \(const \{ key, color \} of stationMarks\(st, \(key\) => !!spots\[key\]\)\) \{/);
    expect(src).toMatch(/gitSolid\(color, z\.mark, z\.mark,/);
    expect(src).toMatch(/GIT_Z\.bar, gitG, GIT_ORDER\.bar\);\r?\n      m\.userData\.kind = "git-mark";/);
    // (a zoom that moves the sizes draws the state again, as overlay 8 is)
    expect(src).toMatch(/if \(gitG\.visible && gitStateResized\(gitStateDrawn, view\.k, minPx\(\)\)\) drawGit\(\);/);
    expect(src).toMatch(/white-space:pre-line`;/);
  });
});

describe("the repo state read on a phone, at any zoom", () => {
  it("the row's line and the marks keep their floor in screen px zoomed out, and their world size zoomed in", () => {
    const out = gitStateSizes(0.2, 15);
    expect(out.rowH * 0.2).toBeCloseTo(15);
    expect(out.mark * 0.2).toBeCloseTo(MARK_MIN_PX);
    expect(out.drop * 0.2).toBeCloseTo(2.4 * 15);
    expect(gitStateSizes(2, 15)).toEqual({ rowH: ROW_WORLD, mark: MARK_PX, drop: 62 });
  });

  it("a room too narrow for the full row shows it short, the same numbers; a wide one in full", () => {
    const s = S({ modified: 3, untracked: 2, ahead: 4, behind: 1, conflicts: 1, op: "rebase" });
    expect(stateRowShort(s)).toBe("5 dirty ↑4 ↓1 1✕ rebase");
    expect(stateRowFor(s, rowWidth(stateRow(s).length, 36), 36)).toBe(stateRow(s));
    expect(stateRowFor(s, rowWidth(stateRow(s).length, 36) - 1, 36)).toBe(stateRowShort(s));
    expect(stateRowFor(s, 800, 75)).toBe(stateRowShort(s));
  });

  // (at 390 px wide, zoomed: the short row, chosen because the full one didn't fit, was never asked whether it did,
  // and crossed the last station by 18 px)
  it("the chosen row always fits its room: short only if the short fits, then the numbers alone, then none", () => {
    const s = S({ modified: 1 }), h = 60;
    expect(stateRowCounts(s)).toBe("1 ↑0 ↓0 0✕");
    const short = rowWidth(stateRowShort(s).length, h), counts = rowWidth(stateRowCounts(s).length, h);
    expect(stateRowFor(s, short - 1, h)).toBe(stateRowCounts(s));
    expect(stateRowFor(s, counts - 1, h)).toBeNull();
    for (let avail = 0; avail < 2000; avail += 7) {
      const t = stateRowFor(s, avail, h);
      if (t !== null) expect(rowWidth(t.length, h)).toBeLessThanOrEqual(avail);
    }
  });

  it("the row is never laid across a station: its room runs from past the wing's last station to the row's own right edge", () => {
    expect(rowRoom(960, 100, [])).toBe(960 - 114);
    expect(rowRoom(960, 100, [400, 650])).toBe(960 - 662);
    // (the row's own right edge, the wall or the screen's: a room measured to the wall while the row stood at the screen's
    // edge was the 18 px the short row crossed)
    expect(rowRoom(rowRightX(1000, 700, 8), 100, [650])).toBe(692 - 662);
    const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
    expect(src).toMatch(/const avail = rowRoom\(rowRightX\(X_R \+ room\.w, viewRight, view \? 8 \/ view\.k : 8\), X_R, wing\);/);
    expect(src).toMatch(/const text = stateRowFor\(s, avail, z\.rowH\);\r?\n      if \(text === null\) continue;/);
  });

  it("the row's right edge stays on screen: at the room's wall, or at the screen's edge when the wall is off it", () => {
    expect(rowRightX(1000, 2000, 8)).toBe(960);
    expect(rowRightX(1000, 700, 8)).toBe(692);
    const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
    expect(src).toMatch(/for \(const r of gitRows\) r\.mesh\.position\.x = rowRightX\(r\.roomRight, viewRight, 8 \/ view\.k\) - r\.w \/ 2;/);
    expect(src).toMatch(/placeGitAxis\(\);\r?\n    placeGitRows\(\);/);
  });

  it("a zoom that moves the sizes by more than 5% draws them again; one that doesn't, or nothing drawn, doesn't", () => {
    const drawn = gitStateSizes(0.2, 15);
    expect(gitStateResized(drawn, 0.2, 15)).toBe(false);
    expect(gitStateResized(drawn, 0.25, 15)).toBe(true);
    expect(gitStateResized(drawn, 0.202, 15)).toBe(false);
    expect(gitStateResized(null, 0.5, 15)).toBe(false);
  });
});
