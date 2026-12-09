// COMMAND BRIDGE'S STATUS, PUSHED (src/server/voice.ts statusStream): its `/status/stream` sends the snapshot at once and
// on every change, so the page's voice and both documents read it from memory instead of asking `/status` up to five
// times a second. While the stream is down (ended, refused, or silent past STREAM_SILENT_MS) a read polls as before, and
// the stream is opened again: at once the first time, then later and later.
import { describe, expect, it } from "vitest";
import { sseEvents, STREAM_RETRY_MAX_MS, STREAM_SILENT_MS, statusStream, streamedReader, HttpStatusError } from "../src/server/voice.js";

const A = "http://127.0.0.1:8765/?token=a", B = "http://127.0.0.1:8765/?token=b";
const event = (snap: object) => `data: ${JSON.stringify(snap)}\n\n`;
const settle = () => new Promise((ok) => setImmediate(ok));

/** One stream's text, fed by the test: `send` a chunk, `end` it, `fail` it; `aborted` once the follower closed it. */
function pipe(stubborn = false) {
  const queue: (string | null | Error)[] = [];
  let wake: (() => void) | null = null, aborted = false;
  const put = (x: string | null | Error) => { queue.push(x); wake?.(); wake = null; };
  return {
    send: (s: string) => put(s), end: () => put(null), fail: () => put(new Error("reset")),
    get aborted() { return aborted; },
    iter(signal: AbortSignal): AsyncIterable<string> {
      // (stubborn: a body still handing over what it had buffered after the abort, as a real one may)
      signal.addEventListener("abort", () => { aborted = true; if (!stubborn) put(null); });
      return (async function* () {
        while (true) {
          if (!queue.length) await new Promise<void>((ok) => { wake = ok; });
          const x = queue.shift()!;
          if (x === null) return;
          if (x instanceof Error) throw x;
          yield x;
        }
      })();
    },
  };
}

/** A follower on a clock the test moves, each opening served by the next pipe (or refused, a pipe given as an Error). */
function rig(stubborn = false) {
  let t = 0;
  const opened: { url: string; pipe: ReturnType<typeof pipe> }[] = [];
  const refuse: number[] = [];
  const s = statusStream({
    now: () => t,
    connect: (url, signal) => {
      if (refuse.includes(opened.length)) { opened.push({ url, pipe: pipe() }); throw new HttpStatusError("403"); }
      const p = pipe(stubborn);
      opened.push({ url, pipe: p });
      return p.iter(signal);
    },
  });
  return { s, opened, refuse, at: (ms: number) => { t = ms; } };
}

describe("sseEvents: the stream's text as snapshots", () => {
  it("each whole event, split anywhere across chunks, CRLF too; the part after the last one kept", () => {
    const one = sseEvents('data: {"lane":"a"}\n\ndata: {"la');
    expect(one.events).toEqual([{ lane: "a" }]);
    const two = sseEvents(one.rest + 'ne":"b"}\r\n\r\n');
    expect(two).toEqual({ events: [{ lane: "b" }], rest: "" });
  });
  it("a comment, another field, or a body that isn't JSON is skipped", () => {
    expect(sseEvents(": keepalive\n\nevent: x\ndata: {\"n\":1}\n\ndata: not json\n\n").events).toEqual([{ n: 1 }]);
  });
});

