import { nextNewline } from "./log-line.js";
export { nextNewline } from "./log-line.js";
// The generic layer (spec 005 stage 1): every session log and sub-agent transcript, read from where it was last read,
// through the harness's adapter into the event stream and the entities document. `step` is the whole cycle; the process
// around it (agents-main.ts) only calls it once a second and serves what it gives.
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { adaptLine, adaptQueued, adaptStop, DEFAULT_CHANNELS, forgetIdle, harnessGone, HARNESS, newLogState, ownsJob, pidRuns, queuedForOther, runningSessions, stoppedForOther, type ChannelTable, type LogState } from "./claude-code.js";
import type { Address, Draft, EntitiesDoc, EntitiesNoTotalsDoc, GenericEvent, Party, Rebuilding } from "./contract.js";
import type { FsCache } from "./fscache.js";
import { rulesHash } from "./rules.js";
import { SCHEMA } from "./contract.js";
import { DIALOG } from "./dialog.js";
import { heldFiles, heldIn, holdLine, pastFiles, type HeldState } from "./held.js";
import { BG_MAX_S, Fold } from "./fold.js";
import { ACTIVE_S } from "./kinds.js";
import { writeAgentState } from "./agents.js";
import { codexLine, primeRollout, rolloutState, rolloutLogs } from "./codex.js";
import { Stream } from "./stream.js";
import type { ContractEvent } from "./builder.js";
import type { FileFacts } from "./agents.js";
import { Reader } from "./reader.js";
import { Tallies } from "./tallies.js";
import { desktopIds, senderOf, type DesktopIds } from "./peer.js";
import { systemHome } from "./herdr.js";

const WINDOW_S = 7 * 24 * 3600;                 // a log untouched this long is not read at all
const READ_BUDGET = 2 << 20;                     // a step reads at most this much (a start's catch-up spreads over steps)
const LAUNCHES_KEPT = 2000, ENDED_KEPT = 5000;   // a launch is looked up when its sub-agent first writes: minutes, not days
const COMPACT_STEPS = 300, COMPACT_BYTES = 4 << 20;

/** WHEN THE CURSOR IS WRITTEN WHOLE AGAIN: at a start (nothing journalled yet), after `every` steps, or once the lines
 * appended since the last whole write outgrow that write (and `floor`). By what was appended, never by the file's size: a
 * cursor that is itself past a fixed size was written whole every step, its whole text made each second for the change of
 * a few hundred bytes. */
export function compactDue(c: { journalled: number; every: number; appended: number; snapshot: number; floor: number }): boolean {
  return !c.journalled || c.journalled >= c.every || c.appended > Math.max(c.snapshot, c.floor);
}
const JOB_ENDS_KEPT = 50000;                     // a week of jobs' ends, the stream's own retention, many times over
const QUEUED_KEPT = 500;                        // queued ends waiting for their sub-agent's receipt: seconds, not hundreds
const ID = /^(a[0-9a-f]{16}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/** `read`: its contents in the window were read (a first look from its start or tail); without it, it was registered at its
 * end (idle then, or by an older gatherer that skipped idle logs), and a start looks at its history once. */
type LogEntry = { offset: number; st: LogState; root: string; meta?: number; read?: true };
/** What the gatherer has read: per log its offset and the adapter's memory, and the batch last numbered, which is written
 * here before it goes to the stream so a gatherer killed in between appends it on its next start, once. */
interface Cursor {
  seq: number;
  logs: Record<string, LogEntry>;
  /** Agents whose end is already in the stream: a second source of the same end (its meta, its parent's notice) is no new event. */
  ended: Record<string, true>;
  /** Agent or Task call id -> the agent that made it, so a sub-agent's parent is known when its meta doesn't name it. */
  launches: Record<string, string>;
  batch: GenericEvent[];
}
/** One step's changes: the logs it read, what it ended and launched (null: forgotten), and its batch. */
interface Delta { seq: number; logs: Record<string, LogEntry>; ended: Record<string, true | null>; launches: Record<string, string | null>; batch: GenericEvent[] }

/**
 * A START KEEPS THE JOBS IT WON'T READ AGAIN (the restart edge of the TaskStop gap). A start
 * reads each log of the window again from the window's start into a fresh state, and a job whose call came before the
 * window was never in it: no log owned it, so its stop was dropped, and a stop gets no later notice, so the contract held
 * the job running up to BG_MAX_S. The old state is the kept cursor's (`load`: the snapshot and its journal in the state
 * folder, from the last process too); its open background jobs called before the window, and their calls, go into the
 * fresh state. A job called inside the window is read again anyway; one older than BG_MAX_S is forgotten, as ever.
 */
function carryJobs(old: LogState, st: LogState, since: number, now: number): void {
  for (const [task, call] of Object.entries(old.jobs ?? {})) {
    const c = old.calls?.[call];
    if (!c?.job || c.t >= since || now - c.t > BG_MAX_S) continue;
    st.jobs[task] = call;
    st.calls[call] = { ...c };
  }
}

export interface GathererOptions {
  /** Claude Code config folders, each with `projects/`. */
  configDirs: string[];
  codexDirs?: string[];
  /** Where the stream (`events/`), the cursor and `entities.json` live. */
  stateDir: string;
  /** Names the day file an append goes to; tests move it. */
  clock?: () => Date;
  table?: ChannelTable;
  /** The stream starts here: a log last written before it is read from its end, and nothing logged before it is emitted
   * (fleet.py's `since`). Without it, the start of the totals' window before the gatherer started: every session (and
   * sub-agent) with activity in the window is read, as fleet.py's board reads them, idle or not. */
  since?: number;
  /** The totals' window, seconds (default 24 h, fleet.py's board). */
  windowS?: number;
  /** A full snapshot of the cursor after this many journalled steps (default 300); tests make it small. */
  compactEvery?: number;
  /** The least the lines appended since the last snapshot reach before the next one (default 4 MB); tests make it small. */
  compactBytes?: number;
  /** Bytes a step reads at most (default 4 MB). */
  readBudget?: number;
  /** Stats and folder lists through a watch, looked at again only when changed (NFR2); without it, every one each step. */
  fsCache?: FsCache;
  /** A file's place, for the tallies' stations (tallies.ts); without it, a Reader's own (`placeOf`). */
  files?: FileFacts;
  /** Who is who before its start replay counts (the last run's entities document, `namesKnown`, read before a start
   *  replaces it with the rebuilding marker); without it, each session's name only as its own events give it. */
  names?: readonly { id: string; name: string | null; parent: string | null }[];
  /** Which log a desktop session id writes, for a peer message's sender (peer.ts); without it, this process's own reader of
   *  the desktop app's records (`desktopIds`, read only on the user's own home). */
  desktop?: Pick<DesktopIds, "logsOf">;
}

/** A record's own time, from the line starting at `start` or, untimestamped, the next few that have one; null when none.
 * `cost` counts the bytes it read. */
function timeAt(fd: number, start: number, size: number, cost: { bytes: number }): number | null {
  for (let at = start, k = 0; at < size && k < 20; k++) {
    const end = nextNewline(fd, at, size), b = Buffer.alloc(end - at);
    readSync(fd, b, 0, b.length, at);
    cost.bytes += 2 * b.length;
    // the record's own time is a top-level key; a line too big to parse cheaply is skipped for the next one
    const stamp = /"timestamp":\s*"([^"]+)"/;
    const m = /^\s*\{\s*"timestamp"/.test(b.toString("utf8", 0, 64))
      ? stamp.exec(b.toString("utf8", 0, 128))
      : b.length < 4 << 20 ? stamp.exec(b.toString("utf8", Math.max(0, b.length - 4096))) : null;
    const t = m ? Date.parse(m[1]) / 1000 : NaN;
    if (Number.isFinite(t)) return t;
    at = end;
  }
  return null;
}

