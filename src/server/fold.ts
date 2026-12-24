// The fold (spec 005 FR1, FR2, FR9): generic events in, the entities document out. Harness-neutral: it reads only the
// stream's contract, so a second adapter feeds it unchanged. Totals are fleet.py's (`_ingest_line`, `_merge_activity`),
// ported field for field; the state rule is the agent-state document's, restated over events. Times are the events' own,
// never the clock, so the same events always give the same document and the same `state` events.
import { createHash } from "node:crypto";
import type { CommandTotal, CommitDir, Draft, Entity, EntitiesDoc, EntitiesNoTotalsDoc, EntityNoTotals, FileTotal, GenericEvent, HeldFile, LastCall, OpenCallInfo, PastFile, State, Waits } from "./contract.js";
import { SCHEMA } from "./contract.js";
import type { Main } from "./peer.js";

/** Work this recent is working (Command Bridge's laneBusy, spec 002's WORK_RECENT_S). */
export const WORK_RECENT_S = 20;
/** A call open longer is a dead one, and an unanswered turn this old is over (spec 002's CALL_MAX_S). */
export const CALL_MAX_S = 600;
/** A background job past this is forgotten (spec 002's BG_MAX_S). */
export const BG_MAX_S = 21600;
/** The totals' window: fleet.py's board reads the last 24 h (`build_board(hours=24)`). */
export const TOTALS_WINDOW_S = 24 * 3600;
/** fleet.py drops its unmatched calls past this many. */
const PENDING_MAX = 600;

/**
 * fleet.py's `_ingest_line` over one agent's calls and results: per file and per program and subcommand. Fed in the order
 * the events came, as fleet.py reads lines in order; a result counts only for a call it has seen.
 */
class Totals {
  files: Record<string, FileTotal> = {};
  commands: Record<string, CommandTotal> = {};
  /** fleet.py's `counts.commits` and `last_commit`: every commit call, and the newest. */
  commits = 0;
  lastCommit: number | null = null;
  /** fleet.py's `commit_dirs`: per directory a commit ran in, how many and the newest. */
  commitDirs: Record<string, CommitDir> = {};
  private pending: Record<string, string> = {};
  private pendingCmd: Record<string, string[]> = {};
  /** A result that came before its call (history read after newer events): credited when its call comes. */
  private early: Record<string, Draft> = {};

  add(ev: Draft): void {
    if (ev.kind === "call") this.call(ev);
    // (an abandoned call has no result fleet.py counts: its session ended under it)
    else if (ev.kind === "result" && ev.job !== "ended" && ev.job !== "handed" && ev.outcome !== "abandoned") this.result(ev);
  }

  private call(ev: Draft): void {
    const t = ev.t, id = ev.call ?? null, op = ev.op;
    if (ev.commit) {
      // (one per commit in the line, as fleet.py counts them; an event from before `commit_dirs` is one commit, nowhere known)
      const dirs = ev.commit_dirs?.length ? ev.commit_dirs : [null];
      this.commits += dirs.length;
      this.lastCommit = Math.max(this.lastCommit ?? t, t);
      for (const d of dirs) {
        if (!d) continue;
        const rec = (this.commitDirs[d] ??= { n: 0, t: 0 });
        rec.n += 1; rec.t = Math.max(rec.t, t);
      }
    }
    if (ev.path && (op === "read" || op === "edit" || op === "write")) {
      const rec = (this.files[ev.path] ??= { read: 0, edit: 0, write: 0, t: 0, chars: 0, last_op: null });
      rec[op] += 1;
      if (op === "edit" || op === "write") rec.chars += ev.chars ?? 0;
      else if (id) {
        this.pending[id] = ev.path;
        if (Object.keys(this.pending).length > PENDING_MAX) this.pending = {};
      }
      if (t >= rec.t) rec.last_op = op;
      rec.t = Math.max(rec.t, t);
    } else if (boxesOf(ev).length) {
      const runs = boxesOf(ev), keys: string[] = [], each = Math.floor((ev.chars ?? 0) / Math.max(1, runs.length));
      for (const [c, s] of runs) {
        const key = c + (s ? " " + s : "");
        const rec = (this.commands[key] ??= { cmd: c, sub: s, n: 0, t: 0, in_chars: 0, out_chars: 0 });
        rec.n += 1; rec.in_chars += each;
        // THE LATEST RUN BY TIME, NOT BY ARRIVAL (75 commands stale): fleet.py reads a file in order, but the stream
        // can hold history after newer events (a start reading back over the window). The newest run's input, and no
        // output yet unless a result later than it is already counted
        if (t >= (rec.last_in_t ?? -Infinity)) {
          rec.last_in_chars = each; rec.last_in_t = t;
          if ((rec.last_out_t ?? -Infinity) <= t) rec.last_out_chars = 0;
        }
        keys.push(key);
        rec.t = Math.max(rec.t, t);
      }
      if (keys.length && id) {
        this.pendingCmd[id] = keys;
        if (Object.keys(this.pendingCmd).length > PENDING_MAX) this.pendingCmd = {};
      }
    }
    const early = id ? this.early[id] : undefined;
    if (early) { delete this.early[id!]; this.result(early); }
  }

