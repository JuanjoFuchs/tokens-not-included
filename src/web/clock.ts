// THE PAGE'S CLOCK, in seconds: what every walk, pose and fixture document on the page is timed by.
// Live, it's the real clock. Under `?shot=<s>` (the shot hook; JJ, "let's do all three"), it moves one fixed step per frame from the moment the workers can be drawn, and stops at <s>. So a staged
// scene (a fixture, `?state=` or `?agents=`) is the same picture on every run, however slow the machine draws, and
// `window.__ready` says when it's there.
import type { World } from "./world";

export const STEP_S = 1 / 30;

/** `?shot=<seconds>`: a time on the shot's clock, or null for the live page (absent, not a number, or negative). */
export function shotAt(search: string): number | null {
  const v = new URLSearchParams(search).get("shot");
  if (v === null || v.trim() === "") return null;
  const s = Number(v);
  return Number.isFinite(s) && s >= 0 ? s : null;
}

export interface Clock {
  /** the shot's time, or null live */
  readonly shot: number | null;
  /** seconds: the real clock live, the shot's clock in a shot (0 until it starts) */
  now(): number;
  /** the workers can be drawn: a shot's clock runs from here */
  start(): void;
  /** one frame: a shot's clock moves a step, never past its time */
  tick(): void;
  /** a shot's clock has reached its time (always false live) */
  done(): boolean;
  /** a staged scene's pre-roll (`prerollAt`): the clock moved on by `s` seconds at once, live or in a shot */
  skip(s: number): void;
  /** the seconds skipped so far: in a shot, its second 0 on this clock (`now` at its start, the pre-roll's end) */
  skipped(): number;
  /** a pre-roll under way: the real clock's part held still (`now` moves by `skip` alone), and let go after, the clock going
   *  on from where it was held, so the real time the steps take never moves the scene on */
  hold(): void;
  release(): void;
}

/** A PRE-ROLL'S STEP, seconds: the frame's own longest (colony.ts clamps a frame's dt to 0.1 s), so a walk stepped through
 *  the pre-roll moves as a slow frame's would, never jumping a floor. */
export const PREROLL_STEP_S = 0.1;

/** `&preroll=<s>` on a staged scene (`staged`: a fixture, `?state=`, `?agents=` or `?contract=`): the seconds its page steps
 *  through, undrawn, before its second 0, so the scene opens on agents that have worked that long and the worms show that
 *  history as the live page would (the same machinery a full TNI replay needs). NULL LIVE, whatever the url says:
 *  the open page never steps (null live, like `onlyAt`). */
export function prerollAt(search: string, staged: boolean): number | null {
  if (!staged) return null;
  const v = new URLSearchParams(search).get("preroll");
  if (v === null || v.trim() === "") return null;
  const s = Number(v);
  return Number.isFinite(s) && s > 0 ? s : null;
}

/** `&lapse=<x>` on a staged scene: a time-lapse, its documents played `x` times faster than the page's clock, so x seconds
 *  of the scene's world pass each second on screen (JJ, the git scene: "animate commits, multiple commits,
 *  like a lot of commits, and accelerate the timeline"). The cues (`&overlay=`, `&follow=`, `&card=`) stay on the page's own
 *  seconds. 1, no lapse, live whatever the url says, and for anything not a number above 0. */
export function lapseAt(search: string, staged: boolean): number {
  if (!staged) return 1;
  const v = new URLSearchParams(search).get("lapse");
  const x = v === null || v.trim() === "" ? NaN : Number(v);
  return Number.isFinite(x) && x > 0 ? x : 1;
}

/** `held` (`&rec=1`, a recording): the shot's clock moves only the steps it is given (`advance`), so a recorder takes one
 *  picture a step however long each picture takes, and the film runs at 30 frames a second of the shot's time. */
export function makeClock(real: () => number, shot: number | null, held = false): Clock & { advance(n: number): void } {
  let frames = 0, started = false, given = 0, skipped = 0;
  // (`heldAt`: the real part as it stood when held, null when running; `lost`: the real seconds spent held, never counted)
  let heldAt: number | null = null, lost = 0;
  const live = () => (heldAt !== null ? heldAt : real() - lost);
  // (counted in frames, so the clock at frame n is n steps exactly, with no sum of steps drifting run to run)
  const t = () => (shot === null ? 0 : Math.min(shot, frames * STEP_S));
  return {
    shot,
    // (a pre-roll's seconds on top: a shot's time counts from the scene's second 0, after them)
    now: () => (shot === null ? live() : t()) + skipped,
    skip(s) { skipped += s; },
    skipped: () => skipped,
    hold() { if (heldAt === null) heldAt = real() - lost; },
    release() { if (heldAt !== null) { lost = real() - heldAt; heldAt = null; } },
    start() { started = true; },
    tick() {
      if (shot === null || !started || t() >= shot) return;
      if (held) { if (given <= 0) return; given--; }
      frames++;
    },
    done: () => shot !== null && started && t() >= shot,
    advance(n) { given += n; },
  };
}

