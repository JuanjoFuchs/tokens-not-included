// The agent-state document (spec 002 FR1, FR2, FR10): what every agent is really doing, in plain facts, with nothing of
// TNI in it. `gather` is the whole rule and is pure: sessions read from the logs, herdr's word and Command Bridge's roster
// in, the document out. The working/idle rule is Command Bridge's `fleet.lane_states`, ported; the gatherer
// (agents-main.ts) runs it about once a second and is the only writer of the file every reader shares.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { DIALOG } from "./dialog.js";
import { ACTIVE_S, AT_MAX_S, BG_MAX_S, CALL_MAX_S, MEET_S, WORK_RECENT_S, carriedSince, idleWork, subsAtWork, type Call, type Session } from "./reader.js";
import type { Eco } from "./shell.js";

export type Activity = "working" | "idle" | "waiting" | "delegating";
/** `repo`: the repository root's name the target file belongs to; `note`: its note type when it's a vault note (spec 002
 * stage 2's contract: the pure transform can't read the disk). */
/** `open`: its result hasn't come yet (a command still running, a read not answered): it is still doing it. Absent in
 * documents from before it (the fixtures), read as closed. */
/** `target` and `repo`: the file it touches or a command runs, and its repository; `rel`: that file's path inside it, which a
 * worktree's path can't give, its folder having another name. */
export interface Doing { tool: string; target: string | null; repo: string | null; note: string | null; rel?: string; command: string | null; sub: string | null; op: "read" | "write" | null; t: number; open?: boolean;
  /** The Python or Node tool its command started (shell.ts ecoTool): where it is drawn, the Python or Node floor (world.ts).
   * `command` and `sub` stay the totals' words. Present only when it has one. */
  eco?: Eco;
  /** It reads a background job's own output file (kinds.ts TASK_OUTPUT, a job this session launched): the job's, so the read
   * is no place of its own, where any other file outside every repository is scratch work. */
  output?: true;
  /** A chain's every command, in order, when it has more than one (`git status && npm test`); `command` and `sub` its first.
   * A pipe's later stages are never in it (JJ: a pipe goes to its first command, a chain visits each).
   * A stage that runs a file in a repository carries that file as its own `target`, `repo` and `rel`. */
  chain?: { command: string; sub: string | null; eco?: Eco; target?: string; repo?: string; rel?: string }[];
  /** The world's own: which of its call's chain this stage is (world.ts `stagesOf`), never in a document. */
  stage?: number }
export type FileFacts = (path: string) => { repo: string | null; note: string | null; rel?: string };
const NO_FACTS: FileFacts = () => ({ repo: null, note: null });
/** `t`: when this run of lines began. `said`: its newest line (the sender's only; a run goes on under one `t`, so who spoke
 * last in a back and forth can't be read from `t`); absent, `t`. */
export interface Briefing { with: string; dir: "to" | "from"; t: number; said?: number }
export interface RunningJob { tool: string; command: string | null; sub: string | null; t: number; target?: string; repo?: string; rel?: string }
/** `recent`: its own calls of the last AT_MAX_S (or still open), newest first, `doing` among them while it works. A sample a
 * second of `doing` alone misses calls made together (parallel calls, an edit then a scratch write: e2e, stage 4), which
 * then never furnish a floor nor say where it last really was. */
/** `context`: how full its context window is, in tokens (spec 004 FR1), null when its log hasn't said. The gatherer always
 * gives it; optional only so a document from before spec 004 (the agent-state fixtures) still reads, as null. */
/** `own`: what its main session alone is doing, its sub-agents' work left out (the parent shows only its own session; its
 * sub-agents are drawn as copies), where `activity` is the lane state Command Bridge's card shares. `subs`: its live
 * sub-agents, at any depth, each with its own calls. Both absent in documents from before them (the fixtures). */
export interface AgentRecord {
  lane: string; up: boolean; lead: string | null; leads: boolean; activity: Activity; since: number; doing: Doing | null; recent: Doing[];
  voice: "speaking" | "listening" | "held" | null; briefing: Briefing | null; jobs: RunningJob[]; context?: Context | null;
  /** Its open background calls that only wait (a watch, a follower, a server), shaped as jobs; absent in documents from before them. */
  waits?: RunningJob[];
  own?: { activity: Exclude<Activity, "delegating">; since: number }; subs?: SubAgent[];
}
/** A live sub-agent: its id (the harness's agentId), its first record, and its calls by the lane's own rule (`doing`: its
 * newest, at most AT_MAX_S old or still open; `recent`: those, newest first). */
