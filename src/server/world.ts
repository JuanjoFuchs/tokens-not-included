// The world document (spec 002 FR3-FR5): what the page draws, decided once on the server. Its shape is the contract between
// the transform (stage 2) and the page (stage 3); fixtures of it live in web/fixtures/world/, one JSON array of world
// documents per case, in time order (a timed sequence; the page shows each at its `t`).
//
// THE TRANSFORM: a timed sequence of agent-state documents in, a world out, the same world for the same sequence. Every time
// is the documents' own, never the clock, and it is pure (no IO). The server runs it on the live agent state and on an
// agent-state fixture (`/world?agents=<name>`, FR7); the page never runs it (stage 4). It furnishes the floors from what each
// document says each agent is doing, as the reader does from the logs, then places the agents by the engine's rules
// (`toModel` in model.ts: the idle grace, the call back to work, meetings held still, leads' radios, floors lingering),
// unchanged (FR4).
import { colorOf, IDLE_GRACE_S, keyOf, newMemory, radioOf, thinksUnder, toModel, type At as ModelAt, type Memory } from "./model.js";
import type { Activity, AgentState, Doing } from "./agents.js";
import { assignFaces, NO_CAST, type Cast } from "./faces.js";
import { ACTIVE_S, AT_MAX_S, CMD_BOXES, ECO_FLOORS, MIN_STATIONS, RETAIN_S, SCRATCH_FLOOR, SCRATCH_PILE, SHARED_FLOOR, SHARED_MAX_SUBS, STATIONS_PER_AGENT, WEEK_S, baseName, byScore, familyOf, fileKind, isAbsolutePath, pileCounts, scoreAt, scratchId, scratchThings, touched } from "./kinds.js";
import { assignSlots, BAND, floorOrder, wings } from "../web/layout.js";
import { copyQueue, defer, newQueue, tick, type Call, type Queue, type Source } from "./queue.js";
import type { At, Floor, Thing, Voice, Worker } from "./reader.js";

/** A station: a file (`<floor>|o|<path>`) or a command (`<floor>|m|<sub>`). */
export interface Station {
  key: string;
  /** Which art stands for it: `machine:*`, `station:*` or `vstation:*`. */
  art: string;
  label: string;
  lit: boolean;
  /** The file name an agent is working on at it right now (the page shows it as the label), or null. */
  touching: string | null;
  /** How many of its calls each agent made at it: the share bar. */
  shares: Record<string, number>;
  /** AN AGENT IS WORKING AT IT NOW (JJ, on the stations' animated loops: "I would like all
   * of those things live"): one stands at it, has got there, and is neither thinking, waiting for JJ, holding its radio
   * nor in an action (a meeting, talking, listening). The page plays the station's working loop, where its art has one, only while this is
   * true; the server decides it, the page only draws it. */
  working: boolean;
  /** WHO IS AT WORK AT IT NOW, by lane, in the world's agent order (empty when `working` is false): the agents whose tags
   * show unselected (JJ: "Whenever an agent is working on a station ... the agent label and the station label should be
   * visible" · "even if the agent is not selected"), never one only standing beside them. */
  workedBy: string[];
  /** ITS CLOCK (JJ: "whenever a station is interacted with, I wanna display a live clock of the duration of that
   * interaction" · "the running time of backgrounded commands ... Maybe a dot of the color that has that command
   * backgrounded" · "many dots next to the number"; ruled: "The presence of the dot means backgrounded, because if it's
   * backgrounded, that means that there's no agent working at that station"; reading 2, ruled: "Oh, perfect. Yes, I love
   * two.", the whole stay): while an agent stands at it or calls run at it, the start
   * (document time) of the oldest, and the lanes with a background job running at it, oldest first, one dot each; null when
   * nobody stands there and nothing runs. An agent's stay counts from when it got there (`WorldAgent.arrive`) and a foreground
   * call while its agent stands here (`WorldAgent.run`), with no dot, the agent there says whose it is; a background job
   * counts wherever its agent is (`clocksOf`). `held`: the clock stands still at these seconds, its agent thinking between
   * calls (`since` then that many seconds before the world's time); absent, it runs from `since`. */
  clock: { since: number; jobs: string[]; held?: number } | null;
  /** ON THE SCRATCH FLOOR ONLY (kinds.ts SCRATCH_FLOOR): how many boxes it is drawn as, 1 for a loose box, and for each place
   * of the pile the boxes it holds (a box a file, to six a place); absent on every other floor, whose stations are drawn as
   * their art. */
  stack?: number;
}
export interface WorldFloor { key: string; label: string; stations: Station[] }
/** At a station in a pose, in the cafe, or asleep in its own bed (a closed pane). */
export type Place = { floor: string; station: string; pose: string } | "cafe" | { bed: number };
export interface WorldAgent {
  lane: string;
  /** THE CAST CHARACTER IT IS DRAWN AS when its own name isn't one (./faces.ts); absent for an agent named for a character,
   * which is drawn as itself, and for one no face was free for, a generic worker. Art only: its name stays `lane`. */
  face?: string;
  /** Its hue from its name; the page's private roster may override it. */
  color: string;
  at: Place;
  /** When it took up this place (document time). */
  since: number;
  /** When it is there (document time): a move's arrival, which the page walks or climbs to meet; `since` when it didn't move. */
  arrive: number;
  /** ITS ONE CURRENT ACTION (spec 003), or null: one field, so two can't be drawn at once. `meeting`: a brief between two
   * agents, side 0 walking to side 1, both holding the places they had when it became current, `since` when the brief began
   * (document time), `talks` true for the one whose turn it is and false for the one listening; the other side has the same
   * meeting with it. `talk`: its clip plays (Command Bridge says it speaks, any lane). `listen`: JJ speaks to it (the live lane).
   * The rest wait their turn in the transform's queue. Whether its art has a radio row is the page's. */
  action: { kind: "meeting"; with: string; side: 0 | 1; since: number; talks: boolean } | { kind: "talk" } | { kind: "listen" } | null;
  /** The quiet radio of an up lead with no current action, held still with no bubble: a pose, not an action, so it gives
   * way to any action. */
  hold: boolean;
  /** A MEETING'S WALKER LISTENS WHERE IT STANDS (JJ, "pull it to their ear to listen, wherever they are";
   * "there's no need to run somewhere"): the lane whose meeting it walked to and still stands beside, with no meeting
   * now, while JJ speaks to it (or its listen waits for it to get there). The page keeps it at that meeting's spot. */
  beside?: string;
  /** Its hand up: its turn is blocked, waiting for JJ. */
  waiting: boolean;
  /** Working with nothing of its own touched for over 8 s and no job running (never while it talks or listens; a held radio
   * doesn't stop it). */
  thinking: boolean;
  /** How full its context window is, 0 to 1 (spec 004 FR2): the gatherer's `context.used` over its `window`; null unknown. */
  context: number | null;
  /** AT WORK NOW, AS ITS RECORD SAYS (JJ: "I would like to differentiate who is idle [vs who] was working"): its record's
   * activity is working, or delegating to its sub-agents; false when idle or waiting on the user (`waiting` says that), and
   * for a copy, whose sub-agent has no record of its own. The agent bar marks it and follows only these; where it stands is
   * `at`'s, decided apart. */
  working: boolean;
  /** HOW LONG ITS CALL HAS RUN (JJ: "whenever a script is running I would like to show how long
   * it is running for"; the long-running overlay): while it stands at the station of a call of its own still running,
   * that call's start (document time) and whether it is a background job; null otherwise. The page counts from `since`. */
  run: { since: number; job: boolean } | null;
  /** A SUB-AGENT, DRAWN AS A SMALLER COPY OF ITS PARENT (the owner's ruling): whose copy it is (`of`, the parent's lane: its
   * character and hue), the sub-agent's id, its size against a whole agent (`scale`, the world's to say), and the tool of its
   * call of the moment, shown over it in place of a name, ALWAYS (`pinned`: the owner's goal is transparency, so the tool
   * shows without a hover, where a name plate waits for one), and the lane a click on it follows (`follow`: its parent's,
   * since the roster has no copies and a copy is gone when it ends). Absent on every agent that is no copy. */
  copy?: { of: string; id: string; scale: number; tool: string | null; pinned: boolean; follow: string };
}
/** A copy's size against its parent: about half (the owner's ruling). */
export const COPY_SCALE = 0.5;
/** What its main session alone is doing (agents.ts `own`); a document from before it has its activity, where delegating,
 * nothing current of its own, is its own session idle since its record's since. */
/** The activities that are at work, for the world's `working`. */
const AT_WORK: ReadonlySet<Activity> = new Set<Activity>(["working", "delegating"]);
const ownOf = (a: AgentState["agents"][number]) => a.own ?? { activity: a.activity === "delegating" ? "idle" as const : a.activity, since: a.since };
export interface World { t: number; floors: WorldFloor[]; agents: WorldAgent[]; beds: number }

const WINDOW_S = WEEK_S;            // what furnishes a floor: the last week's touches, as the reader keeps them and the stream holds
const THINK_S = 8;                  // working, with nothing touched this long: thinking (the reader's)
// AT A FILE IT LAST EDITED OR WROTE, LONGER (JJ: "while you were editing the file, I saw you had your thinking pose"): the
// model writing its next edit's text logs nothing until the call is whole, so the gaps of an editing run read as thinking
const WRITING_S = 30;
const thinkAfter = (at: At | undefined) => (at && (at.op === "write" || at.op === "edit") ? WRITING_S : THINK_S);

/** EVERY TOUCH SEEN: the floors' stations, each with its count, score and shares.
 * COUNTED FROM THE GATHERER'S STREAM WHEN THERE IS ONE (JJ: "I would assume the counting comes from the
 * gatherer. And it's just interpretation on our side when it's converted for TNI."; counts.ts `StationCounter`): `seq`, the
 * newest event counted, and every call is counted as it comes, page or no page; a document only furnishes a station it
 * stands an agent at that the stream hasn't brought yet. `seq` null: no stream (a fixture, a test, a replay of documents),
 * and each document's calls are counted, as before. One count can serve two worlds (the file's and the contract's). */
export interface Counts {
  repos: Map<string, { t: number; objects: Map<string, Thing> }>;
  cmds: Map<string, Map<string, Thing>>;
  seq: number | null;
}
export const newCounts = (): Counts => ({ repos: new Map(), cmds: new Map(), seq: null });

