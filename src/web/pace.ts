// THE PAGE DRAWS WHEN THE PICTURE CHANGES, NOT AT THE SCREEN'S RATE: a colony where nothing walks changes only when a
// sprite steps to its next frame (1 to 7 a second), a station's clock ticks, or a machine's loop turns, yet a frame every
// refresh (60 to 144 a second) ran the whole layout and a full render each time, about half a core for a still picture.
// Each frame says what it needs: `always()` for anything that moves smoothly (a walk, the camera easing, a staged scene's
// own clock), else `at(t)` with the time of each next step it drew; the loop then waits for the earliest. Input and a new
// world wake it at once (colony.ts `wake`), and nothing waits longer than `MAX_WAIT_S`, so a change nothing reported still
// shows within that.
export const MAX_WAIT_S = 1;

// SMOOTH MOTION AT 30 FRAMES A SECOND, NOT THE SCREEN'S RATE: a walk or the camera easing at every refresh keeps
// the GPU drawing frames nobody can tell apart, for a page left open beside other work. The loop waits
// `SMOOTH_WAIT_MS` after a smooth frame and then takes the next refresh, so on a 60 Hz screen every second refresh is drawn.
// A staged scene or a shot keeps every refresh (`everyRefresh`): it runs on its own clock, and a recording wants every frame.
export const SMOOTH_FPS = 30;
/** The wait before asking for the next refresh: one smooth frame less one 60 Hz refresh, which the request then waits for. */
export const SMOOTH_WAIT_MS = Math.round((1 / SMOOTH_FPS - 1 / 60) * 1000);

// HOW MANY PIXELS THE PAGE DRAWS FOR EACH CSS PIXEL. A page left open beside other work on a computer draws one, whatever
// the screen's density: at 2 its GPU draws four times the pixels each frame. A phone packs about three pixels into each CSS
// pixel, so one drawn pixel is stretched over about nine of the screen's and the picture shows as blocks: a touch screen is
// drawn at its own density, up to `TOUCH_RATIO`.
export const TOUCH_RATIO = 3;
/** The renderer's pixel ratio, from the screen's density and whether its main pointer is a finger. */
export const bufferRatio = (density: number, touch: boolean): number =>
  touch ? Math.max(1, Math.min(density || 1, TOUCH_RATIO)) : 1;

/** When `floor(t * fps)` next changes: the next frame of a step animation at `fps`, on the clock `t` is on. */
export const nextStep = (t: number, fps: number): number => (Math.floor(t * fps + 1e-9) + 1) / fps;

/** What one frame needs of the next: whether something moves smoothly, and the earliest step it drew. */
export class Pace {
  busy = false;
  refresh = false;
  due = Infinity;
  /** A new frame: nothing asked for yet. */
  start(): void { this.busy = false; this.refresh = false; this.due = Infinity; }
  /** Something on screen moves smoothly: the next frame comes at `SMOOTH_FPS`. */
  always(): void { this.busy = true; }
  /** A staged scene, a shot or a boot: the next frame comes at the screen's own rate. */
  everyRefresh(): void { this.refresh = true; }
  /** Something on screen changes at `t` (the page clock's seconds). */
  at(t: number): void { if (t < this.due) this.due = t; }
  /** How long the loop waits from `now`, in ms: 0 for the next screen refresh, `SMOOTH_WAIT_MS` while something moves
   *  smoothly (less if a step is due sooner), else until the earliest change, at most `MAX_WAIT_S`. */
  waitMs(now: number): number {
    if (this.refresh) return 0;
    const step = Math.round(Math.max(0, Math.min(this.due - now, MAX_WAIT_S)) * 1000);
    return this.busy ? Math.min(SMOOTH_WAIT_MS, step) : step;
  }
}

/** THE BOB OF THE SLEEP Z'S AND THE TALK BUBBLE: stepped at the sprite rate `fps` by default (`stepped`), so it changes
 *  only as often as the sprite beside it, or smooth with `&bob=smooth`. Its height at `t`, `amp` world units either way of
 *  rest at `rate` radians a second, and when it next changes: `t` itself while smooth (it moves every frame). */
export function bob(t: number, rate: number, amp: number, stepped: boolean, fps: number): { y: number; next: number } {
  if (!stepped) return { y: Math.sin(t * rate) * amp, next: t };
  const at = Math.floor(t * fps + 1e-9) / fps;
  return { y: Math.sin(at * rate) * amp, next: nextStep(t, fps) };
}

/** The stepped bob unless the page's url says `&bob=smooth`. Stepped is the default by the owner's call: it matches how
 *  the characters move ("No character moves smoothly"), and a still colony then draws only as often as a sprite steps. */
export const bobStepped = (search: string): boolean => new URLSearchParams(search).get("bob") !== "smooth";