export interface SubAgent { id: string; started: number; doing: Doing | null; recent: Doing[] }
export interface Context { used: number; window: number }

/**
 * THE MODEL WINDOW TABLE (spec 004 TC2), keyed by the model id the session log's assistant messages carry, a dated one
 * without its date (`claude-haiku-4-5-20251001`): the published table's context windows, every model of it
 * (platform.claude.com/docs/en/models/overview, "All models"). Those ids are bare in a log (`claude-opus-5-5`, never
 * `…[1m]`; `[1m]` shows only in a sub-agent's launch receipt). An id ending `[1m]` is 1,000,000; one not here,
 * DEFAULT_WINDOW, and the log says so (`windowOf`): add it from the published table.
 */
export const MODEL_WINDOWS: Record<string, number> = {
  "claude-fable-5-2": 1_000_000, "claude-opus-5-6": 1_000_000, "claude-sonnet-5-6": 1_000_000, "claude-haiku-5-5": 1_000_000,
  "claude-mythos-5-2": 1_000_000, "claude-fable-5-1": 1_000_000, "claude-mythos-5-1": 1_000_000, "claude-fable-5": 1_000_000, "claude-mythos-5": 1_000_000,
  "claude-opus-5-5": 1_000_000, "claude-opus-5": 1_000_000, "claude-opus-4-8": 1_000_000, "claude-opus-4-7": 1_000_000, "claude-opus-4-6": 1_000_000,
  "claude-sonnet-5-5": 1_000_000, "claude-sonnet-5": 1_000_000, "claude-sonnet-4-6": 1_000_000,
  "claude-opus-4-5": 200_000, "claude-opus-4-1": 200_000, "claude-opus-4": 200_000, "claude-sonnet-4-5": 200_000, "claude-sonnet-4": 200_000, "claude-haiku-4-5": 200_000,
};
export const DEFAULT_WINDOW = 200_000;

// (A MODEL THE TABLE LACKS IS SAID ONCE, by name: a new one fell to 200,000 in silence, and an agent an eighth full showed over half)
const unlisted = new Set<string>();
function listedWindow(model: string): number {
  const id = model.replace(/-\d{8}$/, "");
  if (Object.hasOwn(MODEL_WINDOWS, id)) return MODEL_WINDOWS[id];
  if (!unlisted.has(id)) {
    unlisted.add(id);
    console.error(`tokens-not-included: the model ${id} is not in MODEL_WINDOWS (src/server/agents.ts): its context window is taken as ${DEFAULT_WINDOW}`);
  }
  return DEFAULT_WINDOW;
}

/**
 * Its window, from the table, corrected by what its own log shows: more used than the table's window means the 1M window
 * (it can't hold more than it has); an automatic compaction at or under 200,000 means the 200k one (one Opus 5.5
 * session compacted at 152k to 165k; a 1M session never did under 200,642).
 */
export function windowOf(model: string | null, used: number, autoAt: number | null): number {
  const listed = model == null ? DEFAULT_WINDOW : model.endsWith("[1m]") ? 1_000_000 : listedWindow(model);
  if (autoAt !== null && autoAt <= DEFAULT_WINDOW) return DEFAULT_WINDOW;
  return used > listed ? 1_000_000 : listed;
}
export interface AgentState { t: number; agents: AgentRecord[] }

/**
 * What the gatherer takes from Command Bridge's `/status`: its lanes, who leads whom, who is on the radio, and how many
 * clips each lane has held waiting for the user (`lane_waiting`). Never its fleet state.
 */
export interface Bridge { lanes: string[]; liaisons: Record<string, string[]>; live: string | null; speakers: string[]; heSpeaks: boolean; held: Record<string, number> }

/** Command Bridge's answer as both sides read it: undefined while its search is still running (no answer yet: what is held
 * stays), null when there is none, else its facts (the gatherer read "still looking" as none, and dropped its lanes
 * after BRIDGE_HOLD_S while a Command Bridge just restarted was being found again). */
export function bridgeFrom(snap: unknown): Bridge | null | undefined {
  return snap === undefined ? undefined : parseBridge(snap);
}

