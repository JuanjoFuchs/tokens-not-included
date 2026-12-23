// OVERLAY 9, THE GIT CHART, AS THE PAGE DRAWS IT (tests/gitchart-page.test.ts; JJ on the mock: "a
// chart ... that timeline goes through the center of the room and we have green going above that line and red going below
// ... bars ... they move with time" · "thinner ... move slower": 5-minute bars, 8 h across). The engine sends each repo
// floor's bins and totals and one shared height scale (src/server/gitchart.ts, /world `git`); every decision about the
// picture is here, pure, and colony.ts only lays it out:
// - the time axis through the middle of the room, now at its right end, 8 h across (`span_s`), so a bar crosses the room
//   in 8 h, in real time, a thin bar per 5 minutes that had a commit;
// - green up for lines added, red down for lines removed, each the square root of its lines against the shared scale
//   (the mock's, so a few lines still show and floors compare);
// - over a floor, its last 8 h: commits and lines (`floorText`).

/** One bin: its start (epoch s), lines added, lines removed, commits. */
export type GitBin = [number, number, number, number];
export interface GitFloor { bins: GitBin[]; commits: number; added: number; removed: number }
/** A repo floor's state (src/server/gitstate.ts): dirty files over its met worktrees, its branches' commits not pushed and
 *  not pulled (as of the last fetch), conflicts, a merge or rebase under way. */
export interface GitFloorState { modified: number; untracked: number; conflicts: number; ahead: number; behind: number; op: "merge" | "rebase" | null }
export type GitMark = "conflict" | "modified" | "untracked";
export interface PageGitState { floors: Record<string, GitFloorState>; stations: Record<string, GitMark> }
/** What /world sends: `now` the time the bins were read at; `big` the shared scale; `state` each repo floor's state and its
 *  stations' marks (live only: a contract scene has none). */
export interface PageGit { now: number; bin_s: number; span_s: number; big: number; floors: Record<string, GitFloor>; state?: PageGitState }

// THE REPO STATE BESIDE THE CHART (JJ: "in the stations that represent files [there] should have somehow a way to ...
// understand if they are uncommitted" · "in the repo floors I'd like to understand how many files in total are dirty? ...
// How many commits are unpushed? ... upstream commits that haven't come, if there are conflicts, all of those stats" ·
// "Those stats should live in the git overlay"): a mark on each dirty station, and a row of the floor's numbers.
/** A dirty station's mark: amber for a change, slate for an untracked file, the chart's red for a conflict. */
export const MARK_COLOR: Record<GitMark, string> = { modified: "#fbbf24", untracked: "#94a3b8", conflict: "#f43f5e" };   // (the chart's RED)
/** A mark's side, world px, and how far in from its station's top-right corner it sits. */
export const MARK_PX = 18, MARK_INSET = 6;

/** The stations to mark: each drawn one (`drawn`, the page's spots) the state marks, with its colour. */
export const stationMarks = (state: PageGitState | undefined, drawn: (key: string) => boolean) =>
  Object.entries(state?.stations ?? {}).filter(([k]) => drawn(k)).map(([key, mark]) => ({ key, mark, color: MARK_COLOR[mark] }));

/** A floor's row of numbers on the overlay: dirty files (changed and untracked together), unpushed, unpulled, conflicts, and
 *  a merge or rebase under way. Every number shown, a zero too, so a clean floor reads as clean. */
export const stateRow = (s: GitFloorState) =>
  [`${s.modified + s.untracked} dirty`, `↑${s.ahead} unpushed`, `↓${s.behind} unpulled`, `${s.conflicts} conflict${s.conflicts === 1 ? "" : "s"}`,
    ...(s.op ? [`${s.op} under way`] : [])].join(" · ");

/** The row in short, for a room too narrow for the words: the same numbers, the words on the hover (`floorText`). */
export const stateRowShort = (s: GitFloorState) =>
  [`${s.modified + s.untracked} dirty`, `↑${s.ahead}`, `↓${s.behind}`, `${s.conflicts}✕`, ...(s.op ? [s.op] : [])].join(" ");

