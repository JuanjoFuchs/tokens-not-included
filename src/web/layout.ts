// The renderer's pure geometry, in world units: how a wing is cut from its room art, and how one floor's station
// labels share their row. Nothing here touches the page: see ./colony.ts.

/** [art x0, art x1, x from the shaft] */
export type Piece = [number, number, number];

/**
 * A wing exactly `w` wide: the art from `cut` to the end of the plain stretch, the stretch again as often as it
 * takes (the last one cut to fit), then the rest of the art; narrower than the art, the middle is left out.
 * `w` is at least the art's two ends: from `cut` to the stretch, and from the stretch to the far wall.
 */
export function roomPieces(artW: number, cut: number, [s0, s1]: [number, number], w: number): { pieces: Piece[]; w: number } {
  const sw = s1 - s0, extra = w - artW + cut;
  if (extra < 0) {
    const left = Math.max(s0, w + cut - (artW - s1));
    return { pieces: [[cut, left, 0], [s1, artW, left - cut]], w: left - cut + artW - s1 };
  }
  const out: Piece[] = [[cut, s1, 0]];
  let x = s1 - cut;
  for (let left = extra; left > 0.5; left -= sw) { const c = Math.min(sw, left); out.push([s0, s0 + c, x]); x += c; }
  out.push([s1, artW, x]);
  return { pieces: out, w: artW - cut + extra };
}

/**
 * A row of things along one wing, in world units from the shaft: the first one's centre at `first` when the wing is
 * as narrow as they allow, a pitch of `step` between them, and `tail` of wall past the last cell to the far wall.
 */
export interface Row { first: number; tail: number; step: number }

/** How wide a wing must be for `n` things on it at their pitch. */
export const wingNeed = (n: number, r: Row) => r.first + r.tail + n * r.step;

/**
 * Where `n` things stand on a wing, from the shaft: the first at `first`, the rest one pitch further out each, however
 * wide the wing (JJ: "position them starting as close as possible to the ladder, and then pushing the rest
 * spanning outside, away from the ladder"). The spare wall is at the far end.
 */
export function pack(n: number, r: Row): number[] {
  return Array.from({ length: n }, (_, j) => r.first + j * r.step);
}

/**
 * A floor's things in their slots: even slots in the right wing, odd in the left, each wing's in slot order from the
 * ladder out. A thing keeps its slot while it stays (JJ: "sometimes the tools shift positions"); one that goes
 * frees it. Neither wing holds two more than the other: the heavier one's outermost thing crosses to the outer end
 * of the lighter one, so the ladder stays central and the least used stay farthest from it. A new thing takes the
 * lighter wing's first free slot (the right on a tie), so the model's order, most used first, alternates out from
 * the ladder.
 * A STATION IN USE STAYS (JJ: "manifestation is being used while the agent is on it yes it should stay there
 * But as soon as the agent finishes with it, it can move closer to the ladder, right? I would assume because there's a
 * space."): `inUse` neither crosses wings nor closes up, and nothing behind it passes it, so the space it leaves stays
 * until it's free. Everything else closes up here, toward the ladder, in order.
 */
/** The slots nearest the ladder that a floor's most wanted stand in, half each side: the world and the page both pass it. */
export const BAND = 4;
/**
 * THE SEATS AT EACH SPOT, KEPT (colony.ts): `here` is each spot's lanes in the world's order, `seats` each spot's lanes by
 * seat, changed in place. EACH AGENT KEEPS ITS SEAT AT A MACHINE (JJ: "I wonder why is Kepler racing?"): the seats used to
 * follow the model's order, so one agent arriving or leaving gave everyone else there a new seat and sent them running.
 * Now a newcomer takes the first free seat and the others stay where they are. `here` names every agent the world has,
 * drawn yet or not: seated only once its art had loaded, the first art to load took the first seat, so the seats followed
 * the load order and not the world's (two agents at one station swapped from one load to the next).
 */
export function keepSeats(seats: Record<string, (string | null)[]>, here: Record<string, string[]>): void {
  for (const key of Object.keys(seats)) if (!here[key]) delete seats[key];
  for (const [key, lanes] of Object.entries(here)) {
    const s = seats[key] = seats[key] || [];
    for (let i = 0; i < s.length; i++) if (s[i] != null && !lanes.includes(s[i]!)) s[i] = null;
    for (const l of lanes) if (!s.includes(l)) { const free = s.indexOf(null); if (free >= 0) s[free] = l; else s.push(l); }
  }
}

/** The meetings whose spot is fixed (colony.ts `meetFixed`: a key per walker and host, its spot or none yet). */
export function fixedMeetings(fixed: ReadonlyMap<string, unknown>): Set<string> {
  return new Set([...fixed].filter(([, m]) => !!m).map(([k]) => k));
}

/** Whether the meetings fixed changed between two moments of one update: one fixed or one ended, either way whoever it
 *  passes over (the cafe queue, anyone stepped aside) stands somewhere else. */
export function meetingsChanged(before: ReadonlySet<string>, after: ReadonlySet<string>): boolean {
  return before.size !== after.size || [...after].some((k) => !before.has(k));
}

export function assignSlots(was: (string | null)[], list: string[], inUse: ReadonlySet<string> = new Set(), band = 0): (string | null)[] {
  const s = was.map((k) => (k != null && list.includes(k) ? k : null));
  const count = (side: number) => s.filter((k, i) => k != null && i % 2 === side).length;
  const last = (side: number, movable = false) => { let i = s.length - 1; while (i >= 0 && (s[i] == null || i % 2 !== side || (movable && inUse.has(s[i]!)))) i--; return i; };
  const put = (k: string, i: number) => { while (s.length <= i) s.push(null); s[i] = k; };
  // (the first slot of that side's parity at or past `from`)
  const from = (side: number, i: number) => i + ((i % 2 === side) ? 0 : 1);
  const balance = () => {
    for (let r = count(0), l = count(1); Math.abs(r - l) > 1; r = count(0), l = count(1)) {
      const heavy = r > l ? 0 : 1, i = last(heavy, true);
      if (i < 0) break;         // (all of that wing in use: it stays heavy until one is free)
      const k = s[i]!;
      s[i] = null;
      put(k, from(1 - heavy, last(1 - heavy) + 1));
    }
  };
  balance();
  // THE BAND: the `band` first of the list (most wanted first) stand in the `band` slots nearest the ladder, `band / 2` a wing
  // (JJ: "the most recent you know machines slash artifacts should appear closest to the ladder and the rest
  // should, you know, slide" · "Frequency and recency, maybe"). One of them that's out of the band, and free, takes
  // its wing's first slot past any in use there, and the rest slide out one into the gap it left; a new one goes in the
  // lighter wing's. One already in the band never moves for another, so two an agent goes back and forth between, both in
  // the band, never swap places.
  const near = band >> 1, wanted = band > 0 ? list.slice(0, band) : [];
  const into = (k: string, side: number): boolean => {
    const w: (string | null)[] = [];
    for (let i = side; i < s.length; i += 2) w.push(s[i]);
    const own = w.indexOf(k);
    if (own >= 0) w[own] = null;
    // (held: in use, or one of the most wanted already in the band; the slide goes round those)
    const held = (j: number) => w[j] != null && (inUse.has(w[j]!) || (j < near && wanted.includes(w[j]!)));
    // where it goes: its wing's first band slot not held, and past every station in use before the gap the slide ends in,
    // so nothing passes one in use
    let p = 0, g = 0;
    for (;;) {
      while (p < w.length && held(p)) p++;
      g = p;
      while (g < w.length && w[g] != null) g++;
      let busy = -1;
      for (let j = p; j < g; j++) if (inUse.has(w[j]!)) busy = j;
      if (busy < 0) break;
      p = busy + 1;
    }
    if (p >= near) return false;
    if (g === w.length) w.push(null);
    const moving = [];
    for (let j = p; j <= g; j++) if (!held(j)) moving.push(j);
    for (let m = moving.length - 1; m > 0; m--) w[moving[m]] = w[moving[m - 1]];
    w[p] = k;
    const old = s.indexOf(k);
    if (old >= 0 && old % 2 !== side) s[old] = null;      // (crossing from the other wing)
    w.forEach((x, j) => { const i = side + 2 * j; while (s.length <= i) s.push(null); s[i] = x; });
    return true;
  };
  // (most wanted first: it takes the first free band slot, so the order out from the ladder is theirs)
  for (const k of wanted) {
    const at = s.indexOf(k);
    if (at >= 0 && (at >> 1) < near) continue;          // (in the band already: it stays)
    if (at >= 0 && inUse.has(k)) continue;              // (in use: it moves once it's free)
    const side = at >= 0 ? at % 2 : count(0) <= count(1) ? 0 : 1;
    if (!into(k, side)) into(k, 1 - side);
  }
  balance();
  for (const k of list) {
    if (s.includes(k)) continue;
    const side = count(0) <= count(1) ? 0 : 1, free = s.findIndex((x, j) => x == null && j % 2 === side);
    put(k, free >= 0 ? free : from(side, s.length));
  }
  for (const side of [0, 1]) {
    let to = side;
    for (let i = side; i < s.length; i += 2) {
      const k = s[i];
      if (k == null) continue;
      if (inUse.has(k)) { to = i + 2; continue; }
      if (i !== to) { s[to] = k; s[i] = null; }
      to += 2;
    }
  }
  while (s.length && s[s.length - 1] == null) s.pop();
  return s;
}

