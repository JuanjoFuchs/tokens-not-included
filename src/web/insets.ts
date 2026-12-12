// THE COLONY UNDER GLASS (JJ, approving the full-bleed mock: the viewer fills the whole page,
// and Command Bridge's top bar, its full-height agent-card strip and the avatar bar float over it as glass; "lets
// ship it"). Command Bridge posts where its glass lies over the frame (`{tni: "insets", top, left, right, bottom}`, CSS px
// from each frame edge, Command Bridge's side); the page keeps the floors inside the clear rectangle that leaves, less its own
// avatar bar along the bottom, and stands that bar just above the bottom glass. Every decision is here; the page applies.

/** Where the glass lies over the frame: CSS px from each of its edges. */
export interface Insets { top: number; left: number; right: number; bottom: number }
export const NO_INSETS: Insets = { top: 0, left: 0, right: 0, bottom: 0 };
/** The avatar bar's gap to the glass under it, and to the floors over it. */
export const BAR_GAP = 10;

/** A posted message's insets, or null when it isn't one (any other message, a side missing, negative or not a number). */
export function parseInsets(data: unknown): Insets | null {
  const d = data as Record<string, unknown> | null;
  if (!d || typeof d !== "object" || d.tni !== "insets") return null;
  const side = (k: string) => (typeof d[k] === "number" && Number.isFinite(d[k] as number) && (d[k] as number) >= 0 ? Math.round(d[k] as number) : null);
  const [top, left, right, bottom] = ["top", "left", "right", "bottom"].map(side);
  return top === null || left === null || right === null || bottom === null ? null : { top, left, right, bottom };
}

// THE OVERLAY ICONS, TOP RIGHT (JJ: "I thought we were going to change the Toggles ... for the overlays
// to the mock up that you gave me"; the mock layout-full-height-glass-bar): a glass panel of three icons, 7, 8 and 9,
// in the top right corner inside the glass, each with its number on a badge at its bottom right, the phone's the same.
// The fit leaves the panel's height at the top, as it leaves the avatar bar's at the bottom.
/** The panel's gap to the glass over it and beside it, CSS px (the mock's 12). */
export const PANEL_GAP = 12;
/** How far a number badge hangs below its icon, CSS px (the mock's -8): the floors keep clear of it too. */
export const BADGE_OUT = 8;

/** Where the icon panel stands, CSS px from the frame's top and right: PANEL_GAP inside the top and right glass. */
export function panelPlace(ins: Insets): { top: number; right: number } {
  return { top: ins.top + PANEL_GAP, right: ins.right + PANEL_GAP };
}

/** Where the follow-who-is-working panel stands, CSS px from the frame's top and left: the icon panel's mirror, PANEL_GAP
 *  inside the top and left glass, so it sits in the band the fit already keeps clear for the icon panel. */
export function followPlace(ins: Insets): { top: number; left: number } {
  return { top: ins.top + PANEL_GAP, left: ins.left + PANEL_GAP };
}

/** The clear rectangle a `w` x `h` frame leaves for the floors: inside the glass, above the avatar bar (`barH` px tall,
 *  BAR_GAP over the glass and BAR_GAP under the floors), and below the icon panel (`panelH` px tall, PANEL_GAP under the
 *  glass, its badges BADGE_OUT under it, and BAR_GAP over the floors). Never under 1 px a side. */
export function clearArea(w: number, h: number, ins: Insets, barH: number, panelH = 0): { x: number; y: number; w: number; h: number } {
  const bar = barH > 0 ? barH + 2 * BAR_GAP : 0, panel = panelH > 0 ? PANEL_GAP + panelH + BADGE_OUT + BAR_GAP : 0;
  return { x: ins.left, y: ins.top + panel, w: Math.max(1, w - ins.left - ins.right), h: Math.max(1, h - ins.top - panel - ins.bottom - bar) };
}

/** THE DOUBLE CLICK FILLS THE PAGE (JJ: "I would like that the double click ... zooms the colony ... to
 *  the full screen, like I don't mind that ... some part of the colony is behind the agent avatars bar"): the rectangle the
 *  fit fills, the whole frame (`full`), edge to edge under the glass and the bars, where the page opens (JJ), or
 *  after a double click the clear one inside them. */