export function parseBridge(snap: any): Bridge | null {
  if (!snap || typeof snap !== "object") return null;
  const liaisons: Record<string, string[]> = {};
  for (const [lead, workers] of Object.entries<any>(snap.liaisons && typeof snap.liaisons === "object" ? snap.liaisons : {})) liaisons[lead] = Array.isArray(workers) ? workers.map(String) : [];
  const held: Record<string, number> = {};
  for (const [lane, n] of Object.entries<any>(snap.lane_waiting && typeof snap.lane_waiting === "object" ? snap.lane_waiting : {})) if (Number(n) > 0) held[lane] = Number(n);
  // who speaks is any lane Command Bridge calls `speaking`, a clip going out until its `played` receipt; never
  // `speech_pending`, which is the user's own words closed and still in transcription
  const states: Record<string, unknown> = snap.lane_states && typeof snap.lane_states === "object" ? snap.lane_states : {};
  return { lanes: Array.isArray(snap.lanes) ? snap.lanes.map(String) : [], liaisons, live: snap.lane ?? null,
           speakers: Object.keys(states).filter((l) => states[l] === "speaking"), heSpeaks: !!snap.user_speaking || !!snap.speech_active, held };
}

/**
 * `herdr`: each labelled agent pane's status, or null when herdr couldn't be read ({} is herdr saying no lane has a pane).
 * `prev`: the last document, so `since` holds across calls; times come from `now`, never the clock.
 */
/** `held`: the logs of the sessions the desktop app still holds open (peer.ts `DesktopIds.held`), or null when its records
 *  aren't read. `coldS`: how long such a session may be silent before it goes to bed (`coldSeconds`). */
export interface GatherInput { now: number; sessions: Iterable<Session>; herdr: Record<string, string> | null; bridge: Bridge | null; prev?: AgentState | null; files?: FileFacts;
  held?: ReadonlySet<string> | null; coldS?: number }

/** HOW LONG AN OPEN SESSION MAY BE SILENT BEFORE IT GOES TO BED, in minutes: `TNI_COLD_MIN`, 30 unless said. The one
 *  number behind "gone cold" (`appState`). Anything but a number above zero is refused at start, never guessed. */
export const COLD_MIN = 30;
export function coldSeconds(env: Record<string, string | undefined> = process.env): number {
  const v = (env.TNI_COLD_MIN ?? "").trim();
  if (v === "") return COLD_MIN * 60;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`TNI_COLD_MIN is "${env.TNI_COLD_MIN}": it takes a number of minutes above zero`);
  return n * 60;
}

type LaneState = "working" | "idle" | "blocked" | "off" | "unknown";
/** `open`: a call of its own (or a sub-agent's) still waiting on its result that isn't a watch or a listener. */
/** `ended`: the harness recorded the end of its turn, and nothing of its own has happened since (herdr's "working" can
 * outlive it by half an hour). */
interface Act { pending: boolean; bg: boolean; open: boolean; inWatch: boolean; ended: boolean; lastWork: number | null }
const NO_ACT: Act = { pending: false, bg: false, open: false, inWatch: false, ended: false, lastWork: null };

/** fleet.py's `herdr_state`: herdr's word, refined by the log; null when herdr has none. */
function herdrState(word: string | undefined, act: Act): LaneState | null {
  // A HAND UP IS ITS TURN WAITING FOR THE USER (a permission or a question: a call of its own open). Blocked with its turn
  // recorded over is the harness's own dialog, the `/exit` "stop tasks" prompt of a teardown (lanes
  // being torn down showed hands up and yellow rings; JJ: "I don't know why"):
  // it is going down, so it goes to bed
  if (word === "blocked") return act.ended ? "off" : "blocked";   // (that prompt comes because jobs run: a job doesn't change it)
  // A DIALOG ON ITS SCREEN while herdr says idle (./dialog.ts): a hand up whatever its log says, since a resumed session
  // waits on its trust dialog before it writes anything
  if (word === DIALOG) return "blocked";
  // its turn is over, unless its own job runs on, or its own log has the turn still open (herdr's word lags the log; a
  // review's rule, beyond fleet.py, which takes herdr's idle here)
  if (word === "idle" || word === "done") return act.bg || act.open ? "working" : "idle";
  if (word === "working") return (act.inWatch || act.ended) && !act.pending ? "idle" : "working";   // blocked in its own watch, or its turn recorded over
  return null;
}

