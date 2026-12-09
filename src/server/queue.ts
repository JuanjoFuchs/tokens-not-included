// ONE ACTION AT A TIME PER AGENT, QUEUED (spec 003; JJ: "The animations should queue up ... And maybe the
// durations shouldn't be that long whenever there's many queued up"). An agent's visible actions are a meeting with another
// agent, talking to the user on the radio and listening to the user on it. What the documents say is happening (the sources) goes into
// one queue per agent; each agent plays one at a time, in the order they started, a long queue playing each one shorter.
// Pure: every time is the documents' own (`t`), so the transform stays repeatable (TC1). The quiet radio hold is a pose, not
// an action, and is no business of the queue's.

/** What the documents say is happening now: a brief between two agents (`from` briefed first and walks; `by` sent the newest
 * line, at `said`, and absent is `from`; `speaker`, on what `tick` hands back, is whose turn it is now), a clip of the lane's
 * playing (`talk`), JJ speaking to it (`listen`). Or one of its own calls (`call`, started at `t0`): what the transform puts
 * it at while that plays (`at`), `place` naming it, so calls one after another at one place are one. */
export type Source = { kind: "meeting"; from: string; to: string; t0: number; by?: string; said?: number; speaker?: string } | { kind: "talk" | "listen"; lane: string } | Call;
export interface Call { kind: "call"; lane: string; id: string; t0: number; place: string; at: unknown; drawn?: boolean; open?: boolean }

interface Entry {
  src: Source;
  lanes: string[];
  /** When it started (the brief's own start for a meeting, the document that first saw it for a radio): the queue's order. */
  start: number;
  /** When its source ended, or null while it runs. */
  end: number | null;
  /** Seconds it has been the current action, all told. */
  played: number;
  /** It became current while its source still ran: it plays for as long as that runs (its natural length). */
  live: boolean;
  /** Played out (capped) while its source runs on: kept only so the same source isn't queued again. */
  spent: boolean;
  /** A call whose result hasn't come: it plays on until it does (JJ: "Duration is important"). */
  open?: boolean;
  /** A meeting's seconds current with its walker arrived (`arrives`): the pair drawn together. */
  met?: number;
  /** A meeting's turns, in the order they were said: who sent each run of lines. */
  turns?: string[];
}
/** `seen`: every call already offered, by id and start, so one still in the documents' `recent` isn't queued again. */
export interface Queue { t: number | null; entries: Entry[]; current: Set<Entry>; seen: Map<string, number> }
export const newQueue = (): Queue => ({ t: null, entries: [], current: new Set(), seen: new Map() });
/** A queue to try a fresher voice on, the original left as it was (the live `/world`'s fold). */
export function copyQueue(q: Queue): Queue {
  const copies = new Map(q.entries.map((e) => [e, { ...e }]));
  return { t: q.t, entries: [...copies.values()], current: new Set([...q.current].map((e) => copies.get(e)!)), seen: new Map(q.seen) };
}

/** A lane's radio made current this document, put back to wait its turn (the transform's: a walk is under way): it hasn't
 * played, so it plays in full once it is current again. */
export function defer(q: Queue, lane: string): void {
  for (const e of [...q.current]) if ((e.src.kind === "talk" || e.src.kind === "listen") && e.lanes.includes(lane)) { q.current.delete(e); e.played = 0; }
}

const SHORT_S = 3, SHARE_S = 12;
/** FR3: with `waiting` others behind it, an action plays at most max(3 s, 12 s / N); with none, its natural length. */
export const capOf = (waiting: number) => (waiting > 0 ? Math.max(SHORT_S, SHARE_S / waiting) : Infinity);
/** A CALL'S PLAY: its minimum, 3 s (FR3's shortest), a long queue playing each shorter, never under a second (a document). */
export const CALL_S = SHORT_S, CALL_MIN_S = 1;
/** A call first seen this long after it started isn't queued: documents come about a second apart, so it was seen late, at
 * a server's first document or a gatherer's stall, and is over (its place, if still its newest, is drawn as before). One
 * still waiting this long after it started is dropped (the documents' `recent`, the age of a current call). */