/** WHAT A DOUBLE CLICK FITS (from JJ): back to the whole frame when the viewer has panned or
 *  zoomed (`moved`), whichever fit it had; from a view untouched since its fit, the other fit (whole frame to glass, and
 *  back). True: the whole frame. */
export const nextFit = (full: boolean, moved: boolean): boolean => moved || !full;

/** How far a view may drift from its fit and still count as untouched: MOVED_PX on screen, or a zoom MOVED_ZOOM off (a
 *  double tap's own jitter pans a few px, and with it every double tap would read as a move). */
export const MOVED_PX = 6, MOVED_ZOOM = 0.02;
/** Whether `view` has been panned or zoomed away from `fitted`, the view its fit made (cx, cy world units, k px a unit). */
export function viewMoved(fitted: { cx: number; cy: number; k: number }, view: { cx: number; cy: number; k: number }): boolean {
  return Math.abs(view.k - fitted.k) > MOVED_ZOOM * fitted.k || Math.hypot(view.cx - fitted.cx, view.cy - fitted.cy) * fitted.k > MOVED_PX;
}

type View = { cx: number; cy: number; k: number };
/** The camera a page keeps across a new build's reload (main.ts CAMERA_KEY): the view, whether the viewer had moved it, whom it
 *  followed, and the fit it was judged against, which of the two fits that was (`full`). */
export interface KeptCamera { view: View; moved: boolean; follow: string | null; fitted?: View; full?: boolean }
/** A KEPT CAMERA AS THE PAGE TAKES IT BACK (the view once came back without its fit, so
 *  the first double click after every new build read an untouched fit as moved and went to the whole frame): its fit and
 *  which fit, as kept. A camera kept by a page from before they were (one reload, the build that adds them): an unmoved
 *  view is its own fit, the whole frame's; a moved one keeps `fitted`, the page's own, which it is off anyway. */
export function restoredCamera(c: KeptCamera, fitted: View): Required<KeptCamera> {
  return { view: { ...c.view }, moved: c.moved, follow: c.follow, fitted: { ...(c.fitted ?? (c.moved ? fitted : c.view)) }, full: c.full ?? true };
}

export function fitRect(full: boolean, w: number, h: number, ins: Insets, barH: number, panelH: number): { x: number; y: number; w: number; h: number } {
  return full ? { x: 0, y: 0, w: Math.max(1, w), h: Math.max(1, h) } : clearArea(w, h, ins, barH, panelH);
}

/** The camera's centre, world units, that puts world point (`tx`, `ty`) at the clear rectangle's centre at scale `k` px a
 *  unit, in a `w` x `h` frame (world y up, screen y down). With no glass and no bar it is the point itself. */
export function viewCentre(tx: number, ty: number, k: number, w: number, h: number, clear: { x: number; y: number; w: number; h: number }): { cx: number; cy: number } {
  return { cx: tx - (clear.x + clear.w / 2 - w / 2) / k, cy: ty + (clear.y + clear.h / 2 - h / 2) / k };
}

/** WHERE A FOLLOWED AGENT'S CAMERA CENTRES, world y: on the agent (`ty`), but on a screen taller than it is wide never
 *  so high that sky shows over the roof (`roof`, the building's top). There the follow's zoom shows far more height than
 *  width, so an agent near the top floor put a third of a phone screen of empty sky over the building. A wide screen is
 *  left as it was. `w` x `h` is the frame, CSS px; `k` the scale, px a world unit.
 *  THE ROOF STOPS AT THE GLASS'S EDGE, NOT THE FRAME'S (`top`, the glass over the frame's top, CSS px): inside Command
 *  Bridge on a phone its bar covers the frame's top 80 px, and a roof stopped at the frame's edge left the roof and the
 *  top floor's upper part under the bar. */
export function followY(ty: number, roof: number, k: number, w: number, h: number, top = 0): number {
  return h > w ? Math.min(ty, roof - (h / 2 - top) / k) : ty;
}