  // a tool_result block: a command's output, else a read's characters
  private result(ev: Draft): void {
    const t = ev.t, id = ev.call ?? null;
    if (!id) return;
    const keys = this.pendingCmd[id];
    if (keys) {
      delete this.pendingCmd[id];
      const each = Math.floor((ev.chars ?? 0) / keys.length);
      for (const k of keys) {
        const rec = this.commands[k];
        if (!rec) continue;
        rec.out_chars += each; rec.t = Math.max(rec.t, t);
        // the newest result by time; its characters stand only if no run newer than it has started since (fleet.py's reset)
        if (t >= (rec.last_out_t ?? -Infinity)) { rec.last_out_t = t; rec.last_out_chars = t >= (rec.last_in_t ?? -Infinity) ? each : 0; }
      }
      return;
    }
    const path = this.pending[id];
    if (path !== undefined) {
      delete this.pending[id];
      const rec = this.files[path];
      if (rec) rec.chars += ev.chars ?? 0;
      return;
    }
    // (most of these are results of calls that are counted no other way, a Grep's: kept an hour, then let go)
    this.early[id] = ev;
    for (const [k, e] of Object.entries(this.early)) if (ev.t - e.t > 3600) delete this.early[k];
    if (Object.keys(this.early).length > PENDING_MAX) this.early = {};
  }
}

interface Node {
  e: Entity;
  /** Its totals over the window, and the calls and results they come from (in the order they came), to rebuild them from
   * when the oldest falls out of the window; `oldest` the earliest time among those. */
  tot: Totals; tev: Draft[]; oldest: number;
  /** Its own calls awaiting their result. A background one blocks nothing: the harness answers it at once with a job. */
  calls: Record<string, { t: number; waits?: Waits; tool: string; bg: boolean }>;
  /** Its own background jobs that count as work: not a wait, not a sub-agent (that one is its own entity). */
  jobs: Record<string, number>;
  lastWork: number; lastIn: number; lastOut: number; lastEvent: number;
  /** `known`: its own start was seen (else it is known only as a parent or by its end). `stated`: it has had a state event. */
  children: Set<string>; known: boolean; stated: boolean;
  /** Its pane shows a permission prompt (herdr's `blocked`): the one fact here not from its log. */
  blocked: boolean;
  /** Its screen shows a Claude Code dialog while herdr says idle (./dialog.ts): a hand up with no call of its own open. */
  dialog: boolean;
  /** Its latest start's time: an end before it is a past life's. */
  life: number;
  /** The time its own state was last worked out at (`advance`): each entity's clock is its own, so a log read in a later
   * step than another's is dated by its own records (the switch frame's item 2). */
  clock: number;
  /** Its calls begun and not yet ended (a background job's until its real end): the entities document's `open_calls`. */
  running: Record<string, OpenCallInfo>;
  /** The stream's number of its newest event (`numbered`), -Infinity before any: once older than the stream's oldest kept,
   * none of its events is in the stream. */
  seq: number;
}

/** Every field of a call or result that `Totals` reads, `boxesOf` included. */
const TOTALS_READS = ["t", "kind", "call", "tool", "op", "path", "chars", "commit", "commit_dirs", "runs", "searches", "subagent_type", "job", "outcome"] as const;
/** A call or result with only what `Totals` reads. */
function slimOf(ev: Draft): Draft {
  const out: Record<string, unknown> = {};
  for (const k of TOTALS_READS) if (ev[k] !== undefined) out[k] = ev[k];
  return out as unknown as Draft;
}

const LAUNCHERS = new Set(["Agent", "Task"]);
const SHELLS = new Set(["Bash", "PowerShell", "exec_command", "functions.exec_command"]);
/** A call's command boxes, fleet.py's (`_read_claude_session`): a shell line's programs and then its searches (`search`, each
 * by its program); a Glob or Grep one `search` box by its tool; a web search or fetch one `web` box; a sub-agent launch one
 * `agent` box by its type, or none named (FOUND regenerating AC3's golden: fleet.py counted these, the gatherer didn't). */