/** What outlives one document: every touch seen (the floors), each agent's newest place, and the page rules' own memory. */
export interface WorldMemory {
  counts: Counts;
  /** Each call already counted from a document, by lane, start and tool: a call open across documents is one touch. */
  counted: Map<string, number>;
  last: Map<string, { at: At; t: number }>;
  model: Memory;
  places: Map<string, { key: string; t: number }>;
  /** The newest document's thinking per lane before the radio has its say, so a fresher voice can redo that (`withVoice`). */
  thinking: Map<string, boolean>;
  /** Each lane's newest Command Bridge call (watch, say, brief), by its start. */
  bridge: Map<string, number>;
  /** Each agent's queue of actions (spec 003), and the newest document's meetings and leads, so a fresher voice can be
   * queued against them (`withVoice`). */
  queue: Queue;
  meetings: Source[];
  leads: string[];
  /** Each lane's arrival at its place (document time): `arrive` in the world. */
  arrive: Map<string, number>;
  /** The document the world first saw each lane in (its time): no stay's clock counts from before it (`staysAtWork`). */
  seen: Map<string, number>;
  /** Each lane the memory still holds that the documents no longer name, and the first document it was missing from (its
   * time): past RETAIN_S it is forgotten in every map here (`forgetLanes`). */
  gone: Map<string, number>;
  /** The newest document's stays (`staysAtWork`), each with its seconds worked so far, for `withVoice`. */
  stays: Map<string, Stay>;
  /** The newest document's idle lanes that aren't leads, and its running jobs by station, so a fresher voice can redo the
   * clocks (`withVoice`). */
  idle: Set<string>;
  clockJobs: { lane: string; station: string; t: number }[];
  /** Each floor's stations in their slots (`spotsOf`). */
  slots: Map<string, (string | null)[]>;
  /** The building's floors top to bottom, as they stay (`floorOrder`): the world's floors go out in it. */
  order: string[];
  /** Each meeting walker's spot by the one it meets (that one's place), while its meeting is on. */
  walked: Map<string, Place>;
  /** Whom each walker in `walked` walked to: where it stays while the user speaks to it (`beside`). */
  walkedTo: Map<string, string>;
  /** Each meeting walker's time back from its spot to its own place, at the world's pace: the live fold's, for a radio that
   * ends the meeting between documents. */
  back: Map<string, number>;
  /** A walker whose meeting this document ended as it took a new place: that place's way from its own place, for a live fold
   * that had already sent it home. */
  fromHome: Map<string, number>;
  /** When each lane's newest walk to work ends (`WORK_SHARE`): a radio come up on the way hurries it by the way that is left. */
  quick: Map<string, number>;
  /** What a walk to work takes of the walk's time: `WORK_SHARE`, or an approved scene's own (contract-fixture.ts). */
  workShare: number;
  /** Each lead's newest own call (its `t`) and when its SHOW_MIN_S runs from: its start, or this world's time if the call
   * is stamped ahead of it (a call from the future can't hold the screen past its 6 s). */
  shownFrom: Map<string, { t: number; from: number }>;
  /** Each lane's newest own work, a call that isn't Command Bridge's: what a lead's shown call is. */
  own: Map<string, { at: At; t: number }>;
  /** Each floor's most agents on it since it last had none: its room is kept until it empties (`capOf`). */
  crowds: Map<string, number>;
  /** The cast character each agent without one of its own is drawn as (./faces.ts), kept across a restart. */
  faces: Map<string, string>;
}
export const newWorldMemory = (workShare = WORK_SHARE): WorldMemory => ({ workShare, faces: new Map(), counts: newCounts(), counted: new Map(), last: new Map(), model: newMemory(), places: new Map(), thinking: new Map(), bridge: new Map(),
  queue: newQueue(), meetings: [], leads: [], arrive: new Map(), seen: new Map(), gone: new Map(), stays: new Map(), idle: new Set(), clockJobs: [], slots: new Map(), order: [], walked: new Map(), walkedTo: new Map(), back: new Map(), fromHome: new Map(), quick: new Map(), shownFrom: new Map(), own: new Map(), crowds: new Map() });

/** WHAT A RESTART KEEPS (on frecency: a TNI or server restart must not reshuffle the floors): the
 * floors' furniture with each station's touches and score, their slots and order, and the calls already counted, so a call
 * the next document still lists isn't counted twice. Where agents stand comes back from the next document, as before. */
export interface MemorySnapshot {
  v: 1; t: number;
  repos: [string, { t: number; objects: Thing[] }][];
  cmds: [string, Thing[]][];
  /** The newest stream event counted (`Counts.seq`), so a restart counts only what came after; absent or null, none. */
  seq?: number | null;
  counted: [string, number][];
  slots: [string, (string | null)[]][];
  order: string[];
  /** Each agent's face (./faces.ts), so a restart draws it as the same character; absent in a snapshot from before faces. */
  faces?: [string, string][];
}
export const snapshotOf = (mem: WorldMemory, t: number): MemorySnapshot => ({
  v: 1, t,
  repos: [...mem.counts.repos].map(([k, r]) => [k, { t: r.t, objects: [...r.objects.values()] }]),
  cmds: [...mem.counts.cmds].map(([k, subs]) => [k, [...subs.values()]]),
  seq: mem.counts.seq,
  counted: [...mem.counted], slots: [...mem.slots], order: [...mem.order], faces: [...mem.faces],
});
/** A fresh memory holding a snapshot's floors, or null for one that isn't a snapshot, is older than a week or dated after
 * `now`. EVERY FIELD IT READS IS CHECKED (a `slots` entry that wasn't an array passed, and every
 * document after threw in `assignSlots`): a station's id, kind, times, count, score and shares; each floor's slots; the
 * order; the calls counted. Only those fields are kept. */
export function restored(snap: unknown, now: number): WorldMemory | null {
  const s = snap as MemorySnapshot;
  const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
  const str = (x: unknown): x is string => typeof x === "string";
  const pairs = (x: unknown, ok: (v: unknown) => boolean) => Array.isArray(x) && x.every((p) => Array.isArray(p) && p.length === 2 && str(p[0]) && ok(p[1]));
  const thing = (th: any): boolean => !!th && typeof th === "object" && str(th.id) && str(th.kind) && num(th.t) && num(th.n) && th.n >= 0
    && (th.f === undefined || (num(th.f) && th.f >= 0)) && !!th.shares && typeof th.shares === "object" && !Array.isArray(th.shares)
    && Object.values(th.shares).every(num);
  const things = (x: unknown) => Array.isArray(x) && x.every(thing);
  if (!s || typeof s !== "object" || s.v !== 1 || !num(s.t) || s.t > now + 60 || now - s.t > WINDOW_S
      || !pairs(s.repos, (r: any) => !!r && typeof r === "object" && num(r.t) && things(r.objects)) || !pairs(s.cmds, things)
      || !pairs(s.counted, num) || !pairs(s.slots, (v) => Array.isArray(v) && v.every((k) => k === null || str(k)))
      || !Array.isArray(s.order) || !s.order.every(str) || !(s.seq === undefined || s.seq === null || (num(s.seq) && s.seq >= 0))
      || !(s.faces === undefined || pairs(s.faces, str))) return null;
  const own = (th: Thing): Thing => ({ id: th.id, kind: th.kind, top: str(th.top) ? th.top : "", t: th.t, n: th.n, lit: th.lit === true,
    shares: { ...th.shares }, ...(th.f === undefined ? {} : { f: th.f }) });
  const mem = newWorldMemory();
  for (const [k, r] of s.repos) mem.counts.repos.set(k, { t: r.t, objects: new Map(r.objects.map((th) => [th.id, own(th)])) });
  for (const [k, subs] of s.cmds) mem.counts.cmds.set(k, new Map(subs.map((th) => [th.id, own(th)])));
  mem.counts.seq = s.seq ?? null;
  mem.counted = new Map(s.counted); mem.slots = new Map(s.slots.map(([k, v]) => [k, [...v]])); mem.order = [...s.order];
  // (a face is kept only for an agent the next documents name: any other is forgotten with its lane, `forgetLanes`)
  mem.faces = new Map(s.faces ?? []);
  return mem;
}

// THE WORLD OWNS EVERY MOVE'S TIME: each move it makes carries the time its agent arrives, and the page walks or climbs at
// whatever pace gets it there then. The time is the world's own, from a distance it knows: its floors in order (then the
// cafe, then the bunks) and each station's place on its floor, the building's order from the ladder out, a wing each side
// in turn. A start, `MOVE_PITCH_S` for each station's width walked, `MOVE_FLOOR_S` for each floor climbed: about the run
// (JJ: "make them run and walk and climb faster"), so a long way takes long and a short one is short. A clip that
// starts while its agent is on the way shortens the rest to `HURRY_S`: the user's voice is real time and can't wait
// HALF AS FAST AGAIN (JJ: "just accelerate the pace, the current pace, by fifty percent" · "That way, we make
// space for using the stations"): each term two thirds of what it was (0.25, 0.375, 0.5), as the page's run went 680 to 1,020
const MOVE_S = 1 / 6, MOVE_PITCH_S = 0.25, MOVE_FLOOR_S = 1 / 3, HURRY_S = 0.25;
// THE PAGE'S WAY, MEASURED (nineteen-floors on the page, `snapshot().spots`): a station's slot is 300 units wide, the
// first 339 out from the ladder, a floor 389 units below the next. So the world walks 1,200 units a second along a floor
// (300 in `MOVE_PITCH_S`) and 1,167 up the ladder (389 in `MOVE_FLOOR_S`), and the page, walking the whole way in the time it
// is given, never past twice its run (2,040 a second), always can: the meeting-pose tests hold every pair of measured places to
// that. What made long walks late was never this pace but moves the world didn't time (a meeting the live fold began or ended
// between documents, which the page then walked at its own run) and a hurry shorter than the way left (JJ).
/** The world's pace along a floor (units a second), and the most it asks of a walk hurried by a clip: under the page's four
 * times its run (4,080), with a margin. */
const PACE_UPS = 300 / MOVE_PITCH_S, HURRIED_UPS = 3600;
/** A WALK TO WORK TAKES HALF THE TIME (JJ: "we made the agents walk fast whenever needed so that they spend the necessary
 * amount of time in the station"): a move to a station for a call of its own. A third of the time gave little more, at the
 * page's own limit, with nothing left to hurry. A walk to the cafe, a bed, a meeting or back keeps its pace. */
export const WORK_SHARE = 0.5;
/** A clip come up while its agent is on the way: the rest of the way, hurried, takes `HURRY_S`, or as long as the way left
 * (`left` s of it at the world's pace) needs at the hurried pace. `quick`: how many of those seconds are a walk to work,
 * which cover that much more way each. */
const hurryS = (left: number, quick: number, share: number) => Math.max(HURRY_S, ((left - quick + quick / share) * PACE_UPS) / HURRIED_UPS);
/** Where a place is, in the world's terms: its floor's place in the building and its station's out from the ladder (`out`,
 * in stations' widths) on one side or the other. */
export type Spot = { level: number; side: number; out: number };
/** Each floor's stations in their slots, a wing each side of the ladder, kept as they stay (`assignSlots`, the building's
 * own rule of order: the ordinal only, no width), and where each place is in those terms. */
function spotsOf(floors: readonly { key: string; things: readonly { key: string }[] }[], slots: Map<string, (string | null)[]>, inUse: ReadonlySet<string>): (p: Place) => Spot {
  const at = new Map<string, Spot>();
  for (const k of [...slots.keys()]) if (!floors.some((f) => f.key === k)) slots.delete(k);
  floors.forEach((f, level) => {
    const s = assignSlots(slots.get(f.key) ?? [], f.things.map((t) => t.key), inUse, BAND);
    slots.set(f.key, s);
    const { right, left } = wings(s);
    right.forEach((key, i) => { if (key != null) at.set(key, { level, side: 0, out: i + 1 }); });
    left.forEach((key, i) => { if (key != null) at.set(key, { level, side: 1, out: i + 1 }); });
  });
  return (p) => (p === "cafe" ? { level: floors.length, side: 0, out: 1 } : "bed" in p ? { level: floors.length + 1, side: 0, out: 1 + (p.bed >> 1) }
    : at.get(p.station) ?? { level: Math.max(0, floors.findIndex((f) => f.key === p.floor)), side: 0, out: 1 });
}
export function moveS(from: Place, to: Place, spot: (p: Place) => Spot): number {
  const a = spot(from), b = spot(to);
  // along one floor: from one station to the other (across the ladder if they're on two sides); between floors, out to the
  // ladder, up or down it, and out to the other
  const walk = a.level === b.level ? (a.side === b.side ? Math.abs(a.out - b.out) : a.out + b.out) : a.out + b.out;
  return MOVE_S + MOVE_PITCH_S * walk + MOVE_FLOOR_S * Math.abs(a.level - b.level);
}
const onAir = (radio: string | null | undefined) => radio === "talk" || radio === "listen";

