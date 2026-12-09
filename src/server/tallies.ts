// THE STREAM'S TALLIES, KEPT BY THE GATHERER: each station's touches (counts.ts) and each call's run (runs.ts, overlay 6),
// counted once, where the stream is written. JJ: "I would assume the counting comes from the gatherer. And it's just
// interpretation on our side when it's converted for TNI."
//
// WHY HERE AND NOT IN THE SERVER: both are a week of the stream, and a server counted them itself, so at every start it read
// and decoded every kept day (324 MB on a busy week) to reach the few events it had not counted yet. The gatherer already
// replays the kept week at its own start to rebuild its state; counting in that same pass costs no read of its own. A server
// takes the tallies whole at its start (`full`), then only what changed after the seq it holds (`changed`), and follows the
// stream for the hours its other windows need.
import type { ContractEvent } from "./builder.js";
import type { FileFacts } from "./agents.js";
import { StationCounter } from "./counts.js";
import type { Thing } from "./reader.js";
import { Runs } from "./runs.js";
import { scoreAt, WEEK_S } from "./kinds.js";
import { newCounts, type Counts } from "./world.js";

/** What the gatherer serves at /tallies: everything (`full`), or only what changed after a seq. `seq`: the newest event
 *  counted. `repos` and `cmds`: each touched station whole, by its floor; `runs`: [station key, start, seconds]. */
export interface TalliesDoc {
  v: 1; seq: number; full: boolean;
  repos: [string, { t: number; objects: Thing[] }][];
  cmds: [string, Thing[]][];
  runs: [string, number, number][];
}

const PRUNE_S = 60;
const sep = "\u0000";

/**
 * A SERVER'S COUNTS AND RUNS FROM THE GATHERER'S TALLIES: its only source of either. A station takes the count, the score and
 * the shares the gatherer counted; one the server has already dated later (a document's call it furnished before the stream's
 * count of it came, world.ts `furnish`) keeps that later time, its score carried to it; what the page set on a station (`top`,
 * `lit`) stays. A `full` doc is the whole count: a counted station it doesn't hold is gone (pruned, or a new stream), and
 * only a station the server furnished and nothing counted yet (`n` 0) stays.
 */
export function applyTallies(counts: Counts, runs: Runs, doc: TalliesDoc, now: number): void {
  if (doc.full) {
    const keep = (m: Map<string, Thing>) => { for (const [id, th] of m) if (th.n) m.delete(id); };
    for (const [floor, r] of counts.repos) { keep(r.objects); if (!r.objects.size) counts.repos.delete(floor); }
    for (const [cmd, subs] of counts.cmds) { keep(subs); if (!subs.size) counts.cmds.delete(cmd); }
  }
  const take = (m: Map<string, Thing>, g: Thing) => {
    const th = m.get(g.id);
    if (!th) { m.set(g.id, { ...g, shares: { ...g.shares }, top: "", lit: false }); return; }
    const later = th.t > g.t ? th.t : g.t;
    th.kind = g.kind; th.n = g.n; th.shares = { ...g.shares };
    th.f = later > g.t ? scoreAt(g, later) : g.f;
    th.t = later;
  };
  for (const [floor, { t, objects }] of doc.repos) {
    let r = counts.repos.get(floor);
    if (!r) counts.repos.set(floor, (r = { t: 0, objects: new Map() }));
    r.t = Math.max(r.t, t);
    for (const g of objects) take(r.objects, g);
  }
  for (const [cmd, things] of doc.cmds) {
    let subs = counts.cmds.get(cmd);
    if (!subs) counts.cmds.set(cmd, (subs = new Map()));
    for (const g of things) take(subs, g);
  }
  counts.seq = doc.seq;
  runs.take(doc.runs, doc.seq, doc.full, now);
}

/** An answer to a GET of the gatherer, by its path (`/tallies?since=5`); a rejection when nothing answered. */
export type Ask = (path: string) => Promise<{ status: number; text: string }>;

