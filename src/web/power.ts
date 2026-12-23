// OVERLAY 8, SPEND AS POWER, AS THE PAGE DRAWS IT (tests/power-page.test.ts; JJ's rulings on the mock, v13, and
// later). The engine owns the attribution (src/server/power.ts sends each drawn station's spend in /world's
// `power`); every decision about the picture is here, in pure functions the renderer only applies:
// - one overlay at a time, a button strip and the keys 7, 8, 9 (`nextOverlay`);
// - each floor is ONE cable fed from its left wall, each stretch coloured by everything drawn past it, holding its colour up
//   to the station it feeds and fading only after (JJ "the whole cable is drawing the power");
// - each station a short termination up to a raised socket in its own colour, its $ an hour always shown above the socket,
//   in that colour;
// - no agent spend, and a hover only on the layer's own things: a socket's card.
// The colours: three flat steps, green, yellow from the scale's first step, red from its second, nothing blended between
// (`powerColor`, JJ), on one scale for every cable, termination and socket (config data, power-scale.json).
import SCALE from "./power-scale.json";

/** The overlays, by the key that shows each. */
// (0, the worms, the fourth; ./worm.ts draws it, on the key after 9's)
export const OVERLAYS = { "6": "long runs", "7": "token heat", "8": "spend power", "9": "git chart", "0": "worms" } as const;
export type OverlayKey = keyof typeof OVERLAYS;
/** The overlays built so far, in the panel's order: a key for one not built yet does nothing. */
export const BUILT: readonly OverlayKey[] = ["6", "7", "8", "9", "0"];

/** One overlay at a time: its key shows it, the same key again hides it, another key swaps. */
export function nextOverlay(current: OverlayKey | null, key: string): OverlayKey | null {
  if (!(BUILT as readonly string[]).includes(key)) return current;
  return current === key ? null : (key as OverlayKey);
}

/** A STAGED SCENE'S OVERLAYS (`&overlay=7@0,8@2,9@4,off@6`, as `&follow=` cues the camera; JJ, the busy
 * colony's panel switching heat, power and git about 2 s each): each cue its overlay ("off" for none) and its scene time,
 * in time order; a key for one not built is passed by. */
export function overlayCuesOf(search: string): { overlay: OverlayKey | null; at: number }[] {
  const v = new URLSearchParams(search).get("overlay");
  // (no @ is at 0; an @ with no time is a bad time, as 7@x: Number("") is 0)
  return (v ? v.split(",") : []).map((p) => { const [k, at] = p.split("@"); return { k: k.trim(), at: at === undefined ? 0 : at.trim() === "" ? NaN : Number(at) }; })
    .filter((c) => Number.isFinite(c.at) && (c.k === "off" || (BUILT as readonly string[]).includes(c.k)))
    .map((c) => ({ overlay: c.k === "off" ? null : (c.k as OverlayKey), at: c.at })).sort((a, b) => a.at - b.at);
}
/** The cue due at scene time `t` that hasn't been applied (`applied`: the index of the last applied, -1 for none): its index
 * and overlay, or null. Each cue is applied once, when its time comes, so a key pressed in between holds until the next. */
export function overlayCue(cues: readonly { overlay: OverlayKey | null; at: number }[], t: number, applied: number): { i: number; overlay: OverlayKey | null } | null {
  let i = applied;
  while (i + 1 < cues.length && cues[i + 1].at <= t + 1e-9) i++;
  return i > applied ? { i, overlay: cues[i].overlay } : null;
}

/** THE OVERLAY PANEL'S BUTTONS (`&panel=7,8,9` on a staged scene; JJ "remove the whole worm
 * thing from this story set"): those it names, in the panel's order; every built one without it, and always live. */
export function panelKeys(search: string, staged: boolean): OverlayKey[] {
  const v = staged ? new URLSearchParams(search).get("panel") : null;
  if (v === null) return [...BUILT];
  const want = new Set(v.split(",").map((k) => k.trim()));
  return BUILT.filter((k) => want.has(k));
}

