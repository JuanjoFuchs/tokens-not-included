// THE CONTRACT FOLLOWER (spec 005 stage 4, FR12): TNI's one reader of the gatherer's contract, `GET /entities` and
// `GET /events?since=<seq>` (Server-Sent Events, FR11), folded into the builder's memory as they come.
//
// WHY IT REPLAYS THE KEPT STREAM, NOT ONLY WHAT FOLLOWS THE SNAPSHOT: the agent-state document needs what the snapshot
// doesn't carry, each agent's calls of the last minute, its jobs of the last 6 h (BG_MAX_S), its last prompt and brief. So
// at start it reads the snapshot for who exists by name, then the stream from its oldest kept event, then live. A drop
// resumes by `Last-Event-ID` (no gap, no repeat); a cursor older than the oldest kept event is answered with an error naming
// it, and the follower starts over from there with a fresh memory.
import { get, type IncomingMessage } from "node:http";
import { apply, known, newMemory, seed, type ContractEvent, type Entities, type Memory } from "./builder.js";

export interface FollowStatus {
  /** The newest event folded in; 0 before any. */
  seq: number;
  /** Caught up: every event up to the snapshot's `seq` has come (or, with no snapshot, the stream went quiet). */
  ready: boolean;
  /** The snapshot's `seq` it waits for until ready; null with no snapshot (a slow replay shows here). */
  target: number | null;
  /** When it began catching up (epoch s), at its start or a reset; null once ready. */
  since: number | null;
  connected: boolean; connects: number; resets: number;
  /** When it lost the gatherer (ms since the epoch), while it is lost; null while connected or before it ever was. */
  lost: number | null;
  /** When a connect was first refused (ms since the epoch), while nothing has answered since: no gatherer holds the port.
   * null once anything answers, a rebuild's 503 included. */
  refused: number | null;
  /** Events folded in; events seen twice (dropped); events whose `seq` skipped past the next. */
  applied: number; repeats: number; gaps: number;
  /** The snapshot's answer at the last read: 200, the rebuild's 503, or 0 when the gatherer didn't answer. */
  snapshot: number;
  /** When the stream last read the logs, its newest `: read <t>` comment (epoch s); null before the first, or from a
   * gatherer that sends none (an older one). */
  readAt: number | null;
}

/** How far the stream's read may lag a file document before its contract is built anyway, uncovered. */
export const READ_MAX_S = 10;

/** Why a `/world` answers from the file reader though the contract is the setting: no notice on the page, since
 * the file reader's view is correct data, but the world says so for the checks and agents. Null when it answers from its
 * setting, the file is the setting, or the file was asked for by name (`?source=file`: no fallback). */
export function fallbackOf(setting: "file" | "contract", served: "file" | "contract", st: Pick<FollowStatus, "ready" | "seq" | "target" | "since">,
  asked: "file" | "contract" | null = null): { reason: string; seq: number; target: number | null; since: number | null } | null {
  if (setting !== "contract" || served !== "file" || asked === "file") return null;
  return { reason: notReady(st), seq: st.seq, target: st.target, since: st.since };
}

/** Why the contract isn't served yet, in words (once caught up, "not caught up: 0 of 0" until the first build
 * was false). */
export function notReady(st: Pick<FollowStatus, "ready" | "seq" | "target" | "since">): string {
  if (st.ready) return "caught up, the first gatherer document is being built";
  if (st.target === null) return "catching up on the gatherer's stream";
  const since = st.since !== null ? `, since ${new Date(st.since * 1000).toISOString()}` : "";
  return `gatherer not caught up: ${st.seq} of ${st.target}${since}`;
}

/**
 * A FILE DOCUMENT'S CONTRACT WAITS FOR THE STREAM'S READ (AC11 chunk 1: a lane's `say`, read from the log by
 * the file, reached the follower after the contract of the same time was built). With the stream's read at or after the
 * document's time `t`, everything the file had read is in the stream (`covered`); the hold keeps what came after `t` out.
 * Before that, `waiting`. No read ever heard: `covered`, the hold alone as before. Left open: a record written after `t` but
 * stamped before it (spec 005).
 * ...NEVER FOREVER: a stalled stream loop or a quiet follower left the read below every new file document, and
 * no contract document was built at all. More than READ_MAX_S behind, `uncovered`: built anyway, and the pair says so.
 */