/** What is happening on the radio, as queue sources: each lane whose clip plays talks, the live lane listens while the user speaks. */
const radios = (v: Voice): Source[] => [...(v.speakers ?? []).map((lane): Source => ({ kind: "talk", lane })), ...(v.live && v.heSpeaks ? [{ kind: "listen" as const, lane: v.live }] : [])];
/** The voice the radio rule is given: only the current actions' radios, and a hold only for a lead with no current action. */
const voiceOf = (cur: Map<string, Source>, leads: string[]): Voice => {
  const live = [...cur].find(([, s]) => s.kind === "listen")?.[0] ?? null;
  return { live, heSpeaks: live !== null, speakers: [...cur].filter(([, s]) => s.kind === "talk").map(([l]) => l), leads: leads.filter((l) => !cur.has(l)) };
};
/** At a station doing its own call: any pose but its watch loop's `listen` and the `stand` where it last really was. */
/** A LEAD'S OWN CALL STAYS ON SCREEN THIS LONG FROM ITS START, RADIO AWAY, THOUGH ITS RECORD TURNS IDLE (JJ:
 * "Yeah, change it. I wanna see it.", on "while working the lead puts it away and shows the action; a short call stays on
 * screen a minimum time"). A lead's turns were quick Reads, then its watch re-armed and its record idle a second later, which
 * put it straight back in its watch loop holding the radio. 6 s: a walk to the station of up to ~2 s and two loops of the
 * slowest work pose (vread, 4 frames at 2 fps); a burst of reads closer than that reads as one stretch of work. */
export const SHOW_MIN_S = 6;
const atWork = (p: Place) => typeof p === "object" && "pose" in p && p.pose !== "listen" && p.pose !== "stand";
/** (the same, named for the walk there: `agentOf` has an `atWork` of its own, the lanes at work) */
const toWork = atWork;
/** The world's one action and hold from the engine's radio and meeting (the queue gives it at most one of them).
 * A FOREGROUND CALL OUTRANKS THE HELD RADIO (JJ: "when you were updating the board I didn't see you editing
 * it. I just saw you holding the radio. So I guess background actions have less priority over actual actions"): the hold
 * is the fallback for a lead with nothing in hand, so a lead at a station in its own call's pose doesn't hold it. */
const actionOf = (radio: string | null | undefined, meeting: WorldAgent["action"], at: Place): Pick<WorldAgent, "action" | "hold"> =>
  radio === "talk" || radio === "listen" ? { action: { kind: radio }, hold: false } : { action: meeting, hold: !meeting && radio === "hold" && !atWork(at) };
/** A lane's current meeting, as the world gives it. */
const meetingOf = (lane: string, s: Source | undefined) => (s?.kind === "meeting" ? { kind: "meeting" as const, with: s.from === lane ? s.to : s.from, side: (s.from === lane ? 0 : 1) as 0 | 1, since: s.t0, talks: (s.speaker ?? s.from) === lane } : null);

const BRIDGE = "command-bridge";
/** A run file's kind, as the family whose pose operates the machine that kind is drawn as (model.ts's art and poses). */
const RUNS_AS: Record<string, string> = { source: "script", tests: "herdr", scripts: "reload" };

/** Where a call puts its agent: a file in a repo, a file outside every repo on the scratch floor (kinds.ts SCRATCH_FLOOR,
 * by `scratchId`, never its path: it has no repository to be inside, and its whole path names a home folder), or a command's subcommand. A tool with no target (Grep, Agent) and a
 * brief (a meeting, not a place) put it nowhere. A SHELL CALL'S FILE OUTSIDE EVERY REPOSITORY STAYS ITS COMMAND (the project
 * owner: "commands that belong to a repo, that are files that are being executed from a repo, should show in that repo"):
 * only a read or a write of the file itself is scratch work. */
export function touchOf(d: Doing): { at: At; kind: string } | null {
  // (nor a read of its own background job's output, `output`: that is the job's, and places nothing)
  if (d.target && !d.repo && !d.command && d.op && !d.output && isAbsolutePath(d.target)) {
    return { at: { floor: SCRATCH_FLOOR, object: scratchId(d.target), op: d.op, file: baseName(d.target) }, kind: fileKind(d.target) };
  }
  if (d.target && d.repo) {
    // `rel` is its path inside the repository. A document without it (recorded, or a hand fixture): the path after the
    // repository's first `/<name>/` (shortcut: a folder above the root with the repository's own name misplaces it)
    const i = d.target.indexOf(`/${d.repo}/`);
    if (d.rel === undefined && i < 0) return null;
    const rel = d.rel ?? d.target.slice(i + d.repo.length + 2);
    // A NOTES VAULT IS A REPO LIKE ANY OTHER (JJ: "it shouldn't be types, it should be file names ... we
    // shouldn't have any special handling for the notes repo"): a station per file, its art by file type.
    // `doing.note` stays in the agent state as a fact; no floor reads it.
    // RUNNING A FILE OPERATES ITS MACHINE (JJ: "the reading pose is for reading." · "Whenever
    // executing something, it has to be like operating that machine. Depending on the machine, right?"): a call with a
    // command and no read or write of its own ran the file, by the machine its kind is drawn as. (Neither one, a recorded
    // document's file call: a read, as before)
    const kind = fileKind(rel), op = d.op ?? (d.command ? "run" : "read");
    return { at: { floor: d.repo, object: rel, op, file: baseName(d.target), ...(op === "run" ? { family: RUNS_AS[kind] ?? "other" } : {}) }, kind };
  }
  if (!d.command) return null;
  // A PYTHON OR NODE TOOL STANDS ON ITS ECOSYSTEM'S FLOOR, the tool it started its station (kinds.ts ECO_FLOORS)
  if (d.eco) {
    const fam = familyOf(d.command, d.sub) ?? "script";
    // (a script's own subcommand is a station of its own, `notes.py search`, until the fold in `step` takes it back to the script)
    return { at: { floor: ECO_FLOORS[d.eco.eco].key, machine: d.eco.sub ? `${d.eco.tool} ${d.eco.sub}` : d.eco.tool, family: fam, op: "run" }, kind: fam };
  }
  const family = familyOf(d.command, d.sub);
  if (!family || (family === "bridge" && d.sub === "brief")) return null;
  return { at: { floor: `$ ${d.command}`, machine: d.sub ?? d.command, family, op: "run" }, kind: family };
}

/** The station a touch is at, made if it's new, its floor dated by the touch. */
function stationOf(counts: Counts, touch: { at: At; kind: string }, t: number): Thing {
  const of = (m: Map<string, Thing>, id: string) => {
    let th = m.get(id);
    if (!th) m.set(id, (th = { id, kind: touch.kind, top: "", t: 0, n: 0, lit: false, shares: {} }));
    return th;
  };
  if (touch.at.object) {
    let r = counts.repos.get(touch.at.floor);
    if (!r) counts.repos.set(touch.at.floor, (r = { t: 0, objects: new Map() }));
    r.t = Math.max(r.t, t);
    return of(r.objects, touch.at.object);
  }
  const cmd = touch.at.floor.slice(2);
  let subs = counts.cmds.get(cmd);
  if (!subs) counts.cmds.set(cmd, (subs = new Map()));
  return of(subs, touch.at.machine!);
}

/** One touch of a station, by a lane, at `t`. */
export function count(counts: Counts, lane: string, touch: { at: At; kind: string }, t: number): Thing {
  const th = stationOf(counts, touch, t);
  th.f = touched(th, t);
  th.t = Math.max(th.t, t); th.n++;
  th.shares[lane] = (th.shares[lane] ?? 0) + 1;
  return th;
}

/** A document's call where its counts come from the stream: the stream counts it (once it comes, if it hasn't yet); the
 * station is furnished now, untouched, so an agent the document stands at it has it on its floor. */
function furnish(counts: Counts, touch: { at: At; kind: string }, t: number): void {
  const th = stationOf(counts, touch, t);
  // (its score stays what it was, carried to the later time: `f` is always as of `t`)
  if (t > th.t) { if (th.n) th.f = scoreAt(th, t); th.t = t; }
}

/** Whether the last world drew the agent at this call's station, in its pose: a file's station and its read or write, or a
 * command's station, on its own floor or the shared one. */
function drawnAt(mem: WorldMemory, lane: string, at: At): boolean {
  const before = mem.places.get(lane);
  const p = before ? (JSON.parse(before.key) as Place) : null;
  if (!p || typeof p !== "object" || !("station" in p)) return false;
  if (at.object) {
    const reads = p.pose === "vread", writes = p.pose === "vwrite";
    return p.station === `${at.floor}|o|${at.object}` && (at.op === "read" ? reads : at.op === "run" ? !reads && !writes : writes);
  }
  return p.station === `${at.floor}|m|${at.machine}` || p.station === `${SHARED_FLOOR}|m|${at.floor.slice(2)}`;
}

/** A CHAIN VISITS EVERY COMMAND'S STATION (JJ: "I would need to see both or all of them ... the agent would
 * split the time in each station"): a call with a `chain` is one action per command, in order, each its minimum in the
 * queue (spec 003), the last holding while the call runs. The file the call runs is its first command's; a later stage stands
 * at the file it runs itself (each stage takes its own target), else at its command. The station
 * counter counts each stage the same way (counts.ts, M1). */
export function stagesOf(d: Doing): Doing[] {
  if (!d.chain || d.chain.length < 2) return [d];
  const last = d.chain.length - 1;
  // (each stage its own Python or Node tool, or none: never the first stage's, which the call's own `eco` is)
  return d.chain.map(({ command, sub, eco, target, repo, rel }, k) => ({ ...d, command, sub, eco, chain: undefined, open: !!d.open && k === last, stage: k,
    ...(k > 0 || target ? { target: target ?? null, repo: repo ?? null, rel } : {}) }));
}

/** One call, told apart from another made the same second (parallel calls share a time and often a tool), and a chain's
 * stages apart by their place in it (`git status; npm test; git status` once gave its two git stages one key,
 * so the second was never counted nor queued). */
const key = (d: Doing) => `${d.t}|${d.tool}|${d.target ?? d.command ?? ""}|${d.sub ?? ""}${d.stage ? `|${d.stage}` : ""}`;

function forget(mem: WorldMemory, now: number): void {
  for (const [id, t] of mem.counted) if (now - t > ACTIVE_S) mem.counted.delete(id);
  const { repos, cmds } = mem.counts;
  for (const [repo, r] of repos) {
    for (const [id, th] of r.objects) if (now - th.t > WINDOW_S) r.objects.delete(id);
    if (!r.objects.size) repos.delete(repo);
  }
  for (const [cmd, subs] of cmds) {
    for (const [id, th] of subs) if (now - th.t > WINDOW_S) subs.delete(id);
    if (!subs.size) cmds.delete(cmd);
  }
}

/** Every map of the memory that holds one entry a lane (`forgetLanes`). A new one belongs here: tests/forget-lanes.test.ts
 * walks every Map the memory has, and fails on one a gone lane is left in. */
const laneMaps = (mem: WorldMemory): Map<string, unknown>[] => [mem.places, mem.arrive, mem.seen, mem.last, mem.thinking, mem.bridge, mem.own,
  mem.shownFrom, mem.walked, mem.walkedTo, mem.back, mem.fromHome, mem.quick, mem.stays, mem.model.last, mem.model.runs, mem.model.coffee, mem.faces];

/** A LANE GONE FROM THE DOCUMENTS IS FORGOTTEN, EVERYWHERE AT ONCE: each of these maps took an entry a lane and gave none
 * back, so a server kept every lane it had ever seen until its next restart, the same growth without bound the gatherer's
 * memory work is about. `present`: the lanes of this document and of the roster (a roster lane always has its bed).
 * NOT AT THE FIRST DOCUMENT WITHOUT IT: a lane missing from one document and back in the next would be seen for the first
 * time again, its arrival dated anew, its stay's clock from zero and its last real place lost, so it would jump. It is kept
 * for RETAIN_S, as long as a station stays drawn after its last touch, counted from the first document it was missing
 * from (`mem.gone`); back sooner, nothing of it has changed; back later, it is first seen again, which is right for it (a
 * stay never counts from before the world saw it, `staysAtWork`). */