// AT ANY ZOOM, READ ON A PHONE (the 390-wide shot: zoomed out, the row's letters were 4 px and the marks too small to see,
// as overlay 8's plates once were, ./power.ts powerSizes): the row's line and the marks keep a floor in screen px, and
// a room too narrow for the full row shows it short, its words on the hover.
/** The row's height and the marks' side in world units at their own size; the row's canvas is drawn at ROW_PX tall. */
export const ROW_WORLD = 36, ROW_PX = 36, MARK_MIN_PX = 12;
/** A row's width in world units for `chars` letters at height `h`: its canvas is 15 px a letter and 24 more, ROW_PX tall. */
export const rowWidth = (chars: number, h: number) => (h * (chars * 15 + 24)) / ROW_PX;
export interface GitStateSizes { rowH: number; mark: number; drop: number }
/** Overlay 9's state sizes in world units at `k` screen px a world unit: each its world size, or its floor in px when that
 *  is bigger (`rowMinPx`, the page's label line, as overlay 8's plates take it); and how far under the room's ceiling the
 *  row's top sits, below the floor's name plate, which grows to the same line floor. */
export function gitStateSizes(k: number, rowMinPx: number): GitStateSizes {
  const at = (world: number, px: number) => Math.max(world, px / k);
  return { rowH: at(ROW_WORLD, rowMinPx), mark: at(MARK_PX, MARK_MIN_PX), drop: at(62, 2.4 * rowMinPx) };
}
/** Whether a zoom has moved those sizes by more than 5%, so the state is drawn again (as `powerResized` does for 8). */
export function gitStateResized(drawn: GitStateSizes | null, k: number, rowMinPx: number): boolean {
  if (!drawn) return false;
  const now = gitStateSizes(k, rowMinPx);
  return (Object.keys(now) as (keyof GitStateSizes)[]).some((p) => Math.abs(now[p] - drawn[p]) > 0.05 * drawn[p]);
}
/** WHERE THE ROW'S RIGHT EDGE STANDS, world x: in from the room's right wall, or in from the screen's right edge when the
 *  wall is off screen (a phone's view centres on the ladder, and the floor's name plate is kept on screen the same way), so
 *  the row is never cut off. Set each frame, as the view pans. */
export const rowRightX = (roomRight: number, viewRight: number, margin: number) => Math.min(roomRight - 40, viewRight - margin);

/** The width the row has, world units: from past the wing's last station (`stationRights`, each station's right edge; the
 *  ladder's side, `wingLeft`, with none) to the row's own right edge (`rightX`, rowRightX: the wall, or the screen's edge on
 *  a phone). The row is never laid across a station. */
export const rowRoom = (rightX: number, wingLeft: number, stationRights: readonly number[]) =>
  rightX - Math.max(wingLeft + 14, ...stationRights.map((r) => r + 12));

/** The row with its numbers only, for the narrowest room: dirty files, unpushed, unpulled, conflicts. */
export const stateRowCounts = (s: GitFloorState) => `${s.modified + s.untracked} ↑${s.ahead} ↓${s.behind} ${s.conflicts}✕`;

/** THE ROW A ROOM SHOWS, AND ONLY ONE THAT FITS (at 390 px wide, zoomed: the short row, chosen because the full one
 *  didn't fit, was never asked whether it did, and crossed the last station by 18 px): in full, else short, else its
 *  numbers alone, the first that fits `avail` world units at height `h`; none when even those don't, the floor's state then
 *  on its hover and its stations' marks. */
export const stateRowFor = (s: GitFloorState, avail: number, h: number): string | null =>
  [stateRow(s), stateRowShort(s), stateRowCounts(s)].find((t) => rowWidth(t.length, h) <= avail) ?? null;

