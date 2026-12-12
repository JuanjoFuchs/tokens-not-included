// Spec 005 AC4 and NFR3, the stream's days: seven are kept, older day files are deleted, and a cursor that fell off the
// start is told the oldest seq still kept. (The record-by-record runs across a restart are tests/slow/stream.test.ts.)
import { chmodSync, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { GenericEvent } from "../src/server/contract";
import { eachLine, linePieces, offsetAfter, serveEvents, Stream } from "../src/server/stream";

describe("/events answers at once, with nothing to send (found: `connected` false 38 s after a restart on a quiet fleet)", () => {
  it("the headers go out when it connects, not with its first event", () => {
    const sent: string[] = [];
    const res = { writeHead: () => { sent.push("head"); return res; }, flushHeaders: () => sent.push("flushed"), write: () => sent.push("event"), on: () => res, end: () => sent.push("end") };
    const req = { url: "/events?since=5", headers: {}, on: () => req };
    const stream = { lastSeq: 5, readAt: null, daysAfter: () => [], subscribe: () => () => undefined, subscribeRead: () => () => undefined };
    serveEvents(stream as never, req as never, res as never);
    expect(sent).toEqual(["head", "flushed"]);
  });
});

// WHEN THE STREAM LAST READ THE LOGS, TO EVERY FOLLOWER (AC11 chunk 1: the file's document held an agent's
// `say`, read from the log directly, and the contract's of the same time didn't, the stream's own read of that log not yet
// done). Each stream step's start goes out as an SSE comment, `: read <t>`: never an event, never in the kept days, and
// skipped by any SSE reader that doesn't look for it. TNI builds a file document's contract only once the stream has read at
// or after that document's time
describe("/events tells each follower when the stream last read the logs", () => {
  const client = () => {
    const out: string[] = [];
    const res = { writeHead: () => res, flushHeaders: () => undefined, write: (s: string) => { out.push(s); return true; }, on: () => res, end: () => undefined };
    const req = { url: "/events?since=0", headers: {}, on: () => req };
    return { out, req, res };
  };
  it("a step's read goes out as a comment, and a follower joining later gets the newest at once", async () => {
    const stream = new Stream(mkdtempSync(join(tmpdir(), "tni-read-")));
    const a = client();
    await serveEvents(stream, a.req as never, a.res as never);
    stream.markRead(1604437600.5);
    expect(a.out).toEqual([": read 1604437600.5\n\n"]);
    const b = client();
    await serveEvents(stream, b.req as never, b.res as never);
    expect(b.out).toEqual([": read 1604437600.5\n\n"]);
  });
  it("is never an event: nothing is kept, and the seq doesn't move", () => {
    const stream = new Stream(mkdtempSync(join(tmpdir(), "tni-read-")));
    stream.markRead(1604437600.5);
    expect(stream.lastSeq).toBe(0);
    expect(stream.read(0)).toEqual([]);
  });
});

describe("the stream's kept days (AC4, NFR3)", () => {
  it("a cursor older than the oldest kept day gets that day's first seq; a kept one gets every event after it", () => {
    const dir = mkdtempSync(join(tmpdir(), "days-"));
    let now = new Date("2020-11-01T12:00:00");
    const s = new Stream(dir, () => now);
    const ev = (seq: number): GenericEvent => ({ seq, t: seq, harness: "claude-code", schema: 1, agent: "a", name: null, parent: null, kind: "compact" });
    s.append([ev(1), ev(2), ev(3)]);
    now = new Date("2020-11-07T12:00:00");
    s.append([ev(4)]);
    expect(s.read(0)).toHaveLength(4);                                // day 7 of 7: the first day is still kept
    now = new Date("2020-11-09T12:00:00");
    s.append([ev(5)]);
    expect(existsSync(join(dir, "2020-11-01.jsonl"))).toBe(false);    // all of it past 7 x 24 h, deleted
    expect(s.read(0)).toEqual({ error: "cursor is older than the oldest kept event", oldest: 4 });
    expect(s.read(2)).toEqual({ error: "cursor is older than the oldest kept event", oldest: 4 });
    expect((s.read(3) as GenericEvent[]).map((e) => e.seq)).toEqual([4, 5]);
    expect(new Stream(dir, () => now).read(0)).toEqual({ error: "cursor is older than the oldest kept event", oldest: 4 });
  });
  // E2 (station counting): a station's touches count for 7 x 24 h (world.ts), counted from this stream, so the
  // stream keeps at least that. Seven calendar days kept as little as six days and some hours, and at the switch to counting
  // from the stream a station last touched in that gap would drop a day early
  it("a day file with an event from under 7 x 24 h ago is kept, however the days fall", () => {
    const dir = mkdtempSync(join(tmpdir(), "days-"));
    let now = new Date("2020-11-01T18:00:00");
    const s = new Stream(dir, () => now);
    s.append([{ seq: 1, t: 1, harness: "claude-code", schema: 1, agent: "a", name: null, parent: null, kind: "compact" }]);
    now = new Date("2020-11-08T12:00:00");                            // 6 days 18 hours later: still in the window
    s.append([{ seq: 2, t: 2, harness: "claude-code", schema: 1, agent: "a", name: null, parent: null, kind: "compact" }]);
    expect(existsSync(join(dir, "2020-11-01.jsonl"))).toBe(true);
    expect(s.oldest()).toBe(1);
  });
});

// A START READS EACH DAY FILE'S TWO ENDS ONLY, AND REPLAYS ONE DAY FILE AT A TIME (the gatherer's memory: a week of day
// files, ~100 MB, was read whole at every start for its first and last seq, and replayed as one array)
describe("a stream opened on kept days reads them the same, a day at a time", () => {
  const ev = (seq: number, pad = 0): GenericEvent => ({ seq, t: seq, harness: "claude-code", schema: 1, agent: "a".repeat(1 + pad), name: null, parent: null, kind: "compact" });
  const line = (e: GenericEvent) => JSON.stringify(e) + "\n";
  it("each day's first and last seq from the file's ends, lines longer than one read included; a follower skips a line still being written", () => {
    const dir = mkdtempSync(join(tmpdir(), "edges-"));
    // (100 KB lines at both ends of the first day: longer than one 64 KB read from either end)
    writeFileSync(join(dir, "2020-11-01.jsonl"), [ev(1, 100_000), ev(2), ev(3, 100_000)].map(line).join(""));
    writeFileSync(join(dir, "2020-11-02.jsonl"), [ev(4), ev(5)].map(line).join("") + '{"seq": 6, "t"');
    const now = () => new Date("2020-11-02T12:00:00");
    const follower = new Stream(dir, now, true);
    expect([follower.oldest(), follower.lastSeq]).toEqual([1, 5]);
    expect((follower.read(0) as GenericEvent[]).map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
    // (the writer repairs the cut line first, as before)
    const writer = new Stream(dir, now);
    expect([writer.oldest(), writer.lastSeq]).toEqual([1, 5]);
    writeFileSync(join(dir, "2020-11-03.jsonl"), '{"seq": 7');
    expect(new Stream(dir, () => new Date("2020-11-03T12:00:00"), true).lastSeq).toBe(5);
  });
  // (a piece at a time, `eachLine`: a replay read a whole day file, 118 MB on a busy day, as one string before parsing)
  it("a day file read a piece at a time gives every complete line once and in order, at any piece size, never the line still being written", () => {
    const dir = mkdtempSync(join(tmpdir(), "pieces-"));
    // (multi-byte characters, so a piece's edge falls inside one; an empty line; a long line; a half-written last line)
    const lines = ["{\"a\":\"één\"}", "", "x".repeat(50), "{\"b\":\"日本語のテキスト\"}", "z"];
    const path = join(dir, "d.jsonl");
    writeFileSync(path, lines.map((l) => l + "\n").join("") + "{\"half\":");
    for (const piece of [1, 2, 3, 5, 7, 64, 1 << 20]) {
      const got: string[] = [];
      eachLine(path, (l) => got.push(l), piece);
      expect(got, `piece ${piece}`).toEqual(lines);
    }
    const empty = join(dir, "e.jsonl");
    writeFileSync(empty, "");
    const none: string[] = [];
    eachLine(empty, (l) => none.push(l));
    expect(none).toEqual([]);
  });
  it("the seek to a cursor starts at the first event after it, for every cursor, long and empty lines and a half-written last line included", () => {
    const dir = mkdtempSync(join(tmpdir(), "offset-"));
    const path = join(dir, "d.jsonl");
    // (seq 5 to 40, every seventh line 100 KB, longer than one 64 KB read, an empty line, and a line still being written)
    const evs = Array.from({ length: 36 }, (_, i) => ev(i + 5, i % 7 === 0 ? 100_000 : 0));
    writeFileSync(path, evs.slice(0, 20).map(line).join("") + "\n" + evs.slice(20).map(line).join("") + '{"seq": 41, "t"');
    for (let since = 0; since <= 42; since++) {
      const got: number[] = [];
      for (const lines of linePieces(path, 1 << 16, offsetAfter(path, since))) for (const l of lines) if (l) got.push(JSON.parse(l).seq);
      expect(got, `since ${since}`).toEqual(evs.map((e) => e.seq).filter((q) => q > since));
    }
    const empty = join(dir, "e.jsonl");
    writeFileSync(empty, "");
    expect(offsetAfter(empty, 3)).toBe(0);
  });
  it("the writer cuts a half-written last line, reading only the file's end; a file ending in a newline is left as it is", () => {
    const dir = mkdtempSync(join(tmpdir(), "repair-"));
    const now = () => new Date("2020-11-02T12:00:00");
    // (a cut line longer than one 64 KB read back from the end)
    const whole = [ev(1), ev(2, 100_000)].map(line).join("");
    writeFileSync(join(dir, "2020-11-01.jsonl"), whole + '{"seq": 3, "t": ' + "9".repeat(70_000));
    writeFileSync(join(dir, "2020-11-02.jsonl"), [ev(4)].map(line).join(""));
    // (a day file of only a cut line is cut to nothing)
    writeFileSync(join(dir, "2020-10-31.jsonl"), '{"seq": 0');
    new Stream(dir, now);
    expect(readFileSync(join(dir, "2020-11-01.jsonl"), "utf8")).toBe(whole);
    expect(readFileSync(join(dir, "2020-11-02.jsonl"), "utf8")).toBe([ev(4)].map(line).join(""));
    expect(readFileSync(join(dir, "2020-10-31.jsonl"), "utf8")).toBe("");
  });
  it("a writer opened on sound day files never opens them for writing: read-only files start it as well", () => {
    const dir = mkdtempSync(join(tmpdir(), "sound-"));
    const day = join(dir, "2020-11-01.jsonl"), body = [ev(1), ev(2)].map(line).join("");
    writeFileSync(day, body);
    chmodSync(day, 0o444);
    try {
      const s = new Stream(dir, () => new Date("2020-11-01T12:00:00"));
      expect([s.oldest(), s.lastSeq, readFileSync(day, "utf8")]).toEqual([1, 2, body]);
    } finally { chmodSync(day, 0o644); }
  });
  it("each gives every kept event after a cursor in seq order, one at a time, or the oldest kept to a cursor too old", () => {
    const dir = mkdtempSync(join(tmpdir(), "each-"));
    let now = new Date("2020-11-01T12:00:00");
    const s = new Stream(dir, () => now);
    s.append([ev(1), ev(2)]);
    now = new Date("2020-11-02T12:00:00");
    s.append([ev(3), ev(4)]);
    const got: number[] = [];
    expect(s.each(1, (e) => got.push(e.seq))).toBeNull();
    expect(got).toEqual([2, 3, 4]);
    now = new Date("2020-11-09T12:00:00");
    s.append([ev(5)]);
    expect(s.each(0, () => { throw new Error("nothing is given to a cursor too old"); })).toEqual({ error: "cursor is older than the oldest kept event", oldest: 3 });
  });
  it("a line given false stops the read: no later line is given", () => {
    const path = join(mkdtempSync(join(tmpdir(), "stop-")), "d.jsonl");
    writeFileSync(path, ["a", "b", "c", "d"].map((l) => l + "\n").join(""));
    for (const piece of [1, 3, 1 << 20]) {
      const got: string[] = [];
      eachLine(path, (l) => { got.push(l); return l !== "b"; }, piece);
      expect(got, `piece ${piece}`).toEqual(["a", "b"]);
    }
  });
  it("/events replays every kept event after its cursor, each once with its seq as its id, then the live ones", async () => {
    const dir = mkdtempSync(join(tmpdir(), "replay-"));
    let now = new Date("2020-11-01T12:00:00");
    const s = new Stream(dir, () => now);
    s.append([ev(1), ev(2)]);
    now = new Date("2020-11-02T12:00:00");
    s.append([ev(3)]);
    const out: string[] = [];
    const res = { writeHead: () => res, flushHeaders: () => undefined, write: (x: string) => { out.push(x); return true; }, on: () => res, end: (x: string) => out.push(`end ${x}`) };
    const req = { url: "/events?since=1", headers: {}, on: () => req };
    const ids = () => [...out.join("").matchAll(/^id: (\d+)$/gm)].map((m) => Number(m[1]));
    await serveEvents(s, req as never, res as never);
    expect(ids()).toEqual([2, 3]);
    s.append([ev(4)]);
    expect(ids()).toEqual([2, 3, 4]);
    expect(out.join("")).toContain(`data: ${JSON.stringify(ev(3))}\n\n`);
  });
});

// THE REPLAY GIVES THE MAIN THREAD BACK AND WAITS FOR ITS READER (a follower from seq 0 held the gatherer's main thread for
// the whole kept week, and every answer with it; and a slow reader's replay piled up in the response's buffer)
describe("a replay to a follower, a piece at a time", () => {
  const ev = (seq: number, pad = 0): GenericEvent => ({ seq, t: seq, harness: "claude-code", schema: 1, agent: "a".repeat(1 + pad), name: null, parent: null, kind: "compact" });
  // (a kept week big enough to be several replay pieces: 1 MB each, about 2,000 events of 600 bytes)
  const week = () => {
    const dir = mkdtempSync(join(tmpdir(), "yield-"));
    let now = new Date("2020-11-01T12:00:00");
    const s = new Stream(dir, () => now);
    for (let i = 0; i < 6000; i += 500) s.append(Array.from({ length: 500 }, (_, k) => ev(i + k + 1, 500)));
    now = new Date("2020-11-02T12:00:00");
    return s;
  };
  const client = (writeOk: () => boolean = () => true) => {
    const out: string[] = [];
    const handlers: Record<string, (() => void)[]> = {};
    const res = { writeHead: () => res, flushHeaders: () => undefined, end: () => undefined, destroy: () => undefined,
      write: (x: string) => { out.push(x); return writeOk(); },
      on: (k: string, f: () => void) => { (handlers[k] ??= []).push(f); return res; },
      once: (k: string, f: () => void) => { (handlers[k] ??= []).push(f); return res; },
      off: (k: string, f: () => void) => { handlers[k] = (handlers[k] ?? []).filter((g) => g !== f); return res; },
      listeners: (k: string) => (handlers[k] ?? []).length,
      emit: (k: string) => { const fs = handlers[k] ?? []; handlers[k] = []; for (const f of fs) f(); } };
    const req = { url: "/events?since=0", headers: {}, on: () => req };
    const ids = () => [...out.join("").matchAll(/^id: (\d+)$/gm)].map((m) => Number(m[1]));
    return { out, res, req, ids };
  };
  it("the event loop runs between pieces: a timer set as it starts fires before the replay is done", async () => {
    const s = week(), c = client();
    let ticks = 0;
    const timer = setInterval(() => { ticks++; }, 0);
    const done = serveEvents(s, c.req as never, c.res as never);
    let ticksAtEnd = -1;
    await done.then(() => { ticksAtEnd = ticks; });
    clearInterval(timer);
    expect(c.ids().length).toBe(6000);
    expect(ticksAtEnd).toBeGreaterThan(0);
  });
  it("a write the reader can't take yet waits for its drain: nothing more is written until it comes", async () => {
    const s = week();
    let full = true;
    const c = client(() => !full);
    const done = serveEvents(s, c.req as never, c.res as never);
    for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok));
    // (one piece written, then waiting)
    expect(c.out.length).toBe(1);
    full = false;
    c.res.emit("drain");
    await done;
    expect(c.ids()).toEqual(Array.from({ length: 6000 }, (_, i) => i + 1));
  });
  // (a localhost socket takes a write at once and emits its drain from process.nextTick: a replay that only awaited that
  // drain ran on in the tick queue, and the gatherer answered nothing for 10.7 s on a 312 MB day)
  it("a socket that drains at once, from the tick queue, still lets the event loop in between pieces", async () => {
    const s = week();
    const c = client(() => { process.nextTick(() => c.res.emit("drain")); return false; });
    let ticks = 0;
    const timer = setInterval(() => { ticks++; }, 0);
    let ticksAtEnd = -1;
    await serveEvents(s, c.req as never, c.res as never).then(() => { ticksAtEnd = ticks; });
    clearInterval(timer);
    expect(c.ids().length).toBe(6000);
    expect(ticksAtEnd).toBeGreaterThan(0);
  });
  it("waiting on drain leaves no listener behind: a long replay never piles them up", async () => {
    const s = week();
    const c = client(() => { process.nextTick(() => c.res.emit("drain")); return false; });
    const closeBefore = () => c.res.listeners("close");
    await serveEvents(s, c.req as never, c.res as never);
    // (serveEvents's own one close listener, and nothing from the drains it waited for)
    expect([closeBefore(), c.res.listeners("drain")]).toEqual([1, 0]);
  });
  it("appends during the replay are held and sent after it, each once and in seq order", async () => {
    const s = week(), c = client();
    const done = serveEvents(s, c.req as never, c.res as never);
    await new Promise((ok) => setImmediate(ok));
    s.append([ev(6001), ev(6002)]);
    await done;
    s.append([ev(6003)]);
    expect(c.ids()).toEqual(Array.from({ length: 6003 }, (_, i) => i + 1));
  });
  // A FOLLOWER WITH A RECENT CURSOR SKIPS THE EARLIER LINES UNREAD (a reconnect from near the end of a 1M-event day had every
  // earlier line decoded and dropped, 2.4 s with the gatherer answering nothing, and no write to give the loop back on)
  it("a recent cursor on a busy day decodes only the lines after it, and the few the seek lands on", async () => {
    const dir = mkdtempSync(join(tmpdir(), "seek-"));
    const s = new Stream(dir, () => new Date("2020-11-01T12:00:00"));
    for (let i = 0; i < 20000; i += 1000) s.append(Array.from({ length: 1000 }, (_, k) => ev(i + k + 1)));
    const c = client();
    c.req.url = "/events?since=19990";
    const parse = vi.spyOn(JSON, "parse");
    try {
      await serveEvents(s, c.req as never, c.res as never);
      expect(c.ids()).toEqual([19991, 19992, 19993, 19994, 19995, 19996, 19997, 19998, 19999, 20000]);
      // (10 sent, and about log2 of the file's size, 20 probes, for the seek: never the 19,990 before)
      expect(parse.mock.calls.length).toBeLessThan(60);
      parse.mockClear();
      const got: number[] = [];
      s.each(19990, (e) => got.push(e.seq));
      expect([got.length, parse.mock.calls.length < 60]).toEqual([10, true]);
    } finally { parse.mockRestore(); }
  });
  it("a follower that goes mid-replay stops it: nothing more is written", async () => {
    const s = week(), c = client();
    const done = serveEvents(s, c.req as never, c.res as never);
    await new Promise((ok) => setImmediate(ok));
    c.res.emit("close");
    const n = c.out.length;
    await done;
    expect(c.out.length).toBe(n);
    expect(c.ids().length).toBeLessThan(6000);
  });
});