export function forgetLanes(mem: WorldMemory, present: ReadonlySet<string>, now: number): void {
  const held = new Set<string>();
  for (const m of laneMaps(mem)) for (const lane of m.keys()) held.add(lane);
  for (const lane of [...mem.gone.keys()]) if (present.has(lane) || !held.has(lane)) mem.gone.delete(lane);
  for (const lane of held) {
    if (present.has(lane)) continue;
    const since = mem.gone.get(lane);
    if (since === undefined) mem.gone.set(lane, now);
    else if (now - since > RETAIN_S) {
      for (const m of laneMaps(mem)) m.delete(lane);
      mem.gone.delete(lane);
    }
  }
}

/** A document's call: counted, with no stream; with one, the stream counts it and the document only furnishes it. */
const touchFrom = (mem: WorldMemory, lane: string, touch: { at: At; kind: string }, t: number) =>
  mem.counts.seq === null ? count(mem.counts, lane, touch, t) : furnish(mem.counts, touch, t);

/** Its context fill as a fraction, clamped to 0..1; null when the document has none (a fixture or a record before spec 004). */
export const contextFill = (c: AgentState["agents"][number]["context"]): number | null =>
  c && c.window > 0 ? Math.min(1, Math.max(0, c.used / c.window)) : null;

/** One more agent-state document: the world as of its time. `mem` carries everything earlier documents left.
 * THE ROSTER'S AGENTS ARE ALL HERE (JJ: "Where are the rest of the agents, the agents that are asleep?"):
 * `roster` names every agent of the fleet (TNI's private `roster.json`, as the page passed it before spec 002), so one the
 * documents don't name sleeps in its own bed, and a session that isn't on it has a place only while it's up. */