/**
 * fleet.py's `lane_states` for one agent. Herdr read and no pane: off, unless its own log has work seconds old (a call
 * or job a closed lane left open never gets a result). Herdr not read: a pending call or recent work is working, no
 * evidence is unknown, and anything else is working, since an agent thinking between calls writes nothing.
 */
function laneState(word: string | undefined, herdrRead: boolean, act: Act, now: number): LaneState {
  const told = herdrState(word, act);
  if (told) return told;
  const since = act.lastWork === null ? null : now - act.lastWork;
  const closed = herdrRead && word === undefined;
  if ((since !== null && since < WORK_RECENT_S) || (!closed && act.pending)) return "working";
  if (closed) return "off";
  if (act.inWatch || act.ended) return "idle";       // fleet.py's `watching`, read from its own log: parked in its watch, waiting for the user; or its turn recorded over
  return since === null ? "unknown" : "working";
}

/**
 * A SESSION THE DESKTOP APP HOLDS OPEN, WITH NO TERMINAL OF ITS OWN. It has no herdr pane, ever, so on a
 * machine where herdr answers at all the rule above read it as a closed lane: off, in bed, 20 s after its last work,
 * while its session sat open waiting for the next message. Its own log and the app's record say what it is:
 * working, by the log (a call open, the user's message unanswered, or work seconds old); standing by, its turn over
 * or nothing for it to answer, for as long as its log was written in the last `coldS`; gone cold after that, and off,
 * though still open. One the app has archived is not held at all, and is read by the rules above.
 * Thinking between two calls writes nothing, so quiet with its turn not recorded over is still working, but only for
 * CALL_MAX_S: a turn the user stopped never records its end.
 */
function appState(act: Act, last: number, now: number, coldS: number): LaneState {
  if (now - last > coldS) return "off";
  const state = laneState(undefined, false, act, now);
  const quiet = act.lastWork === null ? Infinity : now - act.lastWork;
  return state === "working" && !act.pending && quiet >= CALL_MAX_S ? "idle" : state === "unknown" ? "idle" : state;
}

const open = (calls: Record<string, number>, now: number, max: number) => Object.values(calls).some((t) => now - t < max);

/** fleet.py's activity row: its own and its sub-agents' open calls, its jobs, a watch it's blocked in, its last work. */
function actOf(s: Session, now: number): Act {
  const live = (calls: Record<string, number>) => Object.entries(calls).filter(([, t]) => now - t < CALL_MAX_S).map(([id]) => id);
  const calls = [...live(s.pending), ...live(s.subPending)], working = calls.filter((id) => !s.listenIds[id]);
  // ITS TURN IS OPEN while a call of its own that isn't a listener waits on its result. Only with no call open at all does
  // the order of records speak: a prompt, result or notification the model hasn't answered. Once
  // every open call is a watch or a listener it is waiting, whatever order results landed in: a `say` and a `watch` run
  // side by side land the say's result after the watch opens (an agent read working for minutes)
  const waiting = live(s.waitOpen).length > 0 || calls.some((id) => s.listenIds[id]);
  const turn = !calls.length && !waiting && s.userSideT > s.assistantT && now - s.userSideT < CALL_MAX_S;
  const ended = s.turnEndT > 0 && s.turnEndT >= Math.max(s.userSideT, s.assistantT) && !calls.length;
  // A TURN OVER IS IDLE, WHATEVER BACKGROUND SHELLS RUN (JJ: "If this agent is not doing anything, why do I see them for
  // twenty-five minutes on a file it is not acting on"; waiting on a background run is not acting): once its turn has
  // ended, only an async sub-agent it launched still counts, a sub-agent at work being work. The contract's rule too
  // (builder.ts `replied`)
  const runs = Object.entries(s.bg).filter(([, t]) => now - t < BG_MAX_S).map(([id]) => id);
  const launched = runs.some((id) => ["Agent", "Task"].includes(s.bgWhat[id]?.tool ?? ""));
  const bg = launched || (runs.length > 0 && !ended);
  return { bg, open: working.length > 0 || turn, pending: bg || working.length > 0 || turn, inWatch: waiting, ended,
           lastWork: Math.max(s.lastWork, s.lastResult, s.waitWork) || null };
}

