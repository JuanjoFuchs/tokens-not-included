// STATION COUNTING FROM THE GATHERER'S EVENTS (the design). JJ: "I would
// assume the counting comes from the gatherer. And it's just interpretation on our side when it's converted for TNI." ·
// "Do the proper fix. I always want you to do the proper fix."
//
// WHY NOT FROM THE DOCUMENT: a station's touches were counted in `step()`, from the calls the agent-state document still
// listed (its last 60 s, at most 12 an agent), and `step()` runs only when a page asks for /world. No page, no counting; a
// burst past 12 calls, or a call older than 60 s by the next ask, was never counted; and the counts lived only in TNI's
// memory. Every call is an event in the gatherer's stream, which TNI's follower reads whatever the page does, and which the
// gatherer keeps 7 days on disk, the whole of a station's window (world.ts `WINDOW_S`): so each call event is counted here,
// as it comes, in the stream's order, once by its `seq`, and a restart replays what it missed.
import { doingOf, onlyWaitsAway, type ContractEvent, type Entities } from "./builder.js";
import type { FileFacts } from "./agents.js";
import type { Attribution } from "./attribution.js";
import type { Follower } from "./follow.js";
import { WEEK_S } from "./kinds.js";
import type { Thing } from "./reader.js";
import { count, stagesOf, touchOf, type Counts } from "./world.js";

/** At most this long counting before yielding the loop. */
export const SLICE_MS = 20;

/**
 * The follower's every event and snapshot into the counter: what TNI's server runs (main.ts), whatever the page does.
 * NEVER IN THE HANDLER: counted where each event landed, a first start's replay of the week (hundreds of
 * thousands of events, 1.4 s warm, 10.6 s on a cold disk) ran in the follower's data handler and held the loop; an isolated
 * start's slowest /follow answer went from 4.2 s to 5.4 s. They queue here, events and snapshots in the stream's order,
 * and are counted in slices of at most `sliceMs`, each its own turn of the loop. `idle()`: settles once the queue is empty.
 */
export function countFollowed(follower: Pick<Follower, "onEvent" | "onSnapshot">, counter: StreamFeed,
  { sliceMs = SLICE_MS, now = () => performance.now(), log = console.error }: { sliceMs?: number; now?: () => number; log?: (s: string) => void } = {}) {
  const queue: ({ e: ContractEvent } | { snap: Entities })[] = [];
  let at = 0, scheduled = false, waiting: (() => void)[] = [];
  const state = { slices: 0, pending: () => queue.length - at, idle: () => (state.pending() ? new Promise<void>((ok) => waiting.push(ok)) : Promise.resolve()) };
  const drain = () => {
    scheduled = false;
    state.slices++;
    const end = now() + sliceMs;
    while (at < queue.length && now() < end) {
      const q = queue[at++];
      // ONE ODD ITEM IS PASSED, NEVER THE SERVER (H1): this runs from setImmediate, so a throw here was an
      // uncaught exception that killed TNI, and again at every start as the replay met it. Logged with its seq, then on
      try { if ("e" in q) counter.event(q.e); else counter.snapshot(q.snap); }
      catch (err) { log(`tni: the stream's feed passed ${"e" in q ? `event seq ${q.e.seq}` : `a snapshot at seq ${q.snap.seq}`}: ${(err as Error).message}`); }
    }
    if (at < queue.length) { schedule(); return; }
    queue.length = 0; at = 0;
    const done = waiting; waiting = [];
    for (const ok of done) ok();
  };
  const schedule = () => { if (!scheduled) { scheduled = true; setImmediate(drain); } };
  follower.onEvent = (e) => { queue.push({ e }); schedule(); };
  follower.onSnapshot = (snap) => { queue.push({ snap }); schedule(); };
  return state;
}

const isLaunch = (tool: string | undefined) => tool === "Agent" || tool === "Task";
/** WHOSE SHARE A NAMELESS SESSION'S TOUCHES ARE (E3): a session the document never places, with
 * no name (a `claude -p`, a script's run), still touched the station; its share goes to one "other", never a raw session id. */
export const OTHER = "other";

