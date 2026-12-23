// THE PAGE DRAWS THE WORLD (spec 002 FR6, FR7): a world document, from `/world` or a fixture, checked where it enters and
// turned into the model the renderer already draws. Nothing here decides who is where or what anyone is doing, its radio
// included: the server did that (spec 002 stage 4, held by tests/page-rules.test.ts). What's left is art the page owns (an
// agent's look) and playing a fixture in time.
import { hash, type At, type Model, type ModelWorker } from "./model";
import type { PageGit } from "./gitchart";
import type { PageHeat } from "./heat";
import type { PagePower } from "./power";
import { runsProblem, type PageRuns } from "./runs";

// (stage 2's schema, src/server/world.ts)
/** `touching`: the name of the file an agent works on at it now, shown as its label; `shares`: each agent's calls at it, the share bar. */
/** `clock`: calls running at it, the oldest's start (document time) and each background job's lane (./runclock.ts). */
/** `stack`: on the scratch floor, how many boxes it is drawn as (1 a loose box, more the pile); absent, it is drawn as its art. */
export interface WorldStation { key: string; art: string; label: string; lit: boolean; touching: string | null; shares: Record<string, number>; working?: boolean; workedBy?: string[]; clock?: { since: number; jobs: string[]; held?: number } | null; stack?: number }
export interface WorldFloor { key: string; label: string; stations: WorldStation[] }
export type WorldAt = { floor: string; station: string; pose: string } | "cafe" | { bed: number };
/** ITS ONE CURRENT ACTION (spec 003): a meeting (`since`: when the brief began, in document time; `talks`: its turn to talk,
 * else it listens), its clip playing (`talk`), or JJ speaking to it (`listen`). */
export type Action = { kind: "meeting"; with: string; side: 0 | 1; since: number; talks: boolean } | { kind: "talk" } | { kind: "listen" };
/** `hold`: a quiet lead's radio held still, only with no action; `waiting`: its hand up; `context`: its context window's
 * fill, 0 to 1, or null unknown (spec 004). */
/** `arrive`: when it is there (document time), which the page walks or climbs to meet, at whatever pace that takes.
 * `beside`: the lane whose meeting it walked to and stands by with no meeting now, listening to the user: it stays at that
 * meeting's spot. */
/** `copy`: a sub-agent drawn as a smaller copy of `of` (its character and hue), at `scale` of its size, its tool over it in
 * place of a name, shown without a hover when `pinned`, and the lane a click on it follows (`follow`): all the world's to
 * say. */
export interface WorldAgent {
  lane: string; color: string; at: WorldAt; since: number; arrive: number; action: Action | null; hold: boolean; waiting: boolean; thinking: boolean; context: number | null;
  /** At work now, the server's word (its record working or delegating); absent in a world recorded before it was carried. */
  working?: boolean;
  beside?: string;
  /** The cast character it is drawn as when its own name isn't one (src/server/faces.ts); absent, it is drawn by its name.
   * A copy wears its parent's. */
  face?: string;
  copy?: { of: string; id: string; scale: number; tool: string | null; pinned: boolean; follow: string };
}
/** `power` (overlay 8, src/server/power.ts): each drawn station's spend over `window_s`; absent from a fixture or an older server. */
/** `heat` (overlay 7, src/server/heat.ts): each drawn station's and each agent's tokens over `window_s`; absent likewise. */
/** `runs` (overlay 6, src/server/runs.ts): each drawn station's runs over `window_s`, by band; absent likewise. */
export interface World { t: number; floors: WorldFloor[]; agents: WorldAgent[]; beds: number; power?: PagePower; heat?: PageHeat; git?: PageGit; runs?: PageRuns }

const LOOKS = ["a", "b", "c", "d"];
/** The generic look an agent is drawn as when it has no character of its own (or its own sheet failed): fixed by its lane,
 *  so a staged scene's cast, which carries lanes only, knows each one's look too (./looks.ts `forCast`). */
export const lookOf = (lane: string): string => LOOKS[hash(lane) % LOOKS.length];
/** The cast character an agent is drawn as: the face the world gave it (src/server/faces.ts), else its own name, which is
 *  a character's or nobody's. Every sheet, action row and HD strip of an agent is asked for by this, never by its lane. */
