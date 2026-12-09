// OVERLAY 6, HOW LONG THE CALLS RUN, ON THE PAGE: every decision of the picture, the page only applies them (tests/runs-page.test.ts).
// JJ, on the mock overlay-6-bands: "Yeah, I like five" · "So green is the fastest." · "Yeah, [let us] keep this perfect".
// Each station a donut over its sprite: its slices the share of its hours by how long each run took, in the five bands of
// ./run-bands.ts, clockwise from twelve; the ring sized by its hours against the busiest station's (by area, so the square root);
// its hours in the centre. The engine's numbers: /world's `runs` (server runs.ts), over a week.
import { RUN_COLORS } from "./run-bands";

/** /world's `runs`: each drawn station's runs over `window_s`, its seconds in each band (`bands_s`, fastest first). */
export interface PageStationRuns { n: number; total_s: number; p50_s: number; p90_s: number; max_s: number; bands_s: number[] }
export interface PageRuns { window_s: number; edges_s: number[]; stations: Record<string, PageStationRuns> }

/** Whether `r` is a well-formed `runs`: the reason it isn't, or null. */
export function runsProblem(r: unknown): string | null {
  const x = r as PageRuns;
  if (!x || typeof x !== "object" || typeof x.window_s !== "number" || !Array.isArray(x.edges_s) || !x.stations || typeof x.stations !== "object") return "runs malformed";
  for (const [k, s] of Object.entries(x.stations)) {
    if (!s || typeof s.total_s !== "number" || typeof s.n !== "number" || !Array.isArray(s.bands_s) || s.bands_s.length !== x.edges_s.length + 1
      || s.bands_s.some((v) => typeof v !== "number")) return `runs at ${JSON.stringify(k)} malformed`;
  }
  return null;
}

/** THE DONUT'S SIZES, in world units, as the mock's (its 58 px ring against its 34 px floor, a ring 0.3 of its radius, at least
 *  9 px): the busiest station's radius, the least any station gets so its hours fit in the centre, and the ring's share. */
export const RUNS_WORLD = { r: 116, minR: 68, ring: 0.3, minRing: 18 } as const;
/** ITS DRAWING ORDER: the donuts in front of everything the colony draws, as overlay 8's pieces are (./power.ts POWER_ORDER):
 *  an overlay takes the front (JJ). The colony under them is darkened by the one dim every overlay lays (./dim.ts). */
export const RUNS_ORDER = { donut: 12.8, label: 12.85 } as const;

/** One slice of a donut: its colour and where it starts and ends, in turns clockwise from twelve. */
export interface Slice { color: string; from: number; to: number }
/** A station's donut: its outer radius and ring width in world units, its slices, and its total time (`durationLabel`). */
export interface Donut { r: number; ring: number; slices: Slice[]; label: string }

/** EVERY DONUT SAYS ITS TOTAL (JJ, on the story's scene: "Why only some donuts have the number in the middle of the overall
 *  duration?": totals under 6 minutes said nothing, since 0.0h carried nothing), in the unit that fits: seconds under a
 *  minute (45s), whole minutes under a tenth of an hour (4m), and from there hours with one decimal, as the mock (0.2h, 33.9h). */
export function durationLabel(s: number): string {
  if (s < 60) return `${Math.max(1, Math.round(s))}s`;
  if (s < 360) return `${Math.round(s / 60)}m`;
  return `${(s / 3600).toFixed(1)}h`;
}
/** HOW THE TOTAL IS WRITTEN, READ ON WHATEVER IS UNDER IT (the lead, on the story's scene: "the 0.2h duration label sits
 *  inside the donut over the agent head, tiny and low contrast"): light ink with a dark outline round every letter, so it
 *  holds against a bright sprite as well as a dark one (light ink alone reads about 2:1 on a furnace's orange grille) while the
 *  station and its agent still show through the ring. In the label's own canvas pixels; `charW`, a monospace letter's
 *  width against its height. */
export const RUNS_LABEL = { ink: "#e6edf5", outline: "#05070b", outlinePx: 10, fontPx: 44, charW: 0.62 } as const;
/** The label's letters, a share of the donut's radius: it scales with the ring (as the mock's, 44 px on a 256 px donut). */
export const RUNS_LABEL_SIZE = 0.34;

/** The label's canvas, in its own pixels: wide enough for its letters and their outline. */
export function labelCanvas(text: string): { w: number; h: number } {
  const pad = RUNS_LABEL.outlinePx + 2;
  return { w: Math.ceil(text.length * RUNS_LABEL.charW * RUNS_LABEL.fontPx + 2 * pad), h: Math.ceil(RUNS_LABEL.fontPx * 1.2 + 2 * pad) };
}

/** WHERE A DONUT'S TOTAL STANDS, AND HOW BIG, in world units: its letters RUNS_LABEL_SIZE of the radius; in the ring's hole when
 *  its letters fit there with room round them, else just under the ring (a thick ring on a small donut). `w`, `h`: the label's
 *  quad; `dy`: its centre below the donut's (0 inside). */
export function labelPlace(d: Pick<Donut, "r" | "ring" | "label">): { w: number; h: number; dy: number; inside: boolean } {
  const c = labelCanvas(d.label), unit = (d.r * RUNS_LABEL_SIZE) / RUNS_LABEL.fontPx;
  const w = c.w * unit, h = c.h * unit, letters = d.label.length * RUNS_LABEL.charW * RUNS_LABEL.fontPx * unit;
  const inside = letters <= 0.9 * 2 * (d.r - d.ring);
  return { w, h, dy: inside ? 0 : -(d.r + h / 2), inside };
}

/** A station's donut, against the busiest station's seconds (`most_s`); null for a station with no time run. */
export function donutOf(s: PageStationRuns, most_s: number): Donut | null {
  const total = s.bands_s.reduce((a, b) => a + b, 0);
  if (!(total > 0) || !(most_s > 0)) return null;
  const r = Math.max(RUNS_WORLD.minR, RUNS_WORLD.r * Math.sqrt(Math.min(1, total / most_s)));
  const slices: Slice[] = [];
  let at = 0;
  s.bands_s.forEach((v, i) => {
    if (!(v > 0)) return;
    slices.push({ color: RUN_COLORS[i], from: at, to: at + v / total });
    at += v / total;
  });
  return { r, ring: Math.max(RUNS_WORLD.minRing, r * RUNS_WORLD.ring), slices, label: durationLabel(s.total_s) };
}

/** Every drawn station's donut, by its key, each sized against the busiest of them. */
export function donutsOf(runs: PageRuns | undefined | null): Map<string, Donut> {
  const out = new Map<string, Donut>();
  if (!runs) return out;
  const most = Math.max(0, ...Object.values(runs.stations).map((s) => s.bands_s.reduce((a, b) => a + b, 0)));
  for (const [k, s] of Object.entries(runs.stations)) {
    const d = donutOf(s, most);
    if (d) out.set(k, d);
  }
  return out;
}
