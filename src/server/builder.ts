// THE AGENT-STATE DOCUMENT FROM THE GATHERER'S CONTRACT (spec 005 stage 4, FR12-FR14): what TNI's world is made of, built
// here from the contract's entities and events (schema/gatherer.schema.json) instead of read from `agents.json`, the
// gatherer's old derived view. The transform is unchanged: it still takes `AgentState`; only who makes it changed.
//
// Two halves, both pure: `apply` folds one contract event into a per-entity memory, and `build` turns that memory, Command
// Bridge's facts (C1: lead, leads, voice, its lanes) and file facts from disk into one document at `now`, by the stage's
// field table. The same events, facts and `now` give the same document. Which terminals hold a session (G1) and how full each
// session's context is (G2) are the contract's too; how big a model's window is stays TNI's judgement (`windowOf`).
import { ACTIVE_S, AT_MAX_S, BG_MAX_S, CALL_MAX_S, DELEGATE_S, MEET_S, RECENT_CALLS, WORK_RECENT_S, carriedSince, commandsOfRuns, idleWork, parksBy } from "./reader.js";
import type { Outcome } from "./contract.js";
import type { Eco } from "./shell.js";
import { COLD_MIN, windowOf, type Activity, type AgentRecord, type AgentState, type Bridge, type Doing, type FileFacts, type RunningJob } from "./agents.js";

// ---- the contract, as this consumer reads it (fields it doesn't use are ignored: the schema's rule) ----

export type ContractState = "working" | "waiting_person" | "waiting_agent" | "idle" | "ended";
export type Party = string | { kind: "address"; value: string };
/** (`agent`, `name`, `parent`: every kind but `terminals` and `open_sessions`, which are about no one agent) */
export interface ContractEvent {
  harness?: string;
  seq: number; t: number; agent?: string; name?: string | null; parent?: string | null; kind: string;
  tool?: string; op?: string | null; path?: string | null; cmd?: string | null; sub?: string | null; runs?: [string, string | null][];
  call?: string | null; bg?: boolean; waits?: "person" | "agent" | "other"; job?: "started" | "ended"; ran?: string; rans?: (string | null)[]; tails?: number[]; ecos?: (Eco | null)[];
  /** A `result` that ends its call: how long the call ran, seconds (spec 005; runs.ts), and how it ended. */
  duration_s?: number | null; outcome?: Outcome;
  /** On that `result`: a person decided its permission, so some or all of its time was a wait on them (permission.ts). */
  permission?: "person";
  state?: ContractState; from?: Party; to?: Party[]; channel?: string;
  /** `usage`: the tokens its model saw, and the model; `compact`: what fired it and the tokens before and kept; `terminals`. */
  window?: number; used?: number; model?: string | null; trigger?: "auto" | "manual" | null; pre?: number | null; post?: number | null; names?: string[] | null; ids?: string[] | null;
  /** `spend`: the assistant message's id and tokens; a `call`'s msg: the message it was made in (attribution.ts). */
  msg?: string;
  output_of?: string;
  tokens?: { input: number; output: number; cache_read: number; cache_write_5m: number; cache_write_1h: number };
}
export interface ContractContext { window?: number; used: number; model: string | null; t: number }
export interface ContractEntity {
  id: string; name: string | null; parent: string | null; started: number; ended: number | null; state: ContractState; since: number;
  context?: ContractContext | null;
}
export interface Entities { t: number; seq: number; oldest: number | null; agents: ContractEntity[]; terminals?: string[] | null; open_sessions?: string[] | null }

// ---- the memory ----