/** A STAGED SCENE'S PINNED CARD (`&card=on@6,off@24`; JJ: "for the agents that we zoom in into ... the
 * stations where we zoom in show the hover screen of that overlay"): from an "on" cue to the next "off", the overlay
 * showing opens its hover card on the agent the camera follows, as a pointer over it would. In time order; no @ is at 0. */
export function cardCuesOf(search: string): { on: boolean; at: number }[] {
  const v = new URLSearchParams(search).get("card");
  return (v ? v.split(",") : []).map((p) => { const [k, at] = p.split("@"); return { k: k.trim(), at: at === undefined ? 0 : at.trim() === "" ? NaN : Number(at) }; })
    .filter((c) => Number.isFinite(c.at) && (c.k === "on" || c.k === "off"))
    .map((c) => ({ on: c.k === "on", at: c.at })).sort((a, b) => a.at - b.at);
}
/** HOW BIG A SCENE'S PINNED CARD IS DRAWN (heat-009's card was small for a 1080p zoom, scaled up to read on
 * a phone): twice the hover's size on a staged scene that pins one (`&card=`), the hover's own size otherwise. */
export const cardScaleOf = (search: string, staged: boolean): number => (staged && cardCuesOf(search).some((c) => c.on) ? 2 : 1);
/** Whether the card is pinned at scene time `t`: the newest cue whose time has come, off before the first. */
export const cardOnAt = (cues: readonly { on: boolean; at: number }[], t: number): boolean =>
  cues.filter((c) => c.at <= t + 1e-9).at(-1)?.on ?? false;

/** WHERE A CARD'S LAST HOUR IS ASKED FOR (`/power?station=`, `/heat?agent=`): live, as it was; in a contract scene
 * (`?contract=<name>`), that scene's own stream as of the world drawn (`t`, rounded down to 10 s so a card held on screen
 * asks again only as its hour moves), never the live gatherer's. */
export function cardUrl(base: string, search: string, t: number | null): string {
  const scene = new URLSearchParams(search).get("contract");
  if (!scene || t === null || !Number.isFinite(t)) return base;
  return `${base}&contract=${encodeURIComponent(scene)}&t=${Math.floor(t / 10) * 10}`;
}

/** A key press, as the page sees it: its key, its modifiers, and what it was typed into. */
export interface KeyPress { key: string; repeat?: boolean; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; target?: { tagName?: string } | null }
/** The overlay a key press leaves on, or undefined for a press that isn't the overlays' (a modifier held, typing in a field,
 * any other key, or a held key's auto-repeat, which would flicker the layer on and off). */
export function onOverlayKey(e: KeyPress, current: OverlayKey | null): OverlayKey | null | undefined {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || /^(input|textarea|select)$/i.test(e.target?.tagName ?? "")) return undefined;
  if (!(e.key in OVERLAYS)) return undefined;
  return nextOverlay(current, e.key);
}
/** What the layer draws with `overlay` on: overlay 8's power and its socket card, only with power to draw; overlay 9's
 * chart and its floor hover, only with a chart to draw. */
export const overlayView = (overlay: OverlayKey | null, power: PagePower | undefined | null, git?: unknown, runs?: unknown) => {
  const on = overlay === "8" && !!power, chart = overlay === "9" && !!git;
  return { power: on, card: on, git: chart, runs: overlay === "6" && !!runs };
};

/** The scale, $ an hour: amber from the first step, red from the second. */
export interface PowerScale { amber: number; red: number }
export const POWER_SCALE: PowerScale = { amber: SCALE.amber_per_h, red: SCALE.red_per_h };

/** THE THREE COLOURS, FLAT (JJ: "The color palette for Overlay 8, the power consumption,
 *  should go green, yellow, red." · "Like no hills in between."): no shade between them anywhere, on a cable, a
 *  termination, a socket or a plate. The green and the red are overlay 9's (gitchart.ts). */
export const POWER_GREEN = "#4ade80", POWER_YELLOW = "#facc15", POWER_RED = "#f43f5e";
/** A spend's colour: green under the scale's first step (`amber`, the yellow step), yellow from it, red from the second. */
export function powerColor(perH: number, s: PowerScale = POWER_SCALE): string {
  return perH >= s.red ? POWER_RED : perH >= s.amber ? POWER_YELLOW : POWER_GREEN;
}