export function coverage(readAt: number | null, t: number): "covered" | "waiting" | "uncovered" {
  if (readAt === null || readAt >= t) return "covered";
  return t - readAt > READ_MAX_S ? "uncovered" : "waiting";
}

/**
 * WHICH FILE DOCUMENT THE CONTRACT IS BUILT AT: THE NEWEST ONE THE READ COVERS, NOT THE NEWEST (AC11).
 * `times`: the file documents kept, oldest first; `builtT`: the last one built. Built at the newest only,
 * the contract waited whenever the stream's step ran just before the file's tick, each newest document a fraction past the
 * read, for 3-19 s, and was never READ_MAX_S behind to be given up on. Now: the newest kept one at or before the read,
 * covered; none, and the read more than READ_MAX_S behind the newest, the newest, uncovered; none yet, the oldest still to
 * build, waiting (the follower is held there, so it never folds past a document still to be built). Null: none newer.
 */
export function pairTarget(times: number[], readAt: number | null, builtT: number): { t: number; read: "covered" | "waiting" | "uncovered" } | null {
  const pending = times.filter((t) => t > builtT);
  if (!pending.length) return null;
  const newest = pending[pending.length - 1];
  if (readAt === null) return { t: newest, read: "covered" };
  const ok = pending.filter((t) => t <= readAt);
  if (ok.length) return { t: ok[ok.length - 1], read: "covered" };
  return coverage(readAt, newest) === "uncovered" ? { t: newest, read: "uncovered" } : { t: pending[0], read: "waiting" };
}

/** With no snapshot to name a `seq`, caught up after this long without an event. */
const QUIET_MS = 400, RETRY_MS = 1000;
/** A hold that doesn't move this long is let go: the file side, which moves it, has stopped, and every event
 * would wait in memory. A document a second moves it; 10 s is the file's own staleness and then some. */
const HOLD_MAX_S = 10;

export class Follower {
  mem: Memory = newMemory();
  private st: FollowStatus = { seq: 0, ready: false, target: null, since: null, connected: false, connects: 0, resets: 0, lost: null, refused: null, applied: 0, repeats: 0, gaps: 0, snapshot: 0, readAt: null };
  private target = Infinity;
  /** The snapshot, until the history up to its `seq` is read and its states taken. */
  private snap: Entities | null = null;
  private req: ReturnType<typeof get> | null = null;
  private quiet: NodeJS.Timeout | null = null;
  private stopped = false;

  /** `base`: the gatherer's server, `http://127.0.0.1:<port>`. `onSecond`: called while catching up, for each whole second of
   * the stream's time in the last `warmS` before the follower started, after the events up to it are folded in: the
   * documents a builder would have made then, so its `since`s hold as if it had been running. */
  constructor(private base: string, private onSecond?: (t: number) => void, private warmS = 600, private holdMaxS = HOLD_MAX_S) {}
  /** EVERY EVENT AS IT COMES, in the stream's order, before any hold or warm-up (counts.ts, the station counter: it counts
   * calls page or no page, and passes by what it has counted, a repeat or a replay). */
  onEvent: ((e: ContractEvent) => void) | null = null;
  /** The snapshot each time one is read: who exists by name, and how far its stream goes. */
  onSnapshot: ((snap: Entities) => void) | null = null;
  private warmFrom = Date.now() / 1000 - 600;
  private warmAt = -Infinity;
  /** HELD AT A TIME (`holdUntil`): no event dated after it is folded, nor any after such an event in the stream (the order
   * is the stream's); they wait here, the newest one's `seq` in `heldSeq`, so a repeat is still a repeat. */
  private holdT = Infinity;
  private held: ContractEvent[] = [];
  private heldSeq = 0;
  /** Lets go of a hold that hasn't moved in `holdMaxS`, armed while anything waits. */
  private letGo: NodeJS.Timeout | null = null;
  /** THE WARM-UP'S EVENTS, FOLDED ONLY ONCE ALL HAVE COME (the switch frame's item 2): the stream is in the
   * order the gatherer read its logs, one after another, so an agent read late has events dated long before the last one
   * sent. Folded as they came, one agent's run took the warm-up's seconds to their end, and every later agent's earlier
   * events had no second left to be seen in (AC11 chunk 2: four agents in only its last 5 s). Kept here
   * until caught up, then folded by time (`warmFold`); `warmSeq` the newest one's `seq`. */
  private warm: ContractEvent[] = [];
  private warmSeq = 0;

