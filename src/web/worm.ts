// THE WORMS, AS THE PAGE DRAWS THEM (tests/worm.test.ts): every decision of the layer, the page only applies them. JJ's
// rules, on the mock: one agent at a time; no fade; the stations it
// spent time at lit, the rest under a dark veil; each stamp standing on the floor, and each "the sprite that was rendered at
// that specific point in time". Approved as TNI's fourth layer (JJ: "the three overlays
// that we have, and even the fourth one, the worms").
//
// So the page keeps, for every agent, what it drew: a stamp each WORM_GAP of walk, with the frame it showed then (its
// sheet's cell and facing, at its place and size), and the seconds it stood at each station. A STAY IS ONE STAMP, darker the
// longer it stayed (JJ's storyboard wants a staying agent as a dense, dark worm; one stamp whose darkness
// grows with its time there, not a stack of copies), so a roamer's worm is long and light and a sitter's short and dark.
// The layer shows one agent's (a scene's pick, else the one followed) over the last WORM_WINDOW_S, as the other layers read
// the last 15 minutes. What a stamp holds is the page's (`P`): this module never sees a texture.

/** The window the layer shows, seconds: the other overlays' (heat.ts, power.ts, 15 minutes). */
export const WORM_WINDOW_S = 900;
/** A stamp each this much walk, world units: about a sprite's width, so a roamer's worm reads as separate figures (at 40,
 *  the shots showed one solid band of overlapping sprites). */
export const WORM_GAP = 120;
/** A station counts as its own, lit, from this many seconds at it in the window (the mock's 3). */
export const LIT_DWELL_S = 3;
/** The veil over the rest: how much of the colony's light it takes (the mock kept 0.14 of it). */
export const WORM_VEIL = 0.86;
/** The veil's side, world units: past any building, so a floor added after it was laid is under it too. */
export const WORM_VEIL_SIZE = 1_000_000;
/** A stay's darkness: none for a passing stamp, rising with the seconds stayed to WORM_SHADE_MAX at WORM_SHADE_FULL_S. */
export const WORM_SHADE_MAX = 0.65, WORM_SHADE_FULL_S = 30;
/** The layer's drawing order, over everything as the heat's is: the veil, the lit stations over it, the stamps over those,
 *  the newest last, each stamp's shade just over it. */
export const WORM_ORDER = { veil: 9000, lit: 9001, stamp: 9002 } as const;
/** The most stamps an agent keeps: past it, its oldest go. */
export const WORM_MAX_STAMPS = 400;
/** A LIT STATION'S SPRITES, raised over the veil: every one it is drawn as (`boxes`: a scratch pile is several boxes, all lit,
 *  not its first alone; its still where it has no list) and its working loop where it has one. Each is shown over the
 *  veil only while it shows in the colony. */
export function litMeshes<M>(spot: { art?: M; loop?: M; boxes?: readonly M[] } | undefined): M[] {
  if (!spot) return [];
  const drawn = spot.boxes?.length ? [...spot.boxes] : spot.art ? [spot.art] : [];
  return spot.loop ? [...drawn, spot.loop] : drawn;
}

/** A stamp's drawing order: over the lit stations, each a hair over every stamp before it, so the newest is on top. */
export const wormStampOrder = (id: number) => WORM_ORDER.stamp + (id % 100_000) / 100_000;
/** Its shade's: over its stamp, under the next stamp. */
export const wormShadeOrder = (id: number) => wormStampOrder(id) + 0.5 / 100_000;
/** How dark a stamp is drawn, for the seconds it stayed there (0 to WORM_SHADE_MAX). */
export const wormShade = (stay: number) => WORM_SHADE_MAX * Math.min(1, Math.max(0, stay) / WORM_SHADE_FULL_S);

/** What the page drew of an agent this frame: its time (page clock, s), its place, the station it stands at (its `thing`,
 *  null off a station), whether it walks, and whether it is up (asleep is not working: never stamped, never dwelling). */