/**
 * Where the `k`th of a queue stands: at `start`, then `step` further each in direction `dir`, passing over every spot
 * strictly inside a span (a meeting's two and a body round them: JJ, nobody stands between two talking).
 */
export function queueX(k: number, start: number, step: number, dir: 1 | -1, spans: { lo: number; hi: number }[]): number {
  let x = start;
  for (let i = 0; ; x += dir * step) {
    const s = spans.find((sp) => x > sp.lo && x < sp.hi);
    if (s) { x = (dir > 0 ? s.hi : s.lo) - dir * step; continue; }
    if (i++ === k) return x;
  }
}

/** A floor's slots as its two wings, each from the ladder out; `null` is a space a station in use is holding open. */
export function wings(slots: (string | null)[]): { right: (string | null)[]; left: (string | null)[] } {
  const side = (p: number) => {
    const out = slots.filter((_, i) => i % 2 === p);
    while (out.length && out[out.length - 1] == null) out.pop();
    return out;
  };
  return { right: side(0), left: side(1) };
}

// a plate's size per unit of its line height: its texture draws a 62 px monospace (0.55 em wide, so 34.1 px, taken
// as 35) on a 96 px line, 44 px of side padding, 76 px of plate on one line and 66 px more for each line after
const CHAR = 35 / 96, PAD = 44 / 96, ONE = 76 / 96, MORE = 66 / 96;
/** The most characters a plate's texture holds on a line. */
export const MAX_LINE_CHARS = 21;
/** Shorter than this and a shortened name says nothing: it hides instead. */
const MIN_CHARS = 6;
const MAX_LINES = 3;

/** A LIFE BAR UNDER THE NAME (spec 004; JJ: "below the titles and the agent names ... not next to them")
 * makes its plate this much taller per unit of line height: the texture's 40 px row on a 96 px line. Its width is the
 * text's, so the plate is no wider. */
export const BAR_ROW = 40 / 96;
export const plateW = (chars: number, line: number, _bar = false) => line * (chars * CHAR + PAD);
export const plateH = (lines: number, line: number, bar = false) => line * (ONE + (lines - 1) * MORE + (bar ? BAR_ROW : 0));

/** The inside of a bar's frame, in the plate texture's px (a line is 96): its fill's height. */
export const BAR_INNER = 20;
/** Spec 004 NFR2: "The bar stays legible at the zoom where its name is legible: at least 3 px tall on screen." */
export const BAR_MIN_PX = 3;
/**
 * A BAR'S INSIDE FOR A LINE OF `linePx` ON SCREEN, texture px: BAR_INNER wherever that is BAR_MIN_PX or more on screen, so
 * every bar drawn at that size stays exactly as it is (a ruling: the bars at the sizes seen today stay as they are);
 * taller only below, just enough for BAR_MIN_PX. A station's name shows down to STATION_MIN_PX, 12 px, where BAR_INNER
 * was 2.5 px. The row grows, never the text: the plate is that much taller.
 */
export function barInner(linePx: number): number {
  return (linePx * BAR_INNER) / 96 >= BAR_MIN_PX ? BAR_INNER : Math.ceil((BAR_MIN_PX * 96) / linePx);
}
/** How much taller a plate is, per unit of its line height, for a bar's inside of `inner` texture px. */
export const barGrow = (inner: number) => (inner - BAR_INNER) / 96;

/** How many lines of this height stand in `band` world units; 0 when not even one does. */
export function linesThatFit(band: number, line: number): number {
  if (plateH(1, line) > band) return 0;
  return Math.min(MAX_LINES, 1 + Math.floor((band - plateH(1, line)) / (line * MORE)));
}

/** A station's line height never goes under this many screen px; below it a name is a smear, and hides. */
export const STATION_MIN_PX = 12;

/** What a label is, for whether it shows: an agent's tag, a floor's name plate, or any other (a machine's, a room's). */
export type LabelKind = "worker" | "plate" | "other";

/**
 * Whether a label shows this frame (placeLabels). ON A PHONE, A LABEL SHOWS ONLY WHEN TAPPED (JJ: "in a
 * constrained view like the phone, the labels for the agents and the machines and the floors should only be visible on
 * hover"), an agent's tag only on hover everywhere (JJ), and a label too small to read at its cap hides.
 * EXCEPT A FLOOR'S NAME, ALWAYS (JJ: "I would like the floor names to always be visible."), AND A PLATE THE WORLD PINS
 * (`pinned`: a sub-agent copy's tool, which the world says shows always, the owner's goal being transparency).
 * ...AND AN AGENT AT WORK AT A STATION, UNSELECTED (`working`, workedAt), ON A PHONE AS ON A DESKTOP: JJ, "Whenever an agent
 * is working on a station ... the agent label and the station label should be visible" · "even if the agent is not
 * selected" · "phone should be similar behavior to desktop."
 */
export function labelShown(l: { kind: LabelKind; narrow: boolean; followed: boolean; revealed: boolean; hovered: boolean; linePx: number; working?: boolean; pinned?: boolean }): boolean {
  if (l.kind === "plate" || l.pinned) return true;
  if (l.narrow && !l.followed && !l.revealed && !l.working) return false;
  if (l.kind === "worker") return l.followed || l.hovered || l.revealed || !!l.working;
  return l.linePx >= STATION_MIN_PX;
}

/**
 * WHERE AGENTS WORK NOW, FOR THEIR NAMES (JJ: "Whenever an agent is working on a station ... the agent label and the
 * station label should be visible" · "even if the agent is not selected" · "and it should be at its font size"): each
 * agent the world names at work at a station (its `workedBy`: there, arrived, not thinking, in no other action) that the
 * page has it standing at too (`standsAt`, so never while it is still drawn walking there), and those stations. Per agent,
 * never by the station: one only standing beside a worker at the same station is not at work, and keeps no tag.
 * The same on any view, a phone's included (JJ: "phone should be similar behavior to desktop.").
 */
export function workedAt(stations: { key: string; workedBy: readonly string[] }[], stands: { lane: string; at: string | null }[]): { stations: Set<string>; lanes: Set<string> } {
  const out = { stations: new Set<string>(), lanes: new Set<string>() };
  const by = new Map(stations.map((s) => [s.key, s.workedBy]));
  for (const w of stands) if (w.at != null && by.get(w.at)?.includes(w.lane)) { out.stations.add(w.at); out.lanes.add(w.lane); }
  return out;
}

/**
 * A STATION'S NAME THIS FRAME (placeStations): whether it is asked for at all, and its rank among its row's names when
 * they can't all fit (the lowest keeps its name longest, layoutRow).
 * THE STATION THE FOLLOWED AGENT IS AT ALWAYS HAS ITS NAME (JJ: "whenever a focused agent is interacting with a file ... Or
 * with a station, the name of the station should be visible"): on a narrow view, where a station's name otherwise shows
 * only for a moment after a tap near it (labelShown's rule for a phone), it is asked for as the agent's own tag is; and in
 * a crowded row it gives way last, before a tapped one, one an agent works at (`worked`, workedAt), one somebody is at, and
 * the rest by their distance from the ladder.
 * ONE AN AGENT WORKS AT IS ASKED FOR ON A NARROW VIEW TOO, as on a wide one (JJ: "phone should be similar behavior to
 * desktop.").
 */
