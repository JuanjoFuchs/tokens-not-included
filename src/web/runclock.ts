// THE CLOCK BELOW EACH STATION IN USE (JJ): "whenever a station is interacted with, I wanna display a live clock
// of the duration of that interaction" · "the live clock is displayed below the station, like aligned with the floor" ·
// "maybe the number itself, the colour, represents the duration" · "I like three as well" (a dark plate, no border) · "I
// would like the dots to be ahead of the number ... The presence of the dot means backgrounded". Always on, no overlay. The world says which stations run what since when
// (`Station.clock`); this says what the plate reads, its colour, its dots and where it stands. The page only draws it.

import { bandOf, RUN_COLORS } from "./run-bands";

/** A dot whose lane has no colour on this page. */
export const DOT_FALLBACK = "#9fb3c8";

/** Seconds run, as the plate reads them: m:ss under an hour, h:mm:ss past it; never negative (a start just ahead of the
 *  page's clock reads 0:00). */
export function clockText(s: number): string {
  const t = Math.max(0, Math.floor(s)), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  const ss = String(sec).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** THE CLOCK'S COLOUR IS ITS RUN'S BAND (JJ, overlay 6's colours for the live clocks: "keep this perfect and
 *  use these colours for the live clocks"): green under 1 s, green-yellow to 10 s, yellow to a minute, orange to 10
 *  minutes, red past that (./run-bands.ts, the one source overlay 6 reads too). */
export const clockColor = (s: number): string => RUN_COLORS[bandOf(s)];

/** The two inks a clock's number can take on its pill: the colony's near-black, and white. */
export const CLOCK_INK = { dark: "#05070b", light: "#ffffff" } as const;

/** A colour's relative luminance (WCAG 2), `#rrggbb`. */
export function luminance(hex: string): number {
  const ch = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}
/** Two colours' contrast ratio (WCAG 2), 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** THE CLOCK IS A COLOURED PILL (JJ, choosing between a dark plate and a coloured one: "go with two. Love
 *  it."): the plate takes the run's band colour, and the number whichever ink reads better on it, dark or white. On the user's
 *  five colours that's dark on the first four and white on red, every one past 4.5:1 (a red number on a dark plate was
 *  3.3:1). */
export const clockInk = (plate: string): string =>
  contrast(plate, CLOCK_INK.dark) >= contrast(plate, CLOCK_INK.light) ? CLOCK_INK.dark : CLOCK_INK.light;

/** A RING ROUND EACH JOB DOT, ON THE PILL ("readability, not a new look"): a lane's dot sits on the pill's band colour now, and
 *  one in a colour near its band's vanished (an orange lane on the amber pill, colour distance 3). The ring, the dark ink
 *  CLOCK_RING_PX wide, stands out from every band (3.3:1 on red at the least), and holds the dot as the dark plate did. */
export const CLOCK_RING = CLOCK_INK.dark, CLOCK_RING_PX = 2;

/** NO CLOCK IN A TIME-LAPSE (JJ: hide the clocks in the git time-lapse scene): a scene played `lapse` times
 *  faster (`&lapse=<x>`, ./clock.ts lapseAt) moves its documents at that pace while a clock would count the page's own
 *  seconds, so the two would disagree on screen. Live, and any scene played at its own pace (lapse 1), shows them. */
export const showClocks = (lapse: number): boolean => lapse === 1;

/** A station's clock as the page has it: when it started on the page's clock (seconds), and each background job's lane;
 *  `held`, the seconds it stands still at while its agent thinks between calls (the world's word, ../server/world.ts). */
export interface PageClock { at: number; jobs: string[]; held?: number }
/** What one plate shows at page time `now`: its text, its number's colour, and a dot per background job, in order, ahead
 *  of the number. */
export interface ClockFace { text: string; color: string; dots: string[] }

export function clockFace(c: PageClock, now: number, colors: Record<string, string>): ClockFace {
  const s = c.held ?? now - c.at;
  return { text: clockText(s), color: clockColor(s), dots: c.jobs.map((l) => colors[l] ?? DOT_FALLBACK) };
}

/** A plate's canvas layout, in its canvas px: a pad, the dots, the number, a pad, centred in a canvas `canvasW` wide. The dots
 *  stand AHEAD of the number (JJ: "I would like the dots to be ahead of the number"): each dot's centre
 *  is left of where the number starts. `textW` the number's measured width, `dots` how many. */
export const CLOCK_PAD = 16, CLOCK_DOT_R = 11, CLOCK_DOT_STEP = 2 * CLOCK_DOT_R + 6;
export function clockLayout(textW: number, dots: number, canvasW: number): { x0: number; w: number; dotX: number[]; textX: number } {
  const w = CLOCK_PAD + dots * CLOCK_DOT_STEP + textW + CLOCK_PAD, x0 = (canvasW - w) / 2;
  return { x0, w, dotX: Array.from({ length: dots }, (_, i) => x0 + CLOCK_PAD + CLOCK_DOT_R + i * CLOCK_DOT_STEP), textX: x0 + CLOCK_PAD + dots * CLOCK_DOT_STEP };
}

/** A plate's own height in world units, as its mesh is made (the page scales it each frame, clockHeightFor); how far under
 *  the walking line it stands; and its number's height, `CLOCK_TEXT` of the plate. */
export const CLOCK_H = 30, CLOCK_DROP = 22, CLOCK_TEXT = 0.69;

/** A label's text over its line height: colony.ts draws a label's 62 px font on a 96 px line. */
export const LABEL_TEXT = 62 / 96;
/** THE CLOCK'S NUMBER IS THE STATION TITLES' SIZE (JJ: "I think the font size is too big. Can we make it the same
 *  size as the station titles?" · "and the agent names"): the plate's height, world units, whose number (CLOCK_TEXT of it)
 *  stands as tall as a station title's text (LABEL_TEXT of `stationLine`, the line every station title shares this frame).
 *  NO STATION TITLE SHOWN (`stationLine` 0, too small to read), AN AGENT'S TAG'S SIZE, `tagLine`: the line a tag has at
 *  this zoom by the tags' own rule (layout's labelLine: grown to stay readable, and no further than a tag grows). JJ: "the
 *  live timers ... Whenever I zoom out, they grow too too big. I think they should follow the same logic as the sizing
 *  for the agent labels and station labels." With a size of its own here, kept a fixed height on screen at any zoom, a
 *  plate grew in the building without end as the view drew back, over the stations and the agents. */
export const clockHeightFor = (stationLine: number, tagLine: number) =>
  ((stationLine > 0 ? stationLine : tagLine) * LABEL_TEXT) / CLOCK_TEXT;
/** Where a plate `h` tall stands, in world units: centred under its station, on the floor band below the walking line
 *  `floorY` (the band's middle, `CLOCK_DROP` down), and once it is taller than the band, hung from the walking line. */
export const clockAt = (stationX: number, floorY: number, h = CLOCK_H) => ({ x: stationX, y: floorY - Math.max(CLOCK_DROP, h / 2) });