/** OVERLAY 8'S PARTS NEVER SHRINK PAST SEEING (JJ, on a phone: zoomed out, each cable and
 *  its colour, the sockets and the $/h labels still clearly seen). Their world sizes, and the CSS px each keeps at least
 *  at any zoom: a cable 4 px, the least a line's hue is told at arm's length (at 2 it reads as a hairline, colour gone);
 *  its black edge 1 px, the line between it and the floor; a drop 3 px; a socket 12 px, its round shape still a socket;
 *  the $/h plate as tall as the page's smallest label line (colony.ts minPx: 15 px on a phone, 20 on a desktop). */
export const POWER_WORLD = { cable: 10, edge: 3, drop: 8, socket: 24, socketUp: 30, plateW: 100, plateH: 26 } as const;
// (the edge 2 px, not 1: the scale's colours can't hold 3:1 on the lightest dimmed wood of the floor band, sky ~1.9, red
// ~0.9, measured on the floor band's art; red would need the dim at ~72% black, the colony it is read against gone. So a
// cable is its colour on a black band, the band plainly seen on any floor: the power-size tests hold both)
export const POWER_MIN_PX = { cable: 4, edge: 2, drop: 3, socket: 12 } as const;
/** The cable's edge colour: true black. Under the overlays' one dim (./dim.ts, 0.6), the lightest dimmed wood is darker than it
 *  was under overlay 8's own 0.35, so the page's near-black (#05070b) reads 2.92:1 against it, short of 3; black reads 3.04. */
export const POWER_EDGE = "#000000";
export type PowerSizes = { [K in keyof typeof POWER_WORLD]: number };
/** World units the cable's bottom edge lies under its floor's walking line, as it was drawn at its world size: a thicker
 *  cable grows UP from there, into its own room, never down into the room below (a phone shot: grown about its
 *  centre, each floor's cable sat on the boundary and read as the next floor down's). */
export const CABLE_BOTTOM = POWER_WORLD.cable * 1.5;
/** The cable's centre, relative to its floor's walking line, at size `cable`. */
export const cableCenter = (cable: number) => -CABLE_BOTTOM + cable / 2;

/** OVERLAY 8'S DRAWING ORDER (a phone shot: the agent at each station covered its plate's middle digit).
 *  The cable and its drops stay under the sprites, on the floor; the socket and its $/h plate go over every sprite (an agent,
 *  its blanket, a station: colony.ts orders them up to 10.7), and under the colony's own marks (a raised hand 11, the tip
 *  11.5, a name tag 12). Over, not moved above the agent: zoomed out on a phone the plate is about an agent's height in world
 *  units, and a room has no room for both, so a plate lifted clear would sit in the floor above, the misreading cableCenter
 *  just undid. The overlay is what the viewer chose to read, the colony is dimmed under it, and the agent still shows around it. */
// (the socket went back UNDER the sprites once: drawn over them, its square sat on the agent's head, over its face;
// only the $/h plate, the number read, stayed over them)
// THE OVERLAY TAKES THE FRONT, ALL OF IT (JJ, on the centred socket hidden behind the agent:
// "whenever an overlay is displayed, the overlay takes the front. So in this case it doesn't make sense that the socket is
// behind the agent. That's why it's called an overlay."): the cable, its drops, the feed, the sockets and the plates over
// every station, sprite, name and mark the colony draws (it tops out at 12.05, the agents' name fills), as overlay 9's chart
// is (./gitchart.ts GIT_ORDER, still above, at 13). Only the dim stays under the sprites, darkening the colony behind it.
export const POWER_ORDER = { edge: 12.5, cable: 12.6, feed: 12.7, socket: 12.75, plate: 12.8 } as const;
/** A piece's drawing order by its kind, the one place it is decided: a run and a drop are the cable's. */
export const powerOrderOf = (kind: PowerPiece["kind"]): (typeof POWER_ORDER)[keyof typeof POWER_ORDER] =>
  POWER_ORDER[kind === "run" || kind === "drop" ? "cable" : kind];