/** The session that is each lane: the newest log per name (an unnamed one by its id). One rule for the document and for
 *  whose log a lane's text is read from (text.ts), so the two never name different sessions. */
export function newestByName(sessions: Iterable<Session>): Map<string, Session> {
  const best = new Map<string, Session>();
  for (const s of sessions) {
    if (s.parent) continue;
    const k = s.name ?? s.id, b = best.get(k);
    if (!b || s.last > b.last) best.set(k, s);
  }
  return best;
}

/** Every agent's facts: each session (the newest log per name), each Command Bridge lane and each herdr agent pane. */
export function gather({ now, sessions, herdr, bridge, prev, files = NO_FACTS, held = null, coldS = COLD_MIN * 60 }: GatherInput): AgentState {
  const best = newestByName(sessions);
  const known = new Set([...(bridge?.lanes ?? []), ...Object.keys(herdr ?? {})]);
  const lanes = new Set(known);
  for (const [k, s] of best) if (now - s.last <= ACTIVE_S) lanes.add(k);
  const leadOf = new Map<string, string>();
  for (const [lead, workers] of Object.entries(bridge?.liaisons ?? {})) for (const w of workers) leadOf.set(w, lead);
  const was = new Map((prev?.agents ?? []).map((a) => [a.lane, a]));

  const agents: AgentRecord[] = [...lanes].sort().map((lane) => {
    const s = best.get(lane), act = s ? actOf(s, now) : NO_ACT;
    // ITS HARNESS HAS EXITED (its `cost-state`, nothing since but the exit's own queued notices): down, whatever herdr's
    // pane still says while it closes
    const exited = !!s && s.restartT === Infinity;
    // (the app holds its session open and no terminal speaks for it: `appState`, whatever herdr says of the others)
    const app = !!s && !exited && !!held?.has(s.id) && herdr?.[lane] === undefined;
    const state = exited ? "off" : app ? appState(act, s.last, now, coldS) : laneState(herdr?.[lane], herdr !== null, act, now);
    const up = exited ? false : app || herdr !== null ? state !== "off" : !!s && now - s.last <= ACTIVE_S;
    const call = s?.lastCall ?? null;
    const callOpen = !!s && !!call?.id && [s.pending, s.waitOpen].some((calls) => call.id! in calls && now - calls[call.id!] < CALL_MAX_S);
    const current = !!call && (now - call.t <= AT_MAX_S || callOpen);
    // its sub-agents are at work and it has nothing of its own going but the Agent call that started them
    // (A BACKGROUND LAUNCH IS NOT "LAUNCHING": spec 005, the contract's rule; AC11 chunk 2. Its open call
    // is no sub-agent at work until the sub-agent writes, `subLast`; a foreground launch's still is)
    // (or a job of one's still runs: `subsAtWork`, AC11 chunk 6)
    const subs = !!s && (subsAtWork(s, now) || Object.keys(s.agentCalls).some((id) => id in s.pending && !(id in s.bg) && !s.bgLaunches[id] && now - s.pending[id] < CALL_MAX_S));
    const activity: Activity = state === "working" ? (subs && (!current || call!.tool === "Agent" || call!.tool === "Task") ? "delegating" : "working")
      : state === "blocked" ? "waiting" : "idle";
    const before = was.get(lane);
    // (an idle carried never predates its last work: `carriedSince`, the contract's rule too; its last work its sub-agents'
    // too, up to their end: `idleWork`, the contract's too)
    // (and a counted job's end, its own or a sub-agent's: `jobEnd`, AC11 chunk 6)
    const work = idleWork(act.lastWork, Math.max(s?.subEnd ?? 0, s?.jobEnd ?? 0));
    const since = carriedSince(before, activity, work)
      ?? (activity === "idle" ? work ?? (s?.last || now)
      : before ? now : Math.min(now, s?.prompts.at(-1) ?? now));
    const isOpen = (c: Call) => !!s && !!c.id && [s.pending, s.waitOpen].some((calls) => c.id! in calls && now - calls[c.id!] < CALL_MAX_S);
    // THE FILE A COMMAND RUNS, IF IT'S IN A REPOSITORY, IS ITS TARGET (JJ: "commands that belong to a repo ... should
    // show in that repo"); one outside every repository stays a command. The reader gives it whole, from its record's folder
    const ranIn = (ran?: string) => {
      if (!ran || !isAbsolute(ran)) return null;
      const target = ran.replaceAll("\\", "/"), facts = files(target);
      return facts.repo ? { target, repo: facts.repo, ...(facts.rel ? { rel: facts.rel } : {}) } : null;
    };
    const asDoingBy = (opened: (c: Call) => boolean) => (c: Call): Doing => {
      const ran = c.target ? null : ranIn(c.ran);
      const facts = c.target ? files(c.target) : { repo: ran?.repo ?? null, note: null, rel: ran?.rel };
      return { tool: c.tool, target: c.target ?? ran?.target ?? null, repo: facts.repo, note: facts.note, ...(facts.rel ? { rel: facts.rel } : {}), command: c.command, sub: c.sub, ...(c.eco ? { eco: c.eco } : {}), op: c.op, t: c.t, ...(c.output ? { output: true as const } : {}), open: opened(c) };
    };
    const asDoing = asDoingBy(isOpen);
    const doing = activity !== "idle" && current && call ? asDoing(call) : null;
    const recent = s ? s.calls.filter((c) => now - c.t <= AT_MAX_S || isOpen(c)).reverse().map(asDoing) : [];
    // ITS LIVE SUB-AGENTS, EACH WITH ITS OWN CALLS (the owner's ruling: each is drawn as a smaller copy of its parent at its
    // own call's station, from its start to its end; `build`'s rule too): none once its harness has exited, and none silent
    // for ACTIVE_S, the rule for a session gone quiet (one killed writes no end)
    const subOpen = (c: Call) => !!s && !!c.id && [s.subPending, s.waitOpen].some((calls) => c.id! in calls && now - calls[c.id!] < CALL_MAX_S);
    const asSubDoing = asDoingBy(subOpen);
    const subRecs = !s || exited ? [] : Object.entries(s.subAgents).filter(([, r]) => r.ended === null && now - r.last <= ACTIVE_S).sort((a, b) => a[1].started - b[1].started || (a[0] < b[0] ? -1 : 1))
      .map(([id, r]) => {
        const newest = r.calls.reduce<Call | null>((x, c) => (!x || c.t >= x.t ? c : x), null);
        const cur = !!newest && (now - newest.t <= AT_MAX_S || subOpen(newest));
        return { id, started: r.started, doing: cur ? asSubDoing(newest!) : null, recent: r.calls.filter((c) => now - c.t <= AT_MAX_S || subOpen(c)).reverse().map(asSubDoing) };
      });
    // WHAT ITS MAIN SESSION ALONE IS DOING (ruling 1: the parent shows only its own session; `build`'s rule too): a call of
    // its own open that isn't a wait, a listener, a job or a launch; a job of its own; or, unless it is blocked on a
    // foreground launch (doing nothing itself, its copy showing the work) or its turn is recorded over, its turn handed back
    // or work of its own in the last WORK_RECENT_S
    const mine = s ? Object.entries(s.pending).filter(([id, t]) => now - t < CALL_MAX_S && !s.listenIds[id] && !s.agentCalls[id] && !(id in s.bg)) : [];
    const myJob = !!s && Object.entries(s.bg).some(([id, t]) => !s.subBg[id] && !["Agent", "Task"].includes(s.bgWhat[id]?.tool ?? "") && now - t < BG_MAX_S);
    const launching = !!s && Object.keys(s.agentCalls).some((id) => id in s.pending && !s.bgLaunches[id] && now - s.pending[id] < CALL_MAX_S);
    const myTurn = !!s && s.userSideT > s.assistantT && now - s.userSideT < CALL_MAX_S;
    const over = !!s && s.turnEndT > 0 && s.turnEndT >= Math.max(s.userSideT, s.assistantT);
    // (with no copy drawn for it and no foreground launch open, its own session is the lane's word: the lane's rule, herdr's
    // say included, stays whole wherever no copy shows its sub-agents' work)
    const involved = subRecs.length > 0 || launching;
    // (it can only be idle where the lane is at work: then idle since its own last work; else the lane's word and since)
    const word: Exclude<Activity, "delegating"> = activity === "delegating" ? "working" : activity;
    const ownWord: Exclude<Activity, "delegating"> = word !== "working" || !involved ? word : !s || !up ? "idle"
      : mine.length || myJob || (!launching && !over && (myTurn || now - s.ownWork < WORK_RECENT_S)) ? "working" : "idle";
    const ownWork = idleWork(s?.ownWork || null, s?.ownJobEnd ?? 0);
    const ownSince = ownWord === word ? since : carriedSince(before?.own, ownWord, ownWork) ?? ownWork ?? since;
    const jobs = up && s ? Object.entries(s.bg).filter(([, t]) => now - t < BG_MAX_S).sort((a, b) => a[1] - b[1])
      .map(([id, t]) => { const { ran, ...job } = s.bgWhat[id] ?? { tool: "Bash", command: null, sub: null }; return { ...job, ...ranIn(ran), t }; }) : [];
    // ITS OPEN BACKGROUND WAITS, BESIDE ITS JOBS: no work, but a reader that sees no job can tell a lane listening in its
    // watch from one gone quiet. Shaped as a job, by the same window
    const waits = up && s ? Object.values(s.bgWaits).filter((w) => now - w.t < BG_MAX_S).sort((a, b) => a.t - b.t)
      .map(({ ran, ...w }) => ({ ...w, ...ranIn(ran) })) : [];
    // A CLIP WAITING TO PLAY IS NOT WORK (spec 002 FR2a): it's its own fact, and talking or listening wins over it
    const talk = bridge?.speakers.includes(lane) ? "speaking" as const : bridge?.live === lane && bridge.heSpeaks ? "listening" as const : null;
    const voice = talk ?? ((bridge?.held[lane] ?? 0) > 0 ? "held" as const : null);
    const c = s?.context, context = c ? { used: c.used, window: c.window ?? windowOf(c.model, c.used, c.autoAt) } : null;
    return { lane, up, lead: leadOf.get(lane) ?? null, leads: lane in (bridge?.liaisons ?? {}), activity, since, doing, recent, voice, briefing: null, jobs, waits, context,
             own: { activity: ownWord, since: ownSince }, subs: subRecs };
  });

  // A BRIEF IS BETWEEN TWO AGENTS (one meeting per pair, held MEET_S after its last line): the briefer says to whom, the
  // briefed from whom, unless it is briefing someone itself
  const byLane = new Map(agents.map((a) => [a.lane, a]));
  for (const a of agents) {
    const b = best.get(a.lane)?.brief;
    if (b && now - b.t < MEET_S && b.to !== a.lane && byLane.has(b.to)) a.briefing = { with: b.to, dir: "to", t: b.t0, said: b.t };
  }
  for (const a of agents) {
    const other = a.briefing?.dir === "to" ? byLane.get(a.briefing.with) : null;
    if (other && other.briefing?.dir !== "to" && (!other.briefing || other.briefing.t < a.briefing!.t)) other.briefing = { with: a.lane, dir: "from", t: a.briefing!.t };
  }
  return { t: now, agents };
}