function boxesOf(ev: Draft): [string, string | null][] {
  const tool = ev.tool ?? "";
  if (SHELLS.has(tool)) return [...(ev.runs ?? []), ...(ev.searches ?? []).map((s): [string, string] => ["search", s])];
  if (tool === "Glob" || tool === "Grep") return [["search", tool.toLowerCase()]];
  if (tool === "WebSearch" || tool === "WebFetch") return [["web", tool === "WebSearch" ? "search" : "fetch"]];
  if (tool === "Agent" || tool === "Task") return [["agent", ev.subagent_type ?? null]];
  return [];
}

export class Fold {
  private nodes = new Map<string, Node>();
  private dirty = new Set<string>();
  /** The newest time any state was worked out at (each entity has its own, `Node.clock`). */
  clock = -Infinity;
  /** The names on the terminal panes holding a running agent (G1), as the stream last said; null until said, or unread. */
  terminals: string[] | null = null;
  /** The sessions the desktop app holds open, as the stream last said; null: its records aren't read; undefined: never said. */
  openSessions: string[] | null | undefined;

  /** `windowS`: the totals cover calls this recent (FR2), fleet.py's board window (`build_board(hours=24)`). The stream's
   * own retention (7 days) is apart from it. */
  constructor(readonly windowS: number = TOTALS_WINDOW_S) {}

  private node(id: string, e: { t: number; harness?: string; parent: string | null; name: string | null }): Node {
    let n = this.nodes.get(id);
    if (!n) {
      n = { e: { id, harness: e.harness ?? "", name: e.name, parent: e.parent, type: null, desc: null, started: e.t, ended: null, state: "idle", since: e.t, open: false, last: null,
                 files: {}, commands: {}, commits: 0, last_commit: null, commit_dirs: {}, open_calls: [], context: null, held: null },
            tot: new Totals(), tev: [], oldest: Infinity, calls: {}, jobs: {}, lastWork: -Infinity, lastIn: -Infinity, lastOut: -Infinity, lastEvent: e.t,
            children: new Set(), known: false, stated: false, blocked: false, dialog: false, life: -Infinity, running: {}, clock: -Infinity, seq: -Infinity };
      this.nodes.set(id, n);
      if (e.parent) this.adopt(e.parent, id, e);
    }
    return n;
  }

  private adopt(parent: string, child: string, e: { t: number; harness?: string }) {
    this.node(parent, { t: e.t, harness: e.harness, parent: null, name: null }).children.add(child);
  }

  /** Whether calls and results go into the totals: off while a start replays the stream, whose events were classified by
   * the rules of their day; the totals are rebuilt from the logs by today's (`countOnly`). */
  private counting = true;

  /** One event into the entities. A `state` event (the stream's record of an earlier fold) sets the state it names.
   * `count` false: everything but the totals (a replay of the kept stream). */
  apply(ev: Draft & { harness?: string }, count = true): void {
    this.counting = count;
    try { this.applyOne(ev); } finally { this.counting = true; }
  }

  /** A call or result read again from its log at a start, already in the stream: into the totals only. */
  countOnly(ev: Draft): void {
    if (ev.kind === "call" || ev.kind === "result") this.count(this.node(ev.agent, ev), ev);
  }