  status = (): FollowStatus => ({ ...this.st, seq: Math.max(this.mem.seq, this.warmSeq, this.takenSeq), target: Number.isFinite(this.target) ? this.target : null });

  /**
   * A CONTRACT DOCUMENT HOLDS NOTHING FROM AFTER ITS OWN TIME (AC11 chunk 2): with the file the source,
   * the contract is built at each file document's time; folded to the moment that document was read, a late read gave it
   * calls from after its date. Held at `t`, the memory is the stream as of `t`; moving the hold folds what waited, in order,
   * up to the first event still after it. `Infinity` holds nothing.
   */
  holdUntil(t: number): void {
    this.holdT = t;
    while (this.held.length && !(this.held[0].t > t)) this.fold(this.held.shift()!);
    this.armLetGo();
  }

  /** (re)armed at every move of the hold, and when an event starts waiting: holdMaxS without a move, the hold is let go */
  private armLetGo(): void {
    if (this.letGo) clearTimeout(this.letGo);
    this.letGo = this.held.length && !this.stopped ? setTimeout(() => this.holdUntil(Infinity), this.holdMaxS * 1000) : null;
    this.letGo?.unref();
  }

  /** From the start (the snapshot, then the kept stream), or, given the `seq` this memory already holds, resumed from it. */
  start(cursor?: number): void {
    this.warmFrom = Date.now() / 1000 - this.warmS;
    this.st.since = Date.now() / 1000;
    if (cursor === undefined) { void this.begin(); return; }
    this.mem.seq = cursor;
    this.follow(cursor, true);
  }

  stop(): void { this.stopped = true; this.req?.destroy(); if (this.quiet) clearTimeout(this.quiet); if (this.letGo) clearTimeout(this.letGo); }

  /** ONLY THE STREAM'S LAST `fromS` SECONDS AT A START (null: all of it, from its oldest kept event). A server's station
   *  counts and call runs come whole from the gatherer's tallies (tallies.ts), so what it folds from the stream needs only
   *  the hours its builder looks back (a job's 6 h, BG_MAX_S), never the kept week, 324 MB read at every start. */
  fromS: number | null = null;

  /** Who exists by name, and how far the stream goes, from the snapshot; then the stream from its oldest kept event, or from
   *  `fromS` back (`since_t`, the gatherer's cursor for that time). */
  private async begin(): Promise<void> {
    if (this.stopped) return;
    const snap = await this.snapshot();
    this.target = snap?.seq ?? Infinity;
    this.take(snap);
    if (this.fromS !== null) this.follow(0, false, this.now() - this.fromS);
    else this.follow(Math.max(0, (snap?.oldest ?? 1) - 1), false);
  }

  /** Who exists by name now; their states once the history up to the snapshot's `seq` is read (at once if there is none). */
  private take(snap: Entities | null): void {
    if (!snap) return;
    this.onSnapshot?.(snap);
    known(this.mem, snap);
    if (snap.seq <= this.mem.seq) seed(this.mem, snap);
    else this.snap = snap;
  }