/** Overlay 8's sizes in world units at `k` screen px a world unit: each its world size, or its floor in px when that's
 *  bigger. The socket's rise and the plate grow with the socket and the label line, so the parts keep their places. */
export function powerSizes(k: number, labelMinPx: number): PowerSizes {
  const at = (world: number, px: number) => Math.max(world, px / k);
  const socket = at(POWER_WORLD.socket, POWER_MIN_PX.socket), plateH = at(POWER_WORLD.plateH, labelMinPx);
  return { cable: at(POWER_WORLD.cable, POWER_MIN_PX.cable), edge: at(POWER_WORLD.edge, POWER_MIN_PX.edge), drop: at(POWER_WORLD.drop, POWER_MIN_PX.drop),
           socket, socketUp: POWER_WORLD.socketUp * (socket / POWER_WORLD.socket), plateH, plateW: POWER_WORLD.plateW * (plateH / POWER_WORLD.plateH) };
}

/** WHERE A STATION'S SOCKET STANDS, world x: at the station's horizontal centre (JJ: "On overlay 8, I would like
 *  the sockets to arrive on the horizontal center of the stations, not to the left"). It stood on the feed side
 *  of the widest body any agent has before (found in review), so a busy station's socket showed beside its agent; centred,
 *  it is drawn over the agent, as every overlay is (POWER_ORDER). Its drop, the cable's end and its plate follow it (the page
 *  hands floorCable this x). */
export const socketX = (stationX: number) => stationX;

/** A $/h plate on overlay 8: its centre (world x), its key (for its canvas), its text and colour. */
export interface PowerPlate { key: string; x: number; label: string; color: string }

/** WHICH PLATES A FLOOR SHOWS (JJ, option b): zoomed out, each floor only its total; the
 *  station plates come when the viewer zooms in. The switch is where they would overlap: a floor shows its stations' plates while
 *  every two neighbours stand at least a plate's width and a gap apart at this zoom (`plateW` is already the zoom's width,
 *  powerSizes), and its total alone, at its feed on the wall, once any two would touch. Per floor: a floor whose stations
 *  are far apart keeps its detail as long as it can be read, and a floor of one station never switches (its plate is its
 *  total). The gap: a fifth of a plate, so two plates never read as one long number. */
export function floorPlates(floor: string, cable: FloorCable, plateW: number): PowerPlate[] {
  const gap = plateW / 5, xs = cable.drops.map((d) => d.x);
  const fit = xs.every((x, i) => i === 0 || x - xs[i - 1] >= plateW + gap);
  return fit ? cable.drops.map((d) => ({ key: d.key, x: d.x, label: d.label, color: d.color }))
    : [{ key: `floor|${floor}`, x: cable.feedX + plateW / 2, label: perHourLabel(cable.perH), color: cable.color }];   // (from the feed inward, never out through the wall)
}

/** How high a station's stack stands above its floor's walking line at sizes `z`: the cable, the drop's rise, the socket, a
 *  gap of 4 and the plate. */
export const stackHeight = (z: PowerSizes) => cableCenter(z.cable) + z.socketUp + z.socket / 2 + 4 + z.plateH;

/** A plate where the page puts it: x its centre, dy its centre above the floor's walking line. */
export interface PlacedPlate extends PowerPlate { dy: number }

/** HOW A FLOOR'S POWER IS LAID OUT at sizes `z`, in a room `roomH` tall above its walking line. EVERY STATION KEEPS ITS SOCKET
 *  AT EVERY ZOOM (JJ: "I don't see um the sockets in all of the stations. I would expect to see them.
 *  Always."): `rise`, how high each socket stands over the cable, is its whole rise where the room holds it, and shrinks
 *  where the room is short so the socket stays inside its own room (a phone shot: zoomed all the
 *  way out a room is 25 CSS px, and the stack climbed into the room above). The plates: each station's over its socket while
 *  the room holds the whole stack and they fit side by side (floorPlates); else, JJ's option b, the floor's
 *  total on its cable line, its foot on the cable's and beside the feed, in its own room. */