/**
 * Where a log's records inside the window begin: the first line start whose record is at or after `since`, found by
 * bisecting on the times of line starts (a few reads, however big the log). Records are written in time order, near
 * enough: anything a little before `since` that this lets in is dropped by its own time.
 */
export function windowStart(path: string, size: number, since: number, cost = { bytes: 0 }): number {
  const fd = openSync(path, "r");
  try {
    let lo = 0, hi = size;            // the answer is a line start in [lo, hi]
    while (hi - lo > 1 << 16) {
      const mid = Math.floor((lo + hi) / 2), s = nextNewline(fd, mid, size);
      cost.bytes += Math.min(s - mid, 1 << 16) + 4096;
      if (s >= hi) { hi = mid; continue; }
      const t = timeAt(fd, s, size, cost);
      if (t !== null && t < since) lo = s;
      else hi = s;
    }
    return lo;                        // a line start: 0, or one whose record is before `since`
  } finally { closeSync(fd); }
}

/** What makes two events the same event, for the one look at the logs' history at a start: the stream may already hold
 * it (a cursor lost, or written by a gatherer that read idle logs from their end). State events come from the fold.
 * A START AND AN END BELONG TO ONE LIFE (TNI's stage 4 smoke): a session whose harness exits and comes back starts
 * again. Keyed by the agent alone, its second start read the first's key, was dropped as already held, and the session
 * stayed ended while it worked (4 lanes). A start is keyed by its time; an end by the start it follows
 * (`life`), so a second source's end of the same life is still one end, and a later exit is a new one. */
function sameAs(d: Draft, life?: number): string | null {
  switch (d.kind) {
    case "spend": return d.harness === "codex" ? `spend|${d.agent}|${d.msg}` : null;
    case "usage": return d.harness === "codex" ? `usage|${d.agent}|${d.t}|${d.used}|${d.model}` : null;
    case "call": return `c|${d.agent}|${d.call ?? d.t}`;
    case "result": return `r|${d.agent}|${d.call ?? d.t}|${d.job ?? ""}`;
    case "agent_start": return `s|${d.agent}|${d.t}`;
    case "agent_end": return `e|${d.agent}|${life ?? ""}`;
    case "compact": return `k|${d.agent}|${d.t}`;
    case "message": return d.channel === "spawn" ? `sp|${JSON.stringify(d.to)}` : `m|${d.agent}|${d.channel}|${d.t}|${d.from}`;
    default: return null;
  }
}

export class Gatherer {
  readonly stream: Stream;
  readonly fold: Fold;
  /** Each station's touches and each call's run, counted from the stream as it is written (tallies.ts): a server takes them
   *  from here, never by reading the kept week again. */
  readonly tallies: Tallies;
  private cursor: Cursor;
  private readonly cursorPath: string;
  private readonly table: ChannelTable;
  private readonly since: number;
  /** This step's changes, journalled as one line; and how many lines since the last full snapshot. */
  private delta: Delta = { seq: 0, logs: {}, ended: {}, launches: {}, batch: [] };
  private journalled = 0;
  /** The last whole write's bytes, and the bytes appended since (`compactDue`). */
  private snapshotBytes = 0;
  private appendedBytes = 0;
  /** Until the first step is done: what the kept stream already holds, so the look at the logs' history at a start
   * appends nothing twice. */
  private held: Set<string> | null = new Set();
  /** This step's time (`carryJobs`' bound). */
  private now = 0;
  /** At a start, the logs already read again over the window (each once); and what that reading found the stream already
   * holds, to count in the totals and append nothing. */
  private reread = new Set<string>();
  private recount = new WeakSet<Draft>();
  /** Each agent's latest start, as the stream (then the history read again) gives it: the life an end belongs to. */
  private life = new Map<string, number>();
  /** The rules' name every event carries: the adapter's own and its table's, hashed. */
  readonly rules: string;
  /** This step's bytes left to read, and whether a log was left with more to read (a start still catching up). */
  private budget = 0;
  private behind = false;
  /** `true` once a start's catch-up is done: every log read up to where it was when last looked at. */
  get caughtUp(): boolean { return this.held === null; }
  /** While a start rebuilds: when it began, and at the last step how many of the window's logs there were and how many
   * were read through. */
  private startedAt: number | null = null;
  private window = { logs: 0, done: 0 };
  /** Each job's end already in the stream (agent and call), kept or appended: a later source of it is no second end. */
  private jobEnds = new Set<string>();
  /** Queued job ends read from a session's log before the sub-agent's log that owns the job had its receipt (`route`). */
  /** Ends for a job another log started, waiting for that log's receipt: a queued notice's line, or a stop (`stop`). */
  private queued = new Map<string, { root: string; ids: { task: string | null; call: string | null }; line: string; stop?: { task: string; t: number } }>();
  /** This step's logs left with more to read: each one's session log (its tree) and the time of the last record read from
   * it (null: none yet). And the drafts waiting for those logs to be read level (`holdBack`). */
  private lagging = new Map<string, { root: string; lastT: number | null }>();
  private waiting: Draft[] = [];
  private until = new Map<string, number>();
  /** What each log has put in its agent's context (held.ts), by path: in memory, worked out from the log's first line when
   * it is first read after a start. */
  private holding = new Map<string, HeldState>();