/** One call of its own, by the facts the document needs: never its text. */
interface OwnCall {
  id: string | null; t: number; tool: string; op: string | null; path: string | null; cmd: string | null; sub: string | null;
  bg: boolean;
  /** All it ran, the reader's choice of program made from them, never one of `tails` (a pipe's later stages, JJ). */
  runs: [string, string | null][];
  tails: number[];
  /** The file a shell call runs (the contract's `ran`), and the file each of its runs runs (`rans`). */
  ran?: string;
  rans?: (string | null)[];
  /** Each run's Python or Node tool (the contract's `ecos`, shell.ts ecoTool), by `runs`' index. */
  ecos?: (Eco | null)[];
  /** It reads a background job's own output (the contract's `output_of`): the job's, no place of its own. */
  output?: true;
  /** The call only waits: on a person's words, on another agent, or on nothing sent (the contract's `waits`). */
  waits: "person" | "agent" | "other" | null;
  /** Only waits by today's rule (fleet.py's `_is_wait`): Command Bridge's watch or serve. Its result isn't work. */
  parks: boolean;
  /** A parked call that said or briefed first (`say …; watch`): the say is work at its start. */
  saysFirst: boolean;
}
interface Mind {
  id: string; name: string | null; parent: string | null; started: number; ended: number | null;
  state: ContractState; stateT: number;
  /** The state before the current one, and since when it held: a state held for no time gives way to it. */
  was: { state: ContractState; t: number } | null;
  /** Its own newest calls, in the order the stream gave them, at most RECENT_CALLS; and the newest by time. */
  calls: OwnCall[]; lastCall: OwnCall | null;
  /** Its own calls with no result yet (bounded: a dead session's strays). */
  open: Map<string, OwnCall>;
  /** Results seen before their call (a stream's history can hold them so): the call is born closed. */
  closedEarly: Set<string>;
  /** Its own background jobs that count as work, by call id, and when each started. */
  jobs: Map<string, RunningJob & { ran?: string }>;
  /** Background Agent launches waiting for their receipt, the job's start. */
  launches: Map<string, OwnCall>;
  /** Its background calls that only wait (a watch run in the background), until their job ends. */
  bgWaits: Map<string, OwnCall>;
  /** Its background calls whose receipt (`job: started`) has come: open since only while their job runs, as work. */
  received: Set<string>;
  /** Newest work of its own: a call that isn't parked, a parked call's say, a result that isn't a parked call's. */
  lastWork: number;
  /** When its newest job that counted as work ended: an idle since is never before it (the file's `jobEnd`). */
  jobEnd: number;
  /** Its newest call or reply (the log's newest assistant record, as near as the stream says). */
  last: number;
  /** Its newest prompt from a person; its newest turn-ending reply. */
  prompt: number | null; reply: number | null;
  /** The newest message that reached it, from anyone, on any channel. */
  heard: number | null;
  /** Its newest brief to another agent, one meeting per pair, held MEET_S after its last line. */
  brief: { to: Party; t0: number; t: number } | null;
  /** The tokens its model last saw (its newest usage, or a newer compaction's kept tokens), and the smallest an automatic
   * compaction fired at (its window's own evidence, spec 004). */
  context: ContractContext | null; autoAt: number | null;
}
/** `terminals`: the names on the panes that hold a running agent; null when they couldn't be read, or never said. `open`: the
 *  sessions the desktop app holds open; null when its records aren't read, or never said. */
export interface Memory { minds: Map<string, Mind>; seq: number; terminals: string[] | null; open: ReadonlySet<string> | null }
export const newMemory = (): Memory => ({ minds: new Map(), seq: 0, terminals: null, open: null });

const says = (runs: [string, string | null][] | undefined) => (runs ?? []).some(([c, s]) => c === "command-bridge" && (s === "say" || s === "brief"));
const isLaunch = (tool: string) => tool === "Agent" || tool === "Task";
/** A BACKGROUND CALL THAT ONLY WAITS PLACES NOTHING (the bg-wait rule; AC11 chunk 1: a lane's background
 * `watch.py watch` was its record's doing and in its recent): it is no `doing` and not in `recent`. Command
 * Bridge's own watch parks and stays: the world reads it from `recent` for the listen loop. */
export const onlyWaitsAway = (c: { bg?: boolean; waits?: string | null; runs?: [string, string | null][] }) => !!c.bg && !!c.waits && !parksBy(c.runs);

function mindOf(mem: Memory, e: { agent: string; name?: string | null; parent?: string | null; t: number }): Mind {
  let m = mem.minds.get(e.agent);
  if (!m) {
    m = { id: e.agent, name: e.name ?? null, parent: e.parent ?? null, started: e.t, ended: null, state: "idle", stateT: -Infinity, was: null, calls: [], lastCall: null, open: new Map(),
          closedEarly: new Set(), jobs: new Map(), launches: new Map(), bgWaits: new Map(), received: new Set(), lastWork: 0, jobEnd: 0, last: 0, prompt: null, reply: null, heard: null, brief: null,
          context: null, autoAt: null };
    mem.minds.set(e.agent, m);
  }
  if (e.name) m.name = e.name;
  if (e.parent) m.parent = e.parent;
  return m;
}

/** The main session a mind belongs to: its own id, or the one whose sub-agent (at any depth) it is. */
function rootOf(mem: Memory, m: Mind): string {
  const seen = new Set<string>();
  let at = m;
  while (at.parent !== null && !seen.has(at.id)) { seen.add(at.id); const p = mem.minds.get(at.parent); if (!p) return at.parent; at = p; }
  return at.id;
}

/** The snapshot's entities by name: who exists and who launched whom. The stream names a session only on its events after
 * its name record; the snapshot always. */
export function known(mem: Memory, doc: Pick<Entities, "agents">): void {
  for (const a of doc.agents) mindOf(mem, { agent: a.id, name: a.name, parent: a.parent, t: a.started });
}

/** The snapshot whole: who exists, and their state as of its `seq`. Their calls come from the stream. */
export function seed(mem: Memory, doc: Entities): void {
  known(mem, doc);
  for (const a of doc.agents) {
    const m = mem.minds.get(a.id)!;
    m.started = a.started; m.ended = a.ended;
    // (the same state as its history's: since when the history says, a state held for no time taken out; the snapshot's
    // `since` counts that one)
    if (m.state !== a.state || !Number.isFinite(m.stateT)) { m.state = a.state; m.stateT = a.since; m.was = null; }
    if (a.context !== undefined) m.context = a.context;
  }
  if (doc.terminals !== undefined) mem.terminals = doc.terminals;
  if (doc.open_sessions !== undefined) mem.open = doc.open_sessions && new Set(doc.open_sessions);
  mem.seq = Math.max(mem.seq, doc.seq);
}