export function floorPower(floor: string, cable: FloorCable, z: PowerSizes, roomH: number): { rise: number; plates: PlacedPlate[] } {
  const plates = floorPlates(floor, cable, z.plateW);
  if (stackHeight(z) <= roomH && !plates[0]?.key.startsWith("floor|")) {
    const dy = cableCenter(z.cable) + z.socketUp + z.socket / 2 + 4 + z.plateH / 2;
    return { rise: z.socketUp, plates: plates.map((p) => ({ ...p, dy })) };
  }
  const rise = Math.max(0, Math.min(z.socketUp, roomH - cableCenter(z.cable) - z.socket / 2));
  return { rise, plates: [{ key: `floor|${floor}`, x: cable.feedX + z.socket * 0.625 + 4 + z.plateW / 2, label: perHourLabel(cable.perH), color: cable.color,
                            dy: -CABLE_BOTTOM + z.plateH / 2 }] };
}

/** WHERE A FLOOR'S TOTAL STANDS on its cable line, its centre x (ruling (c); a phone shot had it over the
 *  floor's name). The total belongs at the feed (JJ: the bolt on the feed in the total's colour) and the
 *  name stays seen (JJ): just right of the name plate, inside the room, covering no station. Where that would
 *  cover a station or leave the room, right of its last station, the cable's far end ((a)). Neither fits: null, not drawn.
 *  The name plate moves as the view pans (layout placePlate), so the page asks this each frame. */
export function totalPlateX(p: { nameRight: number; roomLeft: number; roomRight: number; endX: number;
                                  stations: readonly { left: number; right: number }[]; plateW: number; gap: number }): number | null {
  const clear = (left: number) => left + p.plateW <= p.roomRight && left >= p.nameRight
    && p.stations.every((s) => left + p.plateW <= s.left || left >= s.right);
  const byName = Math.max(p.nameRight, p.roomLeft) + p.gap;
  if (clear(byName)) return byName + p.plateW / 2;
  const farEnd = Math.max(p.endX, ...p.stations.map((s) => s.right)) + p.gap;
  return clear(farEnd) ? farEnd + p.plateW / 2 : null;
}

/** One part of a floor's power as the page draws it: a stable `id`, what it is, its colour, its centre and size in world
 *  units, its drawing order; a plate carries what it says. */
export interface PowerPiece { id: string; kind: "edge" | "run" | "feed" | "drop" | "socket" | "plate"; color: string; x: number; y: number; w: number; h: number; order: (typeof POWER_ORDER)[keyof typeof POWER_ORDER]; plate?: PlacedPlate }

/** EVERY PART OF A FLOOR'S POWER, at sizes `z`, its walking line at `fy` (a review round: a pinch rebuilt the whole
 *  layer every 5%, frames to 600-1117 ms). The ids are the same at every zoom within one layout (sockets or the total), so
 *  the page keeps its meshes and only moves and scales them; other ids mean the layout switched, and it builds again. */
export function powerPieces(floor: string, fy: number, cable: FloorCable, lay: { rise: number; plates: readonly PlacedPlate[] }, z: PowerSizes): PowerPiece[] {
  const cy = fy + cableCenter(z.cable), out: PowerPiece[] = [], rise = lay.rise;
  out.push({ id: `${floor}|edge`, kind: "edge", color: POWER_EDGE, x: (cable.feedX + cable.endX) / 2, y: cy, w: cable.endX - cable.feedX + 2 * z.edge, h: z.cable + 2 * z.edge, order: powerOrderOf("edge") });
  for (const d of cable.drops)
    out.push({ id: `${floor}|dedge|${d.key}`, kind: "edge", color: POWER_EDGE, x: d.x, y: cy + rise / 2, w: z.drop + 2 * z.edge, h: rise + z.cable, order: powerOrderOf("edge") });
  cableRuns(cable).forEach((r, i) => out.push({ id: `${floor}|run|${i}`, kind: "run", color: r.color, x: (r.x0 + r.x1) / 2, y: cy, w: r.x1 - r.x0 + 0.5, h: z.cable, order: powerOrderOf("run") }));
  out.push({ id: `${floor}|feed`, kind: "feed", color: cable.color, x: cable.feedX, y: cy, w: z.socket * 1.25, h: z.socket * 1.25, order: powerOrderOf("feed") });
  // (every station its drop and socket, at every zoom: floorPower's rise)
  for (const d of cable.drops) {
    const runs = dropRuns(d, 4), h = rise / runs.length;
    runs.forEach((c, i) => out.push({ id: `${floor}|drop|${d.key}|${i}`, kind: "drop", color: c, x: d.x, y: cy + h * (i + 0.5), w: z.drop, h: h + 0.5, order: powerOrderOf("drop") }));
    out.push({ id: `${floor}|socket|${d.key}`, kind: "socket", color: d.color, x: d.x, y: cy + rise, w: z.socket, h: z.socket, order: powerOrderOf("socket") });
  }
  for (const p of lay.plates) out.push({ id: `${floor}|plate|${p.key}`, kind: "plate", color: p.color, x: p.x, y: fy + p.dy, w: z.plateW, h: z.plateH, order: powerOrderOf("plate"), plate: p });
  return out;
}

