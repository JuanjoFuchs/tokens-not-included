// AC11'S JUMP RULE, HELD TO FRAMES WRITTEN BY HAND (from a reading of the deploy list's step 7: the
// check failed twice on file-out-of-view-while-walking, whose worlds are byte-identical on the deploy branch and on main).
// Two flaws: on a floor change it demanded |dl| < 3 in BOTH frames, though the page carries a step left over at the climb's
// corner into the next leg in the same frame (colony.ts), so any frame over ~46 ms failed (0 -> 31, 0 -> 17); and on a floor
// it allowed a stale 680 units a second, where the page runs 1,020 and a walk the world times goes up to four times that.
// The rule now asks the page: `moved`, how far the sprite walked that frame (0 unless it walked). A move the page didn't
// walk is a jump, whatever the frame's length; one it walked is no jump, whatever its pace.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

// (`wx`, `wb`: the sprite's place in the building, absolute; a floor's own line is `df`. A sprite on the shop is at wb 0, the
// cafe a floor below it at wb -389, unless a test says)
type Sprite = { l: string; on: string; dl: number; df: number; moved: number; wx: number; wb: number };
const frame = (t: number, ...w: Sprite[]) => ({ t, order: ["shop", "cafe"], w });
const at = (on: string, dl: number, moved = 0, df = 0, wb = on === "shop" ? 0 : -389): Sprite => ({ l: "worker-a", on, dl, df, moved, wx: dl, wb });
function jumps(frames: object[]): unknown[] {
  const py = "import json, sys; sys.path.insert(0, sys.argv[1]); from walk_jumps import jumps; print(json.dumps(jumps(json.load(sys.stdin))))";
  return JSON.parse(execFileSync(PYTHON, ["-c", py, join(__dirname, "..", "scripts")], { input: JSON.stringify(frames), encoding: "utf8" }));
}

describe("AC11: a jump is a move the page didn't walk", () => {
  it("a slow frame across the climb's corner, its step carried on into the new floor, is no jump (the deploy list's 0 -> 17, 0 -> 31)", () => {
    // (the frame before: still the shop's, at the ladder's foot, 10 above the cafe's line: a climb keeps its floor until its leg's end)
    expect(jumps([frame(0, at("shop", 0, 0, 379, -379)), frame(120, at("cafe", 31, 33))])).toEqual([]);
    expect(jumps([frame(0, at("shop", 0, 0, 383, -383)), frame(60, at("cafe", 17, 18))])).toEqual([]);
  });
  it("a walk the world hurried, past the old 680 a second, is no jump when the page walked it (298 -> 188)", () => {
    expect(jumps([frame(0, at("shop", 298)), frame(16, at("shop", 188, 110))])).toEqual([]);
  });
  it("a planted teleport on one floor is a jump, however long the frame", () => {
    expect(jumps([frame(0, at("shop", 0)), frame(1000, at("shop", 300, 0))])).toEqual([["worker-a", "shop", "shop", 0, 300]]);
  });
  it("a planted teleport across floors, not from the ladder, is a jump", () => {
    expect(jumps([frame(0, at("shop", 200)), frame(16, at("cafe", 31, 31))])).toEqual([["worker-a", "shop", "cafe", 200, 31]]);
  });
  it("a planted teleport across floors from the ladder, further than it walked, is a jump", () => {
    expect(jumps([frame(0, at("shop", 0)), frame(16, at("cafe", 300, 20))])).toEqual([["worker-a", "shop", "cafe", 0, 300]]);
  });
  // Found: the two holes a real teleport still went through
  it("a planted teleport ladder to ladder, floors apart, unwalked, is a jump (only dl was compared across floors)", () => {
    expect(jumps([frame(0, at("shop", 0, 0, 0, 0)), frame(16, at("cafe", 0, 0, 0, -300))])).toEqual([["worker-a", "shop", "cafe", 0, 0]]);
  });
  it("a planted teleport the walk code reports as walked is a jump: moved is capped at four times the run for the frame", () => {
    expect(jumps([frame(0, at("shop", 0)), frame(16, at("shop", 3000, 3000))])).toEqual([["worker-a", "shop", "shop", 0, 3000]]);
  });
  it("a real climb's last step off the ladder is still no jump", () => {
    expect(jumps([frame(0, at("shop", 0, 0, 370, -370)), frame(16, at("cafe", 0, 20))])).toEqual([]);
  });
  it("standing still is no jump, and a floor gone from under it keeps the one-floor rule", () => {
    expect(jumps([frame(0, at("shop", 5)), frame(16, at("shop", 5))])).toEqual([]);
    const gone = { t: 16, order: ["cafe"], w: [at("cafe", 5)] };
    expect(jumps([frame(0, at("shop", 5)), gone])).toEqual([]);
  });
});
