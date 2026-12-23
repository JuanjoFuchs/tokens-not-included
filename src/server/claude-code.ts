// The Claude Code adapter (spec 005 FR4): one line of a session's log, or of a sub-agent's transcript beside it, into
// generic events. The only place that knows Claude Code's records. Tolerant by design: the log format is not a contract.
// It reads only tool names, file paths, a command's programs and subcommands, ids, times and lengths (FR7): never a
// prompt, a reply, a file's contents, a command's arguments or its output.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import CHANNELS from "./channels.json";
import type { Channel, Draft, Op, Outcome, Party, Waits } from "./contract.js";
import { personDecided } from "./permission.js";
import { fileAt, listens, parseCommand, ranFile, ransOf, unnamed } from "./reader.js";
import { canonPath, cpLen, gitSubIn, inputLen, lookedPaths, normalizeStages, pyJsonLen, readPaths, resultLen, shellSearches } from "./shell.js";
import { declaresIn } from "./declared.js";
import { TASK_OUTPUT } from "./kinds.js";
import { peerOf } from "./peer.js";
import { TOOLS } from "./tools.js";

export const HARNESS = "claude-code";

export interface ChannelRow {
  tool?: string; cmd?: string; sub?: string | null; waits?: Waits;
  message?: { on: "call" | "result"; channel: Channel; to?: "person"; toFlag?: string; toInput?: string; toName?: string; from?: "person"; when?: string };
}
/** `marks`: a command line that runs `git <git>` (each one, in the directory it runs in), or failing that holds `contains`
 * (in the call's own directory), is a run that also carries `mark` (`commit: true`, and `commit_dirs`). */
export type MarkRow = { git: string; mark: "commit" } | { contains: string; mark: "commit" };
export interface ChannelTable { rows: ChannelRow[]; marks?: MarkRow[] }
// (channels.json holds the public tools' rows; a user's `TNI_TOOLS` adds rows and marks for their own, tools.ts)
const PUBLIC_CHANNELS = CHANNELS as ChannelTable;
export const DEFAULT_CHANNELS: ChannelTable = {
  rows: [...PUBLIC_CHANNELS.rows, ...TOOLS.channels], marks: [...(PUBLIC_CHANNELS.marks ?? []), ...TOOLS.marks],
};

/** The directory each commit a command line makes landed in (null where none is known), one per commit, as fleet.py's
 * `commits_in` and a mark row's text count them: every `git` row's subcommand where it runs, else a
 * `contains` row's text in the call's own directory. Empty: no commit. */
export function commitDirs(marks: MarkRow[], command: string, cwd: string | null): (string | null)[] {
  const landed = marks.flatMap((r) => ("git" in r ? gitSubIn(command, cwd, r.git) : []));
  if (landed.length) return landed;
  return marks.some((r) => "contains" in r && command.includes(r.contains)) ? [cwd] : [];
}

/** A call that hasn't had its result yet, or a background job (or async sub-agent) that hasn't ended. */
/** `done`: a background job's real end, its queue record, kept until its notice is handed over (what it said reaches the
 * agent then). */
interface OpenCall { tool: string; t: number; bg: boolean; rows: number[]; job?: true; done?: number }
/** Everything the adapter remembers about one log between lines: plain JSON, so the gatherer can keep it across restarts. */
export interface LogState {
  codex?: import("./codex.js").CodexState;
  agent: string; parent: string | null; sub: boolean; name: string | null; type: string | null; desc: string | null;
  /** `name` is reader.ts `unnamed()`'s, not its own: a title it is given replaces it. Optional: an older cursor has none. */
  madeUpName?: boolean;
  started: boolean; down: boolean; lastT: number | null;
  calls: Record<string, OpenCall>;
  /** A background job's task id, from its receipt -> the call that started it. */
  jobs: Record<string, string>;
  /** An async sub-agent's id, from its launch receipt -> the call that launched it. */
  agents: Record<string, string>;
  /** A result read before its call (the call's id -> its end), for the call when it comes: then closed at once. */
  early?: Record<string, { t: number; chars: number | null; outcome: Outcome }>;
  /** Notices handled lately, by task, call and status -> when: the harness can deliver one twice (a prompt and an
   * attachment, milliseconds apart). Optional: a cursor from before this field has none. */
  notices?: Record<string, number>;
  /** Calls its harness's exit left open, already given their `abandoned` result -> when: the result the harness writes for
   * them on its return is no second end. Optional, as `notices`. */
  abandoned?: Record<string, number>;
  /** Calls already given their one end -> when: any later end of the same call is dropped. Optional, as `notices`. */
  closed?: Record<string, number>;
  /** The last `usage` it gave: a record with the same is no new event. */
  usage?: { used: number; model: string | null };
  /** The messages it has given a `spend` for, by id, newest last: a streamed message's later records give none. Kept short
   * (SPENT_KEEP): a message's records come together. Optional: a cursor from before this field has none. */
  spent?: string[];
  /** Each background job's launching call, by job id, kept after it ends: its output file's reads are that call's. */
  outputs?: Record<string, string>;
}