// A SERVER FOLLOWS ONLY THE STREAM'S LAST HOURS (its counts and runs come from the gatherer's tallies): the cursor for a time
// is found without reading the kept week. An event dated at or after a time was written at or after it, so a day file
// written before that time's day is never read, and the one that may hold it is read only up to the first such event
describe("the cursor for a time", () => {
  const at = (s: string) => new Date(s).getTime() / 1000;
  const evt = (seq: number, t: number): GenericEvent => ({ seq, t, harness: "claude-code", schema: 1, agent: "a", name: null, parent: null, kind: "compact" });
  const line = (e: GenericEvent) => JSON.stringify(e) + "\n";
  // (a decoy the day file it sits in must never be read for: dated after the time asked, in a day file written before it;
  // read, it would be taken for the first event at that time)
  const kept = () => {
    const dir = mkdtempSync(join(tmpdir(), "since-t-"));
    writeFileSync(join(dir, "2020-11-01.jsonl"), line(evt(1, at("2020-11-01T10:00:00"))) + line(evt(2, at("2020-11-02T07:30:00"))));
    // (seq 4 a log read late: dated the day before, written this day; seq 6 after the first event past the time asked, a later one a
    // read past that event would take instead)
    writeFileSync(join(dir, "2020-11-02.jsonl"), [evt(3, at("2020-11-02T07:00:00")), evt(4, at("2020-11-01T23:00:00")), evt(5, at("2020-11-02T09:00:00")),
      evt(6, at("2020-11-02T10:00:00"))].map(line).join(""));
    return new Stream(dir, () => new Date("2020-11-02T12:00:00"), true);
  };
  it("is the seq before the first event, in seq order, dated at or after it; an earlier-dated one after that is more history, never less", async () => {
    const s = kept();
    // (the day file written the day before is never read: its decoy would make it 1)
    expect(await s.seqBefore(at("2020-11-02T06:00:00"))).toBe(2);
    // (and the read stops at the first one: read on, it would be 5)
    expect(await s.seqBefore(at("2020-11-02T08:00:00"))).toBe(4);
  });
  it("passes by a line that doesn't read (a write cut short) and one that is no event", async () => {
    const dir = mkdtempSync(join(tmpdir(), "since-t-bad-"));
    writeFileSync(join(dir, "2020-11-02.jsonl"), line(evt(1, at("2020-11-02T05:00:00"))) + "{\"seq\": 2, \"t\"\n" + "{\"seq\": 3}\n" + line(evt(4, at("2020-11-02T07:00:00"))));
    expect(await new Stream(dir, () => new Date("2020-11-02T12:00:00"), true).seqBefore(at("2020-11-02T06:00:00"))).toBe(3);
  });
  it("with nothing dated at or after it, the last seq: only what comes next", async () => {
    const dir = mkdtempSync(join(tmpdir(), "since-t-none-"));
    writeFileSync(join(dir, "2020-11-02.jsonl"), [evt(1, at("2020-11-02T07:00:00")), evt(2, at("2020-11-02T09:00:00"))].map(line).join(""));
    expect(await new Stream(dir, () => new Date("2020-11-02T12:00:00"), true).seqBefore(at("2020-11-02T11:00:00"))).toBe(2);
  });
  // IT GIVES THE LOOP BACK BETWEEN PIECES (a since_t 6 h back on a 171 MB day held the gatherer's loop up to 1.3 s, read in
  // one go, at every server's first follow): the loop is let in after each piece read, never only once the cursor is found
  it("gives the event loop back after each piece it reads, before it finds the cursor", async () => {
    const dir = mkdtempSync(join(tmpdir(), "since-t-turns-"));
    // (200 events before the time asked, the one after it last: every piece of the file is read to find it)
    writeFileSync(join(dir, "2020-11-02.jsonl"), Array.from({ length: 200 }, (_, i) => line(evt(i + 1, at("2020-11-02T01:00:00") + i))).join("")
      + line(evt(201, at("2020-11-02T09:00:00"))));
    const s = new Stream(dir, () => new Date("2020-11-02T12:00:00"), true);
    const piece = 1024, size = statSync(join(dir, "2020-11-02.jsonl")).size;
    // (each turn ends only on the loop's next pass; a read that went on before its turn ended would find one still open:
    // counted by the turns, not by a timer, so a fast machine that reads the file in 5 ms can't pass it or fail it)
    let turns = 0, ended = 0, early = 0;
    const turn = () => {
      if (ended < turns) early++;
      turns++;
      return new Promise<void>((ok) => setImmediate(() => { ended++; ok(); }));
    };
    const got = await s.seqBefore(at("2020-11-02T08:00:00"), turn, piece);
    expect(got).toBe(200);
    // (one turn a piece but the last, where the cursor is found)
    expect(turns).toBeGreaterThanOrEqual(Math.floor(size / piece) - 1);
    expect(early).toBe(0);
    expect(ended).toBe(turns);
  });
  it("/events?since_t= answers at once and holds appends made while the cursor is looked for", async () => {
    const dir = mkdtempSync(join(tmpdir(), "since-t-held-"));
    writeFileSync(join(dir, "2020-11-02.jsonl"), [evt(1, at("2020-11-02T07:00:00")), evt(2, at("2020-11-02T09:00:00"))].map(line).join(""));
    const s = new Stream(dir, () => new Date("2020-11-02T12:00:00"), true);
    const out: string[] = [], heads: number[] = [];
    const res = { writeHead: (n: number) => { heads.push(n); return res; }, flushHeaders: () => undefined, write: (x: string) => { out.push(x); return true; }, on: () => res, end: (x?: string) => out.push(`end ${x}`) };
    const req = { url: `/events?since_t=${at("2020-11-02T08:00:00")}`, headers: {}, on: () => req };
    const done = serveEvents(s, req as never, res as never);
    // (the headers out before the cursor is found; an append meanwhile, given once, after the replay)
    expect(heads).toEqual([200]);
    s.follow([evt(3, at("2020-11-02T11:00:00"))]);
    await done;
    expect([...out.join("").matchAll(/^id: (\d+)$/gm)].map((m) => Number(m[1]))).toEqual([2, 3]);
  });
  it("/events?since_t= replays from that cursor; a since_t that isn't a time is refused", async () => {
    const dir = mkdtempSync(join(tmpdir(), "since-t-serve-"));
    writeFileSync(join(dir, "2020-11-02.jsonl"), [evt(1, at("2020-11-02T07:00:00")), evt(2, at("2020-11-02T09:00:00")), evt(3, at("2020-11-02T10:00:00"))].map(line).join(""));
    const s = new Stream(dir, () => new Date("2020-11-02T12:00:00"), true);
    const serve = async (url: string) => {
      const out: string[] = [], heads: number[] = [];
      const res = { writeHead: (n: number) => { heads.push(n); return res; }, flushHeaders: () => undefined, write: (x: string) => { out.push(x); return true; }, on: () => res, end: (x?: string) => out.push(`end ${x}`) };
      const req = { url, headers: {}, on: () => req };
      await serveEvents(s, req as never, res as never);
      return { heads, ids: [...out.join("").matchAll(/^id: (\d+)$/gm)].map((m) => Number(m[1])) };
    };
    expect(await serve(`/events?since_t=${at("2020-11-02T08:00:00")}`)).toEqual({ heads: [200], ids: [2, 3] });
    expect(await serve("/events?since_t=soon")).toEqual({ heads: [400], ids: [] });
  });
});
