// THE RUN AND THE CLIMB FRAMED BY THE WAY MOVED, NOT BY THE CLOCK (JJ: "I see agents that run funny and climb the ladder
// funny"): played at fixed frames a second while the pace changes with every walk (up to four times the run's), the feet
// skated a stride and a half to six strides per step, and a climber slid nearly three rungs a frame, its hands on none of
// them (both measured on every move sheet). Advanced by the way moved instead, a run's step (four of its
// eight frames) covers the stride its own sheet draws, and a climb frame CLIMB_RUNGS rungs, at any pace.

/** The run's frames a step: one foot's plant to the other's, half its eight-frame cycle. */
export const STEP_FRAMES = 4;
/** The rungs climbed while one climb frame shows: a hand reaches two rungs up as the other holds. */
export const CLIMB_RUNGS = 2;
const RUN_FRAMES = 8, CLIMB_FRAMES = 4;
const mod = (a: number, n: number) => ((a % n) + n) % n;

/** The run's frame for the way run so far (world units), with `stride` world units a step. */
export const runFrame = (walked: number, stride: number) => mod(Math.floor((walked * STEP_FRAMES) / stride), RUN_FRAMES);

/** The climb's frame for the way climbed so far (world units), with `rung` world units between rungs. */
export const climbFrame = (climbed: number, rung: number) => mod(Math.floor(climbed / (CLIMB_RUNGS * rung)), CLIMB_FRAMES);

/** The run frame with its feet closest together, its passing frame (the stand a meeting holds), from each run frame's feet
 *  width (px, null where the frame showed none); the first such frame on a tie, frame 0 with none measured. */
export function passingOf(feet: readonly (number | null)[]): number {
  let best = -1;
  feet.forEach((w, i) => { if (w != null && (best < 0 || w < feet[best]!)) best = i; });
  return Math.max(best, 0);
}

/** A sheet's stride, world units: its widest feet across the run's frames (px of a cell `cellPx` wide), at the width the
 *  page draws its cell (`worldW`); null with none measured. */
export function strideOf(feet: readonly (number | null)[], cellPx: number, worldW: number): number | null {
  const w = feet.filter((x): x is number => x != null && x > 0);
  return w.length ? (Math.max(...w) * worldW) / cellPx : null;
}