export function stationName(s: { narrow: boolean; revealed: boolean; followedAt: boolean; worked: boolean; touched: boolean; fromLadder: number }): { asked: boolean; rank: number } {
  return { asked: !s.narrow || s.revealed || s.followedAt || s.worked, rank: (s.followedAt ? -4e6 : s.revealed ? -3e6 : s.worked ? -2e6 : s.touched ? -1e6 : 0) + s.fromLadder };
}

/**
 * THE PLACE AN AGENT STANDS AT NOW, for its station's name: the place it last ARRIVED at, and none while it walks to
 * another (JJ's words are "interacting with a station": the name is for the one it is at, not the one it is on its way
 * to, which the world names from the start of the trip). A step to another seat at the same place is still that place.
 * `arrived`: where its last walk ended (null at a meeting's spot); `walkFor`: the place its walk under way is for.
 */
export function standsAt(o: { arrived: string | null; walking: boolean; walkFor: string | null }): string | null {
  return o.arrived != null && (!o.walking || o.walkFor === o.arrived) ? o.arrived : null;
}

/**
 * WHICH STATIONS' NAMES ARE SHOWN WHOLE, JUST OVER THEM (placeTips), each whose own plate is cut short or could not be laid
 * out (`cut`), in this order, each once: the one under the pointer, the one the followed agent is at, then each one an
 * agent works at (`worked`, workedAt), so those names are there however small the view or crowded the row.
 */
export function tipKeys(hovered: string | null, followedAt: string | null, worked: Iterable<string>, cut: (key: string) => boolean): string[] {
  const out: string[] = [];
  for (const k of [hovered, followedAt, ...worked]) if (k && !out.includes(k) && cut(k)) out.push(k);
  return out;
}

/**
 * A WHOLE-NAME TIP'S LINE HEIGHT (placeTips). A worked station's is a station title at the titles' size (JJ: "and it should
 * be at its font size"): the line every station title shares this frame (`stationLine`, bestStationLine's), or, when the
 * titles are too small to show at all (0), the tip's own grown line (`ownLine`). The hovered and the followed station's tips
 * keep their own grown line, so a name asked for whole reads whole.
 */
export const tipLine = (worked: boolean, stationLine: number, ownLine: number): number => (worked && stationLine > 0 ? stationLine : ownLine);

/** A plate's place, world units: its middle and width, its foot and its head. */
export interface Plate { x: number; w: number; y0: number; y1: number }
/** The wall kept clear between a station's name and the tag under it. */
export const NAME_OVER_TAG = 4;
/**
 * A STATION'S NAME CLEAR OF THE TAGS OF THOSE STANDING THERE (JJ: "the agent label and the station label should be
 * visible"): a tag never moves off its head and is drawn over every other label (colony.ts placeLabels), so a name it would
 * cover is the one to move, up to just over the tag, and over the next one if that covers it there. Under the ceiling
 * `ceil` still: where the wall left is too low it is drawn smaller, down to `leastK` of its size, the smallest that
 * reads; with no room even for that it keeps its place. The foot it stands on, and its size against its own.
 */
export function clearOfTags(name: Plate, tags: readonly Plate[], ceil: number, leastK: number): { y0: number; k: number } {
  const h = name.y1 - name.y0, near = tags.filter((t) => Math.abs(t.x - name.x) < (t.w + name.w) / 2);
  let y0 = name.y0;
  for (let hit = near; (hit = near.filter((t) => t.y0 < y0 + h && t.y1 > y0)).length;) y0 = Math.max(...hit.map((t) => t.y1)) + NAME_OVER_TAG;
  const k = y0 === name.y0 ? 1 : Math.min(1, (ceil - y0) / h);
  return k >= leastK ? { y0, k } : { y0: name.y0, k: 1 };
}

/** How tall, in screen px, a follow draws its agent at the least. */
export const FOLLOW_PX = 140;
/** An agent drawn at least this tall on screen is zoomed in on: nine tenths of the height a follow brings it to
 * (FOLLOW_PX), so following an agent is enough and no further pinch is asked for. */
export const TEXT_MIN_PX = 126;

/**
 * THE ZOOM A FOLLOW FROM THE ROSTER BRINGS: never out from where the view is (`k`); else three times the fit, AND AT
 * LEAST THE ZOOM THAT DRAWS THE AGENT FOLLOW_PX TALL (`cellH`, an agent's height in world units). Three times the fit
 * alone is a share of the window, and on a phone held upright the fit is so small that it drew the followed agent
 * under TEXT_MIN_PX: the page then asked for no text, and a follow alone never showed what the agent was writing.
 * Never past the page's own most (`maxZoom` times the fit), unless the view is already there.
 */
export function followK(k: number, fit: number, cellH: number, maxZoom: number): number {
  return Math.max(k, Math.min(fit * maxZoom, Math.max(fit * 3, FOLLOW_PX / cellH)));
}

/**
 * WHOSE TEXT THE PAGE ASKS FOR NOW (JJ: "If I zoom in to an agent working at a station. I would like to see what is being
 * written. or read."): the followed agent's, while it stands at a station or walks to one (`at`) and is drawn at least
 * TEXT_MIN_PX tall. Null: nobody's, and the page asks nothing. (Asked on the walk so the text is there on arrival; shown
 * only once it stands there: `textHere`.)
 * NEVER ON A PAGE MADE TO BE SHOWN TO OTHERS, since a live agent's file contents would end up in a published picture:
 * a staged page (a fixture, a scene, a shot's or a recording's cues) asks for no text, whatever else is said; a page
 * a program drives (`automated`: the browser's own word, `navigator.webdriver`, true under every shot, check and
 * recording tool) asks for none unless its address says `text=1`, which only a proof of this very thing passes; and any
 * page told `text=0` asks for none.
 */
export function textAsk(p: { followed: string | null; at: string | null; agentPx: number; staged: boolean; automated: boolean; search: string }): string | null {
  const said = /[?&]text=([01])(&|$)/.exec(p.search)?.[1] ?? null;
  if (p.staged || said === "0" || (p.automated && said !== "1")) return null;
  return p.followed && p.at && p.agentPx >= TEXT_MIN_PX ? p.followed : null;
}

/** THE STATION THE PAGE ASKS WITH, FROM WHAT IT DRAWS: on a walk the one walked to (`to`), so the text is there on
 *  arrival; standing at one (`at`), that one, UNLESS IT IS DRAWN ONLY STANDING THERE, its work over (`pose` "stand": JJ
 *  asked for "an agent working at a station", and what it wrote before it stopped is not what is being written). The
 *  pose is the page's own, so the plate clears on the frame the picture stops working, not when the server's world,
 *  half a second ahead, does. Null: no station, and nothing is asked. */
export function textStation(p: { walking: boolean; to: string | null; at: string | null; pose: string | null }): string | null {
  return p.walking ? p.to : p.pose === "stand" ? null : p.at;
}

/** THE TEXT IS SHOWN ONLY AT THE STATION IT IS THE TEXT OF: an answer names the station it was picked for (`at`, the one
 *  the page asked with), and the plate shows it while the agent stands at that one (`at` here: where the page draws it
 *  standing, null on a walk). An answer for another station, one with no lines, or none: nothing is shown. So the last
 *  station's text is never beside an agent at the next, nor the next's beside one still drawn at the last. */
export function textHere<T extends { at?: string; lines?: readonly string[] }>(got: T | null, at: string | null): T | null {
  return got && at !== null && got.at === at && got.lines?.length ? got : null;
}

/** The text plate's measures, CSS px: a line's height; what its head, padding and border take; and the most of the canvas's
 *  height it may fill. */
export const TEXT_LINE_PX = 16, TEXT_CHROME_PX = 46, TEXT_ROOM = 0.6, TEXT_LEAST_LINES = 3;
/** THE TEXT PLATE'S FONT (the owner: "a font that is monospaced, one of the modern terminal fonts"): JetBrains Mono, which
 *  ships with the page (web/fonts, under its own open licence beside it, declared in web/index.html by this name) so the
 *  plate reads the same on every machine; then the machine's own monospace, for a copy served without the file. */
export const TEXT_FONT_NAME = "JetBrains Mono";
export const TEXT_FONT = `"${TEXT_FONT_NAME}", ui-monospace, Consolas, monospace`;

