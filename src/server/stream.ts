// The stream (spec 005 FR3, FR11, NFR3): every event once, append-only, one file per day in `<state>/events/`, numbered by
// `seq`; read from any cursor still kept, and pushed live as Server-Sent Events. Files on disk and one HTTP route, no broker.
import { appendFileSync, closeSync, existsSync, fstatSync, ftruncateSync, mkdirSync, openSync, readdirSync, readSync, rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import type { GenericEvent } from "./contract.js";
import { WEEK_S } from "./kinds.js";
const DAY = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;

interface DayFile { day: string; path: string; first: number; last: number }
/** `oldest`: the first `seq` still kept, so a consumer whose cursor fell off the start knows where to pick up. */
export interface TooOld { error: string; oldest: number }

const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const EDGE_CHUNK = 1 << 16;
/** A day file's first and last complete lines, read from its two ends only, or null when it holds no complete line. A line
 *  is complete once its newline is written: a writer may be mid-line at the end. A week of day files is ~100 MB, read
 *  whole at every start before, only for these two numbers. */
function edgeLines(path: string): [string, string] | null {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size;
    let head = Buffer.alloc(0), at = 0, nl = -1;
    while (nl < 0 && at < size) {
      const b = Buffer.alloc(Math.min(EDGE_CHUNK, size - at));
      at += readSync(fd, b, 0, b.length, at);
      head = Buffer.concat([head, b]);
      nl = head.indexOf(10);
    }
    if (nl < 0) return null;
    let tail = Buffer.alloc(0), from = size, last = -1, before = -1;
    while (from > 0) {
      const n = Math.min(EDGE_CHUNK, from);
      from -= n;
      const b = Buffer.alloc(n);
      readSync(fd, b, 0, n, from);
      tail = Buffer.concat([b, tail]);
      last = tail.lastIndexOf(10);
      before = last > 0 ? tail.lastIndexOf(10, last - 1) : -1;
      if (last >= 0 && (before >= 0 || from === 0)) break;
    }
    return [head.subarray(0, nl).toString("utf8"), tail.subarray(before + 1, last).toString("utf8")];
  } finally { closeSync(fd); }
}

/** Where a file's last newline is, searched back from `size` a 64 KB read at a time; -1 when it has none. */
function lastNewline(fd: number, size: number): number {
  const b = Buffer.alloc(EDGE_CHUNK);
  for (let from = size; from > 0;) {
    const n = Math.min(EDGE_CHUNK, from);
    from -= n;
    readSync(fd, b, 0, n, from);
    const at = b.subarray(0, n).lastIndexOf(10);
    if (at >= 0) return from + at;
  }
  return -1;
}

/** The complete line starting at byte `at` (read until its newline, a 64 KB read at a time), or null when none is complete. */
function lineAt(fd: number, at: number, size: number): string | null {
  let line = Buffer.alloc(0);
  for (let from = at; from < size;) {
    const b = Buffer.alloc(Math.min(EDGE_CHUNK, size - from));
    const n = readSync(fd, b, 0, b.length, from);
    if (n <= 0) break;
    from += n;
    const nl = b.subarray(0, n).indexOf(10);
    if (nl >= 0) return Buffer.concat([line, b.subarray(0, nl)]).toString("utf8");
    line = Buffer.concat([line, b.subarray(0, n)]);
  }
  return null;
}

/** Where the first line starting at or after byte `at` starts: `at` itself at 0 or just after a newline. */
function lineStart(fd: number, at: number, size: number): number {
  if (at === 0) return 0;
  const b = Buffer.alloc(EDGE_CHUNK);
  for (let from = at - 1; from < size;) {
    const n = readSync(fd, b, 0, Math.min(EDGE_CHUNK, size - from), from);
    if (n <= 0) break;
    const nl = b.subarray(0, n).indexOf(10);
    if (nl >= 0) return from + nl + 1;
    from += n;
  }
  return size;
}