  constructor(private o: GathererOptions) {
    mkdirSync(o.stateDir, { recursive: true });
    this.table = o.table ?? DEFAULT_CHANNELS;
    this.fold = new Fold(o.windowS);
    this.rules = rulesHash(this.table);
    this.since = o.since ?? Date.now() / 1000 - this.fold.windowS;
    this.stream = new Stream(join(o.stateDir, "events"), o.clock);
    const reader = o.files ? null : new Reader();
    this.tallies = new Tallies(o.files ?? ((p) => reader!.placeOf(p)), (s) => console.error(s));
    this.cursorPath = join(o.stateDir, "gatherer-cursor.jsonl");
    this.cursor = this.load();
    // A BATCH NUMBERED BUT NOT YET APPENDED (the gatherer stopped between the two) is appended now, once
    const missing = this.cursor.batch.filter((e) => e.seq > this.stream.lastSeq);
    if (missing.length) this.stream.append(missing);
    // (the tallies are counted in the same pass as the replay below: the batch just appended is in the kept days now)
    this.cursor.seq = Math.max(this.cursor.seq, this.stream.lastSeq);
    // WHO IS WHO BEFORE THE TALLIES COUNT, as a server's own counter knew from the snapshot it read before its replay: a
    // session's calls before its name record count for its name, never as "other" (every share bar's colour hangs on it)
    this.tallies.snapshot({ seq: 0, agents: o.names ?? [] });
    // the entities are the kept stream, folded: nothing rebuilt from the logs
    let last = -Infinity;
    // REBUILT BY TODAY'S RULES: the kept stream gives the agents, their states and messages, but not the totals:
    // its calls were classified by the rules of their day (a commit unmarked, a quoted word a program). The totals come
    // from the logs again, read over the window at this start
    // (one day file in memory at a time: the kept week as one array was the start's largest allocation)
    this.stream.each((this.stream.oldest() ?? 1) - 1, (e) => {
      this.fold.apply(e, false);
      last = Math.max(last, e.t);
      if (e.kind === "agent_start") this.life.set(e.agent, e.t);
      const k = sameAs(e, this.life.get(e.agent));
      if (k) this.held!.add(k);
      if (e.kind === "result" && e.job === "ended" && e.call) this.jobEnds.add(`${e.agent}|${e.call}`);
      this.tallies.event(e as unknown as ContractEvent);
    });
    if (last > -Infinity) this.fold.replayed(last);
    this.life.clear();      // the logs' history is read again from each agent's first start
  }

  /** The cursor: its snapshot line, then every step's delta in order. A last line cut off mid-write never happened (its
   * batch was not appended either: the delta goes first). */
  private load(): Cursor {
    const c: Cursor = { seq: 0, logs: {}, ended: {}, launches: {}, batch: [] };
    let text = "";
    try { text = readFileSync(this.cursorPath, "utf8"); } catch { return c; }
    for (const line of text.split("\n")) {
      let d: Delta & Partial<Cursor>;
      try { d = JSON.parse(line); } catch { continue; }
      c.seq = Math.max(c.seq, d.seq);
      Object.assign(c.logs, d.logs);
      for (const [k, v] of Object.entries(d.ended ?? {})) { if (v) c.ended[k] = true; else delete c.ended[k]; }
      for (const [k, v] of Object.entries(d.launches ?? {})) { if (v) c.launches[k] = v; else delete c.launches[k]; }
      c.batch = d.batch ?? [];
      // (the first line read is the last whole write; every one after it was appended since: `compactDue` goes on from there)
      const bytes = Buffer.byteLength(line) + 1;
      if (this.journalled) this.appendedBytes += bytes; else this.snapshotBytes = bytes;
      this.journalled++;
    }
    // A TAIL CUT OFF MID-APPEND (a crash): the next line appended would land on the fragment and read as one broken line,
    // that step lost at the next start, so the first write is whole instead (`compactDue`'s start)
    if (text && !text.endsWith("\n")) this.journalled = 0;
    return c;
  }

  /** Read what the logs added, number it, write it: the new events, oldest first. `herdr`: each labelled pane's word, or
   * null when herdr couldn't be read; a pane `blocked` on a call of its own is a permission prompt (FR9). `held`: the logs of
   * the sessions the desktop app holds open (peer.ts `DesktopIds.held`), null when its records aren't read. */
  async step(now: number, herdr: Record<string, string> | null = null, held: ReadonlySet<string> | null = null): Promise<GenericEvent[]> {
    this.delta = { seq: 0, logs: {}, ended: {}, launches: {}, batch: [] };
    this.now = now;
    this.budget = this.o.readBudget ?? READ_BUDGET;
    this.behind = false;
    this.startedAt ??= now;
    this.window = { logs: 0, done: 0 };
    this.lagging.clear();
    const drafts = [...this.waiting, ...this.scan(now)];
    if (!this.behind && this.held) this.settle(drafts);
    if (!this.behind) this.held = null; // the start's look at the history is done
    this.waiting = this.holdBack(drafts);
    drafts.sort((a, b) => a.t - b.t);
    const out: Draft[] = [];
    // in time order: what the clock changed before a moment, then everything logged at that moment, then the states it set
    for (let i = 0; i < drafts.length;) {
      const t = drafts[i].t;
      out.push(...this.fold.advance(t, this.until));
      for (; i < drafts.length && drafts[i].t === t; i++) {
        const d = drafts[i];
        if (this.recount.has(d)) { this.fold.countOnly(d); continue; }
        // A SUB-AGENT RESUMED: ended by its parent's notice, then continued (a SendMessage), its own log going on
        // with no start of its own. Its work after its end starts it again, in the stream, so its next end is one too
        // (a call: a stopped sub-agent's stopped call writes its result just after the stop, which is no resume)
        if (d.kind === "call" && d.parent && this.cursor.ended[d.agent]) {
          const e = this.fold.entity(d.agent);
          if (e && e.ended !== null && d.t > e.ended) {
            const s = { t: d.t, agent: d.agent, name: d.name, parent: d.parent, kind: "agent_start", type: e.type, desc: e.desc } as Draft;
            this.once(s);
            this.fold.apply(s);
            out.push(s);
          }
        }
        if (!this.once(d)) continue;
        if (!this.firstEnd(d)) continue;
        if (d.to) d.to = d.to.map((p) => this.party(p));
        if (d.from !== undefined && typeof d.from !== "string") d.from = this.sender(d.from, d);
        this.fold.apply(d);
        out.push(d);
      }
      out.push(...this.fold.advance(t, this.until));
    }
    if (herdr) for (const s of this.fold.sessions()) if (s.name) this.fold.setBlocked(s.id, herdr[s.name] === "blocked", herdr[s.name] === DIALOG);
    // THE TERMINALS HOLDING A RUNNING AGENT (spec 005 stage 4, G1): the names on herdr's labelled panes whose agent isn't
    // `off`, or null when herdr couldn't be read; an event when that set changes. A fact about agents (their names), no pane
    // word beyond running or not (`blocked` already reaches the stream as FR9's permission rule)
    const names = herdr ? Object.entries(herdr).filter(([, w]) => w !== "off").map(([n]) => n).sort() : null;
    if (JSON.stringify(names) !== JSON.stringify(this.fold.terminals)) {
      const d = { t: now, kind: "terminals", names } as Draft;
      this.fold.apply(d);
      out.push(d);
    }
    // THE SESSIONS THE DESKTOP APP HOLDS OPEN, of those in the stream: a session of the app has no terminal, so with none read
    // nothing else says it is still there (builder.ts `build`). Null, not empty, when the app's records aren't read
    const ids = held && this.fold.sessions().map((s) => s.id).filter((id) => held.has(id)).sort();
    if (JSON.stringify(ids) !== JSON.stringify(this.fold.openSessions ?? null)) {
      const d = { t: now, kind: "open_sessions", ids } as Draft;
      this.fold.apply(d);
      out.push(d);
    }
    // (what entered or left an agent's context since the last step, pushed to whoever follows the stream)
    for (const d of this.fold.heldChanges(now)) { this.fold.apply(d); out.push(d); }
    out.push(...this.fold.advance(now, this.until));
    if (!out.length && !Object.keys(this.delta.logs).length) return [];
    const evs: GenericEvent[] = out.map((d) => ({ seq: ++this.cursor.seq, harness: d.harness || this.fold.entity(d.agent)?.harness || HARNESS, schema: SCHEMA, rules: this.rules, ...d }) as GenericEvent)
      .map(({ seq, t, harness, schema, rules, agent, name, parent, kind, ...rest }) => ({ seq, t, harness, schema, rules, agent, name, parent, kind, ...rest }))
      // (a `terminals` or `open_sessions` event is about no one agent: no agent, name or parent keys at all, not ones left undefined, which a
      // structured copy to the serving thread keeps)
      .map((e) => { if (e.kind === "terminals" || e.kind === "open_sessions") { delete (e as Partial<GenericEvent>).agent; delete (e as Partial<GenericEvent>).name; delete (e as Partial<GenericEvent>).parent; } return e; });
    this.cursor.batch = evs;
    this.fold.numbered(evs);
    await this.journal(now, evs);
    this.stream.append(evs);
    for (const e of evs) this.tallies.event(e as unknown as ContractEvent);
    return evs;
  }