/**
 * THE SERVER'S SIDE OF THE TALLIES (main.ts): its one count and its call runs, taken from the gatherer. Whole at its start and
 * after any ask that failed (the gatherer down, restarting, or not counted yet: its 503), so nothing missed in between stays
 * missed; otherwise only what changed after the `seq` it holds. A gatherer whose stream went back past that `seq` (a new
 * stream) answers whole by itself (`Tallies.doc`). One ask at a time: a `poll` while one is out does nothing.
 */
export class TalliesFeed {
  private held: number | null = null;
  private asking = false;
  /** An answer that wasn't JSON is said once, until one is again: asked each second, a gatherer from before /tallies (or a
   *  stand-in that answers every path alike) would fill the log. */
  private said = false;
  /** A 404 is said once (a gatherer from before /tallies), until an answer comes. */
  private stale = false;
  constructor(private ask: Ask, private counts: Counts, private runs: Runs,
    private now: () => number = () => Date.now() / 1000, private log: (s: string) => void = console.error) {}

  /** The newest event the count holds from the gatherer; null until the first answer, and after a failed ask. */
  get seq(): number | null { return this.held; }

  /** The newest event the follower has applied (`behind`). */
  private wanted = -Infinity;
  /**
   * THE FOLLOWER HAS APPLIED EVENT `seq`: past what the count holds, the tallies are asked for now, not at the next
   * second's poll. A station the stream counts is made by the document with no count, and a floor shows its 12 most used:
   * a new file waited up to a second for its count to reach the floor, and a log line took two gatherer steps to /world
   * (NFR4, p95 2.03 s). One ask at a time: an event applied while one is out is asked for when it comes back.
   */
  behind(seq: number): void {
    this.wanted = Math.max(this.wanted, seq);
    if (this.held === null || seq <= this.held || this.asking) return;
    void this.poll();
  }

  /** Asks in a row that brought nothing past what was held, while an applied event was still ahead. */
  private still = 0;

  async poll(): Promise<void> {
    if (this.asking) return;
    this.asking = true;
    const before = this.held;
    try {
      const r = await this.ask(this.held === null ? "/tallies" : `/tallies?since=${this.held}`).catch(() => null);
      // A GATHERER OLDER THAN THIS SERVER has no /tallies: the stations would show no counts with nothing said. Said once,
      // until one answers
      if (r?.status === 404 && !this.stale) this.log("tni: the gatherer answers no /tallies (404): it is older than this server, so no station shows a count until it is restarted from this build");
      if (r?.status === 404) this.stale = true;
      if (r?.status !== 200) { this.held = null; return; }
      this.stale = false;
      let doc: TalliesDoc;
      try { doc = JSON.parse(r.text) as TalliesDoc; }
      catch (err) {
        this.held = null;
        if (!this.said) this.log(`tni: the gatherer's tallies were not JSON: ${(err as Error).message}`);
        this.said = true;
        return;
      }
      applyTallies(this.counts, this.runs, doc, this.now());
      this.held = doc.seq; this.said = false;
    } finally { this.asking = false; }
    // (an event applied while this ask was out, past what it brought: asked for at once. An answer that moved nothing, the
    // gatherer's step not yet taken by the thread that serves, is asked again RETRY_MS on, at most RETRIES times, then left
    // to the next event or the second's poll; a failed ask waits for the poll)
    if (this.held === null || this.wanted <= this.held) { this.still = 0; return; }
    if (before === null || this.held > before) { this.still = 0; void this.poll(); return; }
    if (++this.still <= TalliesFeed.RETRIES) this.later(() => void this.poll(), TalliesFeed.RETRY_MS);
  }
  static readonly RETRY_MS = 20;
  static readonly RETRIES = 5;
  /** Runs `f` after `ms` (the tests step it). */
  later: (f: () => void, ms: number) => void = (f, ms) => { setTimeout(f, ms).unref(); };
}

export class Tallies {
  readonly counts: Counts = newCounts();
  private counter: StationCounter;
  private runs: Runs;
  /** Each station's last change, `floor\0id` to the seq of the event that touched it. */
  private changedAt = new Map<string, number>();
  private pruned = -Infinity;