/** The floors overlay 9 draws on: those with a chart and those with a state, each once, the chart's first. */
export const gitFloors = (git: Pick<PageGit, "floors" | "state">, hasRoom: (key: string) => boolean) =>
  [...new Set([...Object.keys(git.floors), ...Object.keys(git.state?.floors ?? {})])].filter(hasRoom);

/** A bar's share of its bin's width: thin, the rest the gap (JJ "the bars should be thinner"). */
export const BAR_K = 0.3;
/** The shortest bar drawn for any lines at all, as a share of the half height (the mock's 4 of 46). */
export const MIN_K = 0.09;

export interface Bar { x: number; w: number; up: number; down: number }
/** A drawn rectangle: its centre, its size and its colour. */
export interface Rect { x: number; y: number; w: number; h: number; color: string }
/** A floor's chart frame in the world: the axis's height, its ends (x0 8 h ago, x1 now), the bars' half height. */
export interface Frame { x0: number; x1: number; y: number; half: number }

export const GREEN = "#4ade80", RED = "#f43f5e";

/** WHERE OVERLAY 9 SITS IN THE COLONY'S DEPTH: ON TOP OF EVERYTHING (JJ: "the git overlay
 *  should be on top of everything. Right now it's going behind the stations and the agents." · "It should even be
 *  in front of the labels."; this reverses an earlier call to put it under them). The colony behind the chart is darkened by
 *  the one dim every overlay lays (./dim.ts); the axis and the bars draw at GIT_ORDER, a renderOrder above every name,
 *  tag, icon and agent's label the page draws (colony.ts tops out at 12.05, the agents' name fills). */
export const GIT_Z = { axis: 1.1, bar: 1.2 } as const;
export const GIT_ORDER = { axis: 13, bar: 13.1 } as const;
export const STATION_Z = 2;
/** The axis's colour and width. */
export const AXIS = "#c9d4e0", AXIS_PX = 3;

/** The clear space either side of an agent's body that the time axis leaves, world px. */
export const AXIS_CLEAR = 12;

/** THE AXIS THE PAGE DRAWS (the white baseline ran through the agents' heads on every floor; it is JJ's centre
 *  line, at the room's middle, which is head height. So: keep the centre line and break it around each agent): the now line at the right end, and the time axis across the room in pieces, each agent on the
 *  floor (`x` its centre, `half` its body's half width) left clear by AXIS_CLEAR either side. */
export function axisRects(frame: Frame, agents: readonly { x: number; half: number }[]): Rect[] {
  const out: Rect[] = [{ x: frame.x1, y: frame.y, w: AXIS_PX, h: 2 * frame.half + 8, color: AXIS }];
  const gaps = agents.map((a) => [a.x - a.half - AXIS_CLEAR, a.x + a.half + AXIS_CLEAR]).sort((p, q) => p[0] - q[0]);
  let from = frame.x0;
  const piece = (to: number) => { if (to - from >= 1) out.push({ x: (from + to) / 2, y: frame.y, w: to - from, h: AXIS_PX, color: AXIS }); };
  for (const [g0, g1] of gaps) {
    if (g1 <= from) continue;
    if (g0 >= frame.x1) break;
    piece(Math.min(g0, frame.x1));
    from = Math.max(from, g1);
  }
  if (from < frame.x1) piece(frame.x1);
  return out;
}

/** A height for `lines` against the shared scale: none for none, else at least MIN_K of `half`, by the square root, and
 * never past `half` (a bin over the scale is clamped: G8). */
export const heightOf = (lines: number, big: number, half: number) => (lines > 0 && big > 0 ? half * (MIN_K + (1 - MIN_K) * Math.sqrt(Math.min(lines, big) / big)) : 0);

/**
 * One floor's bars from `x0` (8 h ago) to `x1` (now), each centred at its bin's place in time with the bin now running
 * centred on the now axis: the chart steps one bin left every 5 minutes. A bin not begun (G4), or one whose
 * bar would reach left of the axis's start (W7), is not drawn. Heights against the shared scale.
 */