  /** This step into the cursor before its batch reaches the stream: one appended line of what changed, and, every few
   * hundred steps or once the appended lines outgrow the last snapshot (`compactDue`), one full snapshot with the dead
   * weight pruned. */
  private async journal(now: number, evs: GenericEvent[]): Promise<void> {
    if (!compactDue({ journalled: this.journalled, every: this.o.compactEvery ?? COMPACT_STEPS, appended: this.appendedBytes,
                      snapshot: this.snapshotBytes, floor: this.o.compactBytes ?? COMPACT_BYTES })) {
      const line = JSON.stringify({ ...this.delta, seq: this.cursor.seq, batch: evs }) + "\n";
      appendFileSync(this.cursorPath, line);
      this.appendedBytes += Buffer.byteLength(line);
      this.journalled++;
      return;
    }
    this.prune(now);
    const text = JSON.stringify(this.cursor) + "\n";
    await writeAgentState(this.cursorPath, text);
    this.snapshotBytes = Buffer.byteLength(text);
    this.appendedBytes = 0;
    this.journalled = 1;
  }

  /** What the cursor no longer needs: a vanished log; an idle log's open calls and jobs (past every timeout, 6 h); the oldest
   * launches and ends beyond what a sub-agent's first write or a late second notice can still ask for. An idle log keeps its
   * offset, so it is never read again from the start. */
  private prune(now: number): void {
    for (const [path, l] of Object.entries(this.cursor.logs)) {
      if (!existsSync(path)) { delete this.cursor.logs[path]; continue; }
      // (never a log still being read: a catch-up of old logs has every one "idle" by its last record, and a call read
      // at the end of one step lost its open state before its result, read the next, so the result's message never came)
      if (this.lagging.has(path)) continue;
      if (l.st.lastT !== null && now - l.st.lastT > BG_MAX_S) forgetIdle(l.st);
    }
    const keep = <T>(m: Record<string, T>, n: number) => Object.fromEntries(Object.entries(m).slice(-n));
    this.cursor.launches = keep(this.cursor.launches, LAUNCHES_KEPT);
    this.cursor.ended = keep(this.cursor.ended, ENDED_KEPT);
  }

  /** Whom a message reaches, as the stream says it: what the sender wrote, if it is an agent's id; else the session the
   * stream knows by the name the channel table found in it; else a neutral address. It knows no address format: the
   * adapter's table says where a name sits in one. Resolving depends on what has been read so far (Findings). */
  private party(p: Party): Party {
    if (typeof p === "string") return p;
    if (ID.test(p.value) || this.fold.entity(p.value)) return p.value;
    return this.fold.idByName(p.name ?? p.value) ?? { kind: "address", value: p.value };
  }

  /** Who sent a peer message (peer.ts `senderOf`): a session the stream knows, by its desktop id or a name only one live
   *  session goes by; else the sender's neutral address, so no wrong pair is ever drawn. */
  private sender(p: Address, d: Draft): Party {
    const desk = this.o.desktop ?? desktopIds(systemHome);
    const id = senderOf({ t: d.t, from: p.value, session: p.session ?? null, name: p.name ?? null }, (l) => desk.logsOf(l), this.fold.mains(), d.agent);
    return id ?? { kind: "address", value: p.value };
  }

  entities(now: number): EntitiesDoc {
    this.fold.forget(this.stream.oldest(), now);
    return this.fold.doc(this.stream.lastSeq, now, this.stream.oldest());
  }
  /** `GET /entities?totals=0` (G3): the snapshot without totals, right from a start's first step. */
  entitiesNoTotals(now: number): EntitiesNoTotalsDoc { return this.fold.docNoTotals(this.stream.lastSeq, now, this.stream.oldest()); }

  /** What to publish as the entities document: the snapshot once a start's rebuild is done; until then a marker saying so,
   * never the snapshot (its totals are partial, rebuilt from the logs over several steps). */
  publication(now: number): { ready: true; doc: EntitiesDoc } | { ready: false; doc: Rebuilding } {
    if (this.caughtUp) return { ready: true, doc: this.entities(now) };
    const { logs, done } = this.window;
    return { ready: false, doc: rebuilding(now, this.startedAt ?? now, logs ? Math.floor((done / logs) * 100) / 100 : 0) };
  }

  /** A stat and a folder's list: through the watch's cache when the gatherer has one (agents-main), else as they are. */
  private stat = (p: string) => (this.o.fsCache ? this.o.fsCache.stat(p) : statSync(p));
  private list = (d: string) => (this.o.fsCache ? this.o.fsCache.list(d) : readdirSync(d));