/**
 * One event of the stream into the memory, in the stream's order. `history`: an event at or before the snapshot's `seq`,
 * read only for what the snapshot doesn't carry (calls, jobs, prompts, briefs), so the snapshot's states stand.
 */
export function apply(mem: Memory, e: ContractEvent, history = false): void {
  mem.seq = Math.max(mem.seq, e.seq);
  // WHICH TERMINALS HOLD A RUNNING AGENT (G1): about no one agent. (In history the snapshot's list stands)
  if (e.kind === "terminals") { if (!history) mem.terminals = e.names ?? null; return; }
  if (e.kind === "open_sessions") { if (!history) mem.open = e.ids ? new Set(e.ids) : null; return; }
  if (!e.agent) return;
  const m = mindOf(mem, { ...e, agent: e.agent });
  switch (e.kind) {
    // HOW FULL ITS CONTEXT IS (G2, spec 004): its newest usage, or a newer compaction's kept tokens; an automatic
    // compaction's size is its window's own evidence. A count and a model id: the window is `windowOf`'s judgement
    case "usage":
      if (e.used !== undefined && e.t >= (m.context?.t ?? -Infinity)) m.context = { ...(e.window ? { window: e.window } : {}), used: e.used, model: e.model ?? null, t: e.t };
      return;
    case "compact":
      if (e.trigger === "auto" && Number.isFinite(e.pre)) m.autoAt = Math.min(m.autoAt ?? Infinity, e.pre!);
      if (Number.isFinite(e.post) && e.t >= (m.context?.t ?? -Infinity)) m.context = { used: e.post!, model: m.context?.model ?? null, t: e.t };
      return;
    case "agent_start":
      if (!history) { if (m.ended !== null && e.t >= m.ended) m.ended = null; m.started = Math.min(m.started, e.t); }
      return;
    case "agent_end":
      // ITS HARNESS EXITED (a main session's `cost-state`): every job it had started is over. (In history the snapshot says
      // who is ended: `seed` after it)
      // A SUB-AGENT'S END IS NOT ITS JOBS' (FR3, as the gatherer has it; AC11 chunk 1: a sub-agent was told
      // done 3 s after starting a live check in the background, which ran on 7 min to its own notice): its own record ends each
      if (!history) m.ended = Math.max(m.ended ?? -Infinity, e.t);
      if (m.parent) return;
      // ...AND EVERY SUB-AGENT IT RAN WHOSE END NEVER CAME ENDS WITH IT (one interrupted or killed writes none; `readLine`'s
      // rule too): a resumed session doesn't bring them back
      if (!history) for (const x of mem.minds.values()) if (x.ended === null && x.parent !== null && rootOf(mem, x) === m.id) x.ended = e.t;
      for (const [id, j] of m.jobs) if (j.t <= e.t) m.jobs.delete(id);
      for (const [id, c] of m.bgWaits) if (c.t <= e.t) m.bgWaits.delete(id);
      return;
    case "state":
      // (in history every change but an end, which the snapshot decides: a builder warming up dates its `since`s by them)
      if (e.state && e.t >= m.stateT && !(history && e.state === "ended")) {
        // A STATE HELD FOR NO TIME WAS NEVER ITS STATE (a gatherer restart's catch-up stated a working session
        // `idle` and `working` again at one moment): back to the state before it, and since when it held
        if (m.was && m.was.state === e.state && e.t === m.stateT) { m.state = m.was.state; m.stateT = m.was.t; m.was = null; return; }
        if (e.state !== m.state) m.was = { state: m.state, t: m.stateT };
        m.state = e.state; m.stateT = e.t;
      }
      return;
    case "call":
      // A SUB-AGENT RESUMED (the fold's rule): a SendMessage continues it after its end, its own log going on with no new
      // start, so a call of its own after its end is that life resumed, not ended
      if (!history && m.parent !== null && m.ended !== null && e.t > m.ended) m.ended = null;
      return call(m, e);
    case "result": return result(mem, m, e);
    case "message": return message(mem, m, e);
  }
}