export function step(mem: WorldMemory, doc: AgentState, roster: readonly string[] = [], cast: Cast = NO_CAST): World {
  const now = doc.t;
  // EVERY CALL IT MADE SINCE THE LAST DOCUMENT, not only the newest (`recent`, stage 4): calls made together furnish their
  // floors, and the newest that has a place is where it last really was. (A document without `recent`, as the fixtures
  // predate it, gives its `doing` alone.) Oldest first, so the newest of equal times wins
  const offered: Call[] = [];
  // ITS OWN CALL STILL RUNNING, AND ITS BACKGROUND JOB (JJ: "it only shows at that station for a few
  // seconds while the command keeps running... then spends the rest of the time thinking... Duration is important"): the
  // newest of its own calls whose result hasn't come, and its newest running job, each with the place it gives
  const openAt = new Map<string, At>(), jobAt = new Map<string, At>(), busy = new Set<string>();
  // (a running job's call the document lists open: where it stood, until its agent is idle past the grace)
  const heldAt = new Map<string, At>();
  // (each one's start: the agent's `run` while it stands there)
  const openT = new Map<string, number>(), jobT = new Map<string, number>(), heldT = new Map<string, number>();
  // (every running job of an up agent, not only its newest: each shows its clock at its own station, `Station.clock`)
  const jobsRunning: { lane: string; at: At; t: number }[] = [];
  // (each live sub-agent's copy: whose, its id and tool, and its place this document and where it last really was)
  const copies: { lane: string; of: string; id: string; tool: string | null; at: At | null; was: At | null }[] = [];
  for (const a of doc.agents) {
    const calls = [...(a.recent ?? [])].reverse();
    if (a.doing && !calls.some((c) => key(c) === key(a.doing!))) calls.push(a.doing);
    for (const j of [...a.jobs].sort((x, y) => x.t - y.t)) {
      const d: Doing = { tool: j.tool, target: j.target ?? null, repo: j.repo ?? null, note: null, ...(j.rel ? { rel: j.rel } : {}), command: j.command, sub: j.sub, op: null, t: j.t };
      const touch = touchOf(d);
      if (!touch || touch.at.family === "bridge") continue;
      const id = `${a.lane}|job|${key(d)}`;
      if (!mem.counted.has(id)) { mem.counted.set(id, d.t); touchFrom(mem, a.lane, touch, d.t); }
      jobAt.set(a.lane, touch.at); jobT.set(a.lane, d.t);
      if (a.up) jobsRunning.push({ lane: a.lane, at: touch.at, t: d.t });
    }
    // A BACKGROUND JOB'S CALL IS NOT FOREGROUND (JJ: "foreground commands should always take priority over
    // background ones"; AC11 chunk 2): the contract keeps a running job's call open in `recent` until the
    // job ends (builder `isOpen`, JJ "Duration is important"), so a lane's `New-Item; Set-Content; npx wrangler dev`
    // launch held its last stage, npx, as an open call: it held its queue 13 s while a check script ran in the
    // foreground, and took it back the moment each of its calls closed. The file side closes it at its receipt. Its
    // stages play once like any call; its running is the job's (`jobAt`), shown only while nothing of its own is
    const jobTs = new Set(a.jobs.map((j) => j.t));
    for (const d of calls.flatMap(stagesOf)) {
      const open = !!d.open && !jobTs.has(d.t);
      if (d.command === BRIDGE && d.t >= (mem.bridge.get(a.lane) ?? -Infinity)) mem.bridge.set(a.lane, d.t);
      // (an open launch of a sub-agent is no call of its own at work: it waits on its sub-agent, whose copy shows the work,
      // ruling 1 and the settled foreground case)
      if (a.up && open && d.command !== BRIDGE && d.tool !== "Agent" && d.tool !== "Task") busy.add(a.lane);
      const touch = touchOf(d);
      if (!touch) continue;
      const id = `${a.lane}|${key(d)}`;
      if (!mem.counted.has(id)) { mem.counted.set(id, d.t); touchFrom(mem, a.lane, touch, d.t); }
      // EVERY LANE TALKS BY RADIO wherever it is: a watch or say furnishes its floor but never takes its agent
      // to those stations, since its clip plays when Command Bridge says, and a say station's speak pose outlived the clip
      const voiceCall = touch.at.family === "bridge" && (d.sub === "watch" || d.sub === "say");
      if (!voiceCall && d.t >= (mem.last.get(a.lane)?.t ?? -Infinity)) mem.last.set(a.lane, { at: touch.at, t: d.t });
      // (its newest own work, apart: a Command Bridge call after it mustn't cut a lead's shown call short)
      if (touch.at.family !== "bridge" && d.t >= (mem.own.get(a.lane)?.t ?? -Infinity)) mem.own.set(a.lane, { at: touch.at, t: d.t });
      // its own calls are actions in its queue; Command Bridge's (`status`, like its watch and say) are its loop, not work
      if (a.up && touch.at.family !== "bridge") offered.push({ kind: "call", lane: a.lane, id, t0: d.t, place: `${touch.at.floor}|${touch.at.object ?? touch.at.machine}|${touch.at.op}`, at: touch.at, drawn: drawnAt(mem, a.lane, touch.at), open });
      if (a.up && open && touch.at.family !== "bridge") { openAt.set(a.lane, touch.at); openT.set(a.lane, d.t); }
      if (a.up && d.open && !open && touch.at.family !== "bridge") { heldAt.set(a.lane, touch.at); heldT.set(a.lane, d.t); }
    }
    // EACH LIVE SUB-AGENT IS A COPY OF ITS PARENT AT ITS OWN CALL'S STATION (the owner's ruling): its calls go through the one
    // mapping every call does. A COPY CHANGES WHERE WORK IS DRAWN, NEVER WHAT IS COUNTED (the ruling): its station is
    // only furnished, as a document furnishes a station it stands an agent at, and its count and shares stay what the
    // station counter says (counts.ts: a sub-agent's background job, for its lane; its foreground call, never), so no
    // overlay number moves. Its place: its newest call with a place this document, else where it last really was, else
    // (before its first call with a place) its parent's newest own station. No
    // queue, meeting or radio: a copy only works. Command Bridge's calls are a lead's loop, never a copy's place
    for (const s of a.subs ?? []) {
      const lane = `${a.lane}/${s.id}`, subCalls = [...s.recent].reverse();
      if (s.doing && !subCalls.some((c) => key(c) === key(s.doing!))) subCalls.push(s.doing);
      let here: { at: At; t: number } | null = null;
      for (const d of subCalls.flatMap(stagesOf)) {
        const touch = touchOf(d);
        if (!touch || touch.at.family === "bridge") continue;
        furnish(mem.counts, touch, d.t);
        if (!here || d.t >= here.t) here = { at: touch.at, t: d.t };
      }
      if (here && here.t >= (mem.last.get(lane)?.t ?? -Infinity)) mem.last.set(lane, here);
      // SUB-AGENTS LIVE AS LONG AS THEIR LOGS (the owner's rule 7): its log begins with its own prompt, seconds before its
      // first call, so until it has a place of its own it stands at its parent's newest own station, where the work was
      // handed over from. Only its place this document: where it last really was stays its own calls'
      const was = mem.last.get(lane)?.at ?? null;
      copies.push({ lane, of: a.lane, id: s.id, tool: s.doing?.tool ?? null, at: here?.at ?? (was ? null : mem.own.get(a.lane)?.at ?? null), was });
    }
  }
  forget(mem, now);
  forgetLanes(mem, new Set([...doc.agents.map((a) => a.lane), ...roster, ...copies.map((c) => c.lane)]), now);
  // (after the forgetting, so a face a forgotten agent held is free for this document's agents: ./faces.ts. A copy takes no
  // face of its own: it is drawn as its parent, face and all, below)
  assignFaces(mem.faces, doc.agents.map((a) => a.lane), [...doc.agents.map((a) => a.lane), ...roster], cast);

  // ONE ACTION AT A TIME (spec 003; JJ: "The animations should queue up"): the briefs (a pair once, its first
  // briefer walking; a sleeper isn't woken for one), the radios and each agent's own calls go through its queue, and the
  // engine is given only what is current. Who speaks is each lane's own `voice` (Command Bridge's lane states); the live
  // lane is known here only while the user speaks to it.
  // ITS CALLS PLAY IN FULL, IN ORDER (JJ: "when you were updating the board I didn't see you editing it.
  // I just saw you holding the radio. So I guess background actions have less priority over actual actions"): a lead's Write
  // that closed in 0.13 s, its watch opening 0.8 s later, was drawn in no document a second apart, or in one, and one after a
  // brief, in none. Each call plays its minimum (`tick`) at its own place and pose, after the
  // meeting or call before it, which then yields; its watch, or where it last really was, is what's left when none plays
  const up = new Set(doc.agents.filter((a) => a.up).map((a) => a.lane));
  const meetings: Source[] = [];
  for (const a of [...doc.agents].sort((x, y) => (x.briefing?.t ?? 0) - (y.briefing?.t ?? 0))) {
    const b = a.briefing;
    if (b?.dir !== "to" || !up.has(a.lane) || !up.has(b.with)) continue;
    // (the pair's one meeting, its first briefer walking; `by` is whoever of the two sent the newest line)
    const said = b.said ?? b.t, m = meetings.find((x) => x.kind === "meeting" && [x.from, x.to].includes(a.lane) && [x.from, x.to].includes(b.with));
    if (!m) meetings.push({ kind: "meeting", from: a.lane, to: b.with, t0: b.t, by: a.lane, said });
    else if (m.kind === "meeting" && said > (m.said ?? m.t0)) { m.by = a.lane; m.said = said; }
  }
  const live = doc.agents.find((a) => a.voice === "listening")?.lane ?? null;
  const heard: Voice = { live, heSpeaks: live !== null, speakers: doc.agents.filter((a) => a.voice === "speaking").map((a) => a.lane), leads: [] };
  mem.meetings = meetings;
  mem.leads = doc.agents.filter((a) => a.leads).map((a) => a.lane);
  // (the lanes whose document lists every call still open: one it no longer lists is over)
  const listed = new Set(doc.agents.filter((a) => a.recent !== undefined).map((a) => a.lane));
  const { actions: cur, calls: playing } = tick(mem.queue, now, [...meetings, ...radios(heard)], offered, (l) => mem.arrive.get(l) ?? -Infinity, listed);

  // WHAT IT'S DOING, OR WHERE IT LAST REALLY WAS: its newest place while that call is under 60 s old or still open, and
  // never while idle
  // A LEAD IN ITS WATCH LOOP STAYS WHERE IT IS (JJ: "I see you go to the cafeteria and then go back to the
  // commands floor just to hold your radio"; "it doesn't make sense that the agents have to go to the watch
  // station just to listen to me. I think that causes unnecessary running" · "pull it to their ear to to listen,
  // wherever they are"): a lead whose newest call is Command Bridge's (a watch, a say or a brief, newer than anything it
  // last worked at) is listening, not on a break. It keeps its place holding its radio, idle or not (`listening`, the
  // model's), with no walk to a station or to the cafe; a say is its radio, a brief its meeting. Its activity stays its log's.
  // A CALL PLAYING (its queue's current action) is where it is, in that call's pose, whatever came after it. Then its own
  // call still running, from its start to its result; then its background job while nothing of its own is in the
  // foreground (foreground work outranks it); a lead's watch is what's left
  // A CALL OF ITS OWN STILL OPEN ENDS THE WATCH LOOP, PLACED OR NOT (JJ: "I see you all this time
  // just holding the radio as if you're listening to me, but in reality I see you executing other things" ·
  // "foreground commands should always take priority over background ones"): a lead's 121 s for loop of greps had
  // no command a reader names, so no place, and its say before it left it in its watch loop, radio held, the whole time.
  // One with no place has it at its last real place, operating (a work pose, never the radio)
  // THE PARENT SHOWS ONLY ITS OWN SESSION (ruling 1): its place and rest go by what its main session alone is doing (`own`),
  // its sub-agents' work drawn as their copies; idle on its own it takes the idle grace, then the cafe, as any agent
  const raw = doc.agents.map((a) => {
    const own = ownOf(a);
    const lt = a.up ? mem.last.get(a.lane) : undefined;
    const bt = mem.bridge.get(a.lane);
    const call = (playing.get(a.lane)?.at as At | undefined) ?? (a.up ? openAt.get(a.lane) : undefined) ?? null;
    const mineOpen = a.up && busy.has(a.lane);
    // (a lead's own call keeps the screen SHOW_MIN_S from its start, radio away, though its record went idle and its watch
    // was re-armed after it: JJ)
    // (its own work only: a Command Bridge call (status, turns, canvas) is its loop, never shown as work;
    // and a call stamped ahead of the document's time can't hold it past its 6 s)
    const ow = a.up && a.leads ? mem.own.get(a.lane) : undefined;
    if (ow && mem.shownFrom.get(a.lane)?.t !== ow.t) mem.shownFrom.set(a.lane, { t: ow.t, from: Math.min(ow.t, now) });
    const shown = !!ow && now - mem.shownFrom.get(a.lane)!.from < SHOW_MIN_S;
    const looping = a.up && a.leads && bt !== undefined && bt >= (lt?.t ?? -Infinity) && !mineOpen && !shown;
    const current = !!lt && own.activity !== "idle" && (now - lt.t <= AT_MAX_S || a.doing?.t === lt.t);
    // (its job holds only while it has nothing else to show and isn't idle past the grace: then the cafe)
    const idleLong = own.activity === "idle" && now - own.since > IDLE_GRACE_S;
    // WAITING ON A BACKGROUND RUN IS NOT ACTING (the ruling: a turn that ended in its reply is idle at once, then the
    // 30 s grace to the cafe, whatever background shells run): a running job holds its agent at its station
    // once nothing of its own is current, but only until it is idle past the grace, the same for a job the document lists
    // as an open call (held) and one it lists only as a job. Before, the held one kept an idle agent at its station
    // for the job's whole run: an agent whose turn was over stood working at a python station for minutes
    const busyNow = (current || shown) && !looping;
    const held = !call && !busyNow && a.up && !idleLong ? heldAt.get(a.lane) ?? null : null;
    const job = held ?? (!call && !busyNow && a.up && !idleLong ? jobAt.get(a.lane) ?? null : null);
    const listening = !call && !job && looping;
    // (a shown call is its own work, so it stands there before a Command Bridge call that came after it)
    let at: At | null = call ?? job ?? (listening ? null : shown ? ow!.at : current ? lt!.at : null);
    const unplaced = mineOpen && !at && !!lt;
    if (unplaced) at = lt!.at.op === "run" ? lt!.at : { ...lt!.at, op: "run", family: lt!.at.family ?? "other" };
    // ITS RUN: the start of the call of its own that places it, while it runs; a call playing out its minimum after its
    // result has none, nor a place it was only shown at or last really was (the agent's `run`, kept once it stands there)
    const playT = playing.get(a.lane)?.t0, openNow = openT.get(a.lane);
    const run = call && openNow !== undefined && (playT === undefined || playT === openNow) ? { since: openNow, job: false }
      : !call && held ? { since: heldT.get(a.lane)!, job: true }
      : !call && job ? { since: jobT.get(a.lane)!, job: true } : null;
    return { a, own, at, was: at ?? lt?.at ?? null, listening, inHand: a.leads && (!!call || !!held || unplaced), run };
  });

  // THE FLOORS, as the reader builds them (reader.ts `state`): a repo's files lit in the last 15 minutes or stood at, a floor
  // per command with two or more subcommands showing (the busiest few, and any in use), and the rest one station each on `$ commands`
  const places = (w: (typeof raw)[number]) => (!w.a.up ? [] : [w.at, ...(w.own.activity !== "idle" || w.listening ? [w.was] : [])].filter((p): p is At => !!p));
  // (a copy stands at its call's station, or where it last really was: that station is in use, as an agent's is)
  const copyPlaces = () => copies.flatMap((c) => { const p = c.at ?? c.was; return p ? [p] : []; });
  // (a background job's station is in use while the job runs, wherever its agent is: its clock shows there)
  const running = new Set([...raw.flatMap(places), ...copyPlaces(), ...jobsRunning.map((j) => j.at)].flatMap((p) => (p.machine ? [`${p.floor}|${p.machine}`] : [])));
  const cmds = new Map<string, { n: number; t: number; subs: Map<string, Thing> }>();
  for (const [cmd, subs] of mem.counts.cmds) for (const th of subs.values()) {
    if (th.t < now - ACTIVE_S * 8 && !running.has(`$ ${cmd}|${th.id}`)) continue;
    let c = cmds.get(cmd);
    if (!c) cmds.set(cmd, (c = { n: 0, t: 0, subs: new Map() }));
    c.n += th.n; c.t = Math.max(c.t, th.t); c.subs.set(th.id, th);
  }
  // A SCRIPT'S SUBCOMMANDS FOLD AS A COMMAND'S DO (shell.ts `scriptSub`; JJ: "if we notice that so far the usage of Python
  // subcommands is just one subcommand. Of course it's on a shared floor."): on the Python and Node floors, a script with two
  // or more of its own subcommands showing has a station for each (`notes.py search`, `notes.py status`); with fewer, they are its
  // one station, named for it, and whoever stands at one of them stands there
  const scriptOf = (id: string) => { const i = id.indexOf(" "); return i > 0 && /\.(py|js|mjs|cjs|ts)$/.test(id.slice(0, i)) ? id.slice(0, i) : null; };
  const folded = new Map<string, string>();
  for (const eco of Object.keys(ECO_FLOORS)) {
    const c = cmds.get(eco);
    if (!c) continue;
    const lit = (th: Thing) => th.t >= now - RETAIN_S || running.has(`$ ${eco}|${th.id}`);
    const shown = new Map<string, number>();
    for (const th of c.subs.values()) { const s = scriptOf(th.id); if (s && lit(th)) shown.set(s, (shown.get(s) ?? 0) + 1); }
    for (const th of [...c.subs.values()]) {
      const s = scriptOf(th.id);
      if (!s || (shown.get(s) ?? 0) > SHARED_MAX_SUBS) continue;
      const into = c.subs.get(s), shares = { ...(into?.shares ?? {}) };
      for (const [who, n] of Object.entries(th.shares)) shares[who] = (shares[who] ?? 0) + n;
      c.subs.delete(th.id);
      c.subs.set(s, { ...(into ?? th), id: s, n: (into?.n ?? 0) + th.n, t: Math.max(into?.t ?? -Infinity, th.t), shares });
      folded.set(`$ ${eco}|${th.id}`, s);
    }
  }
  const unfold = (p: At | null) => { const s = p?.machine ? folded.get(`${p.floor}|${p.machine}`) : undefined; return s ? { ...p!, machine: s } : p; };
  for (const w of [...raw, ...copies]) { w.at = unfold(w.at); w.was = unfold(w.was); }
  for (const j of jobsRunning) j.at = unfold(j.at)!;
  for (const [key, s] of folded) if (running.delete(key)) running.add(`${key.slice(0, key.indexOf("|"))}|${s}`);
  // (a command's floor is earned by the subcommands it would show, kinds.ts SHARED_MAX_SUBS: never one seen hours ago; an
  // ecosystem's floor too, its tools its subcommands, kinds.ts ECO_FLOORS)
  const showing = (cmd: string) => [...(cmds.get(cmd)?.subs.values() ?? [])]
    .filter((th) => th.id !== cmd && (th.t >= now - RETAIN_S || running.has(`$ ${cmd}|${th.id}`))).length;
  const ownFloor = (cmd: string) => showing(cmd) > SHARED_MAX_SUBS;
  const toShared = (p: At | null) => {
    const cmd = p?.machine ? p.floor.slice(2) : null;
    return cmd && !ownFloor(cmd) ? { ...p!, floor: SHARED_FLOOR, machine: cmd } : p;
  };
  for (const w of [...raw, ...copies]) { w.at = toShared(w.at); w.was = toShared(w.was); }
  const jobs = jobsRunning.map((j) => ({ ...j, at: toShared(j.at)! }));
  const at = [...raw.flatMap(places), ...copyPlaces(), ...jobs.map((j) => j.at)];
  const inUse = new Set(at.map((p) => `${p.floor}|${p.object ?? p.machine}`));
  const inUseCmds = new Set(at.flatMap((p) => (p.machine ? [p.floor.slice(2)] : [])));
  const topCmds = [...cmds].filter(([cmd]) => ownFloor(cmd)).sort((a, b) => b[1].n - a[1].n).filter(([cmd], i) => i < CMD_BOXES || inUseCmds.has(cmd));
  const since = now - RETAIN_S;
  const stood = (f: string) => (th: Thing) => inUse.has(`${f}|${th.id}`);
  const alive = (f: string) => (th: Thing) => th.t >= since || stood(f)(th);
  // most wanted first, on every floor (kinds.ts `byScore`): the band nearest the ladder is theirs (`spotsOf`)
  const wanted = byScore(now);
  // A FLOOR'S ROOM (kinds.ts MIN_STATIONS): the agents and sub-agent copies on it now, its most since it last had none, and
  // the stations that buys. A floor no one is on is forgotten, so its next crowd starts from its own count
  const onFloor = new Map<string, Set<string>>();
  for (const w of raw) for (const p of places(w)) onFloor.set(p.floor, (onFloor.get(p.floor) ?? new Set()).add(w.a.lane));
  copies.forEach((c, i) => { const p = c.at ?? c.was; if (p) onFloor.set(p.floor, (onFloor.get(p.floor) ?? new Set()).add(`copy ${i}`)); });
  for (const f of mem.crowds.keys()) if (!onFloor.has(f)) mem.crowds.delete(f);
  for (const [f, on] of onFloor) mem.crowds.set(f, Math.max(mem.crowds.get(f) ?? 0, on.size));
  const capOf = (f: string) => Math.max(MIN_STATIONS, STATIONS_PER_AGENT * (mem.crowds.get(f) ?? 0));
  const choose = (f: string, things: Thing[], by: (a: Thing, b: Thing) => number) => {
    const here = things.filter(stood(f)), rest = things.filter((th) => th.t >= since && !stood(f)(th)).sort(by);
    return [...here, ...rest.slice(0, Math.max(0, capOf(f) - here.length))].sort(by).map((th) => ({ ...th, lit: true }));
  };
  const floors: Floor[] = [...mem.counts.repos].filter(([repo]) => repo !== SCRATCH_FLOOR).sort((a, b) => b[1].t - a[1].t)
    .map(([repo, r]) => ({ repo, t: r.t, objects: choose(repo, [...r.objects.values()], wanted), machines: [], cap: capOf(repo) })).filter((f) => f.objects.length);
  for (const [cmd, c] of topCmds) {
    const repo = `$ ${cmd}`, all = [...c.subs.values()], real = all.filter((th) => th.id !== cmd && alive(repo)(th));
    const machines = choose(repo, real.length ? real : all, wanted);
    if (machines.length) floors.push({ repo, command: true, t: c.t, objects: [], machines, cap: capOf(repo) });
  }
  const small = [...cmds].filter(([cmd]) => !ownFloor(cmd)).map(([cmd, c]): Thing => {
    const subs = [...c.subs.values()], shares: Thing["shares"] = {};
    for (const th of subs) for (const [who, n] of Object.entries(th.shares)) shares[who] = (shares[who] ?? 0) + n;
    return { id: cmd, kind: subs[0].kind, top: "", t: c.t, n: c.n, lit: false, shares, f: subs.reduce((s, th) => s + scoreAt(th, c.t), 0) };
  });
  const shared = choose(SHARED_FLOOR, small, wanted);
  if (shared.length) floors.push({ repo: SHARED_FLOOR, command: true, t: Math.max(...shared.map((th) => th.t)), objects: [], machines: shared, cap: capOf(SHARED_FLOOR) });
  // THE SCRATCH FLOOR, LAST, SO IT KNOWS THE COLONY'S WIDTH (kinds.ts `scratchThings`): a loose box for each scratch file stood
  // at, the rest of the week's on its pile along the places left, and never more things than the widest other floor has
  // stations. An agent whose file is on the pile stands at the pile's first place. Its things don't linger as a floor's do:
  // a box nobody is at is on the pile at once, or the lingering boxes would widen the floor past its limit
  const scratchAll = mem.counts.repos.get(SCRATCH_FLOOR);
  let pileFiles = 0, pileBoxes = new Map<string, number>();
  if (scratchAll) {
    const widest = Math.max(0, ...floors.map((f) => f.objects.length + f.machines.length));
    // ONE MOVE AT A TIME HOLDS HERE TOO: the box the last world drew an agent at, or on its way to, stays a box for this one,
    // and before any new one when the floor is full (a box gone under a walk still under way made the next place due before
    // that walk was, tests/walks.test.ts); once its agent is drawn elsewhere it is on the pile
    const drawn = new Set([...mem.places.values()].flatMap((p) => { const q = JSON.parse(p.key) as Place; return q && typeof q === "object" && "station" in q ? [q.station] : []; }));
    const drawnAtBox = (th: Thing) => drawn.has(`${SCRATCH_FLOOR}|o|${th.id}`);
    const s = scratchThings([...scratchAll.objects.values()], (th) => stood(SCRATCH_FLOOR)(th) || drawnAtBox(th), widest, since, (a, b) => +drawnAtBox(b) - +drawnAtBox(a) || wanted(a, b));
    pileFiles = s.files; pileBoxes = s.stacks;
    if (s.things.length) floors.push({ repo: SCRATCH_FLOOR, t: scratchAll.t, objects: s.things, machines: [] });
    const toPile = (p: At | null) => (p?.floor === SCRATCH_FLOOR && p.object && s.piled.has(p.object) ? { ...p, object: SCRATCH_PILE } : p);
    for (const w of [...raw, ...copies]) { w.at = toPile(w.at); w.was = toPile(w.was); }
    const kept = new Set(s.things.map((th) => th.id)), lingers = mem.model.floors.get(SCRATCH_FLOOR);
    if (lingers) for (const id of [...lingers.objects.keys()]) if (!kept.has(id)) lingers.objects.delete(id);
  }
  // (each run by the station it was made at, so an agent held elsewhere, on its way there or under its radio, has none)
  const runs = new Map(raw.flatMap((w) => (w.run && w.at ? [[w.a.lane, { key: keyOf({ at: w.at }), run: w.run }] as const] : [])));

  // THE AGENTS, by the page's rules, given the documents' facts in the reader's terms
  const workers: Worker[] = [...raw.map(({ a, own, at, was, listening, inHand }): Worker => ({
    id: a.lane, name: a.lane, status: own.activity === "waiting" ? "blocked" : own.activity === "idle" ? "idle" : "working",
    tokens: 0, last: own.since, home: null, at, was, up: a.up, ...(listening ? { listening } : {}), ...(inHand ? { inHand } : {}),
    // (never while a call of its own runs: it is doing that, not thinking, long commands, JJ; nor while its own session is
    // idle, its sub-agents' work being their copies')
    thinking: a.up && own.activity !== "idle" && !a.jobs.length && !busy.has(a.lane)
      && now - Math.max(a.doing?.t ?? -Infinity, mem.last.get(a.lane)?.t ?? -Infinity) > thinkAfter(mem.last.get(a.lane)?.at),
  })),
  ...copies.map((c): Worker => ({ id: c.lane, name: c.lane, status: "working", tokens: 0, last: now, home: null, at: c.at, was: c.was, up: true, thinking: false, copy: c.of }))];
  // A COMMAND IS ON ONE FLOOR AT A TIME (JJ: "If we promote something to its own floor, we should remove the
  // station from the generic command floor, right?"): promoted, its station on `$ commands` doesn't linger the 120 s a floor's
  // things do, nor its own floor once it's back to one station. A lingering copy left two of it, and a meeting begun at the
  // old one held its lead there, between clips at the new floor (seen live)
  const lingering = mem.model.floors.get(SHARED_FLOOR);
  for (const cmd of cmds.keys()) {
    if (!ownFloor(cmd)) { mem.model.floors.delete(`$ ${cmd}`); continue; }
    if (!lingering) continue;
    lingering.machines.delete(cmd);
    lingering.floor = { ...lingering.floor, machines: lingering.floor.machines.filter((m) => m.id !== cmd) };
  }
  if (lingering && !lingering.machines.size && !lingering.floor.machines.length) mem.model.floors.delete(SHARED_FLOOR);
  const meets = [...new Set(cur.values())].flatMap((s) => (s.kind === "meeting" ? [{ from: s.from, to: s.to, t0: s.t0, speaker: s.speaker }] : []));
  const model = toModel({ now, floors, workers, meets, voice: voiceOf(cur, mem.leads) }, undefined, now, Object.fromEntries(roster.map((l) => [l, colorOf(l)])), mem.model);
  mem.thinking = new Map(workers.map((w) => [w.id, w.thinking]));

  // (where a place is, its pose aside: a host that only changes its pose at the same station has not moved)
  const whereOf = (p: Place) => (typeof p === "object" && "station" in p ? `${p.floor}|${p.station}` : JSON.stringify(p));
  const place = (p: ModelAt): Place => (p.room === "floor" ? { floor: p.floor, station: p.thing, pose: p.pose } : p.room === "cafe" ? "cafe" : { bed: p.bed });
  const firstSince = new Map(doc.agents.map((a) => [a.lane, a.since]));
  const fill = new Map(doc.agents.map((a) => [a.lane, contextFill(a.context)]));
  const atWork = new Set(doc.agents.filter((a) => AT_WORK.has(a.activity)).map((a) => a.lane));
  // TALKING IS ITS OWN ACTION, NEVER DRAWN ON THE MOVE (JJ: "I saw you climbing the ladder and talking at the
  // same time. That shouldn't happen, right? All the animations should queue up one after the other"): the lead's say moved
  // it to Command Bridge's watch, three floors up, and its clip began as it climbed. So while it talks or listens its place
  // holds, and it moves once the radio is done. One move at a time: a new place waits until it has arrived where it was going.
  // A radio that comes up while it is on the way hurries the rest of the way (`HURRY_S`) and waits in its queue till then
  // THE FLOORS IN THE BUILDING'S ORDER (`floorOrder`, the page's too): each keeps its place, a new one goes below. With every
  // repo's floor put above the command floors, the world counted one floor for a climb the page laid out as three, the briefer's
  // walk back from `$ commands` to its watch (3,245 units for 2.25 s, hurried to 0.75 s: 0.74 s late)
  mem.order = floorOrder(mem.order, model.floors.map((f) => f.key));
  const building = mem.order.flatMap((k) => model.floors.filter((f) => f.key === k));
  const spot = spotsOf(building, mem.slots, new Set(model.workers.flatMap((w) => (w.at.room === "floor" ? [w.at.thing] : []))));
  const stationKeys = new Set(model.floors.flatMap((f) => f.things.map((s) => s.key)));
  // (each meeting's host before its walker: the walker's walk is timed from the host's arrival, below)
  const made = new Map<string, WorldAgent>();
  mem.fromHome.clear();
  const copyOf = new Map(copies.map((c) => [c.lane, c]));
  for (const w of [...model.workers].sort((a, b) => +(a.meet?.side === 0) - +(b.meet?.side === 0))) made.set(w.lane, agentOf(w));
  // (a copy wears its parent's face, as it is drawn as its parent)
  const faced = (a: WorldAgent): WorldAgent => { const face = mem.faces.get(a.copy?.of ?? a.lane); return face === undefined ? a : { ...a, face }; };
  // (a copy is only ever at a station: one with no place yet, its first call with one still to come, or whose station has
  // gone from the floors, is not drawn, never the cafe nor a bed)
  const agents = model.workers.map((w) => faced(made.get(w.lane)!)).filter((a) => !a.copy || (typeof a.at === "object" && "station" in a.at));
  function agentOf(w: (typeof model.workers)[number]): WorldAgent {
    let p = place(w.at), key = JSON.stringify(p), radio = w.radio, thinking = w.thinking;
    const before = mem.places.get(w.lane), was = before ? (JSON.parse(before.key) as Place) : null;
    const stands = (q: Place | null): q is Place => !!q && (typeof q !== "object" || !("station" in q) || stationKeys.has(q.station));
    let arrive = mem.arrive.get(w.lane) ?? -Infinity;
    if (was && before!.key !== key) {
      if ((onAir(radio) || now < arrive) && stands(was)) { p = was; key = before!.key; }
      else {
        const from = mem.walked.get(w.lane);
        const share = toWork(p) ? mem.workShare : 1;
        arrive = now + share * moveS(from ?? was, p, spot);
        if (share < 1) mem.quick.set(w.lane, arrive);
        else mem.quick.delete(w.lane);
        // (a walker whose meeting this document ends: its way from home too, for a fold that already sent it home)
        if (from && !w.meet) mem.fromHome.set(w.lane, share * moveS(was, p, spot));
      }
    }
    // A MEETING'S WALK IS A MOVE TOO (a lead went from the cafe to the watch in one frame after a meeting): its
    // first briefer walks to the other (side 0 to side 1, the page's spot beside it), and back once it's over, each timed
    // here like any move. Its place in the world stays its own while it's there, so where it walked to is kept apart
    // THE WALKER SETS OFF ONCE ITS HOST IS THERE (the page chooses the spot beside the host only when the host has arrived,
    // PROJECT_UNDERSTANDING): a brief became current as the briefed one moved to its next station, 3.4 s away;
    // timed from the document, the walker's arrival was 0.7 s before the page could even set off, so it walked at its own run
    // and got there 3.9 s late, its time together with it (measured on the page)
    const host = w.meet?.side === 0 ? model.workers.find((x) => x.lane === w.meet!.with) : undefined;
    let beside: string | undefined;
    if (host) {
      const to = place(host.at), was = mem.walked.get(w.lane);
      if (!was) { arrive = Math.max(arrive, now, mem.arrive.get(host.lane) ?? -Infinity) + moveS(p, to, spot); mem.walked.set(w.lane, to); }
      // (A HOST THAT MOVED WHILE ITS WALKER STOOD BESIDE IT, the user speaking to the walker, is walked to again when the
      // meeting resumes: from where it stood to the host's new place, timed and after the host's own arrival. Kept as the
      // first walk's, the walker's arrival was already past, and the page walked it there untimed. While the meeting is
      // on, the host is held still (`toModel`, meetings held still), so only a host that moved while the meeting was cut is
      // ever somewhere new here)
      else if (whereOf(was) !== whereOf(to)) {
        arrive = Math.max(arrive, now, mem.arrive.get(host.lane) ?? -Infinity) + moveS(was, to, spot);
        mem.walked.set(w.lane, to);
      }
      mem.walkedTo.set(w.lane, host.lane);
      mem.back.set(w.lane, moveS(mem.walked.get(w.lane)!, p, spot));
    } else if (mem.walked.has(w.lane)) {
      // THE USER'S WORDS TO A WALKER DON'T SEND IT HOME (JJ: "pull it to their ear to listen, wherever they
      // are"; "I have caught you running as soon as I start speaking ... there's no need to run
      // somewhere"): the user's listen cut a lead's meeting with the worker it had walked to, and the walk home came first. It stays
      // by the one it met while the user speaks, the meeting picked up there if it's still on, home only once the user has stopped
      // (only by a host still up: one gone to bed while the user spoke is no spot; it walks home, timed)
      const by = mem.walkedTo.get(w.lane), hostUp = !!by && model.workers.some((x) => x.lane === by && x.at.room !== "sleep");
      if (radio === "listen" && hostUp) beside = by;
      else {
        if (before?.key === key) arrive = Math.max(arrive, now) + moveS(mem.walked.get(w.lane)!, p, spot);
        mem.walked.delete(w.lane);
        mem.walkedTo.delete(w.lane);
      }
    }
    // (its way back kept while its brief runs, so the fold can time the walk there again when a radio hands it back, and
    // while it stands beside, so the fold can time the walk home when the user stops)
    // (either end of the pair's brief: a reply's own meeting has the replier walking)
    if (!beside && !mem.meetings.some((m) => m.kind === "meeting" && (m.from === w.lane || m.to === w.lane))) mem.back.delete(w.lane);
    // (a clip already playing is never here: nothing moves while it plays, so its agent is never on the way)
    if (onAir(radio) && now < arrive) {
      arrive = Math.min(arrive, now + hurryS(arrive - now, Math.max(0, Math.min(arrive, mem.quick.get(w.lane) ?? now) - now), mem.workShare));
      defer(mem.queue, w.lane);
      radio = mem.leads.includes(w.lane) && !(typeof p === "object" && "bed" in p) ? "hold" : undefined;
      thinking = thinksUnder(mem.thinking.get(w.lane) ?? false, radio);
    }
    const t = !before ? Math.min(now, firstSince.get(w.lane) ?? now) : before.key === key ? before.t : now;
    if (!before) { arrive = t; mem.seen.set(w.lane, now); }
    mem.places.set(w.lane, { key, t });
    mem.arrive.set(w.lane, arrive);
    const r = runs.get(w.lane), run = r && typeof p === "object" && "station" in p && p.station === r.key ? r.run : null;
    const c = copyOf.get(w.lane);
    return { lane: w.lane, color: w.color, at: p, since: t, arrive, ...actionOf(radio, w.meet ? { kind: "meeting", with: w.meet.with, side: w.meet.side as 0 | 1, since: w.meet.t0, talks: w.meet.talks } : null, p), ...(beside ? { beside } : {}), waiting: w.waiting, thinking, context: fill.get(w.lane) ?? null, working: !c && atWork.has(w.lane), run,
      ...(c ? { copy: { of: c.of, id: c.id, scale: COPY_SCALE, tool: c.tool, pinned: true, follow: c.of } } : {}) };
  }
  // (a lead's idle is its held radio, `hold`; one shown at its own call with its radio away is at work there, JJ)
  mem.idle = new Set(doc.agents.filter((a) => ownOf(a).activity === "idle" && !a.leads).map((a) => a.lane));
  const working = workingAt(agents, now, mem.idle);
  mem.clockJobs = jobs.map((j) => ({ lane: j.lane, station: keyOf({ at: j.at }), t: j.t }));
  const clocks = clocksOf(agents, mem.clockJobs, now, staysAtWork(agents, mem.idle, mem, now));
  // (shares copied: the memory's counts go on changing after this world is handed out)
  return {
    t: now,
    floors: building.map((f) => ({ key: f.key, label: f.name,
      stations: f.things.map((s) => ({ key: s.key, art: s.art, label: s.label, lit: s.lit, touching: s.touching, shares: { ...model.shares[s.key] }, working: working.has(s.key), workedBy: working.get(s.key) ?? [], clock: clocks.get(s.key) ?? null,
        ...(f.key === SCRATCH_FLOOR ? scratchLook(s, pileFiles, pileBoxes) : {}) })) })),
    agents, beds: model.beds,
  };
}