  /**
   * A LEAD IS NEVER FOLDED AHEAD OF ITS OWN SUB-AGENTS (AC11 chunk 3): a step reads up to its budget, so at a
   * catch-up a session's log can be read through a moment its sub-agents' logs are not yet read to. Folded then, its states
   * for that stretch were worked out with no sub-agent at work, and stayed in the stream (a lead idle while its continued
   * sub-agent committed): a sub-agent read later re-dates its lead only at the lead's own, later clock. So a session's
   * events, its sub-agents' included, wait while any log of its own is behind (`lagging`), past the last record that log
   * was read to; they go into a later step, in time order with what it reads. Live every log is read through each step,
   * so nothing waits. A gatherer stopped while some wait loses nothing: its start reads the window's history again.
   * Removes the waiting drafts from `drafts` and returns them.
   */
  private holdBack(drafts: Draft[]): Draft[] {
    this.until.clear();
    if (!this.lagging.size) return [];
    // each tree's frontier: the earliest record any of its lagging logs was read to (-Infinity: one not read at all yet)
    const frontier = new Map<string, number>();
    for (const [, l] of this.lagging) frontier.set(l.root, Math.min(frontier.get(l.root) ?? Infinity, l.lastT ?? -Infinity));
    const rootOf = new Map<string, string>();
    for (const l of Object.values(this.cursor.logs)) rootOf.set(l.st.agent, l.root);
    // (and the fold's clock for each of that tree's agents waits at its frontier: `Fold.advance`'s `until`)
    for (const [agent, root] of rootOf) { const f = frontier.get(root); if (f !== undefined) this.until.set(agent, f); }
    const wait: Draft[] = [];
    let k = 0;
    for (const d of drafts) {
      const root = d.agent ? rootOf.get(d.agent) : undefined, f = root === undefined ? undefined : frontier.get(root);
      if (f !== undefined && d.t > f) wait.push(d);
      else drafts[k++] = d;
    }
    drafts.length = k;
    return wait;
  }

  /** Every log's new lines, through the adapter. */
  private codexLabels = new Map<string, string>();
  private scan(now: number): Draft[] {
    const out: Draft[] = [];
    this.o.fsCache?.begin();
    // (the sessions with a sub-agent running, worked out once a scan: asked per log of the whole cursor, it was logs x
    // cursor entries each second)
    const running = new Set<string>();
    for (const l of Object.values(this.cursor.logs)) if (l.st.sub && l.st.started && !this.cursor.ended[l.st.agent]) running.add(l.root);
    for (const cfg of this.o.configDirs) {
      const projects = join(cfg, "projects");
      let projs: string[];
      try { projs = this.list(projects); } catch { continue; }
      for (const proj of projs) {
        let names: string[];
        try { names = this.list(join(projects, proj)); } catch { continue; }
        for (const n of names.filter((n) => n.endsWith(".jsonl")).sort()) {
          const log = join(projects, proj, n);
          let st;
          try { st = this.stat(log); } catch { continue; }
          const age = now - st.mtimeMs / 1000;
          if (age > WINDOW_S && !this.cursor.logs[log]) continue;
          const id = basename(n, ".jsonl");
          const grew = this.read(log, st.size, st.mtimeMs / 1000, () => newLogState(id), log, out);
          // its sub-agents are looked for while it is recent or just wrote (a launch is written there), and while one runs
          const live = running.has(log);
          // (and, at a start, for every session written in the window: its sub-agents' transcripts can be older than its
          // own last write, and their work is in its totals: a session's two older sub-agents)
          if (age < ACTIVE_S || grew || live || (this.held && st.mtimeMs / 1000 >= this.since)) this.scanSubAgents(log, id, out);
        }
      }
    }
    for (const { path, id, label } of rolloutLogs(this.o.codexDirs ?? [], this.list, this.codexLabels)) {
      let file;
      try { file = this.stat(path); } catch { continue; }
      if (now - file.mtimeMs / 1000 > WINDOW_S && !this.cursor.logs[path]) continue;
      const known = this.cursor.logs[path];
      if (known && label && known.st.name !== label) {
        known.st.name = label;
        known.st.madeUpName = false;
        this.delta.logs[path] = known;
        this.emit({ t: now, agent: id, harness: "codex", parent: null, kind: "name", name: label }, out);
      }
      this.read(path, file.size, file.mtimeMs / 1000, () => {
        const st = newLogState(id);
        st.codex = rolloutState(path);
        st.name = label;
        return st;
      }, path, out);
    }
    this.closeAtEnds(out);
    this.closeGone(out);
    return out;
  }

  /** The main sessions seen in their home's sessions folder (`runningSessions`), each with the pid its file last named:
   * only a session that had a file can be told gone by its file going, and a file of that pid there but unreadable (read
   * mid-write) is still its file while that pid runs. Kept for this run only: a gatherer started after a file went says nothing of it. */
  private hadFile = new Map<string, number>();

  /**
   * GONE WITHOUT ITS EXIT RECORD (a harness killed mid-command writes no `cost-state`: one session showed its lane at a
   * command for over an hour after its terminal crashed, while a new session of its name sat idle). A main session, its log
   * read through, ends as at its exit (`harnessGone`) when
   *   - a newer main session of its name started after its last record (taken over; two that both write on are both live), or
   *   - its process is gone: it had a file in its home's sessions folder, and the file is gone or its pid no longer runs.
   * The sessions folder is Claude Code's own, undocumented (`runningSessions`): no folder or a file of another shape closes
   * nothing, so a change in the harness leaves a session open, never closes a live one.
   */
  private closeGone(out: Draft[]): void {
    const mains = Object.entries(this.cursor.logs).filter(([, k]) => !k.st.sub && k.st.started);
    if (!mains.length) return;
    // (each home's folder read once a step, and only when a session is there to ask about)
    const procs = new Map<string, ReturnType<typeof runningSessions>>();
    const runningIn = (cfg: string) => { if (!procs.has(cfg)) procs.set(cfg, runningSessions(cfg)); return procs.get(cfg)!; };
    // each session's latest start, the stream's or this step's (a session read for the first time is in no entity yet)
    const startOf = new Map<string, number>();
    for (const [, k] of mains) { const e = this.fold.entity(k.st.agent); if (e) startOf.set(k.st.agent, e.started); }
    for (const d of out) if (d.kind === "agent_start" && !d.parent) startOf.set(d.agent, Math.max(startOf.get(d.agent) ?? -Infinity, d.t));
    for (const [path, known] of mains) {
      const st = known.st;
      if (st.codex || st.down || st.lastT === null || this.cursor.ended[st.agent]) continue;
      let size: number;
      try { size = this.stat(path).size; } catch { continue; }
      if (known.offset < size) continue;
      const cfg = this.o.configDirs.find((c) => path.startsWith(join(c, "projects")));
      const running = cfg === undefined ? null : runningIn(cfg);
      let gone = false;
      if (running) {
        const pid = running.byId.get(st.agent), had = this.hadFile.get(st.agent);
        if (pid !== undefined) { this.hadFile.set(st.agent, pid); gone = !pidRuns(pid); }
        // (an unreadable file is its file only while that pid runs: a harness killed mid-write leaves it cut off for good)
        else gone = had !== undefined && (!running.unread.has(had) || !pidRuns(had));
      }
      const last = st.lastT;
      if (!gone && st.name && !st.madeUpName) {
        gone = mains.some(([p, k]) => p !== path && !k.st.sub && k.st.name === st.name && (startOf.get(k.st.agent) ?? -Infinity) > last);
      }
      if (!gone) continue;
      for (const d of harnessGone(st)) this.emit(d, out);
      this.delta.logs[path] = known;
    }
  }