/** A LOG IDLE PAST BG_MAX_S FORGETS ITS CALLS, AND WHAT IT KEPT ONLY FOR A MOMENT AFTER: its open calls, jobs and launches
 * (a job past that is forgotten), the notices handled (a second delivery comes milliseconds after the first) and the
 * results read before their call (kept EARLY_KEPT_S). A notice's marks go too: a copy's lasts NOTICE_COPY_S, the next
 * notice drops any over an hour old, and a second end a launch's `launch-ended` mark would stop is one `closed` stops as
 * well (every end passes it, adaptLine). What marks an end already given stays,
 * however late a second one comes: `closed` and `abandoned` (the harness writes those calls' results whenever the
 * session comes back, days later too); forgotten, a second end reads as a new one. `outputs` stays too (capped at
 * OUTPUTS_KEEP). */
export function forgetIdle(st: LogState): void {
  st.calls = {}; st.jobs = {}; st.agents = {};
  delete st.early; delete st.notices;
}

/** A main session's log (`agent` its session id), or a sub-agent's (its id, its parent's, and what its launch said). */
export function newLogState(agent: string, sub: { parent: string; type?: string | null; desc?: string | null } | null = null): LogState {
  return { agent, parent: sub?.parent ?? null, sub: !!sub, name: null, type: sub?.type ?? null, desc: sub?.desc ?? null, started: false, down: false, lastT: null,
           calls: {}, jobs: {}, agents: {} };
}

const FILE_TOOLS: Record<string, { op: "read" | "edit" | "write"; key: string }> = {
  Read: { op: "read", key: "file_path" }, Edit: { op: "edit", key: "file_path" }, MultiEdit: { op: "edit", key: "file_path" },
  Write: { op: "write", key: "file_path" }, NotebookEdit: { op: "edit", key: "notebook_path" },
};
const OPS: Record<string, Op> = { Bash: "run", PowerShell: "run", Grep: "search", Glob: "search", WebFetch: "fetch", WebSearch: "fetch", Agent: "launch", Task: "launch" };
const SHELLS = new Set(["Bash", "PowerShell"]);
const AGENT_ID = /^a[0-9a-f]{16}$/;
const NOTICE_COPY_S = 60;
/** How many message ids a log's state keeps for `spend`'s once-only: a message's records come one after another. */
const SPENT_KEEP = 32;
/** How many background jobs' output files a log's state remembers, for `output_of`: a watch is re-armed every few minutes. */
const OUTPUTS_KEEP = 64;
// (a background job's output file, the harness's `tasks/<id>.output`: kinds.ts TASK_OUTPUT, the file reader's too)
const LAUNCHERS = new Set(["Agent", "Task"]);
/** Tools that always run in the background, flag or not: a Monitor's watcher sends its lines back as notices. */
const BACKGROUND_TOOLS = new Set(["Monitor"]);
/** The non-shell tools with a command box of their own (fleet.py's search, web and agent boxes), sized as fleet.py sizes their
 * input, `len(json.dumps(input))`. */
const BOXED = new Set(["Glob", "Grep", "WebSearch", "WebFetch", "Agent", "Task"]);
const HARNESS_TAG = /^<(task-notification|local-command-\w+|command-name|command-message|command-args|system-reminder|bash-input|bash-stdout|bash-stderr|user-prompt-submit-hook)>/;
// a harness's copy of a message it already logged (`api-request-blob` holds each message again, untimestamped): fleet.py
// counts those calls twice; one call is one event
export const COPIES = new Set(["api-request-blob", "api-request", "api-request-shape"]);

const textOf = (c: unknown): string =>
  typeof c === "string" ? c : Array.isArray(c) ? c.map((b: any) => (b && typeof b === "object" && typeof b.text === "string" ? b.text : "")).join("\n") : "";

const flagValues = (command: string, flag: string): string[] => {
  const esc = flag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return [...command.matchAll(new RegExp(`(?:^|\\s)${esc}(?:=|\\s+)["']?([^\\s"';|&]+)`, "g"))].map((m) => m[1]);
};