/** THE LINES THE PLATE SHOWS ARE THE ONES THAT FIT IT, THE LAST ONES, and its count of lines above says how many it left
 *  out: given 40 lines in a canvas 800 px tall, the plate's own height limit showed the first 33 and cut the rest, so the
 *  newest lines, the ones being written, were the ones not shown. `more`: the lines above those given, as the answer counts them.
 *  `room`: the height the plate has where it stands, when that is less than its share of the canvas (under an agent's
 *  feet on a narrow window: insets.ts plateSpot). */
export function textFit(lines: readonly string[], more: number, canvasH: number, room: number = canvasH * TEXT_ROOM): { lines: string[]; more: number } {
  const n = Math.max(TEXT_LEAST_LINES, Math.floor((Math.min(room, canvasH * TEXT_ROOM) - TEXT_CHROME_PX) / TEXT_LINE_PX));
  const cut = Math.max(0, lines.length - n);
  return { lines: lines.slice(cut), more: more + cut };
}

/** A floor's name plate's left edge, in world units: at the building's left wall, or, when the wall is off screen (a phone's
 * view centres on the ladder), at the screen's left edge plus `margin`, so the name is on screen however the view sits. */
export function plateLeft(p: { wall: number; viewLeft: number; margin: number }): number {
  return Math.max(p.wall, p.viewLeft + p.margin);
}

/**
 * A floor's name plate, in world units: its left edge (`plateLeft`, never past the floor's right end less its width), its
 * centre for the sprite, and where the floor's left-wing station row starts: after the plate AT ITS WALL, wherever the plate
 * is drawn, so panning or zooming never moves or hides those station names (the plate draws on top of them).
 * `rowWidth`: the room the plate takes in the layout, its width at its capped size (default `width`); zoomed far out the
 * plate grows past it uncapped and draws on top, rather than push the row away. A plate wider than its whole floor is drawn
 * from the wall, never outside the building on the left.
 */
export function placePlate(p: { wall: number; right: number; width: number; viewLeft: number; margin: number; rowWidth?: number }): { left: number; x: number; rowStart: number } {
  const left = Math.max(p.wall, Math.min(plateLeft(p), p.right - p.width));
  return { left, x: left + p.width / 2, rowStart: p.wall + (p.rowWidth ?? p.width) };
}

/**
 * THE FLOOR'S NAME AT BOTH ENDS (JJ: "I would like the labels of the floors to be visible
 * at both sides of the floor, not just on the left."): its right-hand plate, placePlate mirrored. Its right edge at the
 * building's right wall (`wall`), or at the screen's right edge less `margin` when the wall is off screen, never left of the
 * floor's left end (`left`) plus its width; its centre for the sprite; and where the floor's right-wing station row ends:
 * before the plate AT ITS WALL (`rowWidth`, its room in the layout), wherever it's drawn, so panning moves no station name.
 */
export function placePlateRight(p: { wall: number; left: number; width: number; viewRight: number; margin: number; rowWidth?: number }): { left: number; x: number; rowEnd: number } {
  const right = Math.min(p.wall, Math.max(Math.min(p.wall, p.viewRight - p.margin), p.left + p.width));
  return { left: right - p.width, x: right - p.width / 2, rowEnd: p.wall - (p.rowWidth ?? p.width) };
}

/** A floor's name plate placed by its side, as the page draws it (M7: the plate's side was decided in
 *  colony.ts, where a right-hand plate drawn at the left end failed no test): the left one by placePlate at the floor's left
 *  wall, the right one by placePlateRight at its right wall. `x` its centre; `edge` the name's inner edge, where a floor's
 *  power total may stand from (the left plate's right edge) or up to (the right plate's left edge); `row` where that wing's
 *  station row starts (left) or ends (right). */
export function placeFloorPlate(side: "left" | "right", f: { left: number; right: number; width: number; viewLeft: number; viewRight: number; margin: number; rowWidth?: number }):
  { side: "left" | "right"; x: number; edge: number; row: number } {
  if (side === "right") {
    const r = placePlateRight({ wall: f.right, left: f.left, width: f.width, viewRight: f.viewRight, margin: f.margin, rowWidth: f.rowWidth });
    return { side, x: r.x, edge: r.left, row: r.rowEnd };
  }
  const p = placePlate({ wall: f.left, right: f.right, width: f.width, viewLeft: f.viewLeft, margin: f.margin, rowWidth: f.rowWidth });
  return { side, x: p.x, edge: p.left + f.width, row: p.rowStart };
}

/** A label's line height in world units at zoom `k`: grown to stay `minPx` tall on screen, capped at `grow` times its own.
 * A floor's name plate isn't capped, so zoomed far out it stays readable rather than hiding (it may outgrow its room). */
export function labelLine(l: { kind: LabelKind; base: number; minPx: number; k: number; grow: number }): number {
  const line = Math.max(l.base, l.minPx / l.k);
  return l.kind === "plate" ? line : Math.min(line, l.base * l.grow);
}
const STATION_LINE = 34;

/**
 * The line height, in world units, every station label on the building shares at zoom `k`: as big as `minPx` asks, but
 * never taller than the plainest wall over a station (`bands`), since a label never covers what it names. 0: too small
 * to read. A small frame gets what the wall allows rather than nothing (one colony tab: 0 of 82 at 15 px).
 * `lines`: leave the wall room for that many lines.
 */
export function stationLine(k: number, minPx: number, bands: number[], lines = 1): number {
  const line = Math.min(Math.max(STATION_LINE, minPx / k), ...bands.map((b) => b / (ONE + (lines - 1) * MORE)));
  return line * k < STATION_MIN_PX ? 0 : line;
}

/**
 * Of the sizes that leave room for one, two or three lines, the one that loses the fewest names: `lost` counts what a
 * size cuts or hides. A tie goes to the bigger text (WRAP BEFORE CUTTING: a review at 1200 x 900: a dozen cut by a
 * size that only ever left one line of wall).
 */
export function bestStationLine(k: number, minPx: number, bands: number[], lost: (line: number) => number): number {
  const big = stationLine(k, minPx, bands);
  // (the last: one line at the smallest readable size, which holds more characters when two lines can't fit the wall)
  const sizes = [...new Set([...[1, 2, MAX_LINES].map((n) => stationLine(k, minPx, bands, n)), Math.min(big, STATION_MIN_PX / k)])].filter((l) => l > 0);
  return sizes.reduce((best, l) => (lost(l) < lost(best) ? l : best), sizes[0] ?? 0);
}

/**
 * A floor is never shorter than this on screen when the view opens. Fitting the whole building instead left 19 floors
 * 37 px each in one tab: the plain wall over a station goes under a readable line, and 0 of 89 names showed.
 */
export const FLOOR_MIN_PX = 88;

/** How many floors the view opens on: all that get their height in a frame `frameH` tall. The rest are a drag away. */
export const startFloors = (floors: number, frameH: number) => Math.min(floors, Math.max(1, Math.floor(frameH / FLOOR_MIN_PX)));

/** The wall the fit leaves round the building, in world units, both sides together: live, a strip of the page shows round it. */
export const FIT_PAD = 40;

/**
 * A STAGED SCENE FILLS ITS FRAME (JJ, the story's overlay buttons "over some weird green
 * background, not over the black"; "the size of the colony fits or describes the ratio of the resolution we're
 * aiming for"): no pad round the building, and its wings at least wide enough that the building, `floors` tall, has the
 * frame's ratio, so what the stations leave over is far wall (the art's plain stretch, repeated) and never the page's
 * backdrop. A building already wider than the frame keeps its wings; the fit then fills the width. Live, `staged` false:
 * the wings the stations want and the pad round them, as ever.
 */
export function frameFit(staged: boolean, wing: number, floors: number, frame: { w: number; h: number },
  geo: { step: number; rh: number; shaft: number }): { wing: number; pad: number } {
  if (!staged || frame.w <= 0 || frame.h <= 0) return { wing, pad: FIT_PAD };
  const tall = (floors - 1) * geo.step + geo.rh;
  return { wing: Math.max(wing, Math.ceil((tall * frame.w / frame.h - geo.shaft) / 2)), pad: 0 };
}