/** The sheets a lane is drawn from as itself, by key: none for a generic worker; its still atlas; awake, its run too and
 *  its actions if it has them. The page asks for exactly these (`wantArt`), and a shot waits for exactly these. */
export function sheetsFor(lane: string, awake: boolean, named: ReadonlySet<string>, acts: ReadonlySet<string>): [string, string][] {
  if (!named.has(lane)) return [];
  return [[`c-${lane}`, `char-${lane}.webp`],
          ...(awake ? [[`cm-${lane}`, `charmove-${lane}.webp`] as [string, string],
                       ...(acts.has(lane) ? [[`ca-${lane}`, `characts-${lane}.webp`] as [string, string]] : [])] : [])];
}

/** WHICH OF THOSE THE PAGE ASKS FOR NOW (tests/acts-later.test.ts): an agent is drawn
 *  once the floors are in and its own still atlas is, so until the first agent is drawn only the still is asked for; its run
 *  and its actions (about 2.7 MB for four agents, two thirds of their pixels) went out at mount at high priority and shared a
 *  phone's link with the 951 KB of floor sheets the first draw waits on. Once anyone is drawn, everything `sheetsFor` names.
 *  `full`: a staged scene waits for its whole cast's sheets before it starts, so it asks for all of them at once. */
export function sheetsToAsk(lane: string, awake: boolean, named: ReadonlySet<string>, acts: ReadonlySet<string>, drawn: boolean, full = false): [string, string][] {
  const all = sheetsFor(lane, awake, named, acts);
  return drawn || full ? all : all.filter(([k]) => k.startsWith("c-"));
}

/** A texture table's read: a key with a texture has landed, `null` failed (drawn without it), `undefined` still loading. */
export type TexOf = (key: string) => unknown;

/** THE GENERIC LOOKS THE WORLD NEEDS NOW (tests/sheet-ready.test.ts; JJ "why does the colony take so long to
 *  render?"): the look of each agent without a character of its own, and of a named one whose own still sheet failed, since
 *  each is drawn as its look. In the order first named, once each. A fleet all of named characters needs none. */
export function looksNeeded(workers: readonly { lane: string; look: string }[], named: ReadonlySet<string>, tex: TexOf): string[] {
  const out: string[] = [];
  for (const w of workers) if ((!named.has(w.lane) || tex(`c-${w.lane}`) === null) && !out.includes(w.look)) out.push(w.look);
  return out;
}

/** THE SHEETS THE FLOORS WAIT FOR, after the rooms: every machine, station, vault station and prop, key to file. Never a
 *  generic look's (workers-, move-, talk-<look>): those are asked for only when someone is drawn as one (`looksNeeded`). */
export function floorSheets(meta: { machines: readonly string[]; stations?: readonly string[]; vault_stations?: readonly string[];
                                    prop_size: { bunk?: unknown } }): Record<string, string> {
  return { ...Object.fromEntries(meta.machines.map((f) => [`mc-${f}`, `machine-${f}.webp`])),
           "p-mainframe": "prop-mainframe.webp", "p-cot": "prop-cot.webp",
           "p-lamp": "prop-lamp.webp", "p-mug": "prop-mug.webp", "p-plant": "prop-plant.webp",
           ...Object.fromEntries((meta.stations || []).map((n) => [`st-${n}`, `station-${n}.webp`])),
           ...Object.fromEntries((meta.vault_stations || []).map((n) => [`vs-${n}`, `vstation-${n}.webp`])),
           ...(meta.prop_size.bunk ? { "p-bunk": "prop-bunk.webp", "p-bunk-bare": "prop-bunk-bare.webp" } : {}) };
}

type Loops = Record<string, { sheet: string }>;
/** THE WORKING LOOPS, key to file (`ml-<machine>`, `sl-<station>`), asked for once the floors are drawn and never waited
 *  on: a loop that hasn't landed, or failed, leaves its thing drawn as its still (JJ: the stations' Codex loops). A
 *  station's loops are apart from the machines' (`station_loops`): a station and a machine can share a name. */
export function loopSheets(meta: { machine_loops?: Loops; station_loops?: Loops }): Record<string, string> {
  return { ...Object.fromEntries(Object.entries(meta.machine_loops || {}).map(([m, l]) => [`ml-${m}`, l.sheet])),
           ...Object.fromEntries(Object.entries(meta.station_loops || {}).map(([s, l]) => [`sl-${s}`, l.sheet])) };
}