  constructor(files: FileFacts, log: (s: string) => void = () => {}) {
    this.counter = new StationCounter(this.counts, files, log, (floor, id, seq) => this.changedAt.set(floor + sep + id, seq));
    this.runs = new Runs(files);
  }

  /** The newest event counted. */
  get seq(): number { return this.counts.seq ?? 0; }

  /** One event of the stream, in its order, to both tallies. */
  event(e: ContractEvent): void {
    this.counter.event(e);
    this.runs.event(e);
    this.prune(e.t);
  }

  /** Who is who, and the stream's newest seq (a snapshot below what was counted is a new stream: the counts start over). */
  snapshot(snap: { seq: number; agents: readonly { id: string; name: string | null; parent: string | null }[] }): void {
    this.counter.snapshot(snap);
    this.runs.snapshot();
  }

  /** WHAT THE STREAM'S LOOP COUNTED, TAKEN BY THE THREAD THAT SERVES (agents-main.ts): that thread never counts or reads, it
   *  answers from the last doc each step sent. A station in it is replaced whole and marked changed at the doc's seq. */
  take(doc: TalliesDoc, now: number): void {
    if (doc.full) { this.counts.repos.clear(); this.counts.cmds.clear(); this.changedAt.clear(); }
    for (const [floor, { t, objects }] of doc.repos) {
      let r = this.counts.repos.get(floor);
      if (!r) this.counts.repos.set(floor, (r = { t: 0, objects: new Map() }));
      r.t = Math.max(r.t, t);
      for (const th of objects) { r.objects.set(th.id, th); this.changedAt.set(floor + sep + th.id, doc.seq); }
    }
    for (const [cmd, things] of doc.cmds) {
      let subs = this.counts.cmds.get(cmd);
      if (!subs) this.counts.cmds.set(cmd, (subs = new Map()));
      for (const th of things) { subs.set(th.id, th); this.changedAt.set(`$ ${cmd}` + sep + th.id, doc.seq); }
    }
    this.counts.seq = doc.seq;
    this.runs.take(doc.runs, doc.seq, doc.full, now);
    this.prune(now);
  }

  /** Everything, or (`since` given) each station touched and each run ended after it. */
  doc(since?: number): TalliesDoc {
    const full = since === undefined || since > this.seq;
    const after = full ? -Infinity : since;
    const changed = (floor: string, id: string) => (this.changedAt.get(floor + sep + id) ?? 0) > after;
    const repos: TalliesDoc["repos"] = [], cmds: TalliesDoc["cmds"] = [];
    for (const [floor, r] of this.counts.repos) {
      const objects = [...r.objects.values()].filter((th) => changed(floor, th.id));
      if (objects.length) repos.push([floor, { t: r.t, objects }]);
    }
    for (const [cmd, subs] of this.counts.cmds) {
      const things = [...subs.values()].filter((th) => changed(`$ ${cmd}`, th.id));
      if (things.length) cmds.push([cmd, things]);
    }
    return { v: 1, seq: this.seq, full, repos, cmds, runs: this.runs.added(full ? -Infinity : after) };
  }

  /** A station untouched for a week goes, as the world's own counts do (world.ts `forget`); once a minute at most. */
  private prune(now: number): void {
    if (now - this.pruned < PRUNE_S) return;
    this.pruned = now;
    // (and a nameless session's touches a week after its last call there: counts.ts `forget`)
    this.counter.forget(now);
    for (const [floor, r] of this.counts.repos) {
      for (const [id, th] of r.objects) if (now - th.t > WEEK_S) { r.objects.delete(id); this.changedAt.delete(floor + sep + id); }
      if (!r.objects.size) this.counts.repos.delete(floor);
    }
    for (const [cmd, subs] of this.counts.cmds) {
      for (const [id, th] of subs) if (now - th.t > WEEK_S) { subs.delete(id); this.changedAt.delete(`$ ${cmd}` + sep + id); }
      if (!subs.size) this.counts.cmds.delete(cmd);
    }
  }
}