/** What the follower feeds, each in its order. */
export interface StreamFeed { event(e: ContractEvent): void; snapshot(snap: Entities): void }
/** THE STREAM FEEDS THE STATION COUNT AND THE ONE ATTRIBUTION ALIKE (overlay 8, main.ts): each event to both, in order, the
 * attribution settling at the event's time; one that throws on an event never keeps it from the other. */
export function liveFeeds(counter: StreamFeed, attribution: Pick<Attribution, "fed" | "snapshot">, log: (s: string) => void = console.error): StreamFeed {
  const both = (what: string, f: () => void, g: () => void) => {
    try { f(); } finally {
      try { g(); } catch (err) { log(`tni: spend attribution passed ${what}: ${(err as Error).message}`); }
    }
  };
  return {
    event: (e) => both(`event seq ${e.seq}`, () => counter.event(e), () => attribution.fed(e)),
    snapshot: (s) => both(`a snapshot at seq ${s.seq}`, () => counter.snapshot(s), () => attribution.snapshot(s)),
  };
}

/** ONE MORE FEED AFTER THESE (the call runs, runs.ts): each event and snapshot to `first`, then to `then`, a throw in either
 * never keeping it from the other, `then`'s logged by `what`. */
export function withFeed(first: StreamFeed, then: StreamFeed, what: string, log: (s: string) => void = console.error): StreamFeed {
  const both = (at: string, f: () => void, g: () => void) => {
    try { f(); } finally {
      try { g(); } catch (err) { log(`tni: ${what} passed ${at}: ${(err as Error).message}`); }
    }
  };
  return {
    event: (e) => both(`event seq ${e.seq}`, () => first.event(e), () => then.event(e)),
    snapshot: (s) => both(`a snapshot at seq ${s.seq}`, () => first.snapshot(s), () => then.snapshot(s)),
  };
}

export class StationCounter {
  /** Each session's name and who launched it, from the events (each carries both once known) and the snapshot's entities. */
  private who = new Map<string, { name: string | null; parent: string | null }>();
  /** A NAMELESS SESSION'S TOUCHES, by its id: each station's share it put under "other", with how many, until its name
   *  comes. A session's name record can come after its first calls (one that starts while the gatherer runs, or any session
   *  when no snapshot named it first), and then its name takes those over (`learn`), so a share bar shows the session's own
   *  colour for every call it made, not only those after its name. */
  private unnamed = new Map<string, { th: Thing; floor: string; id: string; n: number; t: number }[]>();

  /** A NAMELESS SESSION'S TOUCHES GO WITH THE WEEK (`forget`): one never named (a `claude -p`, a script) would otherwise
   *  be kept for the gatherer's whole life. Each station's share is kept a week after the session's own last call there,
   *  the window a station is counted for, then dropped, and a session with none left goes. */
  forget(now: number): void {
    for (const [session, mine] of this.unnamed) {
      const kept = mine.filter((x) => now - x.t <= WEEK_S);
      if (kept.length) this.unnamed.set(session, kept); else this.unnamed.delete(session);
    }
  }

  /** How many nameless sessions are kept, for the tests of `forget`. */
  get unnamedSessions(): number { return this.unnamed.size; }

  /** `counts`: the one count the worlds read; from now on it counts from the stream. A count made from documents (`seq`
   * null, a snapshot from before the stream counted) starts over: the kept stream is the whole window, and counted on top
   * of the documents' count, every call in it would count twice. */
  /** `touchedAt`: each station a count touched, by its floor and id, with the event's `seq` (the gatherer's tallies, so a
   * reader asking what changed since a seq is given only those). */
  constructor(private counts: Counts, private files: FileFacts, private log: (s: string) => void = () => {},
    private touchedAt: (floor: string, id: string, seq: number) => void = () => {}) {
    if (counts.seq === null) { counts.repos.clear(); counts.cmds.clear(); counts.seq = 0; }
  }

  /**
   * The gatherer's snapshot, each time the follower reads one. Who exists by name: a session's calls before its name record
   * count for its name. And whose stream this is (E1): a snapshot's `seq` is its stream's newest, so one below
   * what was counted is another stream (a replay rig, a wiped gatherer state), whose events would all be passed by as
   * counted. The count starts over from it, and says so.
   */
  snapshot(snap: { seq: number; agents: readonly { id: string; name: string | null; parent: string | null }[] }): void {
    for (const a of snap.agents) this.learn(a.id, a.name, a.parent);
    const seq = this.counts.seq ?? 0;
    if (snap.seq >= seq) return;
    this.log(`tni: station counts start over: a new stream (its snapshot at seq ${snap.seq}, below the ${seq} counted)`);
    this.counts.repos.clear(); this.counts.cmds.clear(); this.counts.seq = 0; this.unnamed.clear();
  }