  /** ENDED IN THIS STEP, ITS LOG ALREADY READ THROUGH: a sub-agent's log can be read before its parent's notice that ends
   * it, in the same step, so the end isn't known yet when its log is (`scanSubAgents` closes a call only for an end
   * already known). Its calls still open get their `abandoned` result at the end here, so the same calls end whatever
   * order the logs are read in, and however much of them a step reads. */
  private closeAtEnds(out: Draft[]): void {
    const ends = new Map<string, number>();
    // (the first in time is the end, as `once` keeps it. An end drafted in a step before and held back to this one
    // (`waiting`) is folded in only after this scan, so it counts here too: read in pieces, a sub-agent's log read through
    // the step after its end was drafted kept its open call open, the catch-up done and no step left to close it)
    for (const d of [...this.waiting, ...out]) if (d.kind === "agent_end" && !this.cursor.ended[d.agent]) ends.set(d.agent, Math.min(ends.get(d.agent) ?? Infinity, d.t));
    if (!ends.size) return;
    for (const [path, known] of Object.entries(this.cursor.logs)) {
      const end = known.st.sub ? ends.get(known.st.agent) : undefined;
      if (end === undefined) continue;
      let size: number;
      try { size = this.stat(path).size; } catch { continue; }
      if (known.offset >= size) this.abandonOpen(path, known, end, out);
    }
  }

  /** An ended sub-agent's calls from before its end, still open: each gets its `abandoned` result at its end. */
  private abandonOpen(path: string, known: LogEntry, end: number, out: Draft[]): void {
    const left = (known.st.abandoned ??= {});
    for (const [call, c] of Object.entries(known.st.calls)) {
      // (a background job runs on past its sub-agent's end, FR3: its own record ends it)
      if (c.t > end || c.done !== undefined || c.job) continue;
      this.emit({ t: end, agent: known.st.agent, name: null, parent: known.st.parent, kind: "result", call, chars: null,
                  duration_s: Math.round((end - c.t) * 1000) / 1000, outcome: "abandoned" }, out);
      delete known.st.calls[call];
      left[call] = end;
      this.delta.logs[path] = known;
    }
  }

  // A SUB-AGENT IS ITS OWN ENTITY (FR1): each writes <session>/subagents/agent-<id>.jsonl, with a meta file naming its
  // type, its task, the call that launched it and, at depth 2 and below, the sub-agent that did
  private scanSubAgents(log: string, root: string, out: Draft[]): void {
    const dir = join(log.replace(/\.jsonl$/, ""), "subagents");
    let names: string[];
    try { names = this.list(dir); } catch { return; }
    for (const n of names.filter((n) => /^agent-\w+\.jsonl$/.test(n)).sort()) {
      const path = join(dir, n), id = n.slice(6, -6), metaPath = join(dir, `agent-${id}.meta.json`);
      let st;
      try { st = this.stat(path); } catch { continue; }
      const meta = () => { try { return JSON.parse(readFileSync(metaPath, "utf8")); } catch { return {}; } };
      this.read(path, st.size, st.mtimeMs / 1000, () => {
        const m = meta();
        const parent = typeof m.parentAgentId === "string" ? m.parentAgentId : (m.toolUseId && this.cursor.launches[m.toolUseId]) || root;
        return newLogState(id, { parent, type: m.agentType ?? null, desc: m.description ?? null });
      }, log, out);
      // ITS OWN RECORD SAYS WHEN IT'S DONE: the meta gains `finished`, whether or not its parent's log got a notice
      const known = this.cursor.logs[path];
      // ENDED, ITS CALLS FROM BEFORE ITS END STILL OPEN (ended sub-agents listed open calls,
      // one for 4 h 45 min): once its log is read through, each gets its `abandoned` result at its end, as at a session's
      // exit. Whatever ended it (its parent's notice, a stop, its meta), those can't answer now
      if (known && this.cursor.ended[id] && known.offset >= st.size) {
        const end = this.fold.entity(id)?.ended;
        if (end !== null && end !== undefined) this.abandonOpen(path, known, end, out);
      }
      if (!known || this.cursor.ended[id]) continue;
      // (only once its log is read through: a start's catch-up reads it over steps, and its calls still open at its end
      // are what its end makes abandoned)
      if (known.offset < st.size) continue;
      let mt: number;
      try { mt = this.stat(metaPath).mtimeMs; } catch { continue; }
      if (known.meta === mt) continue;
      known.meta = mt;
      this.delta.logs[path] = known;
      if (meta().finished && known.st.started && known.st.lastT !== null) {
        // its calls still open can't end now: abandoned, at its last record (as a session's at its harness's exit)
        const at = known.st.lastT, left = (known.st.abandoned ??= {});
        for (const [call, c] of Object.entries(known.st.calls)) {
          if (c.job) continue;      // (a background job runs on past its sub-agent's end, FR3: its own record ends it)
          this.emit({ t: at, agent: id, name: null, parent: known.st.parent, kind: "result", call, chars: null,
                      duration_s: Math.round((at - c.t) * 1000) / 1000, outcome: "abandoned" }, out);
          left[call] = at;
          delete known.st.calls[call];
        }
        this.emit({ t: at, agent: id, name: null, parent: known.st.parent, kind: "agent_end" }, out);
      }
    }
  }

  /** `readLog`, and while a start rebuilds, whether this log of the window is read through (the rebuild's progress). */
  private read(path: string, size: number, mtime: number, fresh: () => LogState, root: string, out: Draft[]): boolean {
    const grew = this.readLog(path, size, mtime, fresh, root, out);
    if (this.held && mtime >= this.since) {
      this.window.logs++;
      if (this.reread.has(path) && (this.cursor.logs[path]?.offset ?? 0) >= size) this.window.done++;
    }
    return grew;
  }