/** A WORLD UPDATE CHANGES THE LAYER IN PLACE (a zoom sweep made 17 to 19 full rebuilds of overlay
 *  8 from the scene's own world updates, ~17 ms each, every mesh and material made again): `drawn`, the pieces on screen by
 *  id, against `next`, the pieces this update lays out. Null when the layer has to be built: nothing drawn, or other ids or
 *  another order (a station starting or stopping drawing, a floor switching from its sockets to its total). Else the pieces
 *  whose colour, place, size or plate changed, to set on the meshes it has; none at all when nothing moved. */
export function powerInPlace(drawn: ReadonlyMap<string, PowerPiece> | null, next: readonly PowerPiece[]): PowerPiece[] | null {
  if (!drawn || drawn.size !== next.length) return null;
  const ids = [...drawn.keys()];
  if (next.some((p, i) => p.id !== ids[i] || p.kind !== drawn.get(p.id)!.kind)) return null;
  return next.filter((p) => {
    const d = drawn.get(p.id)!;
    return d.color !== p.color || d.x !== p.x || d.y !== p.y || d.w !== p.w || d.h !== p.h
      || d.plate?.label !== p.plate?.label || d.plate?.color !== p.plate?.color;
  });
}

/** WHY OVERLAY 8 WAS BUILT AGAIN (an open point on power-runs: the 4 builds left on the phone
 *  pinch, read as floors switching plates, unproven): when `powerInPlace` gives null, the first floor whose pieces differ,
 *  with the first id drawn and the first id now that differ there (null past an end): a plate switch reads as
 *  `<floor>|plate|<station>` against `<floor>|plate|floor|<floor>`. Null when nothing was drawn (a first build). */
export function powerBuildWhy(drawn: ReadonlyMap<string, PowerPiece> | null, next: readonly PowerPiece[]): { floor: string; was: string | null; now: string | null } | null {
  if (!drawn) return null;
  const was = [...drawn.values()];
  for (let i = 0; i < Math.max(was.length, next.length); i++) {
    const a = was[i], b = next[i];
    if (a?.id === b?.id && a?.kind === b?.kind) continue;
    return { floor: (b ?? a)!.id.split("|")[0], was: a?.id ?? null, now: b?.id ?? null };
  }
  return null;
}

/** One floor's part of an overlay 8 draw: `build` it again (its pieces, `set`, all made anew) or set `set` in place on the
 *  meshes it has; `why`, a build's reason (powerBuildWhy, null for a floor not drawn before). */
export interface PowerFloorUpdate { floor: string; build: boolean; set: readonly PowerPiece[]; why: ReturnType<typeof powerBuildWhy> }

/** ONE FLOOR SWITCHING ITS PLATES REBUILDS THAT FLOOR ALONE (the phone pinch's last whole-layer builds were each one floor
 *  switching between its stations' plates and its total, a real change of what it shows, which rebuilt every floor's
 *  meshes): each floor's pieces, `next`, against what that floor drew, `drawn` (floor -> its pieces by id), by
 *  powerInPlace. `gone`: floors drawn that are no longer laid out, dropped alone. `how`: "built" when the whole layer was
 *  made (nothing drawn, every floor built, or every floor drawn dropped with none laid), "floor" when only some floors
 *  were built or dropped, else "in place". */