/** WHERE A DAY FILE'S FIRST EVENT AFTER `since` STARTS, in bytes (the file's size when it holds none), found by halving the
 *  file: a day's lines are in `seq` order, so only the twenty-odd lines the halving lands on are read and decoded. A follower
 *  reconnecting with a recent cursor had every earlier line of a busy day decoded and dropped, about a million, the
 *  gatherer answering nothing meanwhile. A line still being written counts as after every cursor. */
export function offsetAfter(path: string, since: number): number {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size;
    let lo = 0, hi = size;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      // (an empty line is no event: the one after it decides)
      let at = lineStart(fd, mid, size), line = at < size ? lineAt(fd, at, size) : null;
      while (line === "") { at += 1; line = at < size ? lineAt(fd, at, size) : null; }
      if (line === null || (JSON.parse(line) as GenericEvent).seq > since) hi = mid; else lo = mid + 1;
    }
    return lineStart(fd, lo, size);
  } finally { closeSync(fd); }
}

/** A day file is read this much at a time. */
export const READ_PIECE = 4 << 20;
/** EVERY COMPLETE LINE OF A FILE, IN ORDER, A PIECE AT A TIME (the gatherer's start peaked at 1.6 GB: a replay read a whole
 *  day file, 118 MB on a busy day, as one string and split it before parsing a line). What follows the last newline is a
 *  line still being written, never given. A line is decoded only whole, so a character split by a piece's edge is never cut.
 *  `fn` returning false stops the read there: no later line is given, and no later piece read. */
export function eachLine(path: string, fn: (line: string) => unknown, piece = READ_PIECE): void {
  // (a `return` out of the `for` closes the generator, and with it the file)
  for (const lines of linePieces(path, piece)) for (const line of lines) if (fn(line) === false) return;
}
/** `eachLine`'s lines, a piece's at a time, for a reader that gives the event loop back between pieces; from byte `from`, a
 *  line's start. The file is closed when the last piece is taken, or when the reader stops early (a `for` that breaks or
 *  returns). */
export function* linePieces(path: string, piece = READ_PIECE, from = 0): Generator<string[]> {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size, b = Buffer.alloc(Math.max(1, Math.min(piece, size - from)));
    let carry: Buffer = Buffer.alloc(0);
    for (let at = from; at < size;) {
      const n = readSync(fd, b, 0, Math.min(b.length, size - at), at);
      if (n <= 0) break;
      at += n;
      const data = carry.length ? Buffer.concat([carry, b.subarray(0, n)]) : b.subarray(0, n);
      const end = data.lastIndexOf(10);
      // (copied: `b` is read into again)
      if (end < 0) { carry = Buffer.from(data); continue; }
      const lines = data.subarray(0, end).toString("utf8").split("\n");
      carry = Buffer.from(data.subarray(end + 1));
      yield lines;
    }
  } finally { closeSync(fd); }
}

export class Stream {
  private files: DayFile[] = [];
  lastSeq = 0;
  private subs = new Set<(evs: GenericEvent[]) => void>();
  /** WHEN THE STREAM LAST READ THE LOGS: its newest step's start (epoch s), or null before the first. Never an event: sent to
   * followers as an SSE comment, `: read <t>`, so one pairing with a document read from the logs directly knows
   * the stream has read everything that document had. */
  readAt: number | null = null;
  private readSubs = new Set<(t: number) => void>();

  /** A stream step that began at `t` is done: its events are appended; every follower hears the read. */
  markRead(t: number): void {
    if (this.readAt !== null && t <= this.readAt) return;
    this.readAt = t;
    for (const s of this.readSubs) s(t);
  }

  /** Each read, as it is marked; returns the unsubscribe. */
  subscribeRead(fn: (t: number) => void): () => void {
    this.readSubs.add(fn);
    return () => this.readSubs.delete(fn);
  }