export interface WormSample { t: number; x: number; y: number; floor: number; thing: string | null; walking: boolean; awake: boolean }
/** `t` when it was stamped, `until` the last moment the agent was there, `stay` the seconds it was; `x`, `y` and `floor`
 *  where it stood, `at` the station it stood at (null walking, or off a station), so a re-lay can carry it there. */
export interface Stamp<P> { id: number; t: number; until: number; x: number; y: number; floor: number; at: string | null; stay: number; pic: P }
/** Where a re-lay puts a stamp: its place on the floor that moved, or as it was. */
export type StampMove = (s: { x: number; y: number; floor: number; at: string | null }) => { x: number; y: number; floor: number };

/** A STATION'S SHIFT ON A RE-LAY, FOR THE STAMPS STOOD AT IT (one agent's worm: five stations joining its floor moved
 *  server.py along it five times, and its stamps stayed by README and test_fleet): a stamp at a station on `floor` moves by
 *  that station's new x against its old (`before`, `after`: each station's x, the layout's slotXs), as the agent standing
 *  there does (layout.ts rearranged); any other stays. */
export const stationShift = (floor: number, before: Readonly<Record<string, number>>, after: Readonly<Record<string, number>>): StampMove =>
  (s) => (s.at !== null && s.floor === floor && s.at in before && s.at in after ? { x: s.x + after[s.at] - before[s.at], y: s.y, floor: s.floor } : s);

/** AN AGENT'S FRAME AS A SAMPLE, from what the page keeps of it (the decision here, not in the page):
 *  its place `place` (a station's key, "cafe", or "bed:<n>"), its path still to walk; on a station only at a station, up
 *  only out of bed. */
export function sampleOf(t: number, o: { x: number; y: number; floor: number; place?: string | null; path: readonly unknown[] }): WormSample {
  const place = o.place ?? null, bed = !!place && place.startsWith("bed:");
  return { t, x: o.x, y: o.y, floor: o.floor, thing: place && !bed && place !== "cafe" ? place : null, walking: o.path.length > 0, awake: !bed };
}

interface Trail<P> { stamps: Stamp<P>[]; last: WormSample | null; dwell: { t: number; thing: string; s: number }[] }

/** EVERY AGENT'S WORM, KEPT AS IT IS DRAWN: `record` each frame, `stamps` and `lit` to draw the one shown. A stamp's picture
 *  is the page's and owned by this book: `gone` is told of each one let go (pruned, past the cap, or its agent gone), for the
 *  page to free it then and never sooner. */
export class WormBook<P> {
  private trails = new Map<string, Trail<P>>();
  private n = 0;
  constructor(private gone: (pic: P) => void = () => {}) {}

  /** One frame of an agent: a stamp when it has walked WORM_GAP from the last (`pic` asked for only then); else the seconds
   *  since its last frame added to the last stamp's stay. And those seconds added to the station it stood still at. */
  record(lane: string, s: WormSample, pic: () => P): void {
    const tr = this.trails.get(lane) ?? { stamps: [], last: null, dwell: [] };
    this.trails.set(lane, tr);
    const prev = tr.last, dt = prev && s.t > prev.t ? s.t - prev.t : 0;
    tr.last = s;
    if (dt && prev!.awake && !prev!.walking && prev!.thing !== null && prev!.thing === s.thing) {
      const d = tr.dwell.at(-1);
      // (one entry a station a second at most, so a long stay is a few entries, not one a frame)
      if (d && d.thing === s.thing && s.t - d.t < 1) d.s += dt;
      else tr.dwell.push({ t: s.t, thing: s.thing, s: dt });
    }
    if (!s.awake) return;
    const at = tr.stamps.at(-1);
    if (!at || Math.abs(s.x - at.x) + Math.abs(s.y - at.y) >= WORM_GAP) {
      // (`at`: its station only standing there; walking, its place is where it's going, never where it is)
      tr.stamps.push({ id: ++this.n, t: s.t, until: s.t, x: s.x, y: s.y, floor: s.floor, at: s.walking ? null : s.thing, stay: 0, pic: pic() });
    } else {
      // (still by its last stamp: that stamp stays, darker; the time only counts while it was up the frame before too)
      if (prev?.awake) at.stay += dt;
      at.until = s.t;
    }
    this.prune(tr, s.t);
  }