// (a sub-agent's copy is drawn as its parent's character: the parent's face, which the world gives the copy too, or else the
// parent's own name, `copy.of`)
export const characterOf = (a: { lane: string; face?: string; copy?: { of: string } }): string => a.face ?? a.copy?.of ?? a.lane;

/** A world from outside the page, or an error naming what's wrong: a field missing, or a place that isn't in it. */
export function parseWorld(x: unknown): World {
  const no = (why: string): never => { throw new Error(`bad world: ${why}`); };
  const w = x as World;
  if (!w || typeof w !== "object") no("not an object");
  if (typeof w.t !== "number") no("no t");
  if (!Array.isArray(w.floors) || !Array.isArray(w.agents) || typeof w.beds !== "number") no("floors, agents or beds missing");
  const stations = new Map<string, string>();   // station key -> its floor
  for (const f of w.floors) {
    if (typeof f?.key !== "string" || typeof f.label !== "string" || !Array.isArray(f.stations)) no(`floor ${JSON.stringify(f?.key)} malformed`);
    for (const s of f.stations) {
      if (typeof s?.key !== "string" || typeof s.art !== "string" || typeof s.label !== "string" || typeof s.lit !== "boolean" || !("touching" in s) || !s.shares || typeof s.shares !== "object"
          // (`working` may be absent: a world fixture, or a server from before it, has none, and its stations stay still)
          || ("working" in s && typeof s.working !== "boolean")
          // (`stack`, only on the scratch floor's things: a whole number of boxes, one at least)
          || (s.stack !== undefined && !(Number.isInteger(s.stack) && s.stack >= 1))
          // (`clock` may be absent too, for the same reason: no plate)
          || (s.clock != null && (typeof s.clock.since !== "number" || !Array.isArray(s.clock.jobs) || s.clock.jobs.some((l) => typeof l !== "string")
            || (s.clock.held !== undefined && typeof s.clock.held !== "number")))) no(`station ${JSON.stringify(s?.key)} on ${f.key} malformed`);
      stations.set(s.key, f.key);
    }
  }
  if (w.power !== undefined) {
    const p = w.power;
    if (!p || typeof p !== "object" || typeof p.window_s !== "number" || !p.stations || typeof p.stations !== "object") no("power malformed");
    for (const [k, s] of Object.entries(p.stations)) if (typeof s?.usd !== "number" || typeof s.calls !== "number" || !s.by || typeof s.by !== "object") no(`power at ${JSON.stringify(k)} malformed`);
  }
  if (w.heat !== undefined) {
    const h = w.heat;
    if (!h || typeof h !== "object" || typeof h.window_s !== "number" || !h.stations || typeof h.stations !== "object" || !h.agents || typeof h.agents !== "object"
        || typeof h.elsewhere !== "number" || typeof h.unseen !== "number") no("heat malformed");
    for (const [k, t] of [...Object.entries(h.stations), ...Object.entries(h.agents)]) if (typeof t !== "number") no(`heat at ${JSON.stringify(k)} malformed`);
  }
  if (w.runs !== undefined) {
    const why = runsProblem(w.runs);
    if (why) no(why);
  }
  if (w.git !== undefined) {
    const g = w.git;
    if (!g || typeof g !== "object" || !["now", "bin_s", "span_s", "big"].every((k) => typeof (g as unknown as Record<string, unknown>)[k] === "number") || !g.floors || typeof g.floors !== "object") no("git malformed");
    for (const [k, f] of Object.entries(g.floors)) if (!Array.isArray(f?.bins) || typeof f.commits !== "number" || f.bins.some((b) => !Array.isArray(b) || b.length !== 4 || b.some((v) => typeof v !== "number"))) no(`git at ${JSON.stringify(k)} malformed`);
    // (the repo state beside it, live only: each floor's numbers, and each station's mark one of three)
    const s = g.state;
    if (s !== undefined) {
      if (!s || typeof s !== "object" || !s.floors || typeof s.floors !== "object" || !s.stations || typeof s.stations !== "object") no("git state malformed");
      for (const [k, f] of Object.entries(s.floors)) if (!f || ["modified", "untracked", "conflicts", "ahead", "behind"].some((n) => typeof (f as unknown as Record<string, unknown>)[n] !== "number") || ![null, "merge", "rebase"].includes(f.op)) no(`git state at ${JSON.stringify(k)} malformed`);
      for (const [k, m] of Object.entries(s.stations)) if (!["modified", "untracked", "conflict"].includes(m)) no(`git state mark at ${JSON.stringify(k)} malformed`);
    }
  }
  const byLane = new Map(w.agents.map((a) => [a?.lane, a]));
  for (const a of w.agents) {
    if (typeof a?.lane !== "string" || typeof a.color !== "string" || typeof a.since !== "number" || typeof a.arrive !== "number" || !("action" in a) || typeof a.hold !== "boolean"
        || typeof a.waiting !== "boolean" || typeof a.thinking !== "boolean") no(`agent ${JSON.stringify(a?.lane)} malformed`);
    if (a.context !== null && !(typeof a.context === "number" && a.context >= 0 && a.context <= 1)) no(`${a.lane}: context ${JSON.stringify(a.context)}`);
    // (absent in a world recorded before it was carried: read as not at work, so an older recording still plays)
    if (a.working !== undefined && typeof a.working !== "boolean") no(`${a.lane}: working ${JSON.stringify(a.working)}`);
    // (a face is a file's name on the page: a plain name, never a path)
    if (a.face !== undefined && !(typeof a.face === "string" && /^[\w-]+$/.test(a.face))) no(`${a.lane}: face ${JSON.stringify(a.face)}`);
    // (a copy is of a lane in this world, at a size above nothing and at most a whole agent's)
    const c = a.copy;
    if (c !== undefined && (!c || typeof c !== "object" || typeof c.of !== "string" || c.of === a.lane || !byLane.has(c.of) || typeof c.id !== "string"
        || typeof c.scale !== "number" || !(c.scale > 0 && c.scale <= 1) || (c.tool !== null && typeof c.tool !== "string") || typeof c.pinned !== "boolean"
        || typeof c.follow !== "string" || !byLane.has(c.follow) || byLane.get(c.follow)?.copy !== undefined)) no(`${a.lane}: copy ${JSON.stringify(c)}`);
    const act = a.action;
    if (act !== null && (typeof act !== "object" || !["meeting", "talk", "listen"].includes(act.kind))) no(`${a.lane}: action ${JSON.stringify(act)}`);
    if (act && a.hold) no(`${a.lane}: holds its radio during an action`);
    // (standing beside the one it walked to: a lane that is there and up, never in a meeting at once; a sleeper's bed is no
    // spot)
    const host = typeof a.beside === "string" ? byLane.get(a.beside)?.at : undefined;
    if (a.beside !== undefined && (typeof a.beside !== "string" || a.beside === a.lane || !byLane.has(a.beside) || act?.kind === "meeting"
        || (typeof host === "object" && host !== null && "bed" in host))) no(`${a.lane}: beside ${JSON.stringify(a.beside)}`);
    if (act?.kind === "meeting") {
      // one meeting, the same from both sides: each the other's current action, on opposite sides (spec 003 FR5), one talking
      const o = byLane.get(act.with)?.action;
      if ((act.side !== 0 && act.side !== 1) || typeof act.since !== "number" || typeof act.talks !== "boolean" || o?.kind !== "meeting" || o.with !== a.lane || o.side === act.side || o.since !== act.since || o.talks === act.talks)
        no(`${a.lane}: meeting with ${JSON.stringify(act.with)}`);
    }
    const at = a.at;
    if (at === "cafe") continue;
    if (at && typeof at === "object" && "bed" in at) { if (!Number.isInteger(at.bed) || at.bed < 0 || at.bed >= w.beds) no(`${a.lane}: bed ${at.bed} of ${w.beds}`); continue; }
    if (!at || typeof at !== "object" || typeof at.pose !== "string") no(`${a.lane}: at ${JSON.stringify(at)}`);
    const on = at as { floor: string; station: string };
    if (stations.get(on.station) !== on.floor) no(`${a.lane}: no station ${JSON.stringify(on.station)} on floor ${JSON.stringify(on.floor)}`);
  }
  return w;
}