  /** `clock` names the day a write goes to (tests move it); the gatherer passes none. A `follower` never writes: it reads
   * what another thread's writer appends, and learns of each append by `follow` (the HTTP side of tni-agents). */
  constructor(readonly dir: string, private clock: () => Date = () => new Date(), private follower = false) {
    if (!follower) mkdirSync(dir, { recursive: true });
    for (const n of existsSync(dir) ? readdirSync(dir).filter((n) => DAY.test(n)).sort() : []) {
      const path = join(dir, n);
      if (!follower) this.repair(path);
      // (a follower may meet a line the writer is still writing: never an event yet)
      const edges = edgeLines(path);
      if (!edges) continue;
      const first = JSON.parse(edges[0]).seq, last = JSON.parse(edges[1]).seq;
      this.files.push({ day: DAY.exec(n)![1], path, first, last });
      this.lastSeq = Math.max(this.lastSeq, last);
    }
    this.prune();
  }

  /** A write cut off mid-line (the process killed during it) leaves a line no reader can parse: it never was an event.
   *  Only the file's last byte is read to know (the whole file was, at every start), and back to its last newline when cut. */
  private repair(path: string): void {
    // (read-only to look: a sound file is never opened for writing, so a start needs no write access to it)
    let cut = -1;
    const fd = openSync(path, "r");
    try {
      const size = fstatSync(fd).size;
      if (!size) return;
      const last = Buffer.alloc(1);
      readSync(fd, last, 0, 1, size - 1);
      if (last[0] === 10) return;
      cut = lastNewline(fd, size) + 1;
    } finally { closeSync(fd); }
    const w = openSync(path, "r+");
    try { ftruncateSync(w, cut); } finally { closeSync(w); }
  }

  /** A day file goes once all of it is older than WEEK_S (E2: seven calendar days kept as little as six days
   * and some hours, short of a station's week, kinds.ts); what a cursor can still reach starts at the oldest kept. */
  private prune(): void {
    const keepFrom = localDay(new Date(this.clock().getTime() - WEEK_S * 1000));
    if (!this.follower) for (const f of this.files.filter((f) => f.day < keepFrom)) rmSync(f.path, { force: true });
    this.files = this.files.filter((f) => f.day >= keepFrom);
  }

  /** Numbered events, in `seq` order, to today's file; then to every live reader. */
  append(evs: GenericEvent[]): void {
    if (!evs.length) return;
    if (this.follower) throw new Error("a follower stream never writes");
    appendFileSync(join(this.dir, `${localDay(this.clock())}.jsonl`), evs.map((e) => JSON.stringify(e) + "\n").join(""));
    this.follow(evs);
  }

  /** Events just appended to today's file (by this stream, or by the writer a follower follows): into the index, then to
   * every live reader. */
  follow(evs: GenericEvent[]): void {
    if (!evs.length) return;
    const day = localDay(this.clock()), path = join(this.dir, `${day}.jsonl`);
    let f = this.files.find((x) => x.day === day);
    if (!f) { f = { day, path, first: evs[0].seq, last: evs[0].seq }; this.files.push(f); }
    f.last = evs[evs.length - 1].seq;
    this.lastSeq = f.last;
    this.prune();
    for (const s of this.subs) s(evs);
  }

  oldest(): number | null { return this.files[0]?.first ?? null; }