  /** The agent's stamps in the window to `now` (each there at some moment of it), oldest first (drawn in that order: the
   *  newest on top). No fade. */
  stamps(lane: string, now: number): Stamp<P>[] {
    return (this.trails.get(lane)?.stamps ?? []).filter((x) => x.until > now - WORM_WINDOW_S && x.t <= now);
  }

  /** The stations the agent stood at for LIT_DWELL_S or more in the window to `now`: lit, the rest under the veil. */
  lit(lane: string, now: number): Set<string> {
    const by = new Map<string, number>();
    for (const d of this.trails.get(lane)?.dwell ?? []) if (d.t > now - WORM_WINDOW_S && d.t <= now) by.set(d.thing, (by.get(d.thing) ?? 0) + d.s);
    return new Set([...by].filter(([, s]) => s >= LIT_DWELL_S).map(([k]) => k));
  }

  /** THE FLOORS RE-LAID, EVERY STAMP CARRIED (as colony.ts carries the agents, their paths and goals): `move` gives each
   *  stamp's new place; a stay's stamp the agent still stands by stays the one it adds to. */
  move(f: StampMove): void {
    for (const tr of this.trails.values()) for (const s of tr.stamps) Object.assign(s, f(s));
  }

  /** An agent gone from the world: its worm goes with it. */
  forget(lane: string): void {
    for (const x of this.trails.get(lane)?.stamps ?? []) this.gone(x.pic);
    this.trails.delete(lane);
  }

  private prune(tr: Trail<P>, now: number): void {
    const cut = now - WORM_WINDOW_S;
    let drop = 0;
    while (drop < tr.stamps.length && (tr.stamps[drop].until <= cut || tr.stamps.length - drop > WORM_MAX_STAMPS)) drop++;
    if (drop) { for (const x of tr.stamps.splice(0, drop)) this.gone(x.pic); }
    if (tr.dwell.length && tr.dwell[0].t <= cut) tr.dwell = tr.dwell.filter((d) => d.t > cut);
  }
}

/** Whose worm the layer shows, with the worms on (one agent at a time): a staged scene's pick (`&worm=`), else the agent
 *  followed (live, a tap picks it as it picks the follow); nobody's with the layer off. */
export const wormLane = (overlay: string | null, picked: string | null, following: string | null, key = "0"): string | null =>
  overlay === key ? picked ?? following : null;

/** A STAGED SCENE'S WORM PICKS (`&worm=dexter@1,sirius@13`, as `&follow=` cues the camera, but the camera stays where it is,
 *  so a wide scene shows one agent's worm in the whole building): each lane and its scene time, in time
 *  order; a bad time is passed by. */
export function wormCuesOf(search: string): { lane: string; at: number }[] {
  const v = new URLSearchParams(search).get("worm");
  return (v ? v.split(",") : []).map((p) => { const [lane, at] = p.split("@"); return { lane: lane.trim(), at: at === undefined ? 0 : at.trim() === "" ? NaN : Number(at) }; })
    .filter((c) => c.lane && Number.isFinite(c.at)).sort((a, b) => a.at - b.at);
}

/** The pick at scene time `t`: the newest whose time has come, or null before the first. */
export const wormPickAt = (cues: readonly { lane: string; at: number }[], t: number): string | null =>
  cues.filter((c) => c.at <= t + 1e-9).at(-1)?.lane ?? null;