export function powerFloors(drawn: ReadonlyMap<string, ReadonlyMap<string, PowerPiece>> | null,
                            next: readonly { floor: string; pieces: readonly PowerPiece[] }[]): { floors: PowerFloorUpdate[]; gone: string[]; how: "built" | "floor" | "in place" } {
  const floors = next.map(({ floor, pieces }) => {
    const was = drawn?.get(floor) ?? null, set = powerInPlace(was, pieces);
    return set ? { floor, build: false, set, why: null } : { floor, build: true, set: pieces, why: powerBuildWhy(was, pieces) };
  });
  const laid = new Set(next.map((f) => f.floor)), gone = drawn ? [...drawn.keys()].filter((f) => !laid.has(f)) : [];
  const built = floors.filter((u) => u.build).length;
  // (every floor drawn dropped with none laid is the whole layer too: nothing of it stays)
  const how = !drawn || (built === floors.length && (built > 0 || gone.length > 0)) ? "built" : built || gone.length ? "floor" : "in place";
  return { floors, gone, how };
}

/** Whether overlay 8 is drawn again for a new zoom: when any size it was drawn at is off by more than 5% at `k`. */
export function powerResized(drawn: PowerSizes | null, k: number, labelMinPx: number): boolean {
  if (!drawn) return false;
  const now = powerSizes(k, labelMinPx);
  return (Object.keys(now) as (keyof PowerSizes)[]).some((p) => Math.abs(now[p] - drawn[p]) > 0.05 * drawn[p]);
}

/** Dollars in the window, as dollars an hour. */
export const perHour = (usd: number, windowS: number) => (windowS > 0 ? (usd * 3600) / windowS : 0);
/** A socket's label: $ an hour, two decimals. */
export const perHourLabel = (perH: number) => `$${perH.toFixed(2)}/h`;

/** The power the page is sent: each drawn station's spend over `window_s`. */
/** `unpriced`: the new tokens of models with no list price, by model; absent from an older server or a fixture. */
export interface PagePower { window_s: number; stations: Record<string, { usd: number; calls: number; by: Record<string, number> }>; unpriced?: Record<string, number> }

const short = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e5 ? `${Math.round(n / 1e3)}k` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : `${Math.round(n)}`);
/** WHAT OVERLAY 8's FIGURES LEAVE OUT, in one line: the tokens of models with no price, the biggest two named; null when there
 *  are none. A price is never guessed, so without this line the figures would just read low. */