/** The hover card's gap from the pointer, and its least margin to the canvas's edge, CSS px. */
export const CARD_GAP = 14, CARD_MARGIN = 4;

/** WHERE A HOVER CARD STANDS (the hover clamp for both the 7 card and the 8 socket card, inside the
 *  canvas at every edge; a hover shot had an agent at the right edge with its card cut off). Its top left, CSS px from the
 *  canvas's: CARD_GAP right of and below the pointer `p`; to its left, or above it, where that side would run past the
 *  canvas; and never nearer than CARD_MARGIN to any edge (a card bigger than the canvas keeps its top left in). */
export function cardPlace(p: { x: number; y: number }, card: { w: number; h: number }, canvas: { w: number; h: number }): { left: number; top: number } {
  const side = (at: number, size: number, room: number) => {
    const after = at + CARD_GAP, before = at - CARD_GAP - size;
    const want = after + size <= room - CARD_MARGIN ? after : before;
    return Math.max(CARD_MARGIN, Math.min(want, room - CARD_MARGIN - size));
  };
  return { left: side(p.x, card.w, canvas.w), top: side(p.y, card.h, canvas.h) };
}

/** A rectangle on the canvas, CSS px: left, right, top, bottom. */
export interface Box { x0: number; x1: number; y0: number; y1: number }
const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));

/** What a pinned card on `floor` keeps clear of: every station and agent on that floor but its own (`skip`, by key). */
export const pinAvoid = (things: readonly (Box & { key: string; floor: number })[], floor: number, skip: readonly string[]): Box[] =>
  things.filter((t) => t.floor === floor && !skip.includes(t.key)).map(({ x0, x1, y0, y1 }) => ({ x0, x1, y0, y1 }));

/** WHERE A SCENE'S PINNED CARD STANDS (the card covered the agent it's about, so it is anchored right of the
 *  station, clear of the sprite, so you can see who's working), CSS px: beside the station (`x0` to `x1` its left and right
 *  edges, `y` its top, `y1` its foot), its top at the station's top, inside the canvas at every edge as a hover's card is;
 *  on the side where it covers least of the station itself and of `avoid` (the floor's other stations and agents: the
 *  heat still's card over the README bookcase beside sirius's station), the right on a tie. */
export function pinPlace(st: { x0: number; x1: number; y: number; y1: number }, card: { w: number; h: number }, canvas: { w: number; h: number }, avoid: readonly Box[] = []): { left: number; top: number } {
  const clamp = (v: number, size: number, room: number) => Math.max(CARD_MARGIN, Math.min(v, room - CARD_MARGIN - size));
  const top = clamp(st.y, card.h, canvas.h), own: Box = { x0: st.x0, x1: st.x1, y0: st.y, y1: st.y1 };
  const covers = (left: number) => {
    const c = { x0: left, x1: left + card.w, y0: top, y1: top + card.h };
    return [own, ...avoid].reduce((s, b) => s + overlap(c, b), 0);
  };
  const right = clamp(st.x1 + CARD_GAP, card.w, canvas.w), left = clamp(st.x0 - CARD_GAP - card.w, card.w, canvas.w);
  return { left: covers(left) < covers(right) ? left : right, top };
}

/** The text plate's widest and narrowest, CSS px, its padding and border included. */
export const PLATE_MAX_W = 560, PLATE_MIN_W = 240;

/** HOW WIDE THE TEXT PLATE MAY BE, TO STAND BESIDE ITS AGENT AND COVER NONE OF IT: the room on the wider side of the agent's
 *  box (`x0` to `x1`, CSS px), less the gap pinPlace leaves to it and the margin it keeps to the canvas's edge. At its full
 *  PLATE_MAX_W beside an agent followed to the middle of a canvas 1280 px wide, the plate had 497 px for 557 and was pushed
 *  64 px over the agent's hand. Never over PLATE_MAX_W; never under PLATE_MIN_W: a canvas too narrow to give that
 *  beside the agent (a phone's) does not have the plate beside it at all (plateSpot). */