function call(m: Mind, e: ContractEvent): void {
  const tool = e.tool ?? "", runs = e.runs ?? [];
  const parks = parksBy(runs) && !!e.waits;
  const c: OwnCall = { id: e.call ?? null, t: e.t, tool, op: e.op ?? null, path: e.path ?? null, cmd: e.cmd ?? null, sub: e.sub ?? null, bg: !!e.bg, runs, tails: e.tails ?? [], ...(e.ran ? { ran: e.ran } : {}), ...(e.rans ? { rans: e.rans } : {}), ...(e.ecos ? { ecos: e.ecos } : {}), ...(e.output_of ? { output: true as const } : {}), waits: e.waits ?? null, parks, saysFirst: parks && says(runs) };
  m.calls.push(c);
  if (m.calls.length > RECENT_CALLS) m.calls.shift();
  if (!onlyWaitsAway(c) && (!m.lastCall || c.t >= m.lastCall.t)) m.lastCall = c;
  m.last = Math.max(m.last, c.t);
  if (!parks || c.saysFirst) m.lastWork = Math.max(m.lastWork, c.t);
  if (c.id && m.closedEarly.delete(c.id)) return;
  if (c.id) {
    if (m.open.size > 200) m.open.clear();
    m.open.set(c.id, c);
  }
  // A BACKGROUND JOB COUNTS AS WORK (spec 002), unless it only waits (`waits`: a watch, a follower, a server); an async
  // sub-agent's job starts at its launch's receipt, as the harness says it went on
  if (c.bg && c.id && c.waits) { if (m.bgWaits.size > 200) m.bgWaits.clear(); m.bgWaits.set(c.id, c); }
  if (c.bg && c.id && !c.waits && (m.ended === null || c.t > m.ended)) {
    if (isLaunch(tool)) m.launches.set(c.id, c);
    else m.jobs.set(c.id, { tool, ...jobCommand(c), t: c.t });
  }
}

function result(mem: Memory, m: Mind, e: ContractEvent): void {
  const id = e.call ?? null, c = id ? m.open.get(id) : undefined;
  if (id && !c && e.job === undefined && !m.calls.some((x) => x.id === id)) { if (m.closedEarly.size > 200) m.closedEarly.clear(); m.closedEarly.add(id); }
  // A RUNNING COMMAND HOLDS ITS STATION UNTIL ITS RESULT (JJ: "Duration is important"): a background job's
  // receipt (`job: started`) is not its end; its end is the result that completes it (`duration_s`, or `job: ended`)
  if (id && e.job !== "started") { m.open.delete(id); m.received.delete(id); }
  if (id && e.job === "started") { if (m.received.size > 200) m.received.clear(); m.received.add(id); }
  // a notice: the job is over, no work of its own. BY ITS CALL ID IN EVERY AGENT: a sub-agent's job
  // outlives its end, so its notice may land in its parent's log; a call id names one call anywhere
  // (A COUNTED JOB'S END IS ITS AGENT'S LAST WORK for an idle since, AC11 chunk 6: `jobEnd`, the file's rule too. A
  // launch's end is its sub-agent's)
  if (e.job === "ended") {
    if (id) for (const x of mem.minds.values()) {
      const j = x.jobs.get(id);
      if (j && j.tool !== "Agent" && j.tool !== "Task") x.jobEnd = Math.max(x.jobEnd, e.t);
      x.jobs.delete(id); x.launches.delete(id); x.bgWaits.delete(id);
    }
    return;
  }
  if (!c?.parks) m.lastWork = Math.max(m.lastWork, e.t);
  const launch = id ? m.launches.get(id) : undefined;
  if (launch && e.job === "started") { m.launches.delete(id!); m.jobs.set(id!, { tool: launch.tool === "Task" ? "Task" : "Agent", command: null, sub: null, t: e.t }); }
}

function message(mem: Memory, m: Mind, e: ContractEvent): void {
  if (e.channel === "reply") { m.last = Math.max(m.last, e.t); m.reply = Math.max(m.reply ?? -Infinity, e.t); return; }
  // (anything that reaches an agent, a prompt, a sub-agent's return, a note, mail or the user's words: input after its reply)
  for (const to of e.to ?? []) if (typeof to === "string") { const r = mem.minds.get(to); if (r) r.heard = Math.max(r.heard ?? -Infinity, e.t); }
  if (e.channel === "prompt") {
    if (e.harness === "codex") m.last = Math.max(m.last, e.t);
    for (const to of e.to ?? []) if (typeof to === "string") { const r = mem.minds.get(to); if (r) r.prompt = Math.max(r.prompt ?? -Infinity, e.t); }
    return;
  }
  // A BRIEF IS A MEETING (today's `noteBrief`): a main session's note to another, one meeting per pair, extended by the
  // next line within MEET_S. Its own `command-bridge brief --lane X` is in its own log (the event is the sender's); another
  // session's message is in the receiver's, as it arrived (peer.ts: the event is the receiver's, `from` the sender), so the
  // sender's meeting starts when the message reached the other, never at a hand-over nobody read
  if (e.channel !== "note" || !e.to?.length || typeof e.from !== "string") return;
  const own = e.from === m.id, s = own ? m : mem.minds.get(e.from);
  if (!s || s.parent !== null || (!own && m.parent !== null)) return;
  const to: Party = own ? e.to[0] : m.id, b = s.brief;
  s.brief = b && sameParty(b.to, to) && e.t - b.t < MEET_S ? { ...b, t: e.t } : { to, t0: e.t, t: e.t };
}

const sameParty = (a: Party, b: Party) => (typeof a === "string" ? a === b : typeof b !== "string" && a.value === b.value);