export function unpricedLine(power: Pick<PagePower, "unpriced"> | null | undefined): string | null {
  const by = Object.entries(power?.unpriced ?? {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  if (!by.length) return null;
  const names = by.map(([m]) => m), rest = names.length - 2;
  const who = rest > 0 ? `${names[0]}, ${names[1]} and ${rest} more` : names.join(" and ");
  return `Not in these figures: ${short(by.reduce((s, [, n]) => s + n, 0))} tokens of ${who}, which ${by.length > 1 ? "have" : "has"} no price yet`;
}

export interface CableStop { x: number; color: string }
export interface Drop { key: string; x: number; perH: number; color: string; label: string }
export interface FloorCable { feedX: number; endX: number; perH: number; color: string; stops: CableStop[]; drops: Drop[] }

/** UNSPENT STATIONS HAVE SOCKETS TOO (JJ: "the sockets in all of the stations. Always."): a station that drew nothing in the window gets its drop and socket at
 *  $0.00/h, the scale's coolest colour. The one switch: false leaves only the stations that drew. (Spend, never activity:
 *  the page reads no agent's state, tests/page-rules.test.ts.) */
export const UNSPENT_SOCKETS = true;

/**
 * One floor's cable: fed at `feedX` (its left wall), running past each station that drew in the window (with `unspent`, every
 * station), in x order. Each stretch carries everything drawn past it and is its colour whole: it holds it up to the station
 * it feeds, so the cable at a station is never cooler than the station, and the next stretch's starts at that junction (no
 * fade, which would draw a hue between the steps: JJ). Null when the floor has no station to run past.
 */
export function floorCable(stations: readonly { key: string; x: number }[], power: PagePower, feedX: number, s: PowerScale = POWER_SCALE, unspent = UNSPENT_SOCKETS): FloorCable | null {
  const on = stations.map((st) => ({ ...st, perH: perHour(power.stations[st.key]?.usd ?? 0, power.window_s) }))
    .filter((st) => unspent || st.perH > 0).sort((a, b) => a.x - b.x);
  if (!on.length) return null;
  const total = on.reduce((t, st) => t + st.perH, 0);
  const stops: CableStop[] = [], drops: Drop[] = [];
  let from = feedX, carried = total;
  for (const st of on) {
    stops.push({ x: from, color: powerColor(carried, s) });
    stops.push({ x: st.x, color: powerColor(carried, s) });
    drops.push({ key: st.key, x: st.x, perH: st.perH, color: powerColor(st.perH, s), label: perHourLabel(st.perH) });
    carried -= st.perH; from = st.x;
  }
  return { feedX, endX: on[on.length - 1].x, perH: total, color: powerColor(total, s), stops, drops };
}

/** A CABLE AS SOLID RUNS (the renderer allocates no texture per update, colony.ts): ONE RUN A STRETCH, from the stretch's
 *  start to the station it feeds, in its one colour. A stretch is one colour whole since the steps went flat (JJ), so cutting it finer drew nothing more; and the count is the floor's stations', the same at every zoom (a
 *  fixed run length gave a floor a run more or less as its sockets' x moved with the zoom, and each such zoom rebuilt the
 *  layer). `floorCable`'s stops come in pairs, a stretch's start and its end. */
export function cableRuns(cable: FloorCable): { x0: number; x1: number; color: string }[] {
  const out: { x0: number; x1: number; color: string }[] = [];
  for (let i = 0; i + 1 < cable.stops.length; i += 2) out.push({ x0: cable.stops[i].x, x1: cable.stops[i + 1].x, color: cable.stops[i].color });
  return out;
}

/** A termination as `n` runs up from the cable, each its station's own colour (no blend from the cable's: JJ). */
export const dropRuns = (d: Drop, n: number) => Array.from({ length: n }, () => d.color);

/** The socket card's numbers, from `/power?station=`. */
export interface Series { station: string; step_s: number; usd: number[]; calls: number; usd_total: number; per_call: number | null }
export interface SocketCard { title: string; rate: string; calls: string; who: { lane: string; color: string; usd: string }[]; spark: number[]; sparkColor: string }

/**
 * A socket's card (JJ, "Yes" to: who drew from it and how much, calls in the window, cost per call, and a
 * sparkline of its last hour): its name, its $ an hour, its calls and cost a call in the window, each lane's dollars (most
 * first), and its last hour by 5 minutes as heights 0..1.
 */
export function socketCard(name: string, power: PagePower, key: string, series: Series | null, colors: Record<string, string>, s: PowerScale = POWER_SCALE): SocketCard {
  const st = power.stations[key] ?? { usd: 0, calls: 0, by: {} }, perH = perHour(st.usd, power.window_s), calls = Math.round(st.calls);
  const each = calls ? `${((st.usd / calls) * 100).toFixed(1)}¢ a call` : "no calls";
  return {
    title: name, rate: perHourLabel(perH), calls: `${calls} call${calls === 1 ? "" : "s"} in ${Math.round(power.window_s / 60)} min · ${each}`,
    who: Object.entries(st.by).filter(([, u]) => u > 0).sort((a, b) => b[1] - a[1]).map(([lane, u]) => ({ lane, color: colors[lane] ?? "#888", usd: `$${u.toFixed(2)}` })),
    spark: sparkOf(series?.usd ?? []), sparkColor: powerColor(perH, s),
  };
}

/** A card's sparkline: each value as a height 0..1 against the largest (overlay 8's socket card and overlay 7's heat card). */
export function sparkOf(values: readonly number[]): number[] {
  const max = Math.max(0, ...values);
  return values.map((v) => (max > 0 ? v / max : 0));
}