  private snapshot(): Promise<Entities | null> {
    return new Promise((ok) => {
      // (without totals, which TNI doesn't need: answered from the gatherer's first step, through its rebuild)
      get(`${this.base}/entities?totals=0`, (r) => {
        let body = "";
        r.setEncoding("utf8").on("data", (c) => { body += c; }).on("end", () => {
          this.st.snapshot = r.statusCode ?? 0;
          try { ok(r.statusCode === 200 ? JSON.parse(body) : null); } catch { ok(null); }
        });
      }).on("error", () => { this.st.snapshot = 0; ok(null); });
    });
  }

  /** Follow from `since`; `resume`: a reconnect, which names its cursor by `Last-Event-ID`; `sinceT` (epoch s), a first
   *  connect from the first event dated then instead of from a `seq`. */
  private follow(since: number, resume: boolean, sinceT?: number): void {
    if (this.stopped) return;
    const headers: Record<string, string> = { Accept: "text/event-stream" };
    if (resume) headers["Last-Event-ID"] = String(since);
    const query = resume ? "" : sinceT !== undefined ? `?since_t=${sinceT}` : `?since=${since}`;
    const req = get(`${this.base}/events${query}`, { headers }, (r) => this.read(r));
    this.req = req;
    req.on("error", (e: NodeJS.ErrnoException) => { if (e.code === "ECONNREFUSED") this.st.refused ??= Date.now(); this.retry(); });
  }