export const CALL_LATE_S = 2, CALL_AGE_S = 60;
/** WHETHER A CALL IS NEWS TO THE WORLD, to be queued (the late-call card: a call seen
 * late in a live stream still takes its place in its lane's queue, while a replay of old work at start-up still drops). At
 * document time `t`, with `lastT` the world's last document before it (null: this is its first): a call first seen within
 * `CALL_LATE_S` of its start is news, as ever; one seen later is news only if it started after the world's last look, give
 * or take `CALL_LATE_S` (seen late because its document came late: a lane's Read, 2.4 s, under load). Anything
 * older is a replay: work from before the world was looking (its first document, a first look read in slices), over and
 * drawn by its place, never walked to now (JJ: "background actions have less priority over actual actions"). */
export const callIsNews = (t0: number, t: number, lastT: number | null) => t - t0 <= CALL_LATE_S || (lastT !== null && t0 > lastT - CALL_LATE_S);
/** A meeting's least time together, from its walker's arrival, before the briefed one's newer work takes it. */
export const MEET_MIN_S = 4.8;
/** One turn of talk: the least each side's turn plays, and the least a cap leaves a meeting (what the measured meeting
 * poses hold a meeting to). */
export const MEET_TURN_S = 2.4;

const radio = (e: Entry) => e.src.kind === "talk" || e.src.kind === "listen";
const isCall = (e: Entry) => e.src.kind === "call";
const lanesOf = (s: Source) => (s.kind === "meeting" ? [s.from, s.to] : [s.lane]);
const same = (a: Source, b: Source) => a.kind === b.kind && lanesOf(a).slice().sort().join("|") === lanesOf(b).slice().sort().join("|");

/**
 * The queue at document time `t`, given what is happening now: each lane's current action, if any. Mutates `q`.
 *
 * - Every source that starts waits in each of its lanes' queues (FR2): radios first, as the user is never kept behind a meeting
 *   between agents (FR4), then the meeting already playing, then the rest by when they started.
 * - An action is current only when it heads the queue of every lane in it: a meeting both sides can't hold at once waits
 *   (FR5).
 * - A current action plays while its source runs, but no longer than `capOf` the others waiting behind it (for a radio, the
 *   radios behind it: a meeting never cuts the user's radio short). One whose source ended before it played keeps its recorded
 *   length, capped the same way: nothing is lost (Goal 2). A meeting interrupted by a radio resumes after only if its brief
 *   is still running (FR4).
 * - Each of the agent's own `calls` (its place, not an action of the world's) is queued once, in the order it started, and
 *   plays `CALL_S` once its agent is there (`arrives`; shorter with others waiting, never under `CALL_MIN_S`), or, still
 *   open, until its result (capped like any action while others wait). A meeting a call followed yields to it once the pair has
 *   been together `MEET_MIN_S` after the walker's arrival (`arrives`); a call made while the user's radio plays waits behind it. Returned apart (`calls`): what the transform puts the agent at, while
 *   `actions` are the world's one action each.
 */