/** The stand-in a scratch box is drawn as, until the library has a box of its own. */
export const SCRATCH_ART = "station:files";
/** The pile's key among the world's stations: its first place's, which carries its shares and its spend. */
export const SCRATCH_PILE_KEY = `${SCRATCH_FLOOR}|o|${SCRATCH_PILE}`;
/** HOW A THING ON THE SCRATCH FLOOR LOOKS, the world's to say (the page only draws it): a loose box is one box named for its
 * file; each place of the pile is the boxes the rule gave it (`boxes`, by its id in the places' order: kinds.ts
 * `pileStacks`), EACH NAMED BY HOW MANY FILES IT HOLDS ITSELF (kinds.ts `pileCounts`: the names along the floor add up to
 * `files`, the whole pile's), none ever by the file of an agent standing at it. */
export function scratchLook(s: { key: string; label: string; touching: string | null }, files: number, boxes: ReadonlyMap<string, number>): Pick<Station, "art" | "label" | "touching" | "stack"> {
  // (a file's id has a `/` in it, kinds.ts scratchId; the pile's places have none. A place the rule no longer has, a floor
  // lingering after its last file went quiet, is one unnamed box until the floor goes)
  const id = s.key.slice(`${SCRATCH_FLOOR}|o|`.length), pile = boxes.get(id);
  if (id.includes("/")) return { art: SCRATCH_ART, label: s.label, touching: s.touching, stack: 1 };
  const here = pile === undefined ? 0 : pileCounts(files, [...boxes.values()])[[...boxes.keys()].indexOf(id)];
  return { art: SCRATCH_ART, label: pile === undefined ? "" : here === 1 ? "1 file" : `${here} files`, touching: null, stack: pile ?? 1 };
}