/** Of the runs of `shown` floors, the first of the one with the most agents at work (`active`, per floor, top down); a tie goes up. */
export function startFloor(active: number[], shown: number): number {
  let best = 0, bestN = -1;
  for (let top = 0; top + shown <= active.length; top++) {
    const n = active.slice(top, top + shown).reduce((a, b) => a + b, 0);
    if (n > bestN) { best = top; bestN = n; }
  }
  return best;
}

/**
 * Where a meeting's walker goes, decided once (JJ: "I still see agents chasing each other"): the first spot
 * stands for the whole meeting, whatever the host or the floor does next. Null while the host is still on its way: a
 * spot beside a moving host is the chase, so the meeting waits for it to arrive.
 * A spot the floors moved from under it (`unfix`: kept as null) is chosen again at once, beside where the host is going: the
 * meeting is under way, and the host is only stepping to its own re-laid seat. Waiting, the walker went back to its own place
 * and returned (one run, a floor promoted mid-meeting: 2,345 units for a 967 walk, 1.1 s late, measured on the page).
 */
export function meetingSpot<S>(fixed: Map<string, S | null>, key: string, hostMoving: boolean, place: () => S): S | null {
  const spot = fixed.get(key);
  if (spot) return spot;
  if (hostMoving && spot !== null) return null;
  const chosen = place();
  fixed.set(key, chosen);
  return chosen;
}
/**
 * A walk's pace, units a second (JJ: "the agents speed up when they're close"): one per walk, the way left over
 * the time left (`left`, s; null when the world gave none, or it's up), set when it sets off (`pace` null) and raised only
 * when it can't make the time it was given. A walk the world timed goes up to four times the run: the world asks more than
 * twice only of a walk the user's clip hurried (the meeting-pose tests), and one that set off already hurried (a briefer's walk back,
 * 3,245 units in 0.96 s) held to twice fell behind and burst at the end when the user's words came up. One with no
 * time keeps its run, or four times it with the user's clip on. A TIME RUNNING OUT AS IT SETS OFF, or a hair gone (`JUST_UP_S`), takes
 * the world's hurried window, never under its run: its clip hurried it, and at its own run it comes 0.5 s late, whichever side
 * of any line the frame landed (one case: 578 units, set off 0.02-0.05 s before its time, +0.54 to +0.61 s, 3 of 10
 * runs). A time long past is no time: its own run.
 */
const HURRIED_S = 0.25;
export const TIME_UP_S = 1 / 30, JUST_UP_S = 0.25;
export function walkPace(pace: number | null, way: number, left: number | null, run: number, onAir: boolean): number {
  const timed = left != null && left > TIME_UP_S, justUp = left != null && !timed && left > -JUST_UP_S, cap = (timed || justUp || onAir ? 4 : 2) * run;
  if (pace != null && !(timed && way / left! > pace * 1.02 && pace < cap)) return pace;
  return timed ? Math.min(way / left!, cap) : justUp ? Math.min(Math.max(run, way / HURRIED_S), cap) : onAir ? cap : run;
}
/** THE WAY AND TIME A WALK'S PACE IS SET FROM, a walk queued behind it included (JJ: "the agents speed up when
 * they're close to wherever they're going"): the page finishes one walk before the next, so when the next is due sooner than
 * this walk's own pace would make it, both are walked at one pace, over both ways and up to the next one's time, and the next
 * sets off at that pace too, not faster. Otherwise this walk's own `way` and `left`. `more`: the queued walk's way;
 * `queuedLeft`: its time left (null, untimed). */
export function withQueued(way: number, left: number | null, more: number, queuedLeft: number | null): [number, number | null] {
  if (queuedLeft == null || queuedLeft <= 0 || more <= 0) return [way, left];
  const joint = (way + more) / queuedLeft;
  return left == null || left <= 0 || joint > way / left ? [way + more, queuedLeft] : [way, left];
}
/** The building's floors top to bottom: a floor keeps its place while it's in the building, a new one goes below the rest,
 * then the cafe and the bunks. The world sends its floors in this order and times each climb by it, and the page lays them
 * out by it, so the two count the same floors between any two places. */
export function floorOrder(prev: readonly string[], names: readonly string[]): string[] {
  return [...new Set([...prev.filter((k) => names.includes(k)), ...names.filter((k) => !prev.includes(k)), "cafe", "sleep"])];
}
/** Which action a machine takes when an atlas hasn't its own row (the table in spec 063 revision 1). A stand, and the poses
 * a generic worker has no row for, take the walk row: the still atlas has no stand row of its own. */
export const POSE_FALLBACK: Record<string, string> = { listen: "fix", speak: "fix", post: "rummage", draw: "fix", photograph: "fix", aim: "lever",
  read: "rummage", crank: "lever", talk: "walk", nod: "walk", radio_listen: "walk", radio_talk: "walk", think: "walk", vread: "rummage",
  vwrite: "fix", stand: "walk" };
/** The poses that move a figure from place to place: drawn from the move atlas, and from the still atlas only as a walk. */
export const MOVE_POSES: ReadonlySet<string> = new Set(["walk", "climb", "run"]);
/** The poses a worker without its own art stands still for, rather than walk on the spot (see `stillRow`). */
export const STAND_IN = new Set(Object.keys(POSE_FALLBACK).filter((p) => POSE_FALLBACK[p] === "walk"));

/** A load that hasn't answered within `ms` is taken as missing (null), so one hung file never holds the page's ready: it
 * degrades to its fallback like a missing one (the talk sheets' four new files). */
export function orNullAfter<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((ok) => { timer = setTimeout(() => ok(null), ms); });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

/** A generic look's talk sheet (talk-<look>.webp, JJ "Yes, go."): its rows, side on, in order. */
export const GENERIC_TALK_ROWS = ["talk", "nod", "still"] as const;
/** The rows of the generic looks' talk sheets: colony.json's `talk_rows` (`think`, `read`, `listen` and `write` after the
 * three, each once its art is built for every look: tests/generic-think.test.ts, tests/generic-rows.test.ts,
 * tests/generic-write.test.ts), else the first
 * three (GENERIC_TALK_ROWS). */
export const talkRowsOf = (meta: { talk_rows?: readonly string[] }): readonly string[] => meta.talk_rows ?? GENERIC_TALK_ROWS;
/** THE POSES A GENERIC LOOK'S OWN SHEET ROW TAKES OVER, once its sheet has that row (JJ: "others that don't work well"): a
 *  file read draws the read row, not rummage, which reads as searching; listening and speaking to the user draw the listen
 *  row, facing out, not fix, a bench job with its back turned; a file write draws the write row, a pad and a pencil, not
 *  fix, a wrench swung at the file's station (the owner: "hammering at a bookshelf"). Each Command Bridge station's pose
 *  (a brief, the spotlight, the canvas, a shot, the reload wheel) draws its own row, not the box, lever or wrench it
 *  borrowed, and on its radio to the user it talks and listens holding the radio, not empty-handed. Without the row, the
 *  still atlas's fallback (or the talk and nod rows, for the radio) as before. */
export const GENERIC_OWN_ROW: Readonly<Record<string, string>> = { read: "read", vread: "read", listen: "listen", speak: "listen", vwrite: "write",
  post: "post", aim: "aim", draw: "draw", photograph: "photograph", crank: "crank", radio_talk: "radio_talk", radio_listen: "radio_listen" };
/** The pose a file read or write is drawn in. A character without its own read or write row (`have`, colony.json's
 *  act_have) reads and writes on its station rows, read and draw. A generic worker (`own` false) keeps the file pose, so
 *  its look's sheet can draw it on its own row (`GENERIC_OWN_ROW`); without that row the still atlas's fallback takes it
 *  (`POSE_FALLBACK`), as before. */
export function filePose(pose: string, have: readonly string[], own: boolean): string {
  if (!own || have.includes(pose)) return pose;
  return pose === "vread" ? "read" : pose === "vwrite" ? "draw" : pose;
}
/** The pose a worker on its radio to the user is drawn in. A LEAD WITHOUT ITS RADIO ROWS still reads as talking to the
 *  user: a character (`own`) whose acts atlas (`have`) has a talk row but not the radio row takes its talk row while it
 *  speaks and its nod while it listens. A generic worker keeps the radio pose, so its look's talk sheet can draw it on
 *  its own radio row (`GENERIC_OWN_ROW`), or talk and nod without one (`genericTalkRow`). */
