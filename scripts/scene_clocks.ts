// NO TWO CLOCKS READ ALIKE ON SCREEN (the heat scene: three clocks on the floor above sirius all read the same twelve
// seconds, a kind of clock flagged as not making sense). The rule, as ruled: no two HELD clocks read the same, no two RUNNING clocks
// run in step, and a running clock passing a held one for a moment is allowed (twenty clocks spread over a minute can't
// avoid it). Read as the page draws them (src/web/runclock.ts clockFace: `held`, or the seconds since `since`, whole
// seconds), at every frame from a scene's second 0 to its end, a tenth of a second apart between two worlds.
//
// Measured, never estimated: a stay's clock depends on the walk back to its station, which the layout decides, so the
// scene generator (scripts/overlay_world.py) asks this, through the same transform and overlays /world serves, which
// agents' clocks clash, and places their breaks again (scene_clocks_cli.ts). The test holds every scene to it.
import type { World } from "../src/server/world";

export interface Clash {
  /** scene seconds of the first frame the two read alike */
  at: number;
  kind: "held" | "step";
  keys: [string, string];
  /** the lanes standing at each of the two stations (none for a station whose clock is a background job's) */
  lanes: [string[], string[]];
  reading: number;
}

type Clock = { since: number; held?: number };
export const face = (c: Clock, now: number) => Math.max(0, Math.floor(c.held ?? now - c.since));

/** Every pair of clocks that clash in `worlds` from `t0` on, once per pair, at its first frame. Pure. */
export function clockClashes(worlds: readonly World[], t0: number): Clash[] {
  const out = new Map<string, Clash>();
  for (const w of worlds) {
    if (w.t < t0) continue;
    const clocks = w.floors.flatMap((f) => f.stations).filter((s) => s.clock).map((s) => [s.key, s.clock!] as const);
    const at = new Map<string, string[]>();
    for (const a of w.agents) {
      if (typeof a.at === "object" && "station" in a.at) at.set(a.at.station, [...(at.get(a.at.station) ?? []), a.lane]);
    }
    for (let f = 0; f < 10; f++) {
      const now = w.t + f / 10;
      for (let i = 0; i < clocks.length; i++) for (let j = i + 1; j < clocks.length; j++) {
        const [ka, a] = clocks[i], [kb, b] = clocks[j];
        const held = Number(a.held !== undefined) + Number(b.held !== undefined);
        // (one held and one running: a pass, allowed)
        if (held === 1 || face(a, now) !== face(b, now)) continue;
        const id = [ka, kb].sort().join("~");
        if (!out.has(id)) {
          out.set(id, { at: Math.round((now - t0) * 10) / 10, kind: held === 2 ? "held" : "step", keys: [ka, kb],
                        lanes: [at.get(ka) ?? [], at.get(kb) ?? []], reading: face(a, now) });
        }
      }
    }
  }
  return [...out.values()];
}