/** Which loop a drawn thing plays, by its art's kind and name (`machine:git`, `station:watch`): its texture key and its
 *  record, or null for a kind with no loops (a vault station) or a thing with none built. */
export function loopOf<L>(meta: { machine_loops?: Record<string, L>; station_loops?: Record<string, L> }, kind: string,
                          name: string): { key: string; loop: L } | null {
  const loops = kind === "machine" ? meta.machine_loops : kind === "station" ? meta.station_loops : undefined;
  const loop = loops && Object.prototype.hasOwnProperty.call(loops, name) ? loops[name] : undefined;
  return loop ? { key: `${kind === "machine" ? "ml" : "sl"}-${name}`, loop } : null;
}

/** Whether an agent can be drawn yet: its own still sheet landed; or, drawn as its look (no character of its own, or its
 *  own sheet failed), that look's still sheet landed. */
export function canDraw(lane: string, look: string, named: ReadonlySet<string>, tex: TexOf): boolean {
  if (named.has(lane)) {
    const own = tex(`c-${lane}`);
    if (own === undefined) return false;
    if (own) return true;
  }
  return !!tex(`w-${look}`);
}

/** READY TO SHOOT (`window.__ready`): the floors are drawn, a shot's clock has reached its time (live, at once), and every
 *  worker in the world has each sheet it is drawn from settled (`settled`: landed, or failed and drawn generic). Without the
 *  last, a shot of the named cast caught an agent missing (its still atlas not in) or in a stand frame (its run not in). */
export function readyToShoot(drawable: boolean, clockDone: boolean, workers: readonly CastMember[],
                             named: ReadonlySet<string>, acts: ReadonlySet<string>, settled: (key: string) => boolean): boolean {
  return drawable && clockDone && castSettled(workers, named, acts, settled);
}

export interface CastMember { lane: string; awake: boolean }

/** Every one of `cast` has each sheet it is drawn from settled (landed, or failed and drawn generic). */
export function castSettled(cast: readonly CastMember[], named: ReadonlySet<string>, acts: ReadonlySet<string>,
                            settled: (key: string) => boolean): boolean {
  return cast.every((w) => sheetsFor(w.lane, w.awake, named, acts).every(([k]) => settled(k)));
}

/** A STAGED SCENE'S CAST, whose sheets its clock waits for before it starts: every lane any of its documents names, awake if
 *  it's out of bed in any, so an agent who wakes or first comes in later is in its own run then, not joining mid-scene or
 *  frozen in a stand frame. The live page has no scene (`null`): nobody, so its clock starts as the floors draw, as before. */
export function castOf(scene: readonly World[] | null): CastMember[] {
  const awake = new Map<string, boolean>();
  for (const w of scene || []) for (const a of w.agents) {
    const up = !(typeof a.at === "object" && "bed" in a.at);
    awake.set(a.lane, (awake.get(a.lane) ?? false) || up);
  }
  return [...awake].map(([lane, up]) => ({ lane, awake: up }));
}

/** How long a staged scene waits for its cast's sheets before it starts anyway: a sheet fetch that never settles (no load,
 *  no error) would otherwise hold its clock, and `__ready`, forever. Past it, that agent is drawn generic, as a failed sheet. */
export const CAST_WAIT_S = 20;

/** Resolves when `settled()` is true, polled every `everyMs`, or once `CAST_WAIT_S` has passed, whichever comes first.
 *  (Not `waitFor`: colony.ts has its own, a worker's queued walk, which shadowed this import and left the clock unstarted.) */
export function waitForCast(settled: () => boolean, everyMs = 50, limitS = CAST_WAIT_S): Promise<void> {
  const until = Date.now() + limitS * 1000;
  return new Promise((done) => {
    const check = () => (settled() || Date.now() >= until ? done() : setTimeout(check, everyMs));
    check();
  });
}

/** `&rec=1` beside `?shot=`: a recording, its clock held between pictures. */
export const recAt = (search: string) => new URLSearchParams(search).get("rec") === "1";

/** A lane's place in its animation cycles, 0 to 10 s: from its name in a shot, so a frame is the same every run;
 *  random live, as before, so agents don't move in step. */
export function phaseOf(lane: string, shot: number | null, random: () => number = Math.random): number {
  if (shot === null) return random() * 10;
  let h = 2166136261;   // FNV-1a
  for (let i = 0; i < lane.length; i++) h = Math.imul(h ^ lane.charCodeAt(i), 16777619) >>> 0;
  return (h / 2 ** 32) * 10;
}

export const clock = makeClock(
  () => performance.now() / 1000,
  typeof location === "undefined" ? null : shotAt(location.search),
  typeof location !== "undefined" && recAt(location.search),
);