describe("statusStream: one stream to the Command Bridge the poll found", () => {
  it("opens once, and answers with the newest snapshot only once it has one", async () => {
    const r = rig();
    r.s.follow(A);
    expect(r.opened.map((o) => o.url)).toEqual([A]);
    expect(r.s.current()).toBeUndefined();
    r.opened[0].pipe.send(event({ lane: "x" }) + event({ lane: "y" }));
    await settle();
    expect(r.s.current()).toEqual({ lane: "y" });
    // (an event split across two chunks is one snapshot)
    const z = event({ lane: "z" });
    r.opened[0].pipe.send(z.slice(0, 9));
    await settle();
    r.opened[0].pipe.send(z.slice(9));
    await settle();
    expect(r.s.current()).toEqual({ lane: "z" });
    r.s.follow(A);
    expect(r.opened).toHaveLength(1);
  });

  it("ended, it is down at once, opened again at once, then 1 s later, and later and later up to the cap", async () => {
    const r = rig();
    r.s.follow(A);
    r.opened[0].pipe.send(event({ n: 1 }));
    await settle();
    r.opened[0].pipe.end();
    await settle();
    expect(r.s.current()).toBeUndefined();
    r.s.follow(A);
    expect(r.opened).toHaveLength(2);                     // (at once: its first failure)
    r.opened[1].pipe.fail();
    await settle();
    r.s.follow(A);
    expect(r.opened).toHaveLength(2);                     // (the second waits a second)
    r.at(1000);
    r.s.follow(A);
    expect(r.opened).toHaveLength(3);
    for (let i = 0; i < 8; i++) { r.opened.at(-1)!.pipe.end(); await settle(); r.at(r.opened.length * 100_000); r.s.follow(A); }
    const t = 10_000_000;
    r.at(t);                                              // (the wait runs from the moment it went down)
    r.opened.at(-1)!.pipe.end();
    await settle();
    r.at(t + STREAM_RETRY_MAX_MS - 1);
    r.s.follow(A);
    const n = r.opened.length;
    r.at(t + STREAM_RETRY_MAX_MS);
    r.s.follow(A);
    expect(r.opened).toHaveLength(n + 1);                 // (capped: never longer than STREAM_RETRY_MAX_MS)
  });

  it("a snapshot puts the wait back to at once", async () => {
    const r = rig();
    r.s.follow(A);
    r.opened[0].pipe.end(); await settle();
    r.s.follow(A);                                        // (at once)
    r.opened[1].pipe.send(event({ n: 1 })); await settle();
    r.opened[1].pipe.end(); await settle();
    r.s.follow(A);
    expect(r.opened).toHaveLength(3);                     // (at once again: it had spoken)
  });

  it("silent past STREAM_SILENT_MS is down: no answer, and the next follow closes it and opens a new one", async () => {
    const r = rig();
    r.s.follow(A);
    r.opened[0].pipe.send(event({ n: 1 })); await settle();
    r.at(STREAM_SILENT_MS - 1);
    expect(r.s.current()).toEqual({ n: 1 });
    r.at(STREAM_SILENT_MS);
    expect(r.s.current()).toBeUndefined();
    r.s.follow(A);
    expect(r.opened[0].pipe.aborted).toBe(true);
    expect(r.opened).toHaveLength(2);
  });

  it("one that opens and never sends is down after STREAM_SILENT_MS too", () => {
    const r = rig();
    r.s.follow(A);
    r.at(STREAM_SILENT_MS);
    r.s.follow(A);
    expect(r.opened).toHaveLength(2);
  });

  it("a new address (a restart, a new token) closes the old stream and follows the new one", async () => {
    const r = rig(true);
    r.s.follow(A);
    r.opened[0].pipe.send(event({ n: 1 })); await settle();
    r.s.follow(B);
    expect(r.opened[0].pipe.aborted).toBe(true);
    expect(r.opened.map((o) => o.url)).toEqual([A, B]);
    r.opened[0].pipe.send(event({ old: true })); await settle();
    expect(r.s.current()).toBeUndefined();                // (the closed stream's late words are not the new one's)
    r.opened[1].pipe.send(event({ n: 2 })); await settle();
    expect(r.s.current()).toEqual({ n: 2 });
  });

  it("a refused stream is down, and waits like an ended one", async () => {
    const r = rig();
    r.refuse.push(0);
    r.s.follow(A);
    await settle();
    expect(r.s.current()).toBeUndefined();
    r.s.follow(A);
    expect(r.opened).toHaveLength(2);
  });

  it("no address, no stream", () => {
    const r = rig();
    r.s.follow(null);
    expect(r.opened).toHaveLength(0);
  });
});

describe("streamedReader: a read answers from the stream while it is up, else polls once and follows", () => {
  it("up: the stream's snapshot, no poll; down: one poll, then the stream opened to the address the poll found", async () => {
    let current: any = undefined;
    const followed: (string | null)[] = [];
    let polls = 0;
    const read = streamedReader({ current: () => current, follow: (b) => { followed.push(b); } }, async () => { polls++; return { polled: true }; }, () => A);
    expect(await read()).toEqual({ polled: true });
    expect([polls, followed]).toEqual([1, [A]]);
    current = { streamed: true };
    expect(await read()).toEqual({ streamed: true });
    expect(await read()).toEqual({ streamed: true });
    expect([polls, followed]).toEqual([1, [A]]);
  });
});