export function radioPose(pose: string, have: readonly string[], own: boolean): string {
  if (!own || !/^radio_/.test(pose) || have.includes(pose) || !have.includes("talk")) return pose;
  return pose === "radio_talk" ? "talk" : "nod";
}
/** The acts rows a worker drawn as `art` has (colony.json act_have); a figure with no entry of its own, every generic
 *  look among them, gets the first ten act rows, the ones every character's acts atlas carries. */
export function actsHave(art: string, meta: { act_have?: Record<string, readonly string[]>; act_rows?: readonly string[] }): readonly string[] {
  return (meta.act_have || {})[art] || (meta.act_rows || []).slice(0, 10);
}
/** THE POSE THE PAGE DRAWS for the pose the world queued, in the page's order: the radio first (`radioPose`), then a file
 *  read or write (`filePose`); the talk sheet or an atlas is asked for the result. One function, so the order is held by a
 *  test of what it returns, not by reading the page. */
export function drawnPose(pose: string, have: readonly string[], own: boolean): string {
  return filePose(radioPose(pose, have, own), have, own);
}
/**
 * The talk-sheet row a generic worker draws for `pose`, or null for the still atlas. A pose its sheet has its own row for
 * (`GENERIC_OWN_ROW`) draws it. It talks and nods; on its radio to the user
 * it talks while it speaks and nods while it listens (as a character without radio rows does); it thinks on its sheet's
 * think row if it has one (JJ: "others ... don't think in the right pose"); any other pose it stood in for
 * (think without that row, a meeting's stand) stands still on the third row. `has`: its look's sheet is loaded.
 */
export function genericTalkRow(pose: string, has: boolean, rows: readonly string[] = GENERIC_TALK_ROWS): string | null {
  if (!has) return null;
  const own = GENERIC_OWN_ROW[pose];
  if (own && rows.includes(own)) return own;
  if (!STAND_IN.has(pose)) return null;
  if (pose === "talk" || pose === "radio_talk") return "talk";
  if (pose === "nod" || pose === "radio_listen") return "nod";
  if (pose === "think" && rows.includes("think")) return "think";
  return "still";
}
/** Whether a thinking agent (working, no tool running) is drawn thinking: a named character (`own`) by its own act rows
 * (`have`, colony.json's act_have), a generic worker by its look's talk sheet having a think row (`rows`). */
export function thinksAs(thinking: boolean, lane: string, have: Record<string, readonly string[]>, own: boolean, rows: readonly string[]): boolean {
  if (!thinking) return false;
  return own ? !!have[lane]?.includes("think") : rows.includes("think");
}
/** The pose the page queues for an agent (colony.ts `poseFor` only applies it): thinking if it can be drawn thinking
 * (`thinksAs`), else its station's pose on a floor, asleep in bed, its coffee in the cafe. */
export function poseOf(w: { lane: string; face?: string; thinking?: boolean; at: { room: string; pose?: string } }, own: boolean,
                       have: Record<string, readonly string[]>, rows: readonly string[]): string {
  // (the rows it has are its character's: the face the world gave it, else its own name, ./world.ts characterOf)
  if (thinksAs(!!w.thinking, w.face ?? w.lane, have, own, rows)) return "think";   // working, no tool running
  if (w.at.room === "floor") return w.at.pose as string;
  if (w.at.room === "sleep") return "sleep";
  return "coffee";
}
/** The cell of a generic look's talk sheet the page draws for `pose` at page time `t` (colony.ts only applies it), or null
 * for another atlas: its row (`genericTalkRow`) and index, the frame (4 a row, at `fps(row)`), and the texture's repeat and
 * offset for a sheet of `rows.length` rows, row 0 at the top. */
export function talkCell(pose: string, has: boolean, rows: readonly string[], t: number, fps: (row: string) => number):
    { row: string; ti: number; fr: number; rep: [number, number]; off: [number, number] } | null {
  const row = genericTalkRow(pose, has, rows);
  if (!row) return null;
  const ti = rows.indexOf(row), n = rows.length, fr = Math.floor(t * fps(row)) % 4;
  return { row, ti, fr, rep: [1 / 4, 1 / n], off: [fr / 4, 1 - (ti + 1) / n] };
}
/**
 * The row of the still atlas a pose draws, and whether it holds its first frame. Its own row if the atlas has one (`has`),
 * else its fallback, else the fix row. A stand holds the walk row's first frame, both feet down, side-on, so two in a
 * meeting face each other; so does a worker without its own art for talk, nod, radio and think (`standIn`: JJ,
 * "[the agent] still talks in a running position"). The fix row is a back view: an earlier fix drew a generic worker's
 * meeting stand from it, its back turned to the one it met.
 */
export function stillRow(pose: string, has: (row: string) => boolean, standIn: boolean): { row: string; still: boolean } {
  // (a move this atlas has no row for is drawn as a move, its walk row, never the default work row: a climb drawn from the
  // still atlas swung the fix row's wrench on the ladder, JJ: "climbing the stairs while hammering")
  const p1 = has(pose) ? pose : MOVE_POSES.has(pose) ? "walk" : POSE_FALLBACK[pose] ?? "fix";
  return { row: p1 === "climb" || p1 === "stand" ? "walk" : p1, still: pose === "stand" || standIn };
}

/** `&cam=` on a shot's url: the floors to frame, by key, comma-separated (`$ git,web`; "cafe" and "sleep" too), and
 * `&camside=left|right` for one wing and the ladder rather than the whole width. */
export function camOf(search: string): { floors: string[]; side: "left" | "right" | null } | null {
  const q = new URLSearchParams(search), v = q.get("cam"), side = q.get("camside");
  const floors = v ? v.split(",").map((s) => s.trim()).filter(Boolean) : [];
  return floors.length ? { floors, side: side === "left" || side === "right" ? side : null } : null;
}
/** `&follow=rigel@7,vega@12` on a shot's url: the page's own follow camera (the roster bar's), on each agent from its time on
 * the shot's clock (JJ: "the camera follows the agent the same way as in Command Bridge"). In time order. */
export function followsOf(search: string): { lane: string; at: number }[] {
  const v = new URLSearchParams(search).get("follow");
  return (v ? v.split(",") : []).map((p) => { const [lane, at] = p.split("@"); return { lane: lane.trim(), at: Number(at ?? 0) }; })
    .filter((f) => f.lane && Number.isFinite(f.at)).sort((a, b) => a.at - b.at);
}
/** Whom the camera follows at shot time `t`: the newest whose time has come, or null before the first. */
export const followAt = (fs: readonly { lane: string; at: number }[], t: number): string | null =>
  fs.filter((f) => f.at <= t + 1e-9).at(-1)?.lane ?? null;
/** A FILM'S CAMERA ON SOME FLOORS (JJ's preview: the whole building in frame, the agents small): the run of
 * floors from the highest to the lowest named (`tops`, each a room's top y; rooms `rh` tall), between `x0` and `x1`, fit to
 * the screen (`px` by `py`) with `pad` world units round them, centred. */
export function frameFloors(tops: number[], rh: number, x0: number, x1: number, px: number, py: number, pad = 20): { cx: number; cy: number; k: number } {
  const y1 = Math.max(...tops) + pad, y0 = Math.min(...tops) - rh - pad;
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, k: Math.min(px / (x1 - x0 + 2 * pad), py / (y1 - y0)) };
}

/** The floors moved: every meeting's spot is gone, its meeting still under way (`meetingSpot` chooses again at once). */
export function unfix<S>(fixed: Map<string, S | null>): void {
  for (const k of fixed.keys()) fixed.set(k, null);
}

/**
 * Where a point stands once the floors are re-laid: the same place on its own floor, measured from the ladder, inside
 * `reach(floor)` of it. A floor that's gone leaves the point where it was, on what is now that floor.
 */
export function carry<P extends { x: number; y: number; floor: number }>(p: P, was: string[], now: string[], ladderWas: number, ladderNow: number, step: number, reach: (floor: number) => number): P {
  const found = now.indexOf(was[p.floor]), floor = found >= 0 ? found : Math.min(p.floor, now.length - 1);
  const dx = Math.max(-reach(floor), Math.min(reach(floor), p.x - ladderWas));
  return { ...p, x: ladderNow + dx, y: p.y - (floor - p.floor) * step, floor };
}