// HOW A CALL ENDED (spec 005, JJ): the harness's own words for a person stopping it or refusing it, and for a
// call its session ended under (written when the session comes back)
const INTERRUPTED = /\[Request interrupted by user|The user doesn't want to proceed with this tool use/;
const SESSION_ENDED = "[Tool call interrupted: the session ended before";
const JOB_ORPHANED = "did not finish before the previous session ended";
const byStatus = (status: string | null, text: string): Outcome =>
  text.includes(JOB_ORPHANED) ? "abandoned" : status === "completed" ? "ok" : status === "failed" ? "error" : "interrupted";
/** Seconds from a call to `at`, to the millisecond; null when the call wasn't read. */
const took = (c: { t: number } | undefined, at: number): number | null => (c ? Math.round((at - c.t) * 1000) / 1000 : null);

/** A task notification the harness delivered (a background job's or an async sub-agent's end): its ids and status. Read
 * where the harness first records it, its queue (`enqueue`), which is the job's real end: the prompt or attachment that
 * hands it to the model can come long after, once the turn is over (a watch: 2.7 s, then 4 s more). */
function notification(o: any): { task: string | null; call: string | null; status: string | null; text: string; queued: boolean } | null {
  const text = o.type === "attachment" ? String(o.attachment?.prompt ?? o.attachment?.content ?? "") : o.type === "user" ? textOf(o.message?.content)
    : o.type === "queue-operation" && o.operation === "enqueue" ? String(o.content ?? "") : "";
  // (handed to a sub-agent, a notice comes after the harness's preface, "[SYSTEM NOTIFICATION - NOT USER INPUT] ...": taken
  // as a notice from its tag on; any other text before the tag is a person's, quoting one, and no notice)
  const at = text.indexOf("<task-notification>");
  if (at < 0) return null;
  const before = text.slice(0, at).trim();
  if (before && !before.startsWith("[SYSTEM NOTIFICATION")) return null;
  const tag = (k: string) => new RegExp(`<${k}>([^<]*)</${k}>`).exec(text.slice(at))?.[1] ?? null;
  return { task: tag("task-id"), call: tag("tool-use-id"), status: tag("status"), text, queued: o.type === "queue-operation" };
}

/**
 * One raw line into its events; `st` carries what earlier lines said. Pure but for `listens`, the agent-state rule that
 * reads a background script's own text to tell a timer from work (spec 002).
 */
export function adaptLine(st: LogState, line: string, table: ChannelTable = DEFAULT_CHANNELS): Draft[] {
  let record;
  try { record = JSON.parse(line); } catch { return []; }
  return adaptRecord(st, record, table);
}

/** The shared tool projection includes station, job, message and commit rules. */
export function adaptRecord(st: LogState, record: unknown, table: ChannelTable = DEFAULT_CHANNELS): Draft[] {
  const out = adaptOne(st, record, table);
  // A CALL ENDS ONCE: a second source of its end, a stop's then the harness's `killed` notice, is
  // none; the first, with its duration, stands
  if (!out.some(completes)) return out;
  const closed = (st.closed ??= {});
  const kept = out.filter((e) => {
    if (!completes(e) || !e.call) return true;
    if (closed[e.call] !== undefined) return false;
    closed[e.call] = e.t;
    return true;
  });
  const ids = Object.keys(closed);
  if (ids.length > CLOSED_KEPT) for (const id of ids.slice(0, ids.length - CLOSED_KEPT)) delete closed[id];
  return kept;
}
const completes = (e: Draft) => e.kind === "result" && e.job !== "started" && e.job !== "handed";

/** A SUB-AGENT'S JOB ENDS IN ITS SESSION'S QUEUE (TNI's stage 4 live): a background job's end, queued in a session's
 * log for a job this log didn't start: its task and call ids, so the gatherer can hand it to the sub-agent's log that did.
 * The sub-agent's own copy comes only at the hand-over (a sub-agent's `git archive`: queued, then written to its log only
 * after its next record, minutes later), so read from there the job ran on 165 s. Null for any other line, and for a sub-agent's own
 * end (its notice names its parent, and its queue can be another agent's than its launcher's). */
export function queuedForOther(st: LogState, line: string): { task: string | null; call: string | null } | null {
  if (st.sub || !line.includes("queue-operation") || !line.includes("<task-notification>")) return null;
  let o: any;
  try { o = JSON.parse(line); } catch { return null; }
  const note = o?.type === "queue-operation" ? notification(o) : null;
  if (!note?.queued || !note.status || note.status === "running" || note.status === "pending") return null;
  if (note.task && (st.agents[note.task] || AGENT_ID.test(note.task))) return null;
  if ((note.call && st.calls[note.call]) || (note.task && st.jobs[note.task])) return null;
  return note.task || note.call ? { task: note.task, call: note.call } : null;
}
/** Whether this log started the job a queued notice names: its receipt read, the job not ended. */
export const ownsJob = (st: LogState, ids: { task: string | null; call: string | null }): boolean =>
  !!((ids.task && st.jobs[ids.task]) || (ids.call && st.calls[ids.call]?.job));
/** Another log's queue line, read into the log that owns its job: the job's end, as its own queue record would give it. Its
 * time is no record of this log's (its last record stays its own: a sub-agent's end is stamped there). */
export function adaptQueued(st: LogState, line: string, table: ChannelTable = DEFAULT_CHANNELS): Draft[] {
  const last = st.lastT;
  const out = adaptLine(st, line, table);
  st.lastT = last;
  return out;
}

/** A TaskStop's end of a background job this log started (its task id from the job's receipt): interrupted, at the stop. */
function stopJob(st: LogState, task: string, t: number): Draft[] {
  const jc = st.jobs[task];
  if (!jc) return [];
  delete st.jobs[task];
  const c = st.calls[jc];
  delete st.calls[jc];
  return [{ t, agent: st.agent, name: st.name, parent: st.parent, kind: "result", call: jc, chars: null, job: "ended", duration_s: took(c, t), outcome: "interrupted" }];
}
/**
 * A TASKSTOP OF ANOTHER LOG'S JOB: a lead stopping a background job its sub-agent
 * started, or the other way round. The task id names no job or sub-agent of this log's, so it goes, as a queued notice
 * does, to the log under the same session that started the job (`ownsJob`). Each such stop in an assistant record: its
 * task id and time.
 */
export function stoppedForOther(st: LogState, line: string): { task: string; t: number }[] {
  if (!line.includes('"TaskStop"')) return [];
  let o: any;
  try { o = JSON.parse(line); } catch { return []; }
  if (o?.type !== "assistant" || !Array.isArray(o.message?.content)) return [];
  const t = Date.parse(o.timestamp) / 1000;
  if (!Number.isFinite(t)) return [];
  return o.message.content
    .filter((b: any) => b?.type === "tool_use" && b.name === "TaskStop" && b.input?.task_id)
    .map((b: any) => String(b.input.task_id))
    .filter((task: string) => !st.jobs[task] && !st.agents[task] && !AGENT_ID.test(task))
    .map((task: string) => ({ task, t }));
}
/** Another log's stop, read into the log that started the job: its end, once (a second end of the call is dropped). Its
 * time is no record of this log's. */
export function adaptStop(st: LogState, task: string, t: number): Draft[] {
  const call = st.jobs[task];
  if (!call || st.closed?.[call] !== undefined) return [];
  (st.closed ??= {})[call] = t;
  return stopJob(st, task, t);
}
/**
 * A MAIN SESSION'S HARNESS IS GONE: its exit record (`cost-state`), or the gatherer's word that it died without one
 * (taken over by a newer session of its name, or its process gone). EVERY CALL STILL OPEN ENDS WITH IT, ABANDONED, at its
 * last record: its result can't come (the result the harness writes on its return, "the session ended before this
 * call's result was recorded", is no output and no second end). Then its end. Once: a later exit record adds nothing, and
 * a record after it is the harness come back (`adaptOne`'s start).
 */
export function harnessGone(st: LogState): Draft[] {
  if (st.sub || !st.started || st.down || st.lastT === null) return [];
  st.down = true;
  const at = st.lastT, gone: Draft[] = [];
  const base = (kind: Draft["kind"]): Draft => ({ t: at, agent: st.agent, name: st.name, parent: st.parent, kind });
  const left = (st.abandoned ??= {});
  for (const [id, c] of Object.entries(st.calls)) {
    if (c.done !== undefined) continue;          // a job already ended at its queue record, its notice not handed over
    gone.push({ ...base("result"), call: id, chars: null, ...(c.job ? { job: "ended" as const } : {}), duration_s: took(c, at), outcome: "abandoned" });
    left[id] = at;
  }
  for (const [id, when] of Object.entries(left)) if (at - when > 7 * 24 * 3600) delete left[id];
  st.calls = {}; st.jobs = {}; st.agents = {};
  return [...gone, base("agent_end")];
}

/**
 * THE SESSIONS CLAUDE CODE IS RUNNING, BY ITS OWN UNDOCUMENTED FILE (a dependency on the harness, not a contract):
 * `<home>/sessions/<pid>.json`, one per running process, holding at least `pid` (a number) and `sessionId` (a string).
 * `byId`: each session id with a file of that shape -> its pid. `unread`: the pids (by file name) whose file is there but
 * can't be read: Claude Code writes it in place, so a read can land on it empty or cut off mid-write, and that is still a
 * running session's file. Null when the home has no sessions folder: nothing can be said of any session's process. A
 * readable file of another shape is skipped, so a harness that changes the file closes nothing.
 * (Its `procStart` would tell a reused pid apart, but no portable call reads a process's start time: a reused pid reads as
 * still running, which keeps a session open, never closes a live one.)
 */
export function runningSessions(home: string): { byId: Map<string, number>; unread: Set<number> } | null {
  const dir = join(home, "sessions");
  let names: string[];
  try { names = readdirSync(dir); } catch { return null; }
  const byId = new Map<string, number>(), unread = new Set<number>();
  for (const n of names) {
    const m = /^(\d+)\.json$/.exec(n);
    if (!m) continue;
    let o: any;
    try { o = JSON.parse(readFileSync(join(dir, n), "utf8")); } catch { unread.add(Number(m[1])); continue; }
    if (o && typeof o.sessionId === "string" && o.sessionId && Number.isInteger(o.pid) && o.pid > 0) byId.set(o.sessionId, o.pid);
  }
  return { byId, unread };
}

/** Whether a process with this pid runs, on any system: signal 0 asks without sending. Only "no such process" says no
 * (a process of another user's answers EPERM, and anything unknown counts as running). */
export function pidRuns(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code !== "ESRCH"; }
}