/**
 * The last answer at once; asked again in the background at most every `ttlS`. A failed ask (null) keeps the last answer
 * for `holdS` (one slow `herdr pane list` isn't every lane changing), then lets go. `ask` waits for an answer.
 */
export function heldSource<T>(get: () => Promise<T | null | undefined>, ttlS: number, holdS: number) {
  let at = -Infinity, good = -Infinity, busy: Promise<void> | null = null, last: T | null = null, answered = false;
  const ask = (now: number): Promise<void> => {
    at = now;
    busy = get().catch(() => null).then((v) => {
      if (v === undefined) return;          // no answer yet (still looking): nothing changes, and it isn't settled
      if (v !== null) { last = v; good = now; } else if (now - good >= holdS) last = null;
      answered = true;
    }).finally(() => { busy = null; });
    return busy;
  };
  // `settled`: its first ask has answered, with facts or with none; before it, `read`'s null means "not asked yet", not "none"
  return { ask, read: (now: number): T | null => { if (!busy && now - at >= ttlS) void ask(now); return last; }, settled: () => answered };
}

/** Whether a failed run of a program (execFile's error) is its time running out, killed at its timeout, and not an answer:
 *  the program was there and too slow, which says nothing new (`heldSource`'s "no answer yet"). */
export function ranOutOfTime(e: unknown): boolean {
  const x = e as { killed?: unknown; signal?: unknown; code?: unknown } | null;
  return !!x && typeof x === "object" && (x.killed === true || (typeof x.signal === "string" && x.signal !== "") || x.code === "ETIMEDOUT");
}