/** The stations someone works at now (`Station.working`), each with the lanes at work there, in the world's agent order
 * (`Station.workedBy`): an agent at work there, as its clock has it (`stayStation`: arrived, no radio held, no hand up, not
 * idle in its grace, no current action), and not thinking. An idle agent in its grace stops the loop as it stops the clock,
 * so the loop and the clock agree. Pure, over the world's own agents. */
export function workingAt(agents: readonly WorldAgent[], now: number, idle: ReadonlySet<string>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const a of agents) {
    const station = stayStation(a, idle, now);
    if (!station || a.thinking) continue;
    const lanes = out.get(station);
    if (lanes) lanes.push(a.lane); else out.set(station, [a.lane]);
  }
  return out;
}

/** AT WORK WHERE IT STANDS, THE ONE RULE ITS STATION'S WORKING LOOP AND ITS CLOCK BOTH READ, so the two can't disagree (JJ
 * "the timer is running for you, but I [do not] see you interacting with that station"); idle in its grace it
 * also stands, no work pose (model.ts), and a radio, a meeting or a hand up is drawn over its pose by the page: at a station, and neither holding its radio (a lead in its watch loop), with its hand up waiting
 * for JJ, idle in its grace (`idle`: not leads), nor in a meeting, a talk or a listen. Thinking between its calls keeps the
 * stay, and its clock holds still meanwhile (`staysAtWork`). Its station, or null. Whether it has got there yet is the
 * caller's: a pose is set for its arrival. */
export function atWorkHere(a: WorldAgent, idle: ReadonlySet<string>): string | null {
  if (typeof a.at !== "object" || !("station" in a.at)) return null;
  if (a.hold || a.waiting || a.action || idle.has(a.lane)) return null;
  return a.at.station;
}
/** At work at its station and got there by `now`: the stay its clock counts. */
export const stayStation = (a: WorldAgent, idle: ReadonlySet<string>, now: number): string | null => (a.arrive > now ? null : atWorkHere(a, idle));

/** An agent's stay at one station: its seconds worked there before now (`worked`), and since when it has been working again
 *  (`from`, document time), or null while it thinks between its calls or is paused (`paused`: a radio, a meeting, a hand
 *  up or idle, at the same station). */
export interface Stay { station: string; worked: number; from: number | null; paused: boolean; stopped?: number }
// (`stopped`: when its work last stopped, document time, while it doesn't work: a call that began before then is already in
// `worked` up to that moment, so the clock adds only the work before the call, `clocksOf`)

/** EACH AGENT'S STAY, AND HOW LONG IT HAS WORKED IN IT: the clock counts only while a call runs at the station and holds
 * still between calls, never reset mid-stay (JJ: "even when agents are not interacting with the station, I see the clocks
 * running. That is weird, that does not make sense"). Working is the station's own working loop's word (`workingAt`: not
 * thinking), so the clock never moves beside a station that doesn't. ONE STAY IS ITS AGENT NEVER LEAVING THE STATION: a pause
 * while it stands there (a radio, a meeting, a hand up, idle in its grace) shows no clock, and back at work the clock goes
 * on from what the stay had worked. A stay begins, with nothing worked, at its agent's arrival.
 * NEVER BEFORE THE WORLD SAW IT WORK THERE (the first look at a demo scene: two agents' clocks "both show 5:00, identical
 * clocks again"): an agent the world sees for the first time has its record's `since` for its arrival (`step`), how long
 * it has been in its state, 300 s for every agent of a scene and the age of its turn for a live one; a clock from there
 * counted time nobody saw worked, the same on every station. So a stay counts from the document the world first saw its
 * agent in (`mem.seen`), and one that begins paused where it stands (a radio held, idle in its grace) is kept from then,
 * with nothing worked, so the work that follows counts from its own start and not from the arrival long before.
 * Updates `mem.stays`; only `step` calls it, once a document. */
export function staysAtWork(agents: readonly WorldAgent[], idle: ReadonlySet<string>, mem: Pick<WorldMemory, "stays"> & Partial<Pick<WorldMemory, "seen">>, now: number): Map<string, Stay> {
  const next = new Map<string, Stay>();
  for (const a of agents) {
    const here = typeof a.at === "object" && "station" in a.at ? a.at.station : null;
    const station = stayStation(a, idle, now), prev = mem.stays.get(a.lane), same = !!prev && prev.station === here;
    let worked = same ? prev.worked : 0, from = same ? prev.from : null, stopped = same ? prev.stopped : undefined;
    const working = !!station && !a.thinking;
    // (a stay that begins with its call already running counts from that call's start, not the arrival after the walk: the
    // clock reads the call's start while it runs, and its result must not drop it to the arrival with the agent still there)
    const begun = a.run && !a.run.job ? Math.min(a.arrive, a.run.since) : a.arrive;
    if (working && from === null) { from = same ? now : Math.max(begun, mem.seen?.get(a.lane) ?? -Infinity); stopped = undefined; }
    else if (!working && from !== null) { worked += now - from; from = null; stopped = now; }
    const when = stopped === undefined ? {} : { stopped };
    if (station) next.set(a.lane, { station, worked, from, paused: false, ...(from === null ? when : {}) });
    else if (here && (same || a.arrive <= now)) next.set(a.lane, { station: here, worked, from: null, paused: true, ...when });
  }
  mem.stays = next;
  return next;
}