  /**
   * THE CURSOR FOR A TIME: the `seq` just before the first kept event, in `seq` order, dated at or after `t`; the last `seq`
   * when none is. A server needs only the stream's last hours (its counts and runs come from the gatherer's tallies), and a
   * cursor for their start spares it a replay of the kept week. An event dated at or after `t` was written at or after `t`,
   * so a day file written before `t`'s day is never read; the first one that may hold it is read only up to that event.
   * An event dated before `t` after it in the stream (a log read late) is given too: more history, never less.
   * IT GIVES THE EVENT LOOP BACK BETWEEN PIECES, as the replay does (`turn`, after each piece: a since_t 6 h back on a
   * 171 MB day held the gatherer's loop up to 1.3 s, read in one go, at every server's first follow).
   */
  async seqBefore(t: number, turn: () => Promise<void> = nextTurn, piece = READ_PIECE): Promise<number> {
    const from = localDay(new Date(t * 1000));
    for (const f of this.files) {
      if (f.day < from) continue;
      try {
        for (const lines of linePieces(f.path, piece)) {
          for (const line of lines) {
            if (!line) continue;
            // (a line that doesn't read, a write cut short, is no event: passed by, never the start's end)
            let e: GenericEvent;
            try { e = JSON.parse(line) as GenericEvent; } catch { continue; }
            if (!Number.isFinite(e?.t) || !Number.isFinite(e?.seq)) continue;
            if (e.t >= t) return e.seq - 1;
          }
          await turn();
        }
      } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; /* a day pruned since it was listed */ }
    }
    return this.lastSeq;
  }

  /** Every kept event after `since`, or, when events after it are no longer kept, the oldest `seq` that is. */
  read(since: number): GenericEvent[] | TooOld {
    const out: GenericEvent[] = [];
    return this.each(since, (e) => out.push(e)) ?? out;
  }

  /** Every kept event after `since` to `fn`, in `seq` order, one piece of a day file in memory at a time (`eachLine`; a start's replay and a
   * follower's catch-up held the whole week as one array before); or, when events after it are no longer kept, the
   * oldest `seq` that is, and nothing given. */
  each(since: number, fn: (e: GenericEvent) => void): TooOld | null {
    const days = this.daysAfter(since);
    if (!Array.isArray(days)) return days;
    for (const path of days) {
      // (a piece at a time, from the first event after `since`: offsetAfter; what follows the last newline is a line still
      // being written, never an event yet)
      for (const lines of linePieces(path, READ_PIECE, offsetAfter(path, since))) {
        for (const line of lines) {
          if (!line) continue;
          const e = JSON.parse(line) as GenericEvent;
          if (e.seq > since) fn(e);
        }
      }
    }
    return null;
  }

  /** The kept day files holding events after `since`, oldest first; or, when events after it are no longer kept, the
   *  oldest `seq` that is. */
  daysAfter(since: number): string[] | TooOld {
    const oldest = this.oldest() ?? this.lastSeq + 1;
    if (since < oldest - 1) return { error: "cursor is older than the oldest kept event", oldest };
    return this.files.filter((f) => f.last > since && existsSync(f.path)).map((f) => f.path);
  }

  /** Each append, as it happens; returns the unsubscribe. */
  subscribe(fn: (evs: GenericEvent[]) => void): () => void {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }
}

/** The event loop given back: what runs between two pieces of a long read. */
const nextTurn = () => new Promise<void>((ok) => setImmediate(ok));

/** A replay's piece, chars: written as soon as it is this long. */
const REPLAY_PIECE = 1 << 20;

/**
 * GET /events?since=<seq> (FR11): every kept event after `since` (or after `Last-Event-ID`, a reconnect's), then each new
 * one as it is appended, each message's `id` its `seq`. A cursor no longer kept gets one `error` event naming the oldest
 * kept `seq`, and the stream closes.
 * THE REPLAY GIVES THE EVENT LOOP BACK AND WAITS FOR ITS READER (a follower from seq 0 got the kept week in one turn of
 * the main thread: 312 MB read, parsed and written with no pause, every other answer of the gatherer's waiting behind it,
 * and all of it held in the response's buffer for a reader slower than the disk). Now a day file is read a piece at a
 * time, the loop given back after each, and a write the socket can't take yet waits for its `drain`. Appends that come
 * meanwhile are held and sent once the replay is done, each only once and in `seq` order (`add` skips any the replay
 * already sent), so nothing falls between the two.
 */