/** HERDR'S WORD FOR THE STREAM, WITH THE SESSIONS THE DESKTOP APP HOLDS: the stream knows who is up by the names a
 *  terminal holds (gatherer.ts `terminals`), and a session of the app has no terminal. So each agent the document has up
 *  because the app holds it (`gather`'s `appState`: open, and not gone cold) is named too, by a word of its own, `app`,
 *  which is no pane status. Only where herdr was read: with none, the stream's rule asks no terminal at all. */
export function withHeld(herdr: Record<string, string> | null, doc: AgentState, held: ReadonlySet<string> | null | undefined, newest: ReadonlyMap<string, { id: string }>): Record<string, string> | null {
  if (!herdr || !held) return herdr;
  const out = { ...herdr };
  for (const a of doc.agents) {
    const s = newest.get(a.lane);
    if (a.up && s && held.has(s.id) && herdr[a.lane] === undefined) out[a.lane] = "app";
  }
  return out;
}

// ---- the file: one writer (the gatherer), any number of readers ----

/** A reader treats an older document as no agent state at all, and says so, rather than deriving its own (FR12). */
export const STALE_S = 10;
/** `TNI_AGENT_STATE` moves it: a branch's gatherer and server checked beside the live pair, never writing the live file. */
export const agentStatePath = () => process.env.TNI_AGENT_STATE || join(homedir(), ".agent-state", "agents.json");