  private read(r: IncomingMessage): void {
    this.st.refused = null;
    if (r.statusCode !== 200) { r.resume(); this.retry(); return; }
    this.st.connected = true; this.st.connects++; this.st.lost = null;
    this.settle();
    let buf = "", event = "message", data: string[] = [];
    r.setEncoding("utf8");
    r.on("data", (chunk: string) => {
      buf += chunk;
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).replace(/\r$/, ""); buf = buf.slice(nl + 1);
        if (line === "") { if (data.length) this.message(event, data.join("\n")); event = "message"; data = []; }
        // (a comment: the stream's read, `: read <t>`, no event: `covers`)
        else if (line.startsWith(": read ")) { const t = Number(line.slice(7)); if (Number.isFinite(t) && t > (this.st.readAt ?? -Infinity)) this.st.readAt = t; }
        else if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
      }
    });
    r.on("close", () => { this.st.connected = false; this.st.lost ??= Date.now(); this.retry(); });
  }

  private message(event: string, data: string): void {
    let o: any;
    try { o = JSON.parse(data); } catch { return; }
    if (event === "error") {
      // A CURSOR OLDER THAN THE OLDEST KEPT EVENT: what fell off can't be had, so start over from what is kept
      this.st.resets++;
      this.mem = newMemory();
      this.held = []; this.heldSeq = 0; this.armLetGo();
      this.warm = []; this.warmSeq = 0;
      this.catchGen++; this.catching = false; this.takenSeq = 0;     // (a catch-up in flight was for the memory just dropped)
      this.st.ready = false; this.st.since = Date.now() / 1000;
      this.req?.destroy();
      this.req = null;
      void this.snapshot().then((snap) => {
        this.target = snap?.seq ?? Infinity;
        this.take(snap);
        this.follow(Math.max(0, Number(o.oldest ?? 1) - 1), false);
      });
      return;
    }
    const e = o as ContractEvent;
    if (!Number.isFinite(e.seq)) return;
    this.onEvent?.(e);
    const last = Math.max(this.mem.seq, this.heldSeq, this.warmSeq, this.takenSeq);
    if (e.seq <= last) { this.st.repeats++; return; }
    if (last > 0 && e.seq > last + 1) this.st.gaps++;
    if (this.held.length || e.t > this.holdT) {
      this.held.push(e); this.heldSeq = e.seq;
      if (!this.letGo) this.armLetGo();
      if (this.heldSeq >= this.target) this.caughtUp();     // (what waits behind the hold has come: the history is in)
      this.settle();
      return;
    }
    this.fold(e);
  }

  /** One event into the memory, in the stream's order. */
  private fold(e: ContractEvent): void {
    // (one in the warm-up's seconds, while catching up: kept, to be folded by time once all have come)
    if (!this.st.ready && this.onSecond && e.t >= this.warmFrom) {
      this.warm.push(e); this.warmSeq = e.seq;
      if (this.warmSeq >= this.target) this.caughtUp();
      this.settle();
      return;
    }
    // UP TO THE SNAPSHOT'S `seq` THE STREAM IS HISTORY: its calls, jobs, prompts and briefs; who is ended, and each state,
    // are the snapshot's (a kept stream can hold an end its gatherer has since undone), taken once the history is read
    const history = this.snap !== null && e.seq <= this.snap.seq;
    // ONE ODD EVENT IS PASSED, LIVE TOO (after H1): this runs in the stream's data handler, so an
    // event the builder threw on was an uncaught exception and TNI down. Logged with its seq; the next is folded
    try { apply(this.mem, e, history); }
    catch (err) { this.log(`tni: the follower passed event seq ${e.seq}: ${(err as Error).message}`); }
    // (with warm-up events still kept, after them: `warmFold` seeds, once the history is all in)
    if (this.snap && e.seq >= this.snap.seq && !this.warm.length) { seed(this.mem, this.snap); this.snap = null; }
    this.st.applied++;
    if (this.mem.seq >= this.target) this.caughtUp();
    this.settle();
  }

  /** CAUGHT UP ONLY WITH THE HISTORY THE SNAPSHOT NAMES: with a snapshot, once every event up to its `seq`
   * has come, folded or waiting behind the hold (`fold`, `message`), and never by quiet. 400 ms after connecting, the
   * gatherer's replay of its kept stream had not begun (live, hundreds of thousands of events from disk): documents built then read every lane
   * idle and re-dated every working one. Nor after a longer silence: a stalled replay is the same half memory, so
   * it stays not ready, its `target` in the status, and the file reader's view is served meanwhile. With no snapshot to
   * name a `seq`, QUIET_MS without an event, as before. */
  private settle(): void {
    if (this.quiet) clearTimeout(this.quiet);
    // (connected with nothing to wait for: a snapshot at a seq already received, its stream empty at seq 0 included)
    if (this.st.connected && Math.max(this.mem.seq, this.heldSeq, this.warmSeq) >= this.target) { this.caughtUp(); return; }
    this.quiet = this.target === Infinity ? setTimeout(() => { if (this.st.connected) this.caughtUp(); }, QUIET_MS) : null;
  }

  /** At most this long (by `clock`, ms) catching up before yielding the loop. */
  sliceMs = 20;
  clock: () => number = () => performance.now();
  /** Now, in seconds: how far the catch-up's seconds run. The wall clock; a test pins it (a sliced catch-up, finishing
   *  turns after a whole one, crossed into the next second and built one more). */
  now: () => number = () => Date.now() / 1000;
  /** Catching up now: the warm-up's events being folded, a slice a turn; `catchGen` moves on a reset or a stop, so a
   * catch-up in flight for a memory that's gone ends there. */
  private catching = false;
  private catchGen = 0;
  /** Where a step the catch-up passed is said (H1). */
  log: (s: string) => void = console.error;
  /** ONE ODD STEP IS PASSED, NEVER THE SERVER (H1): the catch-up's slices run from setImmediate, so a second
   * whose document or world threw was an uncaught exception that killed TNI, and again at every start. Logged, then on. */
  private second(s: number): void {
    try { this.onSecond!(s); } catch (err) { this.log(`tni: the follower passed the warm-up's second ${s}: ${(err as Error).message}`); }
  }
  /** The newest `seq` a catch-up has taken out of `warm` to fold: a repeat of one not folded yet is still a repeat, and a
   * reconnect resumes after it. */
  private takenSeq = 0;

  /** Ready: the warm-up's seconds go on to now, so a change after the last event replayed is dated by its own second, not
   * at the first live document (1.7 s late).
   * IN SLICES: an isolated first start on hundreds of thousands of kept events answered /follow at worst 4.2 s late,
   * this folding the warm-up's events and building a document a second (up to 600 of them) in one turn. Now at most
   * `sliceMs` a turn, yielding between; the same seconds in the same order; ready once all are done. Events that come
   * meanwhile wait in `warm` (not ready yet), and are folded in a round after. */
  private caughtUp(): void {
    if (this.st.ready || this.catching) return;
    this.catching = true;
    this.catchUp(this.catchGen);
  }

  private catchUp(gen: number): void {
    const steps = (function* (self: Follower): Generator<void> {
      // (each round: what is in `warm` now; one that came during a round is the next round's)
      while (self.warm.length) yield* self.warmFold();
      if (self.onSecond && self.warmAt !== -Infinity) for (let s = self.warmAt + 1; s <= self.now(); s++) { self.second(s); self.warmAt = s; yield; }
    })(this);
    const slice = () => {
      if (gen !== this.catchGen || this.stopped) return;
      const end = this.clock() + this.sliceMs;
      for (;;) {
        if (steps.next().done) {
          // (one more round, if an event came in its last step)
          if (this.warm.length) { this.catchUp(gen); return; }
          this.catching = false; this.warmSeq = 0; this.takenSeq = 0;
          this.st.ready = true; this.st.since = null;
          return;
        }
        if (this.clock() >= end) { setImmediate(slice); return; }
      }
    };
    slice();
  }

  /** The warm-up's events folded by time: each agent's own in the stream's order (its log's), the agents' interleaved by
   * their times, each whole second before an event seen first (`onSecond`), from the first event's own second. Then the
   * snapshot's states, if its `seq` was among them. A step a second built and an event folded (`caughtUp`'s slices).
   * `takenSeq` is the newest it took, until the catch-up ends, so a repeat of one still waiting here is still a repeat. */
  private *warmFold(): Generator<void> {
    const evs = this.warm, runs = new Map<string, ContractEvent[]>();
    this.warm = [];
    for (const e of evs) this.takenSeq = Math.max(this.takenSeq, e.seq);
    for (const e of evs) { const k = e.agent ?? ""; const r = runs.get(k); if (r) r.push(e); else runs.set(k, [e]); }
    const heads = [...runs.values()], at = heads.map(() => 0);
    const first = (a: ContractEvent, b: ContractEvent) => a.t < b.t || (a.t === b.t && a.seq < b.seq);
    for (let n = 0; n < evs.length; n++) {
      let best = -1;
      for (let i = 0; i < heads.length; i++) if (at[i] < heads[i].length && (best < 0 || first(heads[i][at[i]], heads[best][at[best]]))) best = i;
      const e = heads[best][at[best]++];
      if (this.onSecond) {
        if (this.warmAt === -Infinity) this.warmAt = Math.floor(e.t) - 1;
        for (let s = this.warmAt + 1; s < e.t && s <= this.now(); s++) { this.second(s); this.warmAt = s; yield; }
      }
      try { apply(this.mem, e, this.snap !== null && e.seq <= this.snap.seq); }
      catch (err) { this.log(`tni: the follower passed event seq ${e.seq} catching up: ${(err as Error).message}`); }
      this.st.applied++;
      yield;
    }
    if (this.snap && this.mem.seq >= this.snap.seq) { seed(this.mem, this.snap); this.snap = null; }
  }

  private retry(): void {
    if (this.stopped || !this.req) return;
    this.req = null;
    // (resumed from what is folded, or taken by a catch-up still folding it: the stream sends what was waiting again)
    this.held = []; this.heldSeq = 0; this.armLetGo();
    this.warm = []; this.warmSeq = 0;
    const from = Math.max(this.mem.seq, this.takenSeq);
    // (nothing folded yet, with only the last hours wanted: from that time again, never the whole kept stream)
    setTimeout(() => (from === 0 && this.fromS !== null ? this.follow(0, false, this.now() - this.fromS) : this.follow(from, from > 0)), RETRY_MS);
  }
}