/** A job's command, in the reader's terms; an Agent's none. */
// A BACKGROUND JOB'S CLOCK STANDS AT ITS CHAIN'S LAST COMMAND THAT DOES WORK (JJ: "the status station in the git floor had
// a timer running, but no agent on it"): its long part is its last command, as `git add -A && git status; sh build.sh`
// is the build, not the status read before it. A foreground call keeps its first (doingOf), its agent standing there
const jobCommand = (c: OwnCall) => {
  const all = commandsOfRuns(c.runs, c.tails, c.rans ?? []), r = all.at(-1);
  // (the file that stage ran, as a foreground stage's own file: `rans`; a chain of one, the call's own `ran`)
  const ran = r ? (all.length > 1 ? c.rans?.[r.run] ?? undefined : c.ran ?? c.rans?.[r.run] ?? undefined) : c.ran;
  return { command: r?.cmd ?? null, sub: r?.sub ?? null, ...(ran ? { ran } : {}) };
};

// ---- the document ----

/** What the document is built from besides the memory: Command Bridge's `/status`, parsed (C1), null with none; file facts
 * from disk; the last document, so a `since` holds. */
export interface Facts { now: number; bridge: Bridge | null; files?: FileFacts; prev?: AgentState | null; coldS?: number }

/** When a session first seen at work began it: its last prompt, or its state's last change when later; Infinity unknown. */
const firstSight = (m: Mind | undefined): number => {
  const t = Math.max(m?.prompt ?? -Infinity, m && Number.isFinite(m.stateT) ? m.stateT : -Infinity);
  return t === -Infinity ? Infinity : t;
};

const FILE_OPS: Record<string, "read" | "write"> = { read: "read", edit: "write", write: "write" };
const NO_FACTS: FileFacts = () => ({ repo: null, note: null });

/** THE FILE A COMMAND RUNS, IF IT'S IN A REPOSITORY, IS ITS TARGET (`gather`'s, JJ); outside every one it stays a command */
function ranInRepo(ran: string | undefined, files: FileFacts): { target: string; repo: string; rel?: string } | null {
  if (!ran) return null;
  const target = ran.replaceAll("\\", "/"), facts = files(target);
  return facts.repo ? { target, repo: facts.repo, ...(facts.rel ? { rel: facts.rel } : {}) } : null;
}

/** A call of the stream as the document gives it (without `open`, which is the memory's): its file, in its repository, or
 * its command. The station counter reads each call event by this too, so a call counts where the document places it. */
export function doingOf(c: { tool: string; op: string | null; path: string | null; runs: [string, string | null][]; tails?: number[]; ran?: string; rans?: (string | null)[]; ecos?: (Eco | null)[]; output?: boolean; t: number }, files: FileFacts): Doing {
  const op = c.op ? FILE_OPS[c.op] ?? null : null;
  const path = op && c.path ? c.path.replaceAll("\\", "/") : null, ran = path ? null : ranInRepo(c.ran, files);
  const facts = path ? files(path) : { repo: ran?.repo ?? null, note: null, rel: ran?.rel };
  // (a pipe's first stage that does the work, `tails`; `chain`: each command of a chain, JJ; one rule for the
  // document and the station counter, M1)
  // EACH STAGE ITS OWN FILE (a stage that runs a script stands at that script's file station, the same as stage 0
  // would): a stage whose run runs a file in a repository carries it (`rans`)
  const rans = c.rans ?? [], all = commandsOfRuns(c.runs, c.tails ?? [], rans), r = all[0];
  const stage = (x: (typeof all)[number]) => {
    const own = ranInRepo(rans[x.run] ?? undefined, files);
    const eco = c.ecos?.[x.run];
    return { command: x.cmd, sub: x.sub, ...(eco ? { eco } : {}), ...(own ? { target: own.target, repo: own.repo, ...(own.rel ? { rel: own.rel } : {}) } : {}) };
  };
  // (the Python or Node tool the chosen run started: where it is drawn, world.ts; `command`/`sub` stay the totals' words)
  const eco = r ? c.ecos?.[r.run] : undefined;
  return { tool: c.tool, target: path ?? ran?.target ?? null, repo: facts.repo, note: facts.note, ...(facts.rel ? { rel: facts.rel } : {}), command: r?.cmd ?? null, sub: r?.sub ?? null, ...(eco ? { eco } : {}), op, t: c.t,
           ...(c.output ? { output: true as const } : {}), ...(all.length > 1 ? { chain: all.map(stage) } : {}) };
}