  /** `seq`: the event that told it (a name now known marks the stations it takes over as changed then). */
  private learn(id: string, name: string | null | undefined, parent: string | null | undefined, seq = this.counts.seq ?? 0): void {
    const w = this.who.get(id) ?? { name: null, parent: null };
    if (name) w.name = name;
    if (parent) w.parent = parent;
    this.who.set(id, w);
    // (named now: what it put under "other" is its name's)
    const had = name ? this.unnamed.get(id) : undefined;
    if (!had) return;
    this.unnamed.delete(id);
    for (const { th, floor, id: thing, n } of had) {
      const left = (th.shares[OTHER] ?? 0) - n;
      if (left > 0) th.shares[OTHER] = left; else delete th.shares[OTHER];
      th.shares[name!] = (th.shares[name!] ?? 0) + n;
      this.touchedAt(floor, thing, seq);
    }
  }

  /** The main session a session belongs to: itself, or the one whose sub-agent (at any depth) it is. */
  private root(id: string): string {
    const seen = new Set<string>();
    let at = id;
    for (let p = this.who.get(at)?.parent; p && !seen.has(p); p = this.who.get(at)?.parent) { seen.add(at); at = p; }
    return at;
  }

  /**
   * One event of the stream, in its order (a replay's included). Counted only past the count's `seq`: a restart replays the
   * kept stream from its oldest event, and what the snapshot had counted is passed by.
   * WHOSE CALLS COUNT, as the document's did: a main session's own calls, each once (the document counted a background one
   * twice, as a call and as a job); a sub-agent's background job, for its lane (not one that only waits, nor a launch, nor
   * Command Bridge's); a sub-agent's foreground call, never.
   */
  event(e: ContractEvent): void {
    if (e.agent) this.learn(e.agent, e.name, e.parent, e.seq);
    const seq = this.counts.seq ?? 0;
    if (!(e.seq > seq)) return;
    // (a cursor older than the oldest kept event: what fell off can't be counted; at a 10-minute half-life, it weighs little)
    if (seq > 0 && e.seq > seq + 1) this.log(`tni: station counts missed the stream's events ${seq + 1} to ${e.seq - 1}: no longer kept`);
    this.counts.seq = e.seq;
    if (e.kind !== "call" || !e.agent) return;
    const root = this.root(e.agent), sub = root !== e.agent;
    if (sub && (!e.bg || e.waits || isLaunch(e.tool))) return;
    // COUNTED AS PLACED: a main session's background call that only waits places nothing, so it earns no station
    // (Command Bridge's own watch parks, is placed, and counts)
    if (onlyWaitsAway(e)) return;
    // (placed as the page places it, M1: a pipe's first stage that does the work, never its tail, and a chain's
    // every stage a touch)
    const d = doingOf({ tool: e.tool ?? "", op: e.op ?? null, path: e.path ?? null, runs: e.runs ?? [], tails: e.tails ?? [], ...(e.ran ? { ran: e.ran } : {}), ...(e.rans ? { rans: e.rans } : {}), output: !!e.output_of, t: e.t }, this.files);
    for (const stage of stagesOf(d)) {
      const touch = touchOf(stage);
      if (!touch || (sub && touch.at.family === "bridge")) continue;
      const name = this.who.get(root)?.name, floor = touch.at.floor, id = touch.at.object ?? touch.at.machine!;
      const th = count(this.counts, name ?? OTHER, touch, e.t);
      this.touchedAt(floor, id, e.seq);
      // (nameless yet: kept, for its name to take over)
      if (!name) {
        const mine = this.unnamed.get(root) ?? [];
        const at = mine.find((x) => x.th === th);
        if (at) { at.n++; at.t = Math.max(at.t, e.t); } else mine.push({ th, floor, id, n: 1, t: e.t });
        this.unnamed.set(root, mine);
      }
    }
  }
}