  private applyOne(ev: Draft & { harness?: string; seq?: number }): void {
    // (the terminals open now: about no one agent)
    if (ev.kind === "terminals") { this.terminals = ev.names ?? null; for (const name of ev.names ?? []) this.inTerminals.add(name); return; }
    if (ev.kind === "open_sessions") { this.openSessions = ev.ids ?? null; return; }
    // (about no one agent, and of a kind this version doesn't know: written by a later one, before a return to this)
    if (!ev.agent) return;
    const n = this.node(ev.agent, ev);
    if (ev.seq !== undefined) n.seq = Math.max(n.seq, ev.seq);
    // (what is in its context, no doing of its own: its state and times stand)
    if (ev.kind === "held") {
      const files = new Map((n.e.held ?? []).map((f) => [f.path, f]));
      for (const p of ev.leave ?? []) files.delete(p);
      for (const f of ev.enter ?? []) files.set(f.path, f);
      n.e.held = ev.known ? [...files.values()].sort((a, b) => (a.path < b.path ? -1 : 1)) : null;
      if (!ev.known) n.e.past = null;
      else if (ev.past) n.e.past = ev.past.map((f) => ({ ...f }));
      return;
    }
    const t = ev.t;
    n.lastEvent = Math.max(n.lastEvent, t);
    if (ev.name) n.e.name = ev.name;
    if (ev.harness) n.e.harness = ev.harness;
    if (ev.parent && n.e.parent !== ev.parent) {
      if (n.e.parent) this.nodes.get(n.e.parent)?.children.delete(n.e.id);
      n.e.parent = ev.parent;
      this.adopt(ev.parent, n.e.id, ev);
    }
    this.dirty.add(n.e.id);
    // A SUB-AGENT RESUMED: its end is its parent's notice that it answered, and a
    // SendMessage continues it, its own log going on with no new start. Work of its own after its end is that life
    // resumed, not ended (one sub-agent was ended and still running hours later)
    // (a call, not a result: a stopped sub-agent's stopped call writes its result just after the stop, 0.5 s in one log)
    if (n.e.ended !== null && ev.parent !== null && ev.kind === "call" && t > n.e.ended) {
      n.e.ended = null;
      n.life = Math.max(n.life, t);
    }
    switch (ev.kind) {
      // ITS LIVES BY TIME, NOT BY ARRIVAL (TNI's stage 4 smoke): a session's harness exits and comes back, and the
      // stream can hold an end appended after a later start (the history read again by an older rule: a lane's earlier
      // end appended after its later start). An end older than its latest start is a past life's; a start older than its end
      // brings nothing back
      case "agent_start":
        if (n.e.ended !== null && t >= n.e.ended) n.e.ended = null;
        n.life = Math.max(n.life, t);
        if (!n.known) { n.e.started = t; n.known = true; }
        if (ev.type) n.e.type = ev.type;
        if (ev.desc) n.e.desc = ev.desc;
        break;
      case "agent_end":
        if (t < n.life) break;
        if (n.e.ended === null) n.e.ended = t;
        n.calls = {}; n.jobs = {}; n.running = {};
        break;
      case "state":
        if (ev.state) { n.e.state = ev.state; n.e.since = t; n.stated = true; }
        this.dirty.delete(n.e.id);
        break;
      case "call": this.call(n, ev); break;
      case "result": this.result(n, ev); break;
      // WHAT ITS MODEL LAST SAW (G2): the newest by time of its usage and a compaction's kept tokens, as spec 004's reader
      case "usage":
        if (typeof ev.used === "number" && t >= (n.e.context?.t ?? -Infinity)) n.e.context = { ...(ev.window ? { window: ev.window } : {}), used: ev.used, model: ev.model ?? n.e.context?.model ?? null, t };
        break;
      case "compact":
        if (typeof ev.post === "number" && t >= (n.e.context?.t ?? -Infinity)) n.e.context = { used: ev.post, model: n.e.context?.model ?? null, t };
        break;
      case "message":
        if (ev.to?.includes(n.e.id)) n.lastIn = Math.max(n.lastIn, t);
        // its turn's answer closes the turn; saying or sending something is work, even inside a call that then waits (a
        // `say …; watch`: spec 002, the say is work at the call's start)
        if (ev.from === n.e.id && ev.channel === "reply") n.lastOut = Math.max(n.lastOut, t);
        else if (ev.from === n.e.id) n.lastWork = Math.max(n.lastWork, t);
        break;
    }
  }

  private call(n: Node, ev: Draft): void {
    const t = ev.t, id = ev.call ?? null;
    n.e.last = { tool: ev.tool ?? "", op: ev.op ?? null, path: ev.path ?? null, cmd: ev.cmd ?? null, sub: ev.sub ?? null, call: id, t };
    n.lastOut = Math.max(n.lastOut, t);
    if (!ev.waits) n.lastWork = Math.max(n.lastWork, t);
    if (id) n.calls[id] = { t, tool: ev.tool ?? "", bg: !!ev.bg, ...(ev.waits ? { waits: ev.waits } : {}) };
    // (a call from before its end, read after it, is not running: the end closed it)
    if (id && (n.e.ended === null || t > n.e.ended)) n.running[id] = { call: id, tool: ev.tool ?? "", cmd: ev.cmd ?? null, sub: ev.sub ?? null, t, bg: !!ev.bg, ...(ev.waits ? { waits: ev.waits } : {}) };
    this.count(n, ev);
  }

  /** A call or result into its agent's totals (kept, so the window can drop it later: only the fields the totals read, a
   * day of whole events per agent was most of what the stream loop held). */
  private count(n: Node, ev: Draft): void {
    if (!this.counting) return;
    const slim = slimOf(ev);
    n.tot.add(slim);
    n.tev.push(slim);
    n.oldest = Math.min(n.oldest, ev.t);
  }

  /** Its totals over the window ending `at`: rebuilt from its kept calls and results once one is older than the window,
   * as fleet.py reads only lines at or after its `since`. */
  private windowed(n: Node, at: number): Totals {
    const cut = at - this.windowS;
    if (n.oldest >= cut) return n.tot;
    n.tev = n.tev.filter((e) => e.t >= cut);
    n.tot = new Totals();
    for (const e of n.tev) n.tot.add(e);
    n.oldest = n.tev.reduce((m, e) => Math.min(m, e.t), Infinity);
    return n.tot;
  }

