// A WALK'S FRAMES, COUNTED WHILE THE PAGE COULD SHOW IT (scripts/idle_frames.py `in_page_window`). The server's walk opens
// before the page can know of it (its next world read), so the frames offered then show nobody walking, drawn or not; a loop
// that waits between steps skipped some of them and read as a walk losing frames. The page's own window runs from the frame
// that set the walk off to the one it arrived in, on the page clock each tick carries (the clock of the last frame drawn): a
// tick inside it whose frame wasn't drawn is a frame the walk really lost.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

type Tick = [number, number, number | null];
function window_(ticks: Tick[], set: number, at: number): Record<string, number | null> {
  const py = "import json, sys; sys.path.insert(0, sys.argv[1]); from idle_frames import in_page_window; "
    + "a = json.load(sys.stdin); print(json.dumps(in_page_window(a['ticks'], a['set'], a['at'])))";
  return JSON.parse(execFileSync(PYTHON, ["-c", py, join(__dirname, "..", "scripts")], { input: JSON.stringify({ ticks, set, at }), encoding: "utf8" }));
}
/** Ticks of a 60 Hz offer from `t0`, the page drawing on every one in `drawn` (its clock then that tick's time), else not. */
function offer(n: number, drawn: (i: number) => boolean): Tick[] {
  const out: Tick[] = [];
  let frames = 0, clock: number | null = null;
  for (let i = 0; i < n; i++) {
    const t = 100 + i / 60;
    if (drawn(i)) { frames++; clock = 10 + i / 60; }
    out.push([t, frames, clock]);
  }
  return out;
}

describe("the page's own walk window", () => {
  it("frames the loop skipped before the page set the walk off are outside it: every frame of the walk drawn", () => {
    // (the first 8 offered frames waited, nobody walking yet; from frame 8 the walk is drawn on every one, set at 8, there at 40)
    const ticks = offer(48, (i) => i >= 8);
    expect(window_(ticks, 10 + 8 / 60, 10 + 40 / 60)).toEqual({ page_walk_offered: 32, page_walk_frames: 32, page_walk_drawn_share: 1 });
  });
  it("a frame skipped while the page walked is counted lost", () => {
    const ticks = offer(48, (i) => i !== 20 && i !== 21);
    expect(window_(ticks, 10 + 8 / 60, 10 + 40 / 60)).toEqual({ page_walk_offered: 32, page_walk_frames: 30, page_walk_drawn_share: 0.9375 });
  });
  it("no frame in the window: nothing to share", () => {
    expect(window_(offer(4, () => false), 10, 11)).toEqual({ page_walk_offered: 0, page_walk_frames: 0, page_walk_drawn_share: null });
  });
});