export function plateWidth(agent: { x0: number; x1: number }, canvasW: number): number {
  const side = Math.max(agent.x0, canvasW - agent.x1) - CARD_GAP - CARD_MARGIN;
  return Math.max(PLATE_MIN_W, Math.min(PLATE_MAX_W, Math.floor(side)));
}

/** The least height a plate is worth showing at, CSS px: its head, padding and border, and three lines (layout.ts
 *  TEXT_CHROME_PX + TEXT_LEAST_LINES * TEXT_LINE_PX). */
export const PLATE_LEAST_H = 94;

/** Where the text plate goes about its agent, and the most it may measure there, CSS px. */
export interface PlateSpot { where: "beside" | "below" | "above"; maxW: number; maxH: number }

/** THE PLATE NEVER STANDS OVER THE AGENT IT IS ABOUT. Beside it where the wider side has the plate's least width
 *  (plateWidth, as ever, and `tall` the most of the canvas's height it may fill). Where no side has that (a phone held
 *  upright: 390 px wide, the agent followed to the middle, 240 px wanted and 100 to be had), beside meant over: the plate
 *  covered the agent and its station whole. There it goes BELOW the agent, the canvas's width to itself, and only as
 *  tall as the room under the agent's feet; above it instead when below has no room for the least plate and above has
 *  more. `agent`: its box, `y` its top and `y1` its foot. */
export function plateSpot(agent: { x0: number; x1: number; y: number; y1: number }, canvas: { w: number; h: number }, tall: number): PlateSpot {
  const side = Math.max(agent.x0, canvas.w - agent.x1) - CARD_GAP - CARD_MARGIN;
  if (side >= PLATE_MIN_W) return { where: "beside", maxW: plateWidth(agent, canvas.w), maxH: tall };
  const below = canvas.h - CARD_MARGIN - (agent.y1 + CARD_GAP), above = agent.y - CARD_GAP - CARD_MARGIN;
  const where = below >= PLATE_LEAST_H || below >= above ? "below" : "above";
  return { where, maxW: Math.min(PLATE_MAX_W, canvas.w - 2 * CARD_MARGIN), maxH: Math.max(0, Math.min(tall, where === "below" ? below : above)) };
}

/** Where the plate stands at its spot, once measured (`plate`): beside, as a pinned card stands beside its station
 *  (pinPlace); below or above, centred on the agent, inside the canvas at its left and right, the gap between them. */
export function platePlace(spot: PlateSpot, agent: { x0: number; x1: number; y: number; y1: number }, plate: { w: number; h: number }, canvas: { w: number; h: number }): { left: number; top: number } {
  if (spot.where === "beside") return pinPlace(agent, plate, canvas);
  const left = Math.max(CARD_MARGIN, Math.min((agent.x0 + agent.x1) / 2 - plate.w / 2, canvas.w - CARD_MARGIN - plate.w));
  return { left, top: spot.where === "below" ? agent.y1 + CARD_GAP : agent.y - CARD_GAP - plate.h };
}

/** WHERE THE ROOM FOR A PLATE ENDS, CSS px from the canvas's top: the avatar bar's own top when there is one (it stands
 *  BAR_GAP above the bottom glass and is `barH` tall: barPlace), the canvas's foot when there is none. The bar is a
 *  control of the page's own, fixed over the canvas: a plate that ran to the canvas's foot ran under the roster's
 *  buttons. */
export function plateFoot(canvasH: number, ins: Insets, barH: number): number {
  return barH > 0 ? Math.max(0, canvasH - ins.bottom - BAR_GAP - barH) : canvasH;
}

/** Where the avatar bar stands, CSS px: its centre's left, its bottom, and its widest, so it sits in the clear width just
 *  above the bottom glass and never reaches under the side glass. */
export function barPlace(w: number, ins: Insets): { left: number; bottom: number; maxWidth: number } {
  const clear = Math.max(1, w - ins.left - ins.right);
  return { left: ins.left + clear / 2, bottom: ins.bottom + BAR_GAP, maxWidth: Math.max(1, clear - 24) };
}