  private result(n: Node, ev: Draft): void {
    const t = ev.t, id = ev.call ?? null;
    if (id && ev.job !== "started" && ev.job !== "handed") delete n.running[id];   // a receipt and a hand-over end nothing
    if (ev.outcome === "abandoned") { if (id) { delete n.jobs[id]; delete n.calls[id]; } return; }
    // (a background job's end is its own, at the harness's queue record: no input to the agent; its notice handed over is,
    // the `handed` result, which hands the turn back and ends nothing)
    if (id && ev.job === "ended") { delete n.jobs[id]; delete n.calls[id]; return; }
    if (ev.job === "handed") { n.lastIn = Math.max(n.lastIn, t); return; }
    n.lastIn = Math.max(n.lastIn, t);
    if (!id) return;
    const c = n.calls[id];
    delete n.calls[id];
    if (!c?.waits) n.lastWork = Math.max(n.lastWork, t);         // every result is work but a wait's
    if (ev.job === "started" && c && !c.waits && !LAUNCHERS.has(c.tool)) n.jobs[id] = c.t;
    this.count(n, ev);
  }

  /**
   * Its state at `at` (FR9), the agent-state document's rule restated over events. Ended is ended. A call of its own open
   * that doesn't only wait, or a background job that counts, is working. With only waits open: on a person, on an agent,
   * or (a follower, a server) nothing. With nothing open: work in the last 20 s, or a turn handed back to it and not yet
   * answered, is working; a sub-agent of its own at work is waiting on an agent; else idle.
   */
  private stateAt(n: Node, at: number): State {
    if (n.e.ended !== null) return "ended";
    const open = Object.values(n.calls).filter((c) => !c.bg && at - c.t < CALL_MAX_S);
    // A PERMISSION PROMPT: its call waits for a person's yes. Blocked with no call of its own open is the harness's own
    // dialog (an exit's "stop tasks", spec 002), not a question to the user
    if (n.blocked && open.length) return "waiting_person";
    // A DIALOG ON ITS SCREEN (a folder to trust, a usage limit): it waits for a person with nothing of its own open, a
    // resumed session before it has written anything
    if (n.dialog) return "waiting_person";
    if (open.some((c) => !c.waits)) return "working";
    if (Object.values(n.jobs).some((t0) => at - t0 < BG_MAX_S)) return "working";
    if (open.some((c) => c.waits === "person")) return "waiting_person";
    if (open.some((c) => c.waits === "agent")) return "waiting_agent";
    if (!open.length && (at - n.lastWork < WORK_RECENT_S || (n.lastIn > n.lastOut && at - n.lastIn < CALL_MAX_S))) return "working";
    const busy = [...n.children].some((id) => { const s = this.nodes.get(id)?.e.state; return s === "working" || s === "waiting_person" || s === "waiting_agent"; });
    return busy ? "waiting_agent" : "idle";
  }

  /** The times its state could change with no new event: work going stale, a turn or call timing out, a job forgotten. */
  private expiries(n: Node): number[] {
    if (n.e.ended !== null) return [];
    return [n.lastWork + WORK_RECENT_S, n.lastIn + CALL_MAX_S, ...Object.values(n.calls).filter((c) => !c.bg).map((c) => c.t + CALL_MAX_S),
            ...Object.values(n.jobs).map((t0) => t0 + BG_MAX_S)];
  }

  private evaluate(id: string, at: number, out: Draft[]): void {
    const n = this.nodes.get(id);
    if (!n) return;
    // (never before a state it already has: a parent worked out at a late-read sub-agent's time keeps its own order)
    at = Math.max(at, n.clock === -Infinity ? at : n.clock);
    n.clock = at;
    const s = this.stateAt(n, at);
    if (s === n.e.state && n.stated) return;
    n.stated = true;
    n.e.state = s; n.e.since = at;
    out.push({ t: at, agent: id, name: n.e.name, parent: n.e.parent, kind: "state", state: s });
    if (n.e.parent) this.evaluate(n.e.parent, at, out);       // a sub-agent's state is part of its parent's
  }