  /** A log's lines since its offset (a first look: from the start, its tail, or its end, by how recent and big it is).
   * True when it had new lines. */
  private readLog(path: string, size: number, mtime: number, fresh: () => LogState, root: string, out: Draft[]): boolean {
    let known = this.cursor.logs[path];
    // FIRST LOOK: written inside the window, its tail is read (what the stream already holds is dropped, `held`); idle since
    // before it, from its end. A log registered at its end that has been written in the window since is looked at once
    // more, at the first step after a start
    // (and, at a start, every log written in the window once more from the window's start: the totals are rebuilt from it)
    if (!known || (this.held && mtime >= this.since && !this.reread.has(path))) {
      // BY TIME, NOT BYTES: from its first record inside the window, however far back, so the totals
      // cover their whole window; a fixed tail (8 MB here, fleet.py's 6 MB) cut busy sessions short. Finding it is charged
      // to the step's budget too: at a start every log has a first look, and all of them in one step blocked 41 s
      const inWindow = mtime >= this.since;
      if (inWindow && this.budget <= 0) { this.behind = true; this.lag(path, root, known?.st.lastT ?? null); return false; }
      // (marked re-read only once it is: a log the budget put off is re-read at a later step, not skipped)
      if (this.held) this.reread.add(path);
      const cost = { bytes: 0 }, offset = !inWindow ? size : windowStart(path, size, this.since, cost);
      this.budget -= cost.bytes;
      const st = fresh();
      if (st.codex && inWindow && offset > 0) primeRollout(st, path, size);
      if (known && inWindow) carryJobs(known.st, st, this.since, this.now);
      known = this.cursor.logs[path] = { offset, st, root, ...(inWindow ? { read: true as const } : {}) };
      this.delta.logs[path] = known;
    }
    if (size < known.offset) { known.offset = 0; this.holding.delete(path); }   // rewritten: read again
    if (size <= known.offset) {
      // (an agent quiet since before this start, its terminal still open: what it holds is read once, while there is budget)
      if (!this.holding.has(path) && !known.st.codex && this.budget > 0 && this.open(known.st)) {
        const h = this.follow(path, known);
        if (h) this.fold.setHeld(known.st.agent, heldFiles(h), pastFiles(h));
      }
      return false;
    }
    // A STEP READS AT MOST ITS BUDGET (TC3): a start's catch-up spreads over steps, each short, never one long block of the
    // event loop the agent-state tick shares; a line longer than the budget is still read whole
    if (this.budget <= 0) { this.behind = true; this.lag(path, root, known.st.lastT); return false; }
    // (what its agent holds is followed from the log's first line, however late the log is met)
    const holds = known.st.codex ? undefined : this.holding.get(path) ?? this.follow(path, known);
    // (at least a line, though following it took what was left)
    const want = Math.min(size - known.offset, Math.max(1, this.budget));
    const fd = openSync(path, "r");
    let chunk = Buffer.alloc(want);
    try {
      readSync(fd, chunk, 0, want, known.offset);
      if (chunk.lastIndexOf(10) < 0 && known.offset + want < size) {
        const nl = nextNewline(fd, known.offset + want, size);
        chunk = Buffer.alloc(nl - known.offset);
        readSync(fd, chunk, 0, chunk.length, known.offset);
      }
    } finally { closeSync(fd); }
    const end = chunk.lastIndexOf(10) + 1;                        // a half-written last line waits for the next pass
    // (cut short by the budget, not a half-written line: its tree waits for it, below)
    const short = known.offset + chunk.length < size;
    if (known.offset + want < size) this.behind = true;
    this.budget -= Math.max(end, 1);
    known.offset += end;
    if (end) this.delta.logs[path] = known;
    for (const line of chunk.subarray(0, end).toString("utf8").split("\n")) {
      if (!line) continue;
      if (known.st.codex) {
        for (const d of codexLine(known.st, line, this.table)) this.emit(d, out);
        continue;
      }
      if (holds) holdLine(holds, line);
      for (const d of adaptLine(known.st, line, this.table)) {
        // A COMPACTION SAYS WHAT ITS AGENT STILL HOLDS (held.ts, from the rows it kept): on the stream, so a view that
        // follows events sees what a compaction let go without asking for the entities document. The files the harness
        // attaches again after the boundary come on later lines, and reach the entities document as they do
        if (d.kind === "compact" && holds) d.held = heldFiles(holds);
        this.emit(d, out);
        if (known.st.sub && d.kind === "result" && d.job === "started") this.release(path, known, out);
      }
      const other = queuedForOther(known.st, line);
      if (other) this.route(path, other, line, out);
      for (const s of stoppedForOther(known.st, line)) this.routeStop(path, known.root, s, out);
    }
    // (said once the log is read level: a start's catch-up passes through what it held hours ago)
    if (end && holds && !short) this.fold.setHeld(known.st.agent, heldFiles(holds), pastFiles(holds));
    if (short) this.lag(path, root, known.st.lastT);
    return end > 0;
  }

  /** What a log held up to where it is read, worked out from its first line, and followed from here on; undefined when it
   * can't be opened now, asked again at its next look. Charged to the step's budget, so a start's logs take a step each. */
  private follow(path: string, known: LogEntry): HeldState | undefined {
    this.budget -= known.offset;
    const h = heldIn(path, known.offset);
    if (!h) return undefined;
    this.holding.set(path, h);
    return h;
  }

  /** Whether a main session is the one in an open terminal: the newest of its name, as the stream last said. */
  private open(st: LogState): boolean {
    return !st.sub && st.name !== null && !!this.fold.terminals?.includes(st.name) && this.fold.idByName(st.name) === st.agent;
  }

  /** A log left with more to read this step: its tree's events past its last read record wait (`holdBack`). */
  private lag(path: string, root: string, lastT: number | null): void {
    this.lagging.set(path, { root, lastT });
  }

  /** A TASKSTOP OF A JOB ANOTHER LOG STARTED: read into the log, under the same session,
   * that started it, as `route` reads a queued notice; one no log owns yet waits for that log's receipt (`release`). A
   * stopped shell job gets no later notice, so this is its one end. */
  private routeStop(from: string, root: string, stop: { task: string; t: number }, out: Draft[]): void {
    const ids = { task: stop.task, call: null };
    for (const [path, l] of Object.entries(this.cursor.logs)) {
      if (path === from || l.root !== root || !ownsJob(l.st, ids)) continue;
      // (at a start, a log still to be read again holds its state from before: the stop waits for the fresh one's receipt)
      if (this.held && !this.reread.has(path) && this.inWindow(path)) break;
      for (const d of adaptStop(l.st, stop.task, stop.t)) this.emit(d, out);
      this.delta.logs[path] = l;
      return;
    }
    this.queued.set(`${root}||${stop.task}|stop`, { root, ids, line: "", stop });
    if (this.queued.size > QUEUED_KEPT) this.queued.delete(this.queued.keys().next().value!);
  }