const atOf = (a: WorldAt): At => (a === "cafe" ? { room: "cafe" } : "bed" in a ? { room: "sleep", bed: a.bed } : { room: "floor", floor: a.floor, thing: a.station, pose: a.pose });

/** How an agent looks is the page's: your own hues (private roster.json). Whether its art has the radio rows is the
 * renderer's (a `hold` with no radio row draws its own pose, as on main). */
export interface Art { hues: Record<string, string> }

/** The renderer's model of a world. `perfNow`: the page's clock in seconds, which the renderer times a meeting's turns on. */
export function worldModel(w: World, perfNow = 0, art: Art = { hues: {} }): Model {
  // (a copy is drawn as its parent's character: its parent's own hue and look)
  const color = (a: WorldAgent) => art.hues[a.copy?.of ?? a.lane] ?? a.color;
  const colors = Object.fromEntries(w.agents.map((a) => [a.lane, color(a)]));
  const workers = w.agents.map((a): ModelWorker => ({
    lane: a.lane, color: color(a), look: lookOf(a.copy?.of ?? a.lane), at: atOf(a.at), waiting: a.waiting,
    ...(a.copy ? { copy: { of: a.copy.of, scale: a.copy.scale, tool: a.copy.tool, pinned: a.copy.pinned, follow: a.copy.follow } } : {}),
    thinking: a.thinking, context: a.context, working: a.working === true,
    // when it is there, moved onto the page's clock: the renderer walks to meet it. `arrive` at `since` is a world that has only
    // just seen it (a server's first document) and timed no move: with this page already open (the server restarted), a walk to
    // that place is the page's own, at its run, not one late by the age of the agent's place (measured across a server restart)
    ...(a.arrive > a.since ? { arriveAt: perfNow - (w.t - a.arrive) } : {}),
    // ONLY ITS ONE ACTION IS DRAWN (spec 003): a meeting, or its radio to its mouth or ear; else the held radio, if any
    ...(a.action?.kind === "talk" || a.action?.kind === "listen" ? { radio: a.action.kind } : a.hold ? { radio: "hold" as const } : {}),
    // the meeting's start, moved from document time onto the page's clock (as toModel did)
    ...(a.action?.kind === "meeting" ? { meet: { with: a.action.with, side: a.action.side, t0: perfNow - (w.t - a.action.since), talks: a.action.talks } } : {}),
    ...(a.beside ? { beside: a.beside } : {}),
    ...(a.face ? { face: a.face } : {}),
  }));
  return {
    floors: w.floors.map((f) => ({ key: f.key, name: f.label, things: f.stations.map((s) => ({ key: s.key, art: s.art, label: s.label, lit: s.lit, touching: s.touching, working: s.working === true, workedBy: s.workedBy ?? [], ...(s.stack ? { stack: s.stack } : {}),
      // (its start moved from document time onto the page's clock, as a meeting's is)
      ...(s.clock ? { clock: { at: perfNow - (w.t - s.clock.since), jobs: [...s.clock.jobs], ...(s.clock.held !== undefined ? { held: s.clock.held } : {}) } } : {}) })) })),
    workers, beds: w.beds, shares: Object.fromEntries(w.floors.flatMap((f) => f.stations.map((s) => [s.key, s.shares]))), colors,
    ...(w.power ? { power: w.power } : {}),
    ...(w.heat ? { heat: w.heat } : {}),
    ...(w.git ? { git: w.git } : {}),
    ...(w.runs ? { runs: w.runs } : {}),
  };
}

/** The lane a click on a drawn agent follows: the one the world names for a copy (`copy.follow`), else its own. */
export const clickLane = (w: { lane: string; copy?: { follow: string } | null }): string => w.copy?.follow ?? w.lane;

/** A fixture is one document or a timed sequence of them, each timed by its own `t`. */
export function sequence<T extends { t: number }>(x: T | T[]): T[] {
  const list = Array.isArray(x) ? x : [x];
  if (!list.length) throw new Error("bad fixture: empty");
  list.forEach((d, i) => { if (typeof d?.t !== "number" || (i && d.t < list[i - 1].t)) throw new Error(`bad fixture: document ${i} out of time order`); });
  return list;
}

/** Which document of a sequence shows `elapsed` seconds after the first: the last one due. The last holds. */
export function due<T extends { t: number }>(seq: T[], elapsed: number): T {
  let at = seq[0];
  for (const d of seq) if (d.t - seq[0].t <= elapsed) at = d;
  return at;
}