  /** Every state change up to `at`: those the passing of time makes, at the moment each happens, then those the events
   * since the last call made. Returns them as `state` events, oldest first. `until`: an entity whose events are read only
   * up to an earlier moment (its session's logs not yet read level, the gatherer's `holdBack`) goes no further than that:
   * its clock waits there, so its next events are worked out at their own times. */
  advance(at: number, until?: ReadonlyMap<string, number>): Draft[] {
    const out: Draft[] = [];
    const limit = (id: string) => Math.min(at, until?.get(id) ?? Infinity);
    for (;;) {
      let next = Infinity;
      const due: string[] = [];
      for (const n of this.nodes.values()) for (const x of this.expiries(n)) {
        // (by its own clock: a log read late has its own moments still to come, though another's are past them)
        if (!(x > n.clock && x <= limit(n.e.id))) continue;
        if (x < next) { next = x; due.length = 0; }
        if (x === next) due.push(n.e.id);
      }
      if (next === Infinity) break;
      // (anything applied since the last pass changes no earlier moment: it is worked out at its own time, below)
      for (const id of due) this.evaluate(id, next, out);
    }
    // (each at `at`, or its own clock if that is later: `evaluate`; one held back at its limit, or later if nothing of it
    // was read yet)
    for (const id of [...this.dirty]) {
      const l = limit(id);
      if (l === -Infinity) continue;
      this.evaluate(id, l, out);
      this.dirty.delete(id);
    }
    this.clock = Math.max(this.clock, at);
    return out;
  }

  /** Events as the stream numbered them: each one's agent learns its newest number. */
  numbered(evs: readonly { seq: number; agent?: string }[]): void {
    for (const e of evs) { const n = e.agent ? this.nodes.get(e.agent) : undefined; if (n) n.seq = Math.max(n.seq, e.seq); }
  }

  /** AN ENTITY WHOSE EVENTS HAVE ALL LEFT THE STREAM GOES, as a start would never have folded it: none of its events at or
   * after `oldest` (the stream's oldest kept number), none of its sub-agents still here, and nothing in its totals' window
   * at `t`. Kept, every entity ever seen stayed until the next start, and the stream loop grew
   * with its uptime. */
  forget(oldest: number | null, t: number): void {
    if (oldest === null) return;
    // (again until nothing more goes: a parent can go only once its last sub-agent has)
    for (let gone = true; gone;) {
      gone = false;
      for (const [id, n] of this.nodes) {
        if (n.seq >= oldest || [...n.children].some((c) => this.nodes.has(c))) continue;
        // (a call still open is in its window too: BG_MAX_S is shorter than the window)
        this.windowed(n, t);
        if (n.tev.length) continue;
        this.nodes.delete(id);
        this.dirty.delete(id);
        this.held.delete(id);
        if (n.e.parent) this.nodes.get(n.e.parent)?.children.delete(id);
        gone = true;
      }
    }
  }

  /** The snapshot: every agent and sub-agent with an event in the kept stream, each with its sub-agents' totals in its own. */
  doc(seq: number, t: number, oldest: number | null): EntitiesDoc {
    const agents: Entity[] = [];
    for (const n of this.nodes.values()) {
      const own = this.windowed(n, t);
      let tot = { files: own.files, commands: own.commands }, commits = own.commits, dirs = clone(own.commitDirs);
      for (const d of this.descendants(n).sort()) {
        const m = this.windowed(this.nodes.get(d)!, t);
        tot = mergeActivity(tot, { files: m.files, commands: m.commands });
        commits += m.commits;
        dirs = mergeCommitDirs(dirs, m.commitDirs);
      }
      // (fleet.py sums its sub-agents' commit counts and places into a lane's, and keeps the lane's own last commit)
      agents.push({ ...this.own(n, t), files: clone(tot.files), commands: clone(tot.commands), commits, last_commit: own.lastCommit, commit_dirs: dirs });
    }
    agents.sort((a, b) => a.started - b.started || (a.id < b.id ? -1 : 1));
    return { schema: SCHEMA, t, seq, oldest, window_s: this.windowS, terminals: this.terminals && [...this.terminals], ...this.saidOpen(), held_rev: heldRev(agents), agents };
  }

  private saidOpen(): { open_sessions?: string[] | null } {
    return this.openSessions === undefined ? {} : { open_sessions: this.openSessions && [...this.openSessions] };
  }

  /** The snapshot without totals (G3, `GET /entities?totals=0`): nothing summed, so it is right from a start's first step,
   * while the totals are still being rebuilt from the logs. */
  docNoTotals(seq: number, t: number, oldest: number | null): EntitiesNoTotalsDoc {
    const agents = [...this.nodes.values()].map((n) => this.own(n, t)).sort((a, b) => a.started - b.started || (a.id < b.id ? -1 : 1));
    return { schema: SCHEMA, t, seq, oldest, totals: false, terminals: this.terminals && [...this.terminals], ...this.saidOpen(), held_rev: heldRev(agents), agents };
  }