/** Each station's clock (`Station.clock`): running from the oldest of the stays working there now (`since`: when it would
 * have started had it run straight, `from` less what was `worked` before), of the foreground calls agents run there, and of
 * the background jobs running at it; with none running, held at the most a stay there has worked (`held`, seconds), its
 * agent thinking between calls; and each job's lane once, by its oldest start. READING 2, THE WHOLE STAY (JJ,
 * choosing it over a clock of the call alone: "Oh, perfect. Yes, I love two."): a file's call lasts under a second, so the
 * stay is what a file shows; only while its agent is at work there (`stayStation`), and counting only its calls'
 * time (`staysAtWork`). A stay that has worked nothing yet shows none. Pure. */
export function clocksOf(agents: readonly WorldAgent[], jobs: readonly { lane: string; station: string; t: number }[], now: number,
                         stays: ReadonlyMap<string, Stay>): Map<string, NonNullable<Station["clock"]>> {
  const at = new Map<string, { since: number; held: number; jobs: Map<string, number> }>();
  const of = (station: string) => {
    const c = at.get(station) ?? { since: Infinity, held: 0, jobs: new Map<string, number>() };
    at.set(station, c);
    return c;
  };
  const run = (station: string, t: number) => { const c = of(station); c.since = Math.min(c.since, t); return c; };
  for (const a of agents) {
    if (typeof a.at !== "object" || !("station" in a.at)) continue;
    const stay = stays.get(a.lane);
    if (stay && !stay.paused && stay.station === a.at.station) {
      if (stay.from !== null && stay.from <= now) run(stay.station, stay.from - stay.worked);
      else if (stay.from === null && stay.worked > 0) { const c = of(stay.station); c.held = Math.max(c.held, stay.worked); }
    }
    // (a call where its stay stands held, thinking or paused, goes on from what the stay had worked, never alone: a 1 s
    // call read as 1 s beside a stay held at 49 s, then 49 again)
    // (only the work before the call began: a call already running when the work stopped is in `worked` up to `stopped`)
    const held = stay && stay.station === a.at.station && stay.from === null && a.run
      ? Math.max(0, stay.worked - Math.max(0, (stay.stopped ?? -Infinity) - a.run.since)) : 0;
    if (a.run && !a.run.job) run(a.at.station, a.run.since - held);
  }
  for (const j of jobs) {
    const c = run(j.station, j.t);
    c.jobs.set(j.lane, Math.min(c.jobs.get(j.lane) ?? Infinity, j.t));
  }
  const out = new Map<string, NonNullable<Station["clock"]>>();
  for (const [k, c] of at) {
    const lanes = [...c.jobs].sort((x, y) => x[1] - y[1]).map(([lane]) => lane);
    if (c.since < Infinity) out.set(k, { since: c.since, jobs: lanes });
    else if (c.held > 0) out.set(k, { since: now - c.held, held: c.held, jobs: lanes });
  }
  return out;
}

/** THE LIVE WORLD'S RADIOS, AS OF NOW (stage 4, replacing stage 3's page-side `withVoice`): the world moves once a second, as
 * the gatherer writes, while JJ wants talking within a second of Command Bridge. So the server answers
 * each `/world` with the world `step` made and every radio, and the thinking it allows, redone by the same rule (`radioOf`)
 * from Command Bridge's voice at most 200 ms old. `mem` must be the memory that made `w`. No voice (none running, or a failed
 * read): the world's own radios stand. Only `action`, `hold` and `thinking` change; a fixture never goes through here.
 * ONE ACTION AT A TIME (spec 003): the fresher radios go through a copy of the transform's queue at the world's own time,
 * with that document's meetings, so a radio still goes to the front within a second (NFR1) and a meeting it interrupts or
 * hands back to follows; the memory is left as it was, and the next document queues for real. */
export function withVoice(w: World, mem: WorldMemory, v: Voice | null, now = w.t, heard: Map<string, number> = new Map(),
                          served?: Served, peek = false): World {
  // A PEEK CHANGES NOTHING: it answers what the page would get now, from copies, so a check or a diagnostic
  // polling /world never dates a walk (`heard`) or a move (`served`) before the page sees it. A move never yet served is late
  // by 0 in a peek: the page's own first read dates it
  if (peek) heard = new Map(heard);
  // A MOVE'S TIME RUNS FROM WHEN IT IS FIRST SERVED (`served`, by this clock): a document is a second or so old by the time it
  // is stepped and answered, and a move timed from the document could be over before the page ever saw it (a jump: a lead
  // from the cafe to the watch in one frame). Its arrival moves on by however late it went out
  // (a move is a new `arrive` still ahead at the world's own time; it was set by this world's step, at `w.t`)
  const late = (a: WorldAgent) => {
    if (!served || a.arrive <= w.t) return 0;
    const s = served.get(a.lane);
    if (peek) return s && s.arrive === a.arrive ? s.by : 0;
    if (!s || s.arrive !== a.arrive) served.set(a.lane, { arrive: a.arrive, by: Math.max(0, now - w.t) });
    return served.get(a.lane)!.by;
  };
  if (!v) return w.agents.some((a) => late(a) > 0) ? { ...w, agents: w.agents.map((a) => ({ ...a, arrive: a.arrive + late(a) })) } : w;
  const cur = tick(copyQueue(mem.queue), w.t, [...mem.meetings, ...radios(v)]).actions;
  const voice = voiceOf(cur, v.leads ?? []);
  // EVERY MOVE THE PAGE MAKES IS TIMED (JJ, "you assume a running pose"): a meeting's walk is timed by `step`; the
  // fold, between documents, times a walk it makes the same way, by the walker's way between its place and its spot (`back`):
  // back when a radio ends the meeting, there again when it resumes. One it has no way for (a meeting `step` never had
  // current) waits for the next document, a second at most. Untimed, the page walked them at its own run, seconds behind the
  // world
  const has = (a: WorldAgent, s: Source | undefined) => s?.kind === "meeting" && a.action?.kind === "meeting" && a.action.with === (s.from === a.lane ? s.to : s.from);
  const pairs = new Map<string, boolean>();
  for (const [l, s] of cur) if (s.kind === "meeting" && l === s.from) {
    const a = w.agents.find((x) => x.lane === l);
    pairs.set(`${s.from}|${s.to}`, !!a && (has(a, s) || mem.back.has(l)));
  }
  const agents = w.agents.map((a) => {
    const up = !(typeof a.at === "object" && "bed" in a.at);
    let radio = radioOf(a.lane, up, voice) ?? null, arrive = a.arrive + late(a);
    const s = cur.get(a.lane), meeting = s?.kind !== "meeting" || pairs.get(`${s.from}|${s.to}`) ? meetingOf(a.lane, s) : null;
    // (a walker's way back, or there again, from the first fold that makes it)
    // ...NEVER WHILE THE USER SPEAKS TO IT (`beside`, as `step` has it): it listens by the one it walked to, and picks the meeting up
    // there; once the user stops with the meeting over, home, timed by its way back
    const by = a.action?.kind === "meeting" && a.action.side === 0 ? a.action.with : a.beside ?? null;
    const stays = by !== null && radio === "listen";
    const walks = stays || (by !== null && meeting?.side === 0 && meeting.with === by) ? false
      : a.action?.kind === "meeting" && a.action.side === 0 ? meeting === null
      : a.beside ? true
      : meeting?.side === 0 && !has(a, s);
    if (walks) {
      const k = `walk:${a.lane}`, from = heard.get(k) ?? now;
      heard.set(k, from);
      arrive = Math.max(arrive, from) + (mem.back.get(a.lane) ?? 0);
      heard.set(`home:${a.lane}`, arrive);
    } else {
      // A WALK HOME THIS FOLD BEGAN IS FINISHED FIRST: the page sets off again only once it's there, so a new place the next
      // document gives is due after it, by its way from home (in the fixture, the person's words to worker-a cut its meeting and sent
      // worker-b home, 2.92 s; at 15.50 its own call took it to `python`, timed from the meeting's spot, 1.67 s, and the page
      // got there 3.68 s late, measured on the page)
      // (kept for that place until it's due: the documents after it time it from the spot again, having never seen the walk home)
      const home = heard.get(`home:${a.lane}`), then = mem.fromHome.get(a.lane), after = `after:${a.lane}|${JSON.stringify(a.at)}`;
      if (home !== undefined && then !== undefined && now < home) heard.set(after, (arrive = Math.max(arrive, home + then)));
      else {
        if (home !== undefined && now >= home) heard.delete(`home:${a.lane}`);
        const kept = heard.get(after);
        if (kept !== undefined) { if (now < kept) arrive = Math.max(arrive, kept); else heard.delete(after); }
      }
      heard.delete(`walk:${a.lane}`);
    }
    // A RADIO COME UP BETWEEN DOCUMENTS WHILE ITS AGENT IS ON THE WAY, as `step` has it, by the clock (`now`, from `heard`:
    // when this fold first heard it): the rest of the way is hurried (`hurryS`) after it, and it talks once there
    if (onAir(radio)) {
      const from = heard.get(a.lane) ?? now;
      heard.set(a.lane, from);
      // (its walk to work counted from the end of the way: a walk home this fold began comes before it)
      const work = mem.quick.get(a.lane), quick = work === undefined || work <= w.t || walks ? 0 : Math.min(arrive - from, mem.fromHome.get(a.lane) ?? work - w.t);
      if (from < arrive) arrive = Math.min(arrive, from + hurryS(arrive - from, Math.max(0, quick), mem.workShare));
      if (now < arrive) radio = mem.leads.includes(a.lane) && up ? "hold" : null;
    } else heard.delete(a.lane);
    const { beside: _was, ...rest } = a;
    return { ...rest, arrive, ...actionOf(radio, meeting, a.at), ...(stays ? { beside: by! } : {}), thinking: thinksUnder(mem.thinking.get(a.lane) ?? false, radio) };
  });
  // (who works where follows the radios just redone: an agent that took up its radio stops its station's loop, and its
  // stay's clock; the stays themselves are only the step's, so a radio that ends here shows the clock again from its stay)
  const working = workingAt(agents, now, mem.idle);
  const stays = new Map([...mem.stays].filter(([lane]) => { const a = agents.find((x) => x.lane === lane); return !!a && stayStation(a, mem.idle, Infinity) !== null; }));
  const clocks = clocksOf(agents, mem.clockJobs, w.t, stays);
  return { ...w, agents, floors: w.floors.map((f) => ({ ...f, stations: f.stations.map((s) => ({ ...s, working: working.has(s.key), workedBy: working.get(s.key) ?? [], clock: clocks.get(s.key) ?? null })) })) };
}

/** The live fold's record of each lane's newest move as first answered: its arrival, and how late that was. */
export type Served = Map<string, { arrive: number; by: number }>;

/** The world after each document of a timed sequence, from nothing: the same sequence always gives the same worlds. */
export function transform(docs: AgentState[], roster: readonly string[] = [], cast: Cast = NO_CAST, workShare?: number): World[] {
  const mem = newWorldMemory(workShare);
  return docs.map((d) => step(mem, d, roster, cast));
}