/** How long a write waits for its rename, ms: a Windows reader holding the file open makes it wait (tests/agents.test.ts). */
export const RENAME_WAIT_MS = 2000;
/**
 * Write then rename, so a reader never sees half a file. A Windows reader holding the file open makes the rename wait: a
 * Python reader (Command Bridge) opens it without delete-sharing, so the rename is refused while it reads.
 * IT WAITS BY THE CLOCK, NOT BY A COUNT OF TRIES (the AC17 flake, card on the TNI board): 51 tries 5 ms apart gave up
 * when a reader read in a tight loop under a commit hook's load, each try landing on an open handle; the stress writer threw
 * after its first write and wrote nothing more. Now it tries again at once, then every few ms, until RENAME_WAIT_MS.
 * ITS CLOCK IS A PARAMETER (the limit: "a writer whose give-up the test drives
 * through an injected clock, so no test waits on real timers"): `now` dates the give-up, `pause` waits before try i+1.
 */
export interface WriteClock { now(): number; pause(i: number): Promise<void> }
/** The real one: the next turn of the loop for the first 20 tries, then 2 ms apart, always yielding to the event loop.
 * (the 2 ms wait starts from the next turn: a bare timer, on a loop held longer than 2 ms, fired before the callbacks
 * already queued for that turn, so a pause could end without the loop having served anything) */
export const REAL_CLOCK: WriteClock = {
  now: () => Date.now(),
  pause: (i) => new Promise((ok) => (i < 20 ? setImmediate(ok) : setImmediate(() => setTimeout(ok, 2)))),
};
export async function writeAgentState(path: string, body: string, rename: (from: string, to: string) => void = renameSync, clock: WriteClock = REAL_CLOCK): Promise<void> {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, body);
  const until = clock.now() + RENAME_WAIT_MS;
  for (let i = 0; ; i++) {
    try { rename(tmp, path); return; } catch (e) {
      // (giving up leaves no `<path>.<pid>.tmp` behind)
      if (clock.now() >= until || !["EPERM", "EBUSY", "EACCES"].includes((e as NodeJS.ErrnoException).code ?? "")) { rmSync(tmp, { force: true }); throw e; }
      await clock.pause(i);
    }
  }
}

export function readAgentState(path: string, now: number): { body: string; doc: AgentState } | { error: string } {
  let body: string, doc: AgentState;
  try { body = readFileSync(path, "utf8"); doc = JSON.parse(body); } catch { return { error: `agent state unavailable: ${path} can't be read` }; }
  const age = now - Number(doc?.t);
  if (!(age <= STALE_S)) return { error: `agent state unavailable: ${path} is ${Number.isFinite(age) ? Math.round(age) + " s old" : "unstamped"}` };
  return { body, doc };
}