  /** One entity's own record, as both snapshots give it. */
  private own(n: Node, t: number): EntityNoTotals {
    const open = Object.values(n.calls).some((c) => !c.bg && this.clock - c.t < CALL_MAX_S);
    // (a call whose end never came in its log, past a background job's longest life, is forgotten)
    const open_calls = Object.values(n.running).filter((c) => t - c.t < BG_MAX_S).sort((a, b) => a.t - b.t).map((c) => ({ ...c }));
    const { files: _f, commands: _c, commits: _n, last_commit: _l, commit_dirs: _d, ...e } = n.e;
    const held = this.closed(n) ? [] : n.e.held;
    // (what its compactions let go, as held: a context that has gone has let go of everything; absent until said)
    const past = this.closed(n) ? (n.e.past === undefined ? undefined : []) : n.e.past;
    const { past: _p, ...rest } = e;
    return { ...rest, open, last: n.e.last && { ...n.e.last }, open_calls, context: n.e.context && { ...n.e.context }, held: held && held.map((f) => ({ ...f })),
             ...(past === undefined ? {} : { past: past && past.map((f) => ({ ...f })) }) };
  }

  private descendants(n: Node, seen = new Set<string>()): string[] {
    const out: string[] = [];
    for (const c of n.children) {
      if (seen.has(c)) continue;
      seen.add(c);
      out.push(c);
      const m = this.nodes.get(c);
      if (m) out.push(...this.descendants(m, seen));
    }
    return out;
  }

  /** What an agent's log says it holds in its context now (held.ts), null when it can't. */
  setHeld(id: string, files: HeldFile[] | null, past: PastFile[] | null = files === null ? null : []): void {
    this.held.set(id, files); this.past.set(id, past);
  }
  private held = new Map<string, HeldFile[] | null>();
  private past = new Map<string, PastFile[] | null>();
  /** What changed in any agent's held files since the stream last said them, as `held` events at `t`: what the document and
   * a follower of the stream hold is the same at every `seq`. An agent whose log this run hasn't read yet keeps what was
   * last said of it. */
  heldChanges(t: number): Draft[] {
    const out: Draft[] = [];
    for (const n of this.nodes.values()) {
      const was = n.e.held, read = this.held.has(n.e.id);
      if (!read && !was?.length) continue;
      const gone = this.closed(n);
      if (!read && !gone) continue;
      const now = gone ? [] : this.held.get(n.e.id)!;
      // (what its compactions let go: said whole when it changed; a context that has gone has let go of everything)
      const pastNow = gone || now === null ? [] : this.past.get(n.e.id) ?? [];
      const pastMoved = JSON.stringify(n.e.past ?? []) !== JSON.stringify(pastNow);
      const said = (known: boolean, enter: HeldFile[], leave: string[]) =>
        out.push({ t, agent: n.e.id, name: n.e.name, parent: n.e.parent, kind: "held", known, enter, leave,
                   ...(known && pastMoved ? { past: pastNow.map((f) => ({ ...f })) } : {}) });
      if (now === null) { if (was !== null) said(false, [], []); continue; }
      const before = new Map((was ?? []).map((f) => [f.path, f])), after = new Set(now.map((f) => f.path));
      const enter = now.filter((f) => { const b = before.get(f.path); return !b || b.since !== f.since || b.part !== f.part; });
      const leave = [...before.keys()].filter((p) => !after.has(p));
      if (enter.length || leave.length || pastMoved || (was === null && !gone)) said(true, enter.map((f) => ({ ...f })), leave);
    }
    return out;
  }
  /** Every name a terminal has been seen to hold. */
  private inTerminals = new Set<string>();
  /** Whether an agent's context has gone, so it holds nothing whatever its log last said: it ended, or its session did, by
   * its own word, by a newer session of its name, or by its terminal closing without one (a name no terminal was ever seen
   * to hold runs somewhere else, so nothing is said of it). */
  private closed(n: Node): boolean {
    // (each once: the stream has agents that are their own parent, and a walk up one never ends)
    const seen = new Set<Node>();
    for (let m: Node | undefined = n; m && !seen.has(m); m = m.e.parent ? this.nodes.get(m.e.parent) : undefined) {
      seen.add(m);
      if (m.e.ended !== null) return true;
      if (m.e.parent !== null || m.e.name === null) continue;
      if (this.idByName(m.e.name) !== m.e.id) return true;
      if (this.terminals && this.inTerminals.has(m.e.name) && !this.terminals.includes(m.e.name)) return true;
    }
    return false;
  }