/** AN AGENT AT A STATION A REORDER MOVED GOES WITH IT, AT ONCE (JJ: "This should just shift immediately. I
 * don't like that walking."): standing there, it and its goal move by the station's shift `dx`, so it has nowhere to walk;
 * on its way there, only where it's going moves, and its way there stays a real walk. */
export function rearrangeShift<P extends { x: number }>(o: { x: number; path: P[]; goal: P | null }, dx: number): { x: number; path: P[]; goal: P | null } {
  if (!dx) return o;
  const goal = o.goal ? { ...o.goal, x: o.goal.x + dx } : null;
  if (!o.path.length) return { x: o.x + dx, path: [], goal };
  return { x: o.x, path: [...o.path.slice(0, -1), { ...o.path[o.path.length - 1], x: o.path[o.path.length - 1].x + dx }], goal };
}

/**
 * WHO A FLOOR'S REORDER MOVES, AND HOW: each worker whose place is one of `floor`'s stations that changed slot, standing
 * there or on its way there (from another floor too: its walk ends on this floor), shifted by that station's move. A
 * station's move is its new slot's x against its old slot's, both by today's layout (`xsOf`), so the same slots after a
 * re-lay move nobody (the re-lay is `carry`'s, never counted twice).
 */
export function rearranged<P extends { x: number; floor: number }, W extends { place?: string | null; x: number | null; floor: number; path: P[]; goal: P | null }>(
  ws: Iterable<W>, floor: number, slotsWas: readonly string[], slotsNow: readonly string[], xsOf: (slots: readonly string[]) => Record<string, number>,
): [W, { x: number; path: P[]; goal: P | null }][] {
  const before = xsOf(slotsWas), after = xsOf(slotsNow), out: [W, { x: number; path: P[]; goal: P | null }][] = [];
  for (const o of ws) {
    if (o.x == null || !o.place || !(o.place in before) || !(o.place in after)) continue;
    const dx = after[o.place] - before[o.place], bound = o.goal ? o.goal.floor : o.floor;
    if (!dx || bound !== floor) continue;
    out.push([o, rearrangeShift({ x: o.x, path: o.path, goal: o.goal }, dx)]);
  }
  return out;
}

/** A name on lines of at most `perLine` characters, broken at a space or - _ . where it can; past `maxLines` it ends in …. */
export function fitLines(text: string, perLine: number, maxLines = Infinity): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > perLine && out.length + 1 < maxLines) {
    let cut = perLine;
    for (let j = perLine + 1; j >= Math.ceil(perLine / 2); j--) {
      const c = rest[j - 1];
      if (c === " " || (j <= perLine && "-_.".includes(c))) { cut = j; break; }
    }
    out.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  out.push(rest.length > perLine ? rest.slice(0, perLine - 1).trimEnd() + "…" : rest);
  return out;
}

/** One label in a row. The lower its `rank` the longer it stays when the row is too tight for them all. */
export interface RowItem { id: string; x: number; text: string; rank: number; maxLines: number; bar?: boolean }

/**
 * Who shows in one row, and on what lines; a label not in the result is hidden. Every plate stays centred on its
 * thing, inside x0..x1, and `gap` from its neighbours: two neighbours split the room between them, a short name
 * leaving what it doesn't use to a long one. When a name can't get MIN_CHARS, the worst-ranked of it and its
 * neighbours goes, and the row is shared out again.
 */
export function layoutRow(items: RowItem[], { x0, x1, line, gap }: { x0: number; x1: number; line: number; gap: number }): Map<string, string[]> {
  const live = [...items].sort((a, b) => a.x - b.x);
  while (live.length) {
    const want = live.map((it) => plateW(Math.min(it.text.length, MAX_LINE_CHARS), line, it.bar) / 2);
    const half = live.map((it, i) => Math.min(want[i], it.x - x0, x1 - it.x));
    for (let i = 0; i + 1 < live.length; i++) {
      const room = live[i + 1].x - live[i].x - gap, short = Math.min(want[i], want[i + 1], room / 2), long = room - short;
      half[i] = Math.min(half[i], want[i] <= want[i + 1] ? short : long);
      half[i + 1] = Math.min(half[i + 1], want[i] <= want[i + 1] ? long : short);
    }
    const chars = half.map((h, i) => Math.min(MAX_LINE_CHARS, Math.floor((2 * h / line - PAD) / CHAR + 1e-9)));
    const tight = live.flatMap((it, i) => (chars[i] < Math.min(it.text.length, MIN_CHARS) ? [i - 1, i, i + 1] : [])).filter((i) => live[i]);
    if (!tight.length) return new Map(live.map((it, i) => [it.id, fitLines(it.text, chars[i], it.maxLines)]));
    live.splice(tight.reduce((worst, i) => (live[i].rank > live[worst].rank ? i : worst)), 1);
  }
  return new Map();
}

/** Beds to a bunk: THREE HIGH, one frame (JJ: "I think we should drop to three ... design one that's three beds high"). */
export const BED_TIERS = 3;
/** How many bunks `beds` beds take (one at least). */
export const bunksFor = (beds: number) => Math.max(1, Math.ceil(beds / BED_TIERS));
/** Bed `i` is in bunk i / 3, tier i % 3 counted from the floor. */
export const bedOf = (i: number) => ({ bunk: Math.floor(i / BED_TIERS), tier: i % BED_TIERS });

/**
 * A SLEEPER UNDER ITS OWN BLANKET (JJ: "The blanket is being placed on top of them but does not cover their body
 * entirely" · "there's different body shapes around the blanket"): one shape per
 * breathing frame, measured off that character's own sleep frames, each `w` x `h` alpha (any value over `cut` is ink),
 * lying head left as every sleep frame does.
 *
 * The head stays out, on the pillow: it is everything left of the NECK, the first column past the head's crown whose top
 * has dropped halfway from the crown down to the body (the median top of the right 40% of the figure). The body is every
 * ink pixel from the neck right. Each frame's blanket is that frame's body grown by `margin` px every way (a disc), then
 * filled down to the cell's bottom (the mattress): so it rises and falls with that frame's breath, and no body pixel of
 * that frame is outside it; with `smooth`, its top edge is draped over the body rather than following every bump. Returned as
 * each frame's top edge per column (`h` where the blanket isn't), and the neck. `at`: the neck already known (`shoulderOf`),
 * the frames then holding only the body's pixels.
 */
export function blanketOf(frames: ArrayLike<number>[], w: number, h: number, margin = 5, smooth = 0, cut = 40, at: number | null = null): { neck: number; tops: Float32Array[] } {
  const union = new Int32Array(w).fill(h);   // per column, the first ink row of any frame
  const topOf = (a: ArrayLike<number>) => {
    const t = new Int32Array(w).fill(h);
    for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) if (a[y * w + x] > cut) { t[x] = y; break; }
    return t;
  };
  const frameTops = frames.map(topOf);
  for (const t of frameTops) for (let x = 0; x < w; x++) union[x] = Math.min(union[x], t[x]);
  const cols = [...union.keys()].filter((x) => union[x] < h);
  if (!cols.length) return { neck: w, tops: frames.map(() => new Float32Array(w).fill(h)) };
  const x0 = cols[0], x1 = cols[cols.length - 1], span = x1 - x0;
  let crown = x0;
  for (let x = x0; x <= x0 + span / 2; x++) if (union[x] < union[crown]) crown = x;
  const right = cols.filter((x) => x >= x0 + 0.6 * span).map((x) => union[x]).sort((a, b) => a - b);
  const body = right[Math.floor(right.length / 2)], half = (union[crown] + body) / 2;
  let neck = crown;
  while (neck < x1 && union[neck] < half) neck++;
  if (at !== null) neck = at;
  const tops = frameTops.map((t) => {
    const out = new Float32Array(w).fill(h);
    for (let x = neck; x <= x1; x++) {
      if (t[x] >= h) continue;
      for (let dx = -margin; dx <= margin; dx++) {
        const c = x + dx;
        if (c < 0 || c >= w) continue;
        out[c] = Math.min(out[c], Math.max(0, t[x] - Math.sqrt(margin * margin - dx * dx)));
      }
    }
    if (!smooth) return out;
    // draped, not shrink-wrapped: each column takes the lowest of its neighbours' tops lifted by a parabola, so dips fill
    // and peaks round off; never below its own top, so it still covers
    const soft = new Float32Array(out);
    for (let x = 0; x < w; x++) if (out[x] < h) for (let dx = -smooth; dx <= smooth; dx++) {
      const c = x + dx;
      if (c >= 0 && c < w && out[c] < h) soft[x] = Math.min(soft[x], Math.max(0, out[c] + (dx * dx) / (2 * smooth)));
    }
    return soft;
  });
  return { neck, tops };
}