export function barsOf(f: GitFloor, git: Pick<PageGit, "now" | "bin_s" | "span_s" | "big">, x0: number, x1: number, half: number): Bar[] {
  const per = (x1 - x0) / git.span_s, w = git.bin_s * per * BAR_K, current = Math.floor(git.now / git.bin_s) * git.bin_s;
  return f.bins.filter(([t0]) => t0 <= git.now)
    .map(([t0, added, removed]) => ({ x: x1 - (current - t0) * per, w, up: heightOf(added, git.big, half), down: heightOf(removed, git.big, half) }))
    .filter((b) => b.x - b.w / 2 >= x0);
}

/** The agents the axis on `floor` breaks for: those drawn on it, by their centre and body half width, and a key that changes
 *  only when one of them moves a whole px or is measured, so the page lays the axis out again only then. A body not yet
 *  measured (its art loading, or reset when its art changes: colony.ts bodyHalf) is `unmeasured` wide, the widest body,
 *  never none (as 0, the gap was 24 px and the line crossed that head). */
export function axisAgents(ws: Iterable<{ floor: number; x: number; half?: number; shown: boolean }>, floor: number, unmeasured: number) {
  const agents = [...ws].filter((w) => w.shown && w.floor === floor).map((w) => ({ x: w.x, half: w.half || unmeasured }));
  return { agents, key: agents.map((a) => `${Math.round(a.x)}:${Math.round(a.half)}`).sort().join(",") };
}

/** THE RECTANGLES THE PAGE DRAWS (W8: a red bar drawn up would have passed every test): each bar's added
 * lines green ABOVE the axis, its removed lines red BELOW it, centred where they reach. */
export function barRects(f: GitFloor, git: Pick<PageGit, "now" | "bin_s" | "span_s" | "big">, frame: Frame): Rect[] {
  const out: Rect[] = [];
  for (const b of barsOf(f, git, frame.x0, frame.x1, frame.half)) {
    if (b.up) out.push({ x: b.x, y: frame.y + b.up / 2, w: b.w, h: b.up, color: GREEN });
    if (b.down) out.push({ x: b.x, y: frame.y - b.down / 2, w: b.w, h: b.down, color: RED });
  }
  return out;
}

/** The floors the chart draws: the world's repo floors that the building has a room for (W5: one it doesn't would have
 * crashed the layout). */
export const chartFloors = (git: Pick<PageGit, "floors">, hasRoom: (key: string) => boolean) => Object.keys(git.floors).filter(hasRoom);

/** The repo floor at a height (W6): the one whose room spans `y`, between its floor and its ceiling; null between rooms. */
export const floorAtY = (y: number, rooms: readonly { key: string; bottom: number; top: number }[]) => rooms.find((r) => y >= r.bottom && y <= r.top)?.key ?? null;

/** A floor's hover: its name and its last 8 h; with its state, its dirty files split into changed and untracked, and
 *  "unpulled" said to be as of the last fetch (nothing here fetches). A floor with a state and no chart says no commits. */
export const floorText = (name: string, f: GitFloor | undefined, spanS = 8 * 3600, s?: GitFloorState) => {
  const c = f ?? { commits: 0, added: 0, removed: 0 };
  const chart = `${name} · last ${Math.round(spanS / 3600)} h: ${c.commits} commit${c.commits === 1 ? "" : "s"} +${c.added.toLocaleString("en-US")} −${c.removed.toLocaleString("en-US")}`;
  if (!s) return chart;
  return `${chart}\n${s.modified} changed · ${s.untracked} untracked · ${s.ahead} unpushed · ${s.behind} unpulled (as of the last fetch) · ${s.conflicts} conflict${s.conflicts === 1 ? "" : "s"}${s.op ? ` · a ${s.op} under way` : ""}`;
};