  /** What herdr says of a main session's pane: blocked on a permission prompt or not. Its state follows at the next advance. */
  setBlocked(id: string, blocked: boolean, dialog = false): void {
    const n = this.nodes.get(id);
    if (!n || (n.blocked === blocked && n.dialog === dialog)) return;
    n.blocked = blocked; n.dialog = dialog;
    this.dirty.add(id);
  }

  /** The main session a name is known by (the newest, as a resumed session replaces its old one), or null. */
  idByName(name: string): string | null {
    let best: Node | null = null;
    for (const n of this.nodes.values()) if (n.e.parent === null && n.e.name === name && (!best || n.e.started > best.e.started)) best = n;
    return best?.e.id ?? null;
  }

  /** Every main session the stream knows, for telling who sent a peer message (peer.ts `senderOf`): its name, when it last
   *  did anything the stream saw, and whether it ended. */
  mains(): Main[] {
    return [...this.nodes.values()].filter((n) => n.e.parent === null).map((n) => ({ id: n.e.id, name: n.e.name, last: Math.max(n.e.started, n.e.since, n.e.last?.t ?? -Infinity), ended: n.e.ended !== null }));
  }

  /** Every main session's id and name. */
  sessions(): { id: string; name: string | null }[] {
    return [...this.nodes.values()].filter((n) => n.e.parent === null && n.known).map((n) => ({ id: n.e.id, name: n.e.name }));
  }

  /** After replaying the kept stream: its `state` events already said every state up to `t`, so nothing is re-stated. */
  replayed(t: number): void {
    this.dirty.clear();
    // (but a session the kept stream calls ended while its lives, read by time, say it isn't: the old rule's mistake,
    // stated again from today's reading at the next step)
    for (const n of this.nodes.values()) if (n.e.state === "ended" && n.e.ended === null) this.dirty.add(n.e.id);
    this.clock = Math.max(this.clock, t);
    for (const n of this.nodes.values()) n.clock = Math.max(n.clock, t);
  }

  /** One entity's own record, as the document would show it but for totals. */
  entity(id: string): Entity | undefined { return this.nodes.get(id)?.e; }
}

/** The entities' `held_rev`: the same for the same held and let-go lists, whatever else changed. (An agent with nothing let
 * go is marked as it always was, so a document with no `past` keeps the mark it had.) */
const heldRev = (agents: readonly Pick<Entity, "id" | "held" | "past">[]): string =>
  createHash("sha1").update(JSON.stringify(agents.filter((a) => a.held === null || a.held.length || a.past?.length)
    .map((a) => (a.past?.length ? [a.id, a.held, a.past] : [a.id, a.held])))).digest("hex").slice(0, 12);

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

/** fleet.py _merge_activity's files and commands: a sub-agent's activity folded into its parent's, new records only. */
export function mergeActivity(into: { files: Record<string, FileTotal>; commands: Record<string, CommandTotal> },
                              sub: { files: Record<string, FileTotal>; commands: Record<string, CommandTotal> }) {
  const files: Record<string, FileTotal> = {};
  for (const [p, r] of Object.entries(into.files)) files[p] = { ...r };
  for (const [p, r] of Object.entries(sub.files)) {
    const mine = files[p];
    if (!mine) { files[p] = { ...r }; continue; }
    mine.read += r.read; mine.edit += r.edit; mine.write += r.write; mine.chars += r.chars;
    if (r.t >= mine.t) { mine.t = r.t; mine.last_op = r.last_op || mine.last_op; }
  }
  const commands: Record<string, CommandTotal> = {};
  for (const [k, r] of Object.entries(into.commands)) commands[k] = { ...r };
  for (const [k, r] of Object.entries(sub.commands)) {
    const mine = commands[k];
    if (!mine) { commands[k] = { ...r }; continue; }
    mine.n += r.n; mine.in_chars += r.in_chars; mine.out_chars += r.out_chars;
    mine.t = Math.max(mine.t, r.t);
    if ((r.last_in_t ?? 0) >= (mine.last_in_t ?? 0)) for (const f of ["last_in_t", "last_in_chars", "last_out_t", "last_out_chars"] as const) if (f in r) mine[f] = r[f];
  }
  return { files, commands };
}

/** fleet.py _merge_activity's `commit_dirs`: a sub-agent's commits per directory added into its parent's, the newest kept. */
export function mergeCommitDirs(into: Record<string, CommitDir>, sub: Record<string, CommitDir>): Record<string, CommitDir> {
  const out: Record<string, CommitDir> = {};
  for (const [d, r] of Object.entries(into)) out[d] = { ...r };
  for (const [d, r] of Object.entries(sub)) {
    const mine = (out[d] ??= { n: 0, t: 0 });
    mine.n += r.n; mine.t = Math.max(mine.t, r.t);
  }
  return out;
}

export type { GenericEvent };