  /** A SUB-AGENT'S JOB ENDS AT ITS SESSION'S QUEUE RECORD (TNI's stage 4 live): the session's log queues the end of a
   * job one of its sub-agents started, and the sub-agent's own log gets its copy only at the hand-over, minutes later once
   * its turn is busy (one job: 165 s). The line goes to the sub-agent's log that owns the job, as its own queue
   * record; one no log owns yet waits for that log's receipt, so a log read in one pass after its session's (the scan's
   * order) ends it at the same record as when read live. */
  private route(root: string, ids: { task: string | null; call: string | null }, line: string, out: Draft[]): void {
    for (const [path, l] of Object.entries(this.cursor.logs)) {
      if (l.root !== root || !l.st.sub || !ownsJob(l.st, ids)) continue;
      // (AT A START, NOT A LOG STILL TO BE READ AGAIN: the session's log is read again before its
      // sub-agents', so this is the sub-agent's state from before the restart, about to be replaced. Given it, the line was
      // lost with it, and the fresh state ended the job a second time at the hand-over. It waits for the fresh one's receipt)
      // (BACKED BY `firstEnd`, one end per job in the stream: on every restart case tested, either rule alone keeps the one
      // end, and only both taken out go red, so neither is dead: remove one only with a case the other misses)
      if (this.held && !this.reread.has(path) && this.inWindow(path)) break;
      for (const d of adaptQueued(l.st, line, this.table)) this.emit(d, out);
      this.delta.logs[path] = l;
      return;
    }
    // (a copy of the line of its own: split from the step's chunk, it would keep the whole chunk, up to 2 MB, while it waits)
    this.queued.set(`${root}|${ids.call ?? ""}|${ids.task ?? ""}`, { root, ids, line: Buffer.from(line, "utf8").toString("utf8") });
    // (one no receipt ever claims: its sub-agent's log read past its hand-over first, or beyond the window)
    if (this.queued.size > QUEUED_KEPT) this.queued.delete(this.queued.keys().next().value!);
  }

  /** A START'S CATCH-UP DONE, A QUEUED END NO RECEIPT CLAIMED (R2e): a sub-agent whose receipt came
   * before the window's start has a fresh state without it, so the line would wait for good. Given to a log that owns the
   * job now, if one does; else dropped (its end is in the stream already, or comes at the hand-over). */
  private settle(out: Draft[]): void {
    for (const q of this.queued.values()) {
      const owner = Object.entries(this.cursor.logs).find(([, l]) => l.root === q.root && (l.st.sub || !!q.stop) && ownsJob(l.st, q.ids));
      if (!owner) continue;
      for (const d of q.stop ? adaptStop(owner[1].st, q.stop.task, q.stop.t) : adaptQueued(owner[1].st, q.line, this.table)) this.emit(d, out);
      this.delta.logs[owner[0]] = owner[1];
    }
    this.queued.clear();
  }

  /** ONE END PER JOB, IN THE STREAM (R2e): the adapter keeps one end per call in one log's state, but a
   * start can give a log a fresh state that never read the call (its receipt before the window). Its hand-over then ended
   * the job again, duration null, though the queue record's end was already in the stream. BACKED BY `route`'s wait for a
   * log still to be read again: on every restart case tested, either rule alone keeps the one end, and only both taken out
   * go red, so neither is dead: remove one only with a case the other misses. */
  private firstEnd(d: Draft): boolean {
    if (d.kind !== "result" || d.job !== "ended" || !d.call) return true;
    const k = `${d.agent}|${d.call}`;
    if (this.jobEnds.has(k)) return false;
    this.jobEnds.add(k);
    if (this.jobEnds.size > JOB_ENDS_KEPT) this.jobEnds.delete(this.jobEnds.values().next().value!);
    return true;
  }

  /** Whether a start reads this log again over the window (`readLog`'s rule: written since the window began). */
  private inWindow(path: string): boolean {
    try { return this.stat(path).mtimeMs / 1000 >= this.since; } catch { return false; }
  }

  /** A sub-agent's job just started (its receipt read): a queued end of it already read from its session's log, now its. */
  private release(path: string, known: LogEntry, out: Draft[]): void {
    for (const [k, q] of this.queued) {
      if (q.root !== known.root || !ownsJob(known.st, q.ids)) continue;
      this.queued.delete(k);
      for (const d of q.stop ? adaptStop(known.st, q.stop.task, q.stop.t) : adaptQueued(known.st, q.line, this.table)) this.emit(d, out);
      this.delta.logs[path] = known;
    }
  }

  private emit(d: Draft, out: Draft[]): void {
    if (d.t < this.since) return;
    if (this.held) {
      if (d.kind === "agent_start") this.life.set(d.agent, d.t);
      const k = sameAs(d, this.life.get(d.agent));
      if (k && this.held.has(k)) {
        // already in the stream: appended again never; its call or result counted by today's rules
        if (d.kind === "call" || d.kind === "result") { this.recount.add(d); out.push(d); }
        return;
      }
    }
    if (d.kind === "call" && d.call && (d.tool === "Agent" || d.tool === "Task")) this.cursor.launches[d.call] = this.delta.launches[d.call] = d.agent;
    out.push(d);
  }

  /** An agent ends once: its meta, its parent's notice or result and a stop can each say so, read in any order; the first in
   * time is the end. A start after it (a resumed agent) lets it end again. */
  private once(d: Draft): boolean {
    // (a start older than its end brings nothing back, as the fold reads lives by time: a sub-agent's own log reached a
    // step after its parent's notice that ended it gives its first start late)
    if (d.kind === "agent_start" && this.cursor.ended[d.agent]) {
      const end = this.fold.entity(d.agent)?.ended;
      if (end === null || end === undefined || d.t >= end) { delete this.cursor.ended[d.agent]; this.delta.ended[d.agent] = null; }
    }
    if (d.kind !== "agent_end") return true;
    if (this.cursor.ended[d.agent]) return false;
    this.cursor.ended[d.agent] = this.delta.ended[d.agent] = true;
    return true;
  }
}

/** The marker in the entities document's place while a start rebuilds the totals. */
export const rebuilding = (t: number, since: number, progress: number): Rebuilding => ({ schema: SCHEMA, t, status: "rebuilding", progress, since });

/** Every session an entities document names (`entities.json`, the last run's), with who launched it; none from a rebuilding
 *  marker, a file that isn't there, or one that doesn't read. */
export function namesKnown(path: string): { id: string; name: string | null; parent: string | null }[] {
  let doc: { agents?: unknown };
  try { doc = JSON.parse(readFileSync(path, "utf8")); } catch { return []; }
  if (!Array.isArray(doc?.agents)) return [];
  return (doc.agents as { id?: unknown; name?: unknown; parent?: unknown }[])
    .filter((a) => typeof a?.id === "string")
    .map((a) => ({ id: a.id as string, name: typeof a.name === "string" ? a.name : null, parent: typeof a.parent === "string" ? a.parent : null }));
}

/** `entities.json` beside the agent-state file (TC1). */
export const entitiesPath = (agentState: string) => join(dirname(agentState), "entities.json");