/**
 * WHERE THE HEAD MEETS THE BODY (a review: on three characters the blanket started past the shoulder, since hair,
 * a braid or a hat brim carries the head's outline over it): found by the suit, not the outline. The suit's colour is the
 * median of the figure's torso (rows 35-75%, columns 55-75% of it, saturated pixels only); the suit is every pixel near that
 * colour joined to the torso; the neck is its leftmost column above the arm the head lies on (the figure's top 72%), and
 * the shoulder its highest pixel within 20 px of it (a braid lying over the shoulder hides its first columns). `rgba` one `w` x `h` sleep frame; null when no suit can be told apart.
 */
export function shoulderOf(rgba: ArrayLike<number>, w: number, h: number, cut = 40): { x: number; y: number } | null {
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (rgba[(y * w + x) * 4 + 3] > cut) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  if (x1 < 0) return null;
  const span = x1 - x0, H = y1 - y0;
  const colour = (i: number) => {
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    return rgba[i + 3] > cut && mx >= 64 && (mx - mn) / Math.max(mx, 1) >= 0.15;
  };
  const inTorso = (x: number, y: number) => y >= y0 + 0.35 * H && y < y0 + 0.75 * H && x >= x0 + 0.55 * span && x < x0 + 0.75 * span;
  const rs: number[] = [], gs: number[] = [], bs: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    if (inTorso(x, y) && colour(i)) { rs.push(rgba[i]); gs.push(rgba[i + 1]); bs.push(rgba[i + 2]); }
  }
  if (rs.length < 20) return null;
  const med = (a: number[]) => a.sort((p, q) => p - q)[a.length >> 1];
  const suit = [med(rs), med(gs), med(bs)];
  const near = (p: number) => {
    const i = p * 4;
    return colour(i) && (rgba[i] - suit[0]) ** 2 + (rgba[i + 1] - suit[1]) ** 2 + (rgba[i + 2] - suit[2]) ** 2 < 60 * 60;
  };
  // the suit joined to the torso: a flood from every torso pixel of its colour
  const seen = new Uint8Array(w * h), stack: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inTorso(x, y) && near(y * w + x)) { seen[y * w + x] = 1; stack.push(y * w + x); }
  while (stack.length) {
    const p = stack.pop()!, x = p % w, y = (p - x) / w;
    for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1])
      if (q >= 0 && !seen[q] && near(q)) { seen[q] = 1; stack.push(q); }
  }
  const above = y0 + 0.72 * H;
  for (let x = x0; x <= x1; x++) {
    let n = 0;
    for (let y = y0; y < above; y++) n += seen[y * w + x];
    if (n < 3) continue;
    let top = h;
    for (let c = x; c < Math.min(w, x + 20); c++) for (let y = y0; y < above; y++) if (seen[y * w + c]) { top = Math.min(top, y); break; }
    return { x, y: top };
  }
  return null;
}

/** A MACHINE'S WORKING LOOP, LINED UP WITH ITS STILL (JJ: the stations' Codex loops): the still is drawn `w` x `h`
 * world units, bottom-centred on (`x`, `yBase`); a loop frame is `frame` px with the still's own `still` px at `still_at`
 * (its top-left) inside it, at the same scale. So the frame is drawn bigger, left by the still's x offset and down by the
 * frame's pad under it, and the machine's body doesn't move when the loop starts or stops. Bottom-centred, as `sprite` is. */
export function loopFrame(w: number, h: number, x: number, yBase: number,
                          l: { frame: readonly number[]; still: readonly number[]; still_at: readonly number[] }): { w: number; h: number; x: number; yBase: number } {
  const k = w / l.still[0];
  const fw = l.frame[0] * k, fh = l.frame[1] * k;
  const left = x - w / 2 - l.still_at[0] * k;
  const under = (l.frame[1] - l.still_at[1] - l.still[1]) * k;
  return { w: fw, h: fh, x: left + fw / 2, yBase: yBase - under };
}

/** A SCRATCH BOX'S SIZE, of the art that stands in for it (the scratch floor, src/server/kinds.ts SCRATCH_FLOOR): small
 *  enough that three stand side by side inside one station's pitch and three rows stand under the ceiling. */
export const BOX_SCALE = 0.36;
/** The rows one place of the pile is built in, from the floor up, never wider than its first row: the world's own
 *  (src/server/kinds.ts PILE_ROWS, which says how many boxes each place holds; tests/scratch-floor.test.ts holds the two equal). */
export const PILE_ROWS = [3, 2, 1] as const;
/** WHERE EACH BOX OF A SCRATCH THING IS DRAWN (the project owner: "the boxes should pile up, as necessary"): `stack` boxes
 *  (the world's count: 1 a loose box, more the pile), each the art's `w` x `h` at BOX_SCALE, bottom-centred as `sprite` is,
 *  the thing centred on `x` with its foot at `yBase`. A row fills before the next begins above it, each row centred
 *  on `x`, so the pile is never wider than three boxes whatever `stack` is; boxes past the rows' room are not drawn. */
export function boxPile(stack: number, w: number, h: number, x: number, yBase: number): { w: number; h: number; x: number; yBase: number }[] {
  const bw = w * BOX_SCALE, bh = h * BOX_SCALE, out: { w: number; h: number; x: number; yBase: number }[] = [];
  let left = Math.max(0, Math.floor(stack));
  for (let r = 0; r < PILE_ROWS.length && left > 0; r++) {
    const n = Math.min(PILE_ROWS[r], left);
    for (let i = 0; i < n; i++) out.push({ w: bw, h: bh, x: x + (i - (n - 1) / 2) * bw, yBase: yBase + r * bh });
    left -= n;
  }
  return out;
}
/** A scratch thing's whole extent as drawn (`boxPile`'s boxes): its width, for where an agent stands at it, and its top, for
 *  its name. */
export function pileExtent(boxes: readonly { w: number; h: number; x: number; yBase: number }[]): { span: number; top: number } {
  return { span: Math.max(...boxes.map((b) => b.x + b.w / 2)) - Math.min(...boxes.map((b) => b.x - b.w / 2)), top: Math.max(...boxes.map((b) => b.yBase + b.h)) };
}
/** EVERYTHING THE PAGE NEEDS TO DRAW ONE THING OF A FLOOR, the one call colony.ts makes: the sprites to draw (`boxes`), how
 *  wide it stands (`span`) and where its top is (`top`). A station (`stack` absent) is its art once, whole, at its place; a
 *  thing of the scratch floor is `stack` boxes (`boxPile`). `labelTop`: what its name stands above. A NAME IS NEVER BEHIND
 *  THE AGENT AT ITS THING (the first look at the scratch floor: a box's file name was "covered by the agent head"): a box
 *  is knee high, so a name just over it is at the head of whoever stands there; a scratch thing's name stands where a
 *  station's does, over the whole art's height, or over the pile where that is higher. */
export function thingBoxes(stack: number | undefined, w: number, h: number, x: number, yBase: number): { boxes: { w: number; h: number; x: number; yBase: number }[]; span: number; top: number; labelTop: number } {
  if (!stack) return { boxes: [{ w, h, x, yBase }], span: w, top: yBase + h, labelTop: yBase + h };
  const boxes = boxPile(stack, w, h, x, yBase), extent = pileExtent(boxes);
  return { boxes, ...extent, labelTop: Math.max(extent.top, yBase + h) };
}

/** Which frame of a loop shows at time `t` (seconds), `frame_s` each, round and round: a pure function of the time. */
export const loopIndex = (t: number, frames: number, frameS: number) => ((Math.floor(t / frameS + 1e-9) % frames) + frames) % frames;

/** A sleeper's body, given where its head meets it (`shoulderOf`): below and right of the shoulder, and everything a `reach`
 * past it (the head never reaches that far over its body). */
export const inBody = (s: { x: number; y: number }, x: number, y: number, reach = 40) => (x >= s.x && y >= s.y) || x >= s.x + reach;