export function tick(q: Queue, t: number, sources: Source[], calls: Call[] = [], arrives: (lane: string) => number = () => -Infinity, listed: ReadonlySet<string> = new Set()): { actions: Map<string, Source>; calls: Map<string, Call> } {
  // (a call plays only once its agent is there, `arrives`: the time it walks to the station isn't its play)
  if (q.t !== null) for (const e of q.current) {
    e.played += Math.max(0, t - Math.max(q.t, isCall(e) ? arrives(e.lanes[0]) : -Infinity));
    // (a meeting's time together: from its walker's arrival at the host, side 0's)
    if (e.src.kind === "meeting") e.met = (e.met ?? 0) + Math.max(0, t - Math.max(q.t, arrives(e.lanes[0])));
  }
  for (const c of calls) {
    const e = q.entries.find((x) => x.src.kind === "call" && x.src.id === c.id);
    if (e) e.open = !!c.open;
  }
  // A CALL NO LONGER LISTED IS OVER (a lane held ten minutes at `npx` while it edited and idled):
  // `recent` lists every call still open, so one it no longer lists got its result, between two documents too far apart to
  // see it (60 s, 12 calls), and its entry would play on forever. Only a lane whose document carries `recent` (`listed`): a
  // document without it gives `doing` alone, and an older call open beside it isn't over
  const offeredIds = new Set(calls.map((c) => c.id));
  for (const e of q.entries) if (e.src.kind === "call" && e.open && listed.has(e.lanes[0]) && !offeredIds.has(e.src.id)) e.open = false;
  // what is running now: an open entry for each source, a new one for a source not seen running before
  const open = new Set<Entry>();
  for (const s of sources) {
    let e = q.entries.find((x) => x.end === null && same(x.src, s));
    // WHO TALKS IS WHO SENT, A REPLY ITS OWN TURN THE OTHER WAY (JJ: "If you are telling an agent something, then the
    // animation should show you speaking and the other agent listening. The opposite as well and so on"). One the meeting
    // can still play joins its turns; one after the meeting has played out is a new meeting, the replier walking, as any sender
    const by = s.kind === "meeting" ? (s.by ?? s.from) : "";
    if (e?.turns && by !== e.turns[e.turns.length - 1]) {
      if (e.spent) { e.end = t; e = undefined; }
      else e.turns = [...e.turns, by];
    }
    if (!e && s.kind === "meeting" && q.entries.some((x) => x.end === t && same(x.src, s))) {
      const reply = { ...s, from: by, to: by === s.from ? s.to : s.from, t0: s.said ?? s.t0 };
      q.entries.push((e = { src: reply, lanes: lanesOf(reply), start: Math.min(t, reply.t0), end: null, played: 0, live: false, spent: false, turns: [by] }));
    }
    if (!e) q.entries.push((e = { src: s, lanes: lanesOf(s), start: s.kind === "meeting" ? Math.min(t, s.t0) : t, end: null, played: 0, live: false, spent: false,
                                  ...(s.kind === "meeting" ? { turns: by === s.from ? [by] : [s.from, by] } : {}) }));
    open.add(e);
  }
  for (const e of q.entries) if (e.end === null && !open.has(e)) e.end = t;
  // EACH CALL OF ITS OWN, ONCE, IN THE ORDER IT STARTED: one at the place the lane's newest queued call is at joins it
  for (const [id, t0] of q.seen) if (t - t0 > CALL_AGE_S * 2) q.seen.delete(id);
  for (const c of [...calls].sort((a, b) => a.t0 - b.t0)) {
    if (q.seen.has(c.id)) continue;
    q.seen.set(c.id, c.t0);
    // (one where it is already drawn, its work at the station it stands at, a meeting holding it there included, goes on
    // being drawn there: nothing new to play)
    if (!callIsNews(c.t0, t, q.t) || c.drawn) continue;
    const mine = q.entries.filter((x) => x.src.kind === "call" && x.lanes[0] === c.lane && !x.spent);
    const tail = mine.sort((a, b) => a.start - b.start)[mine.length - 1];
    if (tail?.src.kind === "call" && tail.src.place === c.place && !q.entries.some((x) => x !== tail && !x.spent && x.lanes.includes(c.lane) && x.start > tail.start)) continue;
    q.entries.push({ src: c, lanes: [c.lane], start: c.t0, end: c.t0, played: 0, live: false, spent: false, open: !!c.open });
  }
  q.entries = q.entries.filter((e) => !(isCall(e) && e.played === 0 && !q.current.has(e) && t - e.start > CALL_AGE_S));

  // THE WORK THAT FOLLOWED A BRIEF WAITS UNTIL THE PAIR HAS MET (JJ: "Whenever you talk to another agent, you
  // assume a running pose, together with the other agent you're talking to. Why?"): both sides are nearly always working, so
  // their calls after the brief cut every meeting at 3 s and, counted as waiting, capped it there too, all of it spent on
  // the walker's walk: the pair was only ever drawn running to each other and away (seen in two briefs that night, one
  // cut by its briefer's own next call). Either side's calls made after the brief start don't count
  // against the meeting, and take it once the pair has been together `MEET_MIN_S` (`met`, from the walker's arrival). A call
  // already running when the brief came (it started first) goes first, until its result or its cap (FR2, FR3); one seen only
  // after the meeting began waits behind it like any other work, and caps it (FR3).
  const after = (e: Entry, x: Entry) => e.src.kind === "meeting" && isCall(x) && x.start >= e.start;
  const behind = (e: Entry, x: Entry) => x !== e && !x.spent && x.lanes.some((l) => e.lanes.includes(l)) && !after(e, x);
  const waitingBehind = (e: Entry) => Math.max(...e.lanes.map((l) => q.entries.filter((x) => x !== e && !x.spent && x.lanes.includes(l) && (!radio(e) || radio(x)) && !after(e, x)).length));
  const done = (e: Entry) => {
    if (!q.current.has(e) && e.played === 0) return false;   // it never played: it waits its turn
    // a call plays its minimum, shorter while others wait behind it; one still open plays on until its result, capped like
    // any action while others wait (FR3)
    if (isCall(e)) {
      const n = q.entries.filter((x) => behind(e, x) && !radio(x)).length;
      return e.open ? n > 0 && e.played >= capOf(n) : e.played >= (n ? Math.max(CALL_MIN_S, CALL_S / n) : CALL_S);
    }
    if (e.end !== null && e.live) return true;               // its natural length is over (an interrupted meeting's brief ended)
    // A MEETING YIELDS TO A CALL THAT FOLLOWED IT once the pair has had its time together (no radio does: the user is never cut short)
    // (and every turn said so far has played)
    if ((e.met ?? 0) >= Math.max(MEET_MIN_S, (e.turns?.length ?? 0) * MEET_TURN_S) && q.entries.some((x) => x !== e && !x.spent && after(e, x))) return true;
    const cap = capOf(waitingBehind(e));
    // (a cap never takes a meeting before the pair has had a turn together, `MEET_TURN_S`: three calls seen late cap it at 4 s,
    // and a walk of 3.5 s left 0.5 s of it)
    if (e.src.kind === "meeting" && (e.met ?? 0) < MEET_TURN_S && e.end === null) return false;
    return e.played >= (e.end === null ? cap : Math.min(e.end - e.start, cap));
  };
  for (const e of q.entries) if (!e.spent && done(e)) e.spent = true;
  q.entries = q.entries.filter((e) => !(e.spent && e.end !== null));

  // each lane's head, in one order for all, so two queues never wait on each other
  const order = (e: Entry) => [radio(e) ? 0 : 1, q.current.has(e) && !radio(e) ? 0 : 1, e.start];
  const queued = q.entries.filter((e) => !e.spent).sort((a, b) => {
    const x = order(a), y = order(b);
    return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || lanesOf(a.src).join().localeCompare(lanesOf(b.src).join());
  });
  const head = new Map<string, Entry>();
  for (const e of queued) for (const l of e.lanes) if (!head.has(l)) head.set(l, e);
  const current = new Set(queued.filter((e) => e.lanes.every((l) => head.get(l) === e)));
  // (a call made while the user's radio plays waits behind it, as everything does, FR4: its agent doesn't move while it talks or
  // listens, so it plays its minimum after, nothing lost, JJ)
  for (const e of current) if (!q.current.has(e)) {
    if (e.played === 0) e.live = e.end === null;
    // (a meeting current again after a radio walks to its host again: its time together starts over)
    if (e.src.kind === "meeting") e.met = 0;
  }
  // WHOSE TURN IT IS: each turn said plays `MEET_TURN_S` of the pair's time together, the last running on until the meeting ends
  // (a new object, as a copied queue shares its sources with the memory's)
  for (const e of current) if (e.src.kind === "meeting" && e.turns) e.src = { ...e.src, speaker: e.turns[Math.min(e.turns.length - 1, Math.floor((e.met ?? 0) / MEET_TURN_S))] };
  q.current = current;
  q.t = t;
  const actions = new Map<string, Source>(), calls_ = new Map<string, Call>();
  for (const e of current) for (const l of e.lanes) {
    if (e.src.kind === "call") { calls_.set(l, e.src); continue; }
    // (can't happen, a lane having one head; said out loud rather than one action silently dropped)
    if (actions.has(l)) throw new Error(`queue: ${l} has two current actions, ${actions.get(l)!.kind} and ${e.src.kind}`);
    actions.set(l, e.src);
  }
  return { actions, calls: calls_ };
}