const EARLY_KEPT_S = 600;    // a result read before its call waits this long for it (CALL_MAX_S): its call comes next, if at all
const CLOSED_KEPT = 2000;      // a second end comes seconds after the first (a stop, then its notice): not thousands of calls

function adaptOne(st: LogState, o: any, table: ChannelTable): Draft[] {
  if (!o || typeof o !== "object" || COPIES.has(o.type)) return [];
  const base = (t: number, kind: Draft["kind"]): Draft => ({ t, agent: st.agent, name: st.name, parent: st.parent, kind });
  // ITS NAME IS ITS OWN EVENT (AC11 chunk 1: an agent named minutes before its next event of its own was listed
  // by its session id until then): a new name, at its last record's time (the line has none); before any record, the first
  // record's events carry it
  if (o.type === "agent-name" && o.agentName && !st.sub) {
    const name = String(o.agentName), changed = name !== st.name;
    st.name = name;
    st.madeUpName = false;
    return changed && st.lastT !== null ? [base(st.lastT, "name")] : [];
  }
  // A SESSION NOBODY NAMED (reader.ts `unnamed`): its project and the start of its id, from its first record that says
  // where it runs, until a name of its own comes (the agent-name above, or a title, which then says so as an event)
  if (o.type === "custom-title" && o.customTitle && !st.sub) {
    if (st.name !== null && !st.madeUpName) return [];
    const name = String(o.customTitle), changed = name !== st.name;
    st.name = name;
    st.madeUpName = false;
    return changed && st.lastT !== null ? [base(st.lastT, "name")] : [];
  }
  if (!st.sub && st.name === null && typeof o.cwd === "string" && o.cwd) {
    st.name = unnamed(o.cwd, st.agent);
    st.madeUpName = true;
  }
  // ITS HARNESS EXITED: the untimestamped `cost-state` it writes going down (spec 002's restart marker)
  if (o.type === "cost-state") return harnessGone(st);
  const t = Date.parse(o.timestamp) / 1000;
  if (!Number.isFinite(t)) return [];
  const out: Draft[] = [];
  const message = (from: Party, to: Party[], channel: Channel, chars: number | null): Draft => ({ ...base(t, "message"), from, to, channel, chars });
  // its first record, or the first after its harness came back
  if (o.type !== "queue-operation" && (!st.started || st.down)) {
    st.started = true; st.down = false;
    out.push({ ...base(t, "agent_start"), type: st.type, desc: st.desc });
    if (st.sub && st.parent) {
      out.push(message(st.parent, [st.agent], "spawn", o.type === "user" ? cpLen(textOf(o.message?.content)) : null));
    }
  }
  const before = st.lastT;          // its last record before this one: when a session that ended under a call last wrote
  st.lastT = Math.max(st.lastT ?? t, t);
  const rowsOf = (tool: string, runs: [string, string | null][]) =>
    table.rows.map((r, i) => [r, i] as const).filter(([r]) => (r.tool ? r.tool === tool : runs.some(([c, s]) => r.cmd === c && (r.sub === undefined || r.sub === s))));
  /** A call is over: its result-side messages, if its rows have any and its result is one (`when`). */
  const resultMessages = (c: OpenCall | undefined, chars: number | null, text: string) => {
    for (const i of c?.rows ?? []) {
      const m = table.rows[i]?.message;
      if (m?.on === "result" && (!m.when || new RegExp(m.when).test(text.trimStart()))) out.push(message(m.from ?? "person", [st.agent], m.channel, chars));
    }
  };
  const childEnded = (child: string, returned: number | null) => {
    out.push({ ...base(t, "agent_end"), agent: child, name: null, parent: st.agent });
    if (returned !== null) out.push(message(child, [st.agent], "return", returned));
  };

  // A COMPACTION, with what it kept (spec 005 stage 4, G2: TNI's context fill reads it, as spec 004 FR1 does): its trigger
  // and its tokens before and after, numbers only
  if (o.type === "system" && o.subtype === "compact_boundary") {
    const m = o.compactMetadata && typeof o.compactMetadata === "object" ? o.compactMetadata : {};
    const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    return [...out, { ...base(t, "compact"), trigger: m.trigger === "auto" || m.trigger === "manual" ? m.trigger : null, pre: n(m.preTokens), post: n(m.postTokens) }];
  }

  if (o.type === "assistant") {
    const content = Array.isArray(o.message?.content) ? o.message.content : [];
    // WHAT ITS MODEL LAST SAW (G2, spec 004 FR1's reading): a main session's message's input, cache-read and cache-creation
    // tokens, and the model it names; once per change (a message is logged as several records, each with its usage)
    const u = o.message?.usage, model = o.message?.model;
    if (!st.sub && u && typeof u === "object" && model !== "<synthetic>") {
      const used = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
      const named = typeof model === "string" ? model : null;
      if (st.usage?.used !== used || st.usage?.model !== named) {
        st.usage = { used, model: named };
        out.push({ ...base(t, "usage"), used, model: named });
      }
    }
    // EVERY MESSAGE'S SPEND, ONCE (the overlays' attribution, JJ; tests/gatherer.test.ts "spend:"): its
    // token split and model, the first record of its id, a sub-agent's too; the harness's synthetic ones cost nothing
    const msg = typeof o.message?.id === "string" ? o.message.id : null;
    if (msg && u && typeof u === "object" && model !== "<synthetic>" && !(st.spent ?? []).includes(msg)) {
      const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
      const w1h = n(u.cache_creation?.ephemeral_1h_input_tokens), w = n(u.cache_creation_input_tokens);
      out.push({ ...base(t, "spend"), msg, model: typeof model === "string" ? model : null,
                 tokens: { input: n(u.input_tokens), output: n(u.output_tokens), cache_read: n(u.cache_read_input_tokens), cache_write_5m: Math.max(0, w - w1h), cache_write_1h: w1h } });
      st.spent = [...(st.spent ?? []), msg].slice(-SPENT_KEEP);
    }
    for (const b of content) {
      if (b?.type !== "tool_use") continue;
      const name = String(b.name), inp = b.input && typeof b.input === "object" ? b.input : {}, id: string | null = b.id ?? null;
      const shell = SHELLS.has(name), command = shell ? String(inp.command ?? "") : "";
      const file = FILE_TOOLS[name], raw = file ? inp[file.key] : null;
      // (a script's subcommand only when the script, found from the call's folder, declares it: declared.ts)
      const { runs, tails, ecos } = shell ? normalizeStages(command, declaresIn(typeof o.cwd === "string" ? o.cwd : null)) : { runs: [], tails: [], ecos: [] };
      const rows = rowsOf(name, runs);
      // (an Agent call's flag is the string; a Monitor runs in the background with no flag, tests/monitor-waits.test.ts)
      const bg = inp.run_in_background === true || inp.run_in_background === "true" || BACKGROUND_TOOLS.has(name);
      // (a sub-agent launched in the background is work done, not a wait: its own entity carries what follows)
      // (a message the table names is no wait for what its text says: a brief had the word in it)
      const waits = bg && LAUNCHERS.has(name) ? undefined : rows.find(([r]) => r.waits)?.[0].waits ?? (shell && !rows.length && listens(command) ? "other" : undefined);
      const landed = shell ? commitDirs(table.marks ?? [], command, typeof o.cwd === "string" ? o.cwd : null) : [];
      const call: Draft = { ...base(t, "call"), tool: name, op: OPS[name] ?? file?.op ?? null, path: raw ? canonPath(String(raw)) : null,
        cmd: runs[0]?.[0] ?? null, sub: runs[0]?.[1] ?? null, runs, chars: file && file.op !== "read" ? inputLen(name, inp) : shell ? cpLen(command) : BOXED.has(name) ? pyJsonLen(inp) : null, call: id, bg };
      if (waits) call.waits = waits;
      if (msg) call.msg = msg;   // (the message it was made in: its cost lands here)
      // WHERE A LOOK LANDS (the overlay-8 placement gaps; tests/gatherer.test.ts "placement:"): reading a
      // background command's output is that command's (`output_of`, its launch's call); a shell line that only looks at a
      // file (grep, sed -n, cat) reads it; a Grep of one file reads that file
      const cwd0 = typeof o.cwd === "string" ? o.cwd : null;
      const looked = shell && !runs.length ? lookedPaths(command, cwd0) : [];
      const outputOf = [raw ? String(raw) : null, ...looked].map((p) => (p ? TASK_OUTPUT.exec(p)?.[1] : undefined)).find((k) => k && st.outputs?.[k]);
      if (outputOf) call.output_of = st.outputs![outputOf];
      else if (looked.length) {
        const f = looked.map(fileAt).find((x) => x);
        if (f) { call.path = canonPath(f); call.op = "read"; }
      } else if (name === "Grep" && typeof inp.path === "string") {
        const f = fileAt(inp.path);
        if (f) { call.path = canonPath(f); call.op = "read"; }
      }
      // EVERY FILE A SHELL LINE LOOKS AT REACHES THE STREAM (one stream feeds every view): each file its looking
      // commands name that is there, whole, once, beside whatever else the line runs. Where the agent stands is still `path`,
      // the first file of a line that does nothing but look; a pipe's later stage reads the stage before it, no file; and a
      // background job's output file is that job's, never a read of its own, whatever else the line runs (shell.ts readPaths
      // leaves out a redirect's target, an in-place edit and a search's pattern)
      const ownOutput = (p: string) => { const k = TASK_OUTPUT.exec(p)?.[1]; return !!k && !!st.outputs?.[k]; };
      // (once each: a Windows path by its letters whatever their case, as that system names one file so)
      const once = new Set<string>();
      const reads = shell ? readPaths(command, cwd0).filter((p) => !ownOutput(p)).map(fileAt).filter((f): f is string => !!f).map(canonPath)
        .filter((p) => { const k = /^[A-Za-z]:/.test(p) ? p.toLowerCase() : p; if (once.has(k)) return false; once.add(k); return true; }) : [];
      if (reads.length) call.reads = reads;
      if (tails.length) call.tails = tails;
      // THE TOOL EACH RUN STARTED, BY ITS ECOSYSTEM (shell.ts ecoTool): where Python's and Node's tools stand, for display;
      // only when one has one, by each run's index (`runs` stay fleet.py's)
      if (ecos.some(Boolean)) call.ecos = ecos;
      // FLEET.PY'S NEWER COMMAND BOXES (found regenerating AC3's golden): the searches a shell line runs, and a sub-agent
      // launch's type (its box's sub; never its description). A name only when it is one (as in fleet.py: a list or a
      // number in a malformed log would become a box)
      const searches = shell ? shellSearches(command) : [];
      if (searches.length) call.searches = searches;
      if (name === "Agent" || name === "Task") { const k = typeof inp.subagent_type === "string" ? inp.subagent_type.trim() : ""; if (k) call.subagent_type = k; }
      if (landed.length) { call.commit = true; call.commit_dirs = landed; }
      // (the file it runs, from this record's own folder, if it's there: JJ, a repo's commands on its floor)
      const cwd = typeof o.cwd === "string" ? o.cwd : null;
      const ran = shell ? ranFile(parseCommand(command)?.ran, cwd) : undefined;
      if (ran) call.ran = ran;
      // (and the file each of its runs runs, for a chain's later stages)
      const rans = shell && runs.length > 1 ? ransOf(command, runs, cwd) : [];
      if (rans.some((r) => r !== null)) call.rans = rans;
      out.push(call);
      const sent = shell ? cpLen(command) : cpLen(JSON.stringify(inp));
      const seen: Record<number, number> = {};
      for (const [r, i] of rows) {
        const m = r.message;
        if (m?.on !== "call") continue;
        const k = (seen[i] = (seen[i] ?? -1) + 1);
        const raw = m.toFlag ? flagValues(command, m.toFlag)[k] ?? flagValues(command, m.toFlag)[0] : m.toInput && inp[m.toInput] != null ? String(inp[m.toInput]) : undefined;
        // what the sender wrote, and the agent name in it where the table's `toName` finds one: the gatherer resolves it
        const name = raw !== undefined && m.toName ? new RegExp(m.toName).exec(raw)?.[0] : undefined;
        const to: Party[] = m.to === "person" ? ["person"] : raw ? [{ kind: "address", value: raw, ...(name ? { name } : {}) }] : [];
        if (to.length) out.push(message(st.agent, to, m.channel, sent));
      }
      // A RESULT ALREADY READ CLOSES IT (AC11 chunk 2: the replay wrote an agent's say call after its own result, and
      // the call stayed open, holding it at work for CALL_MAX_S): its end again, after it, so a reader that met the result
      // first, with no call to close, closes it now
      const early = id ? st.early?.[id] : undefined;
      if (id && early) {
        delete st.early![id];
        delete st.closed?.[id];
        out.push({ ...base(early.t, "result"), call: id, chars: early.chars, duration_s: Math.max(0, early.t - t), outcome: early.outcome });
      } else if (id) {
        if (Object.keys(st.calls).length > 500) for (const [k, c] of Object.entries(st.calls)) if (t - c.t > 6 * 3600) delete st.calls[k];
        st.calls[id] = { tool: name, t, bg, rows: rows.filter(([r]) => r.message?.on === "result").map(([, i]) => i) };
      }
      // A STOP IS AN END: a sub-agent's (its id is the task id) or a background job's
      if (name === "TaskStop" && inp.task_id) {
        const task = String(inp.task_id);
        if (st.agents[task] || AGENT_ID.test(task)) {
          childEnded(task, null);
          const launch = st.agents[task];
          if (launch) {
            out.push({ ...base(t, "result"), call: launch, chars: null, job: "ended", duration_s: took(st.calls[launch], t), outcome: "interrupted" });
            delete st.calls[launch]; delete st.agents[task];
          }
        } else if (st.jobs[task]) out.push(...stopJob(st, task, t));
      }
    }
    // ITS TURN'S ANSWER TO A PERSON: the model's own text closing a turn (a sub-agent's goes to its parent, as `return`)
    if (!st.sub && o.message?.stop_reason === "end_turn") {
      const texts = content.filter((b: any) => b?.type === "text" && typeof b.text === "string");
      if (texts.length) out.push(message(st.agent, ["person"], "reply", texts.reduce((n: number, b: any) => n + cpLen(b.text), 0)));
    }
    return out;
  }

  const note = notification(o);
  if (note) {
    if (!note.status || note.status === "running" || note.status === "pending") return out;
    // (a sub-agent's end is read from the prompt or attachment, as before: the queue that holds its notice can be another
    // agent's than the one that launched it, and an end names its parent)
    // ...BUT ITS LAUNCH'S JOB ENDS AT ITS OWN LAUNCHER'S QUEUE RECORD, as a background job's does (AC11 chunk 5: a
    // sub-agent finished, its notice enqueued and removed in its launcher's log, never handed over; the contract
    // kept the launcher's Agent job). Its launch is the one this log made, else the notice's own call (a launch read before the window,
    // or another agent's: a call id names one call anywhere, and the builder ends a job by it in every agent). Only a
    // finished one: a `killed` notice follows a stop, whose own record (written after it, stamped before) is the end
    if (note.queued && note.task && (st.agents[note.task] || AGENT_ID.test(note.task))) {
      const launch = st.agents[note.task] ?? note.call, c = launch ? st.calls[launch] : undefined, marks = (st.notices ??= {});
      if (launch && (note.status === "completed" || note.status === "failed") && marks[`${launch}|launch-ended`] === undefined
          && c?.done === undefined && st.abandoned?.[launch] === undefined) {
        out.push({ ...base(t, "result"), call: launch, chars: null, job: "ended", duration_s: took(c, t), outcome: byStatus(note.status, note.text) });
        marks[`${launch}|launch-ended`] = t;
        if (c) c.done = t;
      }
      return out;
    }
    // ONE END PER NOTICE: a copy of one just handled is no second end (a resumed agent's next notice comes minutes later)
    const seen = (st.notices ??= {}), key = `${note.task}|${note.call}|${note.status}${note.queued ? "|queued" : ""}`;
    if (seen[key] !== undefined && Math.abs(t - seen[key]) < NOTICE_COPY_S) return out;
    seen[key] = t;
    for (const [k, at] of Object.entries(seen)) if (t - at > 3600) delete seen[k];
    const chars = cpLen(note.text), outcome = byStatus(note.status, note.text);
    if (note.task && (st.agents[note.task] || AGENT_ID.test(note.task))) {
      const launch = st.agents[note.task] ?? note.call;
      // what it answered reaches its parent (a stopped one's notice carries no answer: a stop is no return)
      childEnded(note.task, note.status === "completed" || note.status === "failed" ? chars : null);
      // (its launch's job already ended at its queue record: the hand-over is no second end)
      if (launch && !st.abandoned?.[launch] && st.calls[launch]?.done === undefined && seen[`${launch}|launch-ended`] === undefined) out.push({ ...base(t, "result"), call: launch, chars: null, job: "ended", duration_s: took(st.calls[launch], t), outcome });
      if (launch) delete st.calls[launch];
      delete st.agents[note.task];
    } else {
      const jc = (note.task && st.jobs[note.task]) || note.call, c = jc ? st.calls[jc] : undefined, done = `${note.task}|${note.call}|done`;
      // a job its session's exit already ended (abandoned) gets no second end from the notice the harness sends on its return
      if (jc && st.abandoned?.[jc] !== undefined) return out;
      // A QUEUED NOTICE FOR A CALL THIS LOG NEVER HAD IS ANOTHER AGENT'S: a parent's queue
      // holds copies of its sub-agents' notices, and ended their calls on itself, with no duration. A job of its own
      // launched before what was read still ends when its notice is handed over
      if (note.queued && !c && !(note.task && st.jobs[note.task])) return out;
      // A JOB ENDS AT ITS QUEUE RECORD, the first of its notices: its result then, with its duration, and it is no longer
      // running (ended at the hand-over, a finished job stayed in `open_calls` for minutes). A notice
      // with no queue record before it (an older harness) ends it where it is
      if (jc && seen[done] === undefined) {
        out.push({ ...base(t, "result"), call: jc, chars: null, job: "ended", duration_s: took(c, t), outcome });
        seen[done] = t;
        if (c) c.done = t;
      }
      // WHAT IT SAID REACHES THE AGENT WHEN IT IS HANDED OVER (seconds later, or minutes once its turn is over: a watch's
      // words were read eleven minutes after they were queued), as its states have it: the job's end is no input to the agent, this is
      if (note.queued) return out;
      // THE HAND-OVER HANDS THE TURN BACK (TNI's stage 4: with only the end at the queue record, an agent read idle
      // until the model's first record of the turn the notice starts): a `handed` result, the notice's length, on the
      // call's own id. It completes nothing: the call's one end is the one above, with its duration
      if (jc && seen[`${done}|handed`] === undefined) {
        out.push({ ...base(t, "result"), call: jc, chars, job: "handed" });
        seen[`${done}|handed`] = t;
      }
      if (jc) {
        resultMessages(c, chars, note.text);
        delete st.calls[jc];
      }
      if (note.task) delete st.jobs[note.task];
    }
    return out;
  }

  if (o.type !== "user") return out;
  const content = o.message?.content;
  const results = Array.isArray(content) ? content.filter((b: any) => b?.type === "tool_result") : [];
  for (const b of results) {
    const id: string | null = b.tool_use_id ?? null, c = id ? st.calls[id] : undefined, chars = resultLen(b.content), text = textOf(b.content);
    // A CALL ITS SESSION'S EXIT ALREADY ENDED: its late result is where the state forgets it (`abandoned` is deleted only
    // here and by its seven-day trim), and it is kept neither as a second end (`closed` would drop that in the stream too)
    // nor as a result read before its call (`early`: its call is gone, so it would wait there for nothing)
    if (id && st.abandoned?.[id] !== undefined) { delete st.abandoned[id]; continue; }
    // (a background receipt is the harness's own result, which begins with it: a foreground command's output that only
    // quotes one, a log grep, is no receipt; read as one, its call stayed open for a notice that never came. And
    // only on a call launched in the background: output that begins with those words, a `cat` of one, is none either.
    // Every receipt in the live logs read was on a background call. A call not read, from before the window, goes by the text)
    const job = !c || c.bg ? /^\s*Command running in background with ID: (\w+)/.exec(text)?.[1] : undefined;
    const child = c && LAUNCHERS.has(c.tool) ? /agentId: (\w+)/.exec(text)?.[1] : undefined;
    if (job && id) {
      st.jobs[job] = id;
      // (its output file is its own, after it ends too: a read of it is placed at this call, `output_of`)
      const outs = (st.outputs ??= {});
      outs[job] = id;
      const ks = Object.keys(outs);
      if (ks.length > OUTPUTS_KEEP) for (const k of ks.slice(0, ks.length - OUTPUTS_KEEP)) delete outs[k];
      if (c) c.job = true;
      out.push({ ...base(t, "result"), call: id, chars, job: "started" });
    } else if (child && id && text.includes("Async agent launched")) {
      st.agents[child] = id;
      if (c) c.job = true;
      out.push({ ...base(t, "result"), call: id, chars, job: "started" });
    } else if (text.trimStart().startsWith(SESSION_ENDED)) {
      // its session ended under it, with no exit record read: abandoned, at the session's last record before this
      out.push({ ...base(t, "result"), call: id, chars: null, duration_s: took(c, before ?? t), outcome: "abandoned" });
      if (id) delete st.calls[id];
    } else {
      const outcome: Outcome = INTERRUPTED.test(text) || o.toolUseResult?.interrupted === true ? "interrupted" : b.is_error === true ? "error" : "ok";
      // (a person decided its permission: its time was partly or wholly a wait on them, ./permission.ts)
      out.push({ ...base(t, "result"), call: id, chars, duration_s: took(c, t), outcome, ...(personDecided(o.permissionDecision?.source) ? { permission: "person" as const } : {}) });
      if (child) childEnded(child, chars);          // a foreground sub-agent's answer is its call's result
      else resultMessages(c, chars, text);
      if (id) delete st.calls[id];
      // (a result for a call not read yet: kept a while, in case its call comes after it; one from before the window never does)
      if (id && !c) {
        const early = (st.early ??= {});
        early[id] = { t, chars, outcome };
        for (const [k, e] of Object.entries(early)) if (t - e.t > EARLY_KEPT_S) delete early[k];
      }
    }
  }
  // WHAT A PERSON TYPED (or pasted): never a harness notice or a local command's echo, an interrupt or a meta record. A
  // sub-agent's prompts are its parent's (`spawn`, a `note`)
  // ANOTHER SESSION'S MESSAGE, AS IT ARRIVED (peer.ts): a note to it from the sender's address, which the gatherer resolves
  // to a session; who and when only, its words stay in the log
  const peer = st.sub ? null : peerOf(o);
  if (peer) out.push(message({ kind: "address", value: peer.from, ...(peer.name ? { name: peer.name } : {}), ...(peer.session ? { session: peer.session } : {}) }, [st.agent], "note", null));
  if (!results.length && !st.sub && !o.isMeta && !o.isCompactSummary) {
    const text = textOf(content);
    if (text && !HARNESS_TAG.test(text.trimStart()) && !text.includes("[Request interrupted by user")) out.push(message("person", [st.agent], "prompt", cpLen(text)));
  }
  return out;
}