export function serveEvents(stream: Stream, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://x");
  // (`since_t=<epoch s>`, a first connect's alternative to `since`: from the first event dated then, `seqBefore`; a
  // reconnect's `Last-Event-ID` wins over both)
  const lastId = req.headers["last-event-id"], sinceT = url.searchParams.get("since_t");
  if (lastId === undefined && sinceT !== null && !Number.isFinite(Number(sinceT))) {
    res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "since_t must be a time in epoch seconds" }));
    return Promise.resolve();
  }
  const given = lastId ?? url.searchParams.get("since"), byTime = lastId === undefined && sinceT !== null;
  let since = byTime ? NaN : given === null || given === undefined ? stream.lastSeq : Number(given);
  if (!byTime && !Number.isInteger(since)) { res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "since must be a seq" })); return Promise.resolve(); }
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
  // (at once: a follower on a quiet fleet reads as not connected until its first byte, 38 s after a restart)
  res.flushHeaders();
  let sent = since, chunk = "", replaying = true, closed = false;
  const add = (e: GenericEvent) => { if (e.seq > sent) { chunk += `id: ${e.seq}\ndata: ${JSON.stringify(e)}\n\n`; sent = e.seq; } };
  const flush = () => { if (chunk) res.write(chunk); chunk = ""; };
  const held: GenericEvent[] = [];
  const send = (evs: GenericEvent[]) => { if (replaying) { held.push(...evs); return; } for (const e of evs) add(e); flush(); };
  const read = (t: number) => { res.write(`: read ${t}\n\n`); };
  let offRead = () => undefined as unknown;
  const off = stream.subscribe(send);
  const close = () => { closed = true; off(); offRead(); };
  req.on("close", close);
  res.on("close", close);
  // (a write the socket can't take yet: the next waits for its drain, or for the reader to go; both listeners taken off
  // again, or a long replay piles up one `close` listener a write)
  const drained = () => new Promise<void>((ok) => {
    const done = () => { res.off("drain", done); res.off("close", done); ok(); };
    res.once("drain", done); res.once("close", done);
  });
  const turn = nextTurn;
  return (async () => {
    // (the cursor for a time is found here, a piece at a time with the loop given back, `seqBefore`; appends meanwhile are
    // held as a replay's are, and `add` skips any at or before the cursor)
    if (byTime) { since = sent = await stream.seqBefore(Number(sinceT), turn); if (closed) return; }
    const days = stream.daysAfter(since);
    if (!Array.isArray(days)) { close(); res.end(`event: error\ndata: ${JSON.stringify(days)}\n\n`); return; }
    for (const path of days) {
      try {
        // (from the first event after the cursor: a recent one skips the rest of a busy day unread, offsetAfter)
        for (const lines of linePieces(path, READ_PIECE, offsetAfter(path, since))) {
          for (const line of lines) {
            if (closed) return;
            if (line) add(JSON.parse(line) as GenericEvent);
            // (each REPLAY_PIECE written as it fills, the drain waited for when the socket can't take more, and then the loop
            // ALWAYS given back: a socket that takes a write at once emits its drain from process.nextTick, so a replay that
            // only awaited the drain ran on in the tick queue and never let the event loop in, 10.7 s on a 312 MB day)
            if (chunk.length >= REPLAY_PIECE) {
              const more = res.write(chunk);
              chunk = "";
              if (!more) await drained();
              await turn();
            }
          }
        }
      } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; /* a day pruned since it was listed */ }
    }
    if (closed) return;
    flush();
    replaying = false;
    send(held.splice(0));
    // (the newest read at once, after the replay, so a follower joining between two steps knows how far the stream has read)
    if (stream.readAt !== null) read(stream.readAt);
    offRead = stream.subscribeRead(read);
  })().catch((e) => {
    // (a replay that fails ends this stream and says why: never an unhandled rejection, which would end the gatherer)
    console.error(`tni-agents: /events replay: ${(e as Error).message}`);
    close();
    res.destroy();
  });
}