/** Every lane's record at `now`, by the stage's field table: today's `gather`, from the contract. */
export function build(mem: Memory, { now, bridge, files = NO_FACTS, prev, coldS = COLD_MIN * 60 }: Facts): AgentState {
  const terminals = mem.terminals ? new Set(mem.terminals) : null;
  const kids = new Map<string, Mind[]>();
  for (const m of mem.minds.values()) if (m.parent) { const k = kids.get(m.parent) ?? []; k.push(m); kids.set(m.parent, k); }
  const under = (m: Mind): Mind[] => { const out: Mind[] = [], todo = [...(kids.get(m.id) ?? [])], seen = new Set<string>(); while (todo.length) { const k = todo.pop()!; if (seen.has(k.id)) continue; seen.add(k.id); out.push(k); todo.push(...(kids.get(k.id) ?? [])); } return out; };
  const allOf = (m: Mind) => [m, ...under(m)];
  const lastOf = (m: Mind) => Math.max(...allOf(m).map((x) => x.last));

  // the newest session per name, as `gather` keeps the newest log per name; a main session only (a sub-agent is never a lane)
  const best = new Map<string, Mind>();
  for (const m of mem.minds.values()) {
    if (m.parent !== null) continue;
    const k = m.name ?? m.id, b = best.get(k);
    if (!b || lastOf(m) > lastOf(b)) best.set(k, m);
  }
  const lanes = new Set([...(bridge?.lanes ?? []), ...(terminals ?? [])]);
  for (const [k, m] of best) if (now - lastOf(m) <= ACTIVE_S) lanes.add(k);
  const leadOf = new Map<string, string>();
  for (const [lead, workers] of Object.entries(bridge?.liaisons ?? {})) for (const w of workers) leadOf.set(w, lead);
  const was = new Map((prev?.agents ?? []).map((a) => [a.lane, a]));
  const nameOf = (p: Party): string | null => (typeof p === "string" ? (mem.minds.get(p)?.parent === null ? mem.minds.get(p)!.name ?? p : null) : p.value);
  // (a background call holds while its job runs, as work; one that only waits, a watch, doesn't hold its agent anywhere)
  // (nor does an async launch: its sub-agent's work is its own, the launch has no station, as `gather` has it)
  // (before its receipt a background call is open like any, as `gather` has it)
  const isOpen = (m: Mind, c: OwnCall | null) => !!c?.id && m.open.has(c.id)
    && (c.bg ? (!m.received.has(c.id) ? now - c.t < CALL_MAX_S : !c.waits && !isLaunch(c.tool) && now - c.t < BG_MAX_S) : now - c.t < CALL_MAX_S);

  const agents: AgentRecord[] = [...lanes].sort().map((lane): AgentRecord => {
    const m = best.get(lane);
    const all = m ? allOf(m) : [], subs = m ? under(m) : [];
    // (the contract's own rule: a session ends on its exit, and a later record starts it again; an end read late, older than
    // its newest call or reply, has been started over)
    const exited = !!m && m.ended !== null && !(m.last > m.ended);
    const lastWork = Math.max(0, ...all.map((x) => x.lastWork)) || null;
    // UP: a terminal holds it, or (none could be read) its log moved in the last ACTIVE_S; an exited harness is down. A session
    // the desktop app holds open is up until it goes cold, `coldS` with nothing written, the file's rule (agents.ts `appState`):
    // where terminals were read, they name it while it is (`withHeld`)
    const app = !!m && !exited && terminals === null && !!mem.open?.has(m.id), cold = app && now - lastOf(m!) > coldS;
    const up = exited ? false : terminals !== null ? terminals.has(lane) || (lastWork !== null && now - lastWork < WORK_RECENT_S) : app ? !cold : !!m && now - lastOf(m) <= ACTIVE_S;
    const call = m?.lastCall ?? null;
    const current = !!call && (now - call.t <= AT_MAX_S || isOpen(m!, call));
    // ITS SUB-AGENTS AT WORK: one called in the last DELEGATE_S, or a job one started still runs (`subsAtWork`, the file's
    // rule: AC11 chunk 6, a lane's sub-agent's shard running while it sat in a poll loop), or its own launch is open
    const subLast = Math.max(-Infinity, ...subs.map((x) => x.last));
    const launching = !!m && [...m.open.values()].some((c) => isLaunch(c.tool) && !c.bg && now - c.t < CALL_MAX_S);
    const subJobs = subs.some((x) => [...x.jobs.values()].some((j) => now - j.t < BG_MAX_S));
    const moving = now - subLast < DELEGATE_S || subJobs || launching;
    const state: ContractState = m ? m.state : "idle";
    // THE CONTRACT'S STATE IN TODAY'S FOUR WORDS. Its `waiting_person` is also a lead parked in its own Command Bridge watch,
    // waiting for the user's words: today that is idle at once (spec 002: a foreground watch only waits; live, herdr says working
    // and `gather` reads it idle, `inWatch`), its hand down. Only a question or a permission prompt (no parked watch is all
    // it has open) raises the hand. Its `waiting_agent` with nothing at work under it is a listener (`agent-mail watch`): idle
    const live = m ? [...m.open.values(), ...m.bgWaits.values()].filter((c) => now - c.t < (c.bg ? BG_MAX_S : CALL_MAX_S)) : [];
    const parked = live.some((c) => c.parks) && !live.some((c) => c.waits === "person" && !c.parks);
    // ITS TURN ENDED IN ITS REPLY: idle at once, since its last work, where FR9 holds `working` 20 s more (a
    // say, a background watch, the reply; its log and `gather` idle at the reply). Not with a call of its own open that
    // isn't a wait, a sub-agent at work, or work or anything that reached it since (a sub-agent's return wakes it: a lead
    // seen once, writing again 4 s later); an async sub-agent it launched, still running, keeps it working below (`launched`)
    // ...WHATEVER BACKGROUND SHELLS RUN, ITS OWN OR ITS SUB-AGENTS' (JJ: "If this agent is not doing anything, why do I see
    // them for twenty-five minutes on a file it is not acting on"; waiting on a background run is not acting): a shell
    // job no longer holds a turn that is over. The file's rule too (agents.ts `actOf`)
    const replied = !!m && m.reply !== null && m.reply >= m.lastWork && m.reply >= (m.heard ?? -Infinity)
      && !live.some((c) => !c.bg && !c.waits)
      && !subs.some((x) => x.state === "working" && x.ended === null);
    // A LIVE ASYNC LAUNCH IS ITS LEAD'S WORK UNTIL ITS SUB-AGENT REPORTS BACK (AC11 chunk 6):
    // fleet.py's rule, Command Bridge's lane state (`test_fleet_work.py`, "an async sub-agent is work until it reports
    // back"), and `gather`'s, closing spec 005's listed difference ("an async launch ... `gather` counts the job; FR9 has no
    // sub-agent at work"). FR9's state stays; the document's word counts the launch's job, from its receipt to its notice
    const launched = all.some((x) => [...x.jobs.values()].some((j) => (j.tool === "Agent" || j.tool === "Task") && now - j.t < BG_MAX_S));
    // (exited, or a terminal list read without it: `gather`'s `off`, idle)
    const said: Activity = !m || exited || cold || (terminals !== null && !up) ? "idle"
      : state === "working" ? (replied ? "idle" : "working")
      : state === "waiting_person" ? (parked ? "idle" : "waiting")
      // its sub-agents' work is its own (`gather`, fleet.py), delegating only with nothing current of its own (below)
      : state === "waiting_agent" ? (launching || subs.some((x) => x.state === "working" && x.ended === null) ? "working" : "idle")
      : "idle";
    // A SUB-AGENT'S END IS NOT ITS JOBS' (FR3; the FR3 slice): a job a sub-agent started runs on
    // past its end, kept in its jobs, and is its lead's sub-agents at work, as `gather` and fleet.py count it; the
    // fold leaves an ended sub-agent out of its lead's busyness, so the word counts it here, as the launch above
    // (a hand up stays up: `gather`'s blocked is blocked, its jobs or none; down, exited or out of the terminals stays idle)
    // (a sub-agent's background SHELL is no work once its lead's turn is over, as its own isn't: `replied`; a launch is)
    const word: Activity = said === "idle" && !!m && !exited && !cold && (terminals === null || up) && (launched || (subJobs && !replied)) ? "working" : said;
    // SUB-AGENTS AT WORK OUTRANK A RUNNING JOB OF ITS OWN (AC11 chunk 5): a background call held open
    // past its first AT_MAX_S is its job waiting, not current work, as in the file's reader; its sub-agents writing is
    const own = current && !(call!.bg && now - call!.t > AT_MAX_S);
    const activity: Activity = word === "working" && moving && (!own || isLaunch(call!.tool)) ? "delegating" : word;
    const before = was.get(lane);
    // IDLE SINCE ITS LAST WORK, NOT SINCE THE CONTRACT'S IDLE (its 20 s window): else every agent reaches the cafe 20 s late
    // ...AND NEVER BEFORE IT (AC11 chunk 3: a lead's two short turns fell between two builds, unseen, and the second
    // kept the first's idle since): an idle carried over moves up to work it never saw
    // ...ITS SUB-AGENTS' WORK UP TO THEIR END (`idleWork`, the file's rule too: their calls are in `lastWork`, their end isn't)
    // ...AND A COUNTED JOB'S END, ITS OWN OR A SUB-AGENT'S (`jobEnd`, the file's rule too)
    const work = idleWork(lastWork, Math.max(0, ...subs.map((x) => x.ended ?? 0), ...all.map((x) => x.jobEnd)));
    const since = carriedSince(before, activity, work)
      ?? (activity === "idle" ? work ?? (m ? lastOf(m) || now : now)
      // (on first sight, working since its last prompt, or since its state last changed if that's later: a lead driven by
      // agents' messages has one typed prompt a day back, and has worked and waited many times since)
      : before ? now : Math.min(now, firstSight(m)));
    const ranIn = (ran?: string) => ranInRepo(ran, files);
    // (`open`: its result hasn't come, a running background job's included; its `chain` is doingOf's)
    const asDoingIn = (x: Mind) => (c: OwnCall): Doing => ({ ...doingOf(c, files), open: isOpen(x, c) });
    const asDoing = asDoingIn(m!);
    const doing = activity !== "idle" && current && call ? asDoing(call) : null;
    const recentOf = (x: Mind) => x.calls.filter((c) => !onlyWaitsAway(c) && (now - c.t <= AT_MAX_S || isOpen(x, c))).reverse().map(asDoingIn(x));
    const recent = m ? recentOf(m) : [];
    // ITS LIVE SUB-AGENTS, EACH WITH ITS OWN CALLS (the owner's ruling: each is drawn as a smaller copy of its parent at its
    // own call's station, from its start to its end): every one under it at any depth, not ended; none once it has exited
    // (one the snapshot names before its first record isn't live yet: `known` makes every entity at once; one silent for
    // ACTIVE_S, the rule for a session gone quiet, is over: one killed writes no end, `gather`'s rule too)
    const subRecs = exited ? [] : subs.filter((x) => x.ended === null && x.started <= now && now - Math.max(x.last, x.started) <= ACTIVE_S).sort((a, b) => a.started - b.started || (a.id < b.id ? -1 : 1)).map((x) => {
      const c = x.lastCall, cur = !!c && (now - c.t <= AT_MAX_S || isOpen(x, c));
      return { id: x.id, started: x.started, doing: cur ? asDoingIn(x)(c!) : null, recent: recentOf(x) };
    });
    // WHAT ITS MAIN SESSION ALONE IS DOING (ruling 1: the parent shows only its own session; its sub-agents are their copies).
    // `activity` stays the lane state Command Bridge's card shares, its sub-agents' work its own; this leaves them out: a call
    // of its own open that isn't a wait or a launch, a job of its own, or, unless it is blocked on a foreground launch (doing
    // nothing itself, its copy showing the work) or has replied, its turn handed back or work of its own in the last WORK_RECENT_S
    const mine = m ? [...m.open.values()].filter((c) => !c.bg && !c.waits && !isLaunch(c.tool) && now - c.t < CALL_MAX_S) : [];
    const myJob = !!m && [...m.jobs.values()].some((j) => !isLaunch(j.tool) && now - j.t < BG_MAX_S);
    const myReply = !!m && m.reply !== null && m.reply >= m.lastWork && m.reply >= (m.heard ?? -Infinity);
    const myTurn = !!m && (m.heard ?? -Infinity) > m.lastWork && now - m.heard! < CALL_MAX_S;
    // (with no copy drawn for it and no foreground launch open, its own session is the lane's word: the lane's rule stays
    // whole wherever no copy shows its sub-agents' work)
    const involved = subRecs.length > 0 || launching;
    // (it can only be idle where the lane is at work: then idle since its own last work; else the lane's word and since)
    const laneWord: Exclude<Activity, "delegating"> = activity === "delegating" ? "working" : activity;
    const ownWord: Exclude<Activity, "delegating"> = laneWord !== "working" || !involved ? laneWord : !m || exited || !up ? "idle"
      : mine.length || myJob || (!launching && !myReply && (myTurn || now - m.lastWork < WORK_RECENT_S)) ? "working" : "idle";
    const ownWork = idleWork(m?.lastWork || null, m?.jobEnd ?? 0);
    const ownSince = ownWord === laneWord ? since : carriedSince(before?.own, ownWord, ownWork) ?? ownWork ?? since;
    const jobs = up && m ? all.flatMap((x) => [...x.jobs.values()]).filter((j) => now - j.t < BG_MAX_S).sort((a, b) => a.t - b.t).map(({ ran, ...j }) => ({ ...j, ...ranIn(ran) })) : [];
    // ITS OPEN BACKGROUND WAITS, BESIDE ITS JOBS (the file reader's `bgWaits`): shaped as a job, by the same window
    const waits = up && m ? all.flatMap((x) => [...x.bgWaits.values()]).filter((c) => now - c.t < BG_MAX_S).sort((a, b) => a.t - b.t)
      .map((c) => { const { ran, ...w } = { tool: c.tool, ...jobCommand(c), t: c.t }; return { ...w, ...ranIn(ran) }; }) : [];
    // A CLIP WAITING TO PLAY IS NOT WORK (spec 002 FR2a): its own fact, and talking or listening wins over it
    const talk = bridge?.speakers.includes(lane) ? "speaking" as const : bridge?.live === lane && bridge.heSpeaks ? "listening" as const : null;
    const voice = talk ?? ((bridge?.held[lane] ?? 0) > 0 ? "held" as const : null);
    return { lane, up, lead: leadOf.get(lane) ?? null, leads: lane in (bridge?.liaisons ?? {}), activity, since, doing, recent, voice, briefing: null, jobs, waits,
             context: m?.context ? { used: m.context.used, window: m.context.window ?? windowOf(m.context.model, m.context.used, m.autoAt) } : null,
             own: { activity: ownWord, since: ownSince }, subs: subRecs };
  });

  // A BRIEF IS BETWEEN TWO AGENTS (`gather`'s pairing): the briefer says to whom, the briefed from whom, unless it is
  // briefing someone itself. A recipient no lane goes by is no meeting
  const byLane = new Map(agents.map((a) => [a.lane, a]));
  for (const a of agents) {
    const b = best.get(a.lane)?.brief, to = b ? nameOf(b.to) : null;
    if (b && to && now - b.t < MEET_S && to !== a.lane && byLane.has(to)) a.briefing = { with: to, dir: "to", t: b.t0, said: b.t };
  }
  for (const a of agents) {
    const other = a.briefing?.dir === "to" ? byLane.get(a.briefing.with) : null;
    if (other && other.briefing?.dir !== "to" && (!other.briefing || other.briefing.t < a.briefing!.t)) other.briefing = { with: a.lane, dir: "from", t: a.briefing!.t };
  }
  return { t: now, agents };
}
