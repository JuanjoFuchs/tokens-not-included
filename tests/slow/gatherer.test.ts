// Spec 005 AC4b (the transport), AC5 (timing) and AC1b's GET /entities, against the gatherer as a real program: built
// fresh, a throwaway home, the fixture's lead and its sub-agents written into it record by record while it runs, no herdr
// and no Command Bridge. It listens on a port the system picks (TNI_AGENTS_PORT=0), never a fixed one, so it can't meet a
// live gatherer or the other slow tests' (8796, 8797).
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { appendFileSync, closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, get, type ClientRequest } from "node:http";
import { connect } from "node:net";
import { networkInterfaces } from "node:os";
import { Worker } from "node:worker_threads";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PYTHON } from "../python";
import { DEFAULT_CHANNELS } from "../../src/server/claude-code";
import type { EntitiesDoc, GenericEvent } from "../../src/server/contract";
import { rulesHash } from "../../src/server/rules";
import { check } from "../schema-check";
import { AGENTS } from "../made-agents";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SRC = join(REPO, "tests", "fixtures", "agent-logs", "projects", "p1"), LEAD = AGENTS.lead;
// (a home under the ignored .vitest/, not %TEMP%, where each open of a just-appended file costs 20 to 35 ms)
mkdirSync(join(REPO, ".vitest", "tmp"), { recursive: true });
const root = mkdtempSync(join(REPO, ".vitest", "tmp", "gatherer-")), dist = join(root, "dist"), cfg = join(root, "cfg"), proj = join(cfg, "projects", "p1");
const state = join(root, ".agent-state"), events = join(state, "events");
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return localDay(d); };
let proc: ChildProcess, port = 0;
const errs: string[] = [];
const STALE = JSON.stringify({ schema: 1, t: 1, seq: 4, oldest: 3, window_s: 86400, agents: [] });
let firstLook = { file: "", status: 0, body: "", ms: 0 };
const looks: { status: number; body: string; ms: number }[] = [], baseline: number[] = [];
const SCHEMA = JSON.parse(readFileSync(join(REPO, "schema", "gatherer.schema.json"), "utf8"));

/** The fixture's records in the order their times say they were written. */
const recs = (() => {
  const out: { file: string; line: string; t: number }[] = [];
  const add = (rel: string) => {
    let t = 0;
    for (const line of readFileSync(join(SRC, rel), "utf8").split("\n").filter(Boolean)) {
      const ts = Date.parse(JSON.parse(line).timestamp ?? "");
      if (Number.isFinite(ts)) t = Math.max(t, ts);
      out.push({ file: rel, line, t });
    }
  };
  add(`${LEAD}.jsonl`);
  for (const n of readdirSync(join(SRC, LEAD, "subagents")).filter((n) => n.endsWith(".jsonl"))) add(`${LEAD}/subagents/${n}`);
  return out.map((r, i) => ({ r, i })).sort((a, b) => a.r.t - b.r.t || a.i - b.i).map(({ r }) => r);
})();
let next = 0;
/** Every tool call and result id written so far: what the stream must show before a test reads it. */
const owed = new Set<string>();
const write = async (n: number, gapMs = 0) => {
  for (const end = next + n; next < end && next < recs.length; next++) {
    appendFileSync(join(proj, recs[next].file), recs[next].line + "\n");
    const o = JSON.parse(recs[next].line);
    if (o.type === "assistant" || o.type === "user") for (const b of Array.isArray(o.message?.content) ? o.message.content : []) { const id = b?.id ?? b?.tool_use_id; if (id) owed.add(id); }
    if (gapMs) await sleep(gapMs);
  }
};
const kept = (): GenericEvent[] => readdirSync(events).filter((n) => n.endsWith(".jsonl")).sort()
  .flatMap((n) => readFileSync(join(events, n), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as GenericEvent));
const entitiesFile = () => readFileSync(join(state, "entities.json"), "utf8");
/** Polled, not slept: until every call and result written so far is on the stream and the entities document is at the
 * stream's last seq. The stream's seq it reached.
 * IT WAITS WHILE THE GATHERER MOVES (the commit hook's flakes): a fixed 15 s failed "never caught up"
 * under a commit hook's load, in a run where nothing was wrong. Now it fails only when neither the stream nor the entities
 * document has moved for STALL_MS: a slow gatherer is slower, a stuck one is still caught. */
// AND /entities SERVES THAT SAME SNAPSHOT: the gatherer writes entities.json first and hands the snapshot to its serving
// thread after, so a test that read the file's seq and asked /entities at once could get the snapshot before it (a 304
// asked for the older tag came back 200 once the newer one landed, on a slow machine)
const STALL_MS = 15_000;
async function settled(): Promise<number> {
  let moved = Date.now(), was = "", last = 0, doc = -1, served = -1, missing: string[] = [];
  for (; Date.now() - moved < STALL_MS; await sleep(40)) {
    const evs = kept(), seen = new Set(evs.map((e) => e.call));
    last = evs.at(-1)?.seq ?? 0;
    try { doc = JSON.parse(entitiesFile()).seq; } catch { /* mid-rename */ }
    if (`${last}|${doc}` !== was) { was = `${last}|${doc}`; moved = Date.now(); }
    missing = [...owed].filter((id) => !seen.has(id));
    if (missing.length || doc !== last) continue;
    served = await servedSeq();
    if (served === last) return last;
  }
  throw new Error(stallReport({ stallMs: STALL_MS, last, doc, served, missing, alive: proc.exitCode === null, stderr: errs.join("") }));
}
/** The seq of the snapshot /entities serves now; -1 for an answer that isn't a ready snapshot. */
async function servedSeq(): Promise<number> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/entities`);
    const seq = (await r.json() as EntitiesDoc).seq;
    return r.status === 200 && typeof seq === "number" ? seq : -1;
  } catch { return -1; }
}
/** WHY IT STOPPED, SAID AT ONCE (AC4b went red at 15 097 ms under a hook's load, 9 of 9 alone, and
 *  the message said only "stopped", so whether the gatherer was starved, stuck on a call it never ended, or gone couldn't be
 *  read): the stream's and the document's last seq, the calls written and never seen (how many, the first few), whether the
 *  process still runs, and the tail of its stderr. */
function stallReport(s: { stallMs: number; last: number; doc: number; served: number; missing: readonly string[]; alive: boolean; stderr: string }): string {
  const tail = s.stderr.trim().split("\n").slice(-5).join(" | ");
  return `the gatherer stopped: no event or entities document for ${s.stallMs / 1000} s; stream at seq ${s.last}, entities document at ${s.doc}, /entities serving ${s.served}; `
    + `${s.missing.length} call(s) written and never on the stream${s.missing.length ? ` (${s.missing.slice(0, 3).join(", ")}${s.missing.length > 3 ? ", ..." : ""})` : ""}; `
    + `process ${s.alive ? "still running" : "gone"}${tail ? `; stderr: ${tail}` : "; no stderr"}`;
}

/** Until `ok()` holds, polled every 20 ms; gives up (and lets the test's own check say why) after `ms`. */
async function until(ok: () => boolean, ms = 10_000): Promise<void> {
  for (const end = Date.now() + ms; !ok() && Date.now() < end;) await sleep(20);
}

/** Until the client `c` has the stream's event `seq`. IT WAITS WHILE THE CLIENT RECEIVES, as `settled` waits while the
 * gatherer moves: a fixed 10 s window failed under a commit hook's load with every event still on its way. It fails only
 * when no new event has reached the client for STALL_MS, saying how far it got. */
async function received(c: { got: GenericEvent[] }, seq: number): Promise<void> {
  let moved = Date.now(), had = -1;
  for (; c.got.at(-1)?.seq !== seq; await sleep(20)) {
    if (c.got.length !== had) { had = c.got.length; moved = Date.now(); }
    if (Date.now() - moved >= STALL_MS) {
      throw new Error(`the client stopped receiving: no event for ${STALL_MS / 1000} s; it has ${c.got.length}, the last seq ${c.got.at(-1)?.seq ?? "none"}, waiting for ${seq}; `
        + `process ${proc.exitCode === null ? "still running" : "gone"}`);
    }
  }
}

/** A Server-Sent Events client: the events it got, an `error` event if one came, and a way to drop it. */
function sse(path: string, headers: Record<string, string> = {}) {
  const got: GenericEvent[] = [], ids: string[] = [];
  let error: { error: string; oldest: number } | null = null, req: ClientRequest;
  const ended = new Promise<void>((ok) => {
    req = get({ host: "127.0.0.1", port, path, headers }, (res) => {
      res.setEncoding("utf8");
      let buf = "";
      res.on("data", (d: string) => {
        buf += d;
        for (let i; (i = buf.indexOf("\n\n")) >= 0; buf = buf.slice(i + 2)) {
          const lines = buf.slice(0, i).split("\n"), kind = lines.find((l) => l.startsWith("event: "))?.slice(7);
          const data = lines.filter((l) => l.startsWith("data: ")).map((l) => l.slice(6)).join("\n"), id = lines.find((l) => l.startsWith("id: "))?.slice(4);
          if (kind === "error") error = JSON.parse(data);
          else if (data) { got.push(JSON.parse(data)); ids.push(id ?? ""); }
        }
      });
      res.on("end", () => ok());
      res.on("close", () => ok());
    });
    req.on("error", () => ok());
  });
  return { got, ids, error: () => error, close: () => req.destroy(), ended };
}

beforeAll(async () => {
  // (as `npm run build` builds it: the bundle carries its classifier's hash)
  const built = spawnSync(process.execPath, [join("scripts", "build.mjs"), "--outdir", dist], { encoding: "utf8", cwd: REPO });
  if (built.status !== 0) throw new Error(built.stderr);
  mkdirSync(join(proj, LEAD, "subagents"), { recursive: true });
  for (const n of readdirSync(join(SRC, LEAD, "subagents")).filter((n) => n.endsWith(".meta.json"))) copyFileSync(join(SRC, LEAD, "subagents", n), join(proj, LEAD, "subagents", n));
  // a stream already kept: a day file 8 days old (gone at start: past 7) and yesterday's, seq 3 and 4
  mkdirSync(events, { recursive: true });
  const old = (seq: number) => JSON.stringify({ seq, t: 1584774000 + seq, harness: "claude-code", schema: 1, agent: "s-old", name: null, parent: null, kind: "compact" }) + "\n";
  writeFileSync(join(events, `${daysAgo(8)}.jsonl`), old(1) + old(2));
  writeFileSync(join(events, `${daysAgo(1)}.jsonl`), old(3) + old(4));
  // and the last run's entities document, its totals made by other rules
  writeFileSync(join(state, "entities.json"), STALE);
  const sysroot = process.env.SystemRoot ?? "C:\\Windows";
  proc = spawn(process.execPath, [join(dist, "agents.js")], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
    // (TNI_STREAM_SINCE at the epoch: the fixture's records are weeks old, and by default the stream starts 24 h back)
    env: { TNI_CLAUDE_DIRS: cfg, TNI_AGENTS_PORT: "0", TNI_STREAM_SINCE: "1", TNI_AGENT_STATE: join(state, "agents.json"), PATH: [join(root, "bin"), `${sysroot}\\System32`].join(delimiter),
           SystemRoot: sysroot, USERPROFILE: root, HOME: root } });
  proc.stderr!.on("data", (b) => errs.push(String(b)));
  const first = await new Promise<string>((ok) => proc.stdout!.once("data", (b) => ok(String(b))));
  port = Number(/127\.0\.0\.1:(\d+)\//.exec(first)?.[1]);
  if (!port) throw new Error(`no port in ${first}`);
  // the first look, the moment the start is announced: the file, and /entities with how long it took
  // (node:http, not fetch: fetch's first use in a process costs this client 50 to 100 ms of its own); then nine more looks
  // over its first second, while it reads
  const look = () => { const t0 = performance.now(); return new Promise<{ status: number; body: string; ms: number }>((ok, no) => get(`http://127.0.0.1:${port}/entities`, (r) => {
    let body = "";
    r.setEncoding("utf8").on("data", (c) => { body += c; }).on("end", () => ok({ status: r.statusCode ?? 0, body, ms: performance.now() - t0 }));
  }).on("error", no)); };
  const file = entitiesFile();
  firstLook = { file, ...(await look()) };
  for (let i = 0; i < 9; i++) { await sleep(100); looks.push(await look()); }
  // the same ten looks at a server that does nothing else, on the same machine at the same moment: what an answer costs
  // here now, so the bound below measures the gatherer, not the machine
  const idle = createServer((_q, r) => r.writeHead(200).end("{}"));
  await new Promise<void>((ok) => idle.listen(0, "127.0.0.1", ok));
  const idleLook = () => { const t0 = performance.now(); return new Promise<number>((ok, no) => get(`http://127.0.0.1:${(idle.address() as { port: number }).port}/`, (r) => {
    r.resume().on("end", () => ok(performance.now() - t0));
  }).on("error", no)); };
  for (let i = 0; i < 10; i++) { baseline.push(await idleLook()); await sleep(100); }
  idle.close();
}, 60_000);

afterAll(async () => {
  if (proc && proc.exitCode === null) { const gone = new Promise((ok) => proc.once("exit", ok)); proc.kill(); await gone; }
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

describe("the gatherer as a program: snapshot, log, live push", () => {
  it("from its start the last run's entities document is gone and /entities answers at once: the rebuilding marker (503) until the rebuild is done (spec 005 rebuild)", () => {
    expect(firstLook.file).not.toBe(STALE);
    for (const l of [firstLook, ...looks]) {
      const doc = JSON.parse(l.body);
      // (a fixture this small may be rebuilt before a look: then it is the snapshot, never the old one)
      if (l.status === 503) expect(check(SCHEMA, SCHEMA.$defs.rebuilding, doc)).toEqual([]);
      else expect([l.status, check(SCHEMA, SCHEMA.$defs.entities, doc), doc.t > 1]).toEqual([200, [], true]);
    }
    // the answer never waits behind the reading: its median within 100 ms of an idle server's on this machine now
    // (a fixed 100 ms failed with six agents' checks at 99% CPU; measured on the live logs, the worst of 25 s of a rebuild
    // was 30 ms, and reading on the same thread had cost 300 ms to 7 s)
    const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
    expect(median([firstLook, ...looks].map((l) => l.ms))).toBeLessThan(median(baseline) + 100);
  });

  it("its events name the rules it was built from: the bundle's classifier hash is the sources'", async () => {
    if (next === 0) { await write(40); await settled(); }     // run on its own (-t)
    expect([...new Set(kept().filter((e) => e.seq > 4).map((e) => e.rules))]).toEqual([rulesHash(DEFAULT_CHANNELS)]);
  }, 60_000);

  it("serves GET /entities, the same document as entities.json (AC1b)", async () => {
    await write(40);
    const seq = await settled();
    const body = await (await fetch(`http://127.0.0.1:${port}/entities`)).text();
    expect(body).toBe(entitiesFile());
    expect((JSON.parse(body) as EntitiesDoc).seq).toBe(seq);
    expect(existsSync(join(events, `${daysAgo(8)}.jsonl`))).toBe(false);
  }, 60_000);

  it("names the snapshot's tag, answers 304 with no body to a reader naming it, and a new one once the stream moves", async () => {
    await write(5);
    await settled();
    const first = await fetch(`http://127.0.0.1:${port}/entities`);
    const body = await first.text(), doc = JSON.parse(body) as EntitiesDoc, tag = first.headers.get("etag");
    expect(tag).toBe(`"${doc.seq}-${JSON.stringify(doc.t)}"`);
    const again = await fetch(`http://127.0.0.1:${port}/entities`, { headers: { "If-None-Match": tag! } });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe("");
    // the stream moves: a new snapshot, a new tag, and the old tag gets the whole new document
    await write(5);
    await settled();
    const moved = await fetch(`http://127.0.0.1:${port}/entities`, { headers: { "If-None-Match": tag! } });
    expect(moved.status).toBe(200);
    expect(moved.headers.get("etag")).not.toBe(tag);
    expect(await moved.text()).toBe(entitiesFile());
  }, 60_000);

  it("a client takes the snapshot's seq, then gets every later event once and in order, across a reconnect with Last-Event-ID (AC4b)", async () => {
    if (next === 0) { await write(40); await settled(); }     // run on its own (-t)
    const snap = JSON.parse(await (await fetch(`http://127.0.0.1:${port}/entities`)).text()) as EntitiesDoc;
    // events land between the snapshot and the connect: the replay must bring them
    await write(30);
    await settled();
    const between = kept().filter((e) => e.seq > snap.seq).length;
    expect(between).toBeGreaterThan(0);
    const a = sse(`/events?since=${snap.seq}`);
    await write(30, 10);
    const reached = await settled();
    await received(a, reached);
    a.close();
    await a.ended;
    await write(30);                        // while it is away
    await settled();
    const b = sse("/events", { "Last-Event-ID": a.ids.at(-1)! });
    await write(20, 10);
    const last = await settled();
    await received(b, last);
    b.close();
    await b.ended;
    const want = kept().filter((e) => e.seq > snap.seq).map((e) => e.seq);
    expect([...a.got, ...b.got].map((e) => e.seq)).toEqual(want);
    expect([...a.ids, ...b.ids]).toEqual(want.map(String));
    expect(a.got.slice(0, between).map((e) => e.seq)).toEqual(want.slice(0, between));
    console.log(`AC4b: ${between} events between snapshot and connect replayed; ${a.got.length} then ${b.got.length} after the reconnect, ${want.length} in the stream`);
    // (the case's own bound a backstop only: every wait in it fails on STALL_MS without progress, so a slow machine is slower
    // and a stuck gatherer or client still fails, by name, long before this)
  }, 600_000);

  it("a cursor older than the oldest kept event gets the error event naming it", async () => {
    const c = sse("/events?since=1");
    await c.ended;
    expect([c.error(), c.got]).toEqual([{ error: "cursor is older than the oldest kept event", oldest: 3 }, []]);
  }, 15_000);

  it("binds 127.0.0.1 only", async () => {
    const outside = Object.values(networkInterfaces()).flat().find((i) => i && i.family === "IPv4" && !i.internal)?.address;
    if (!outside) { console.log("no non-loopback IPv4 address here: bind check skipped"); return; }
    const refused = await new Promise<string>((ok) => {
      const s = connect({ host: outside, port }, () => { s.destroy(); ok("connected"); });
      s.on("error", (e: NodeJS.ErrnoException) => ok(e.code ?? "error"));
      // unanswered is not accepted either; 5 s, since a listener on this very machine accepts in milliseconds, and at half
      // a second a busy machine's slow accept read as "not accepted" with the gatherer bound to every address
      setTimeout(() => { s.destroy(); ok("timeout"); }, 5000);
    });
    expect(refused).not.toBe("connected");
    console.log(`bind: ${outside}:${port} -> ${refused}`);
  }, 15_000);

  // AC5 measures the gatherer, so it runs alone (vitest.timing.config.ts, after the slow tier in `npm run check`): beside the
  // other slow files it measured their contention for the machine, up to 2.9 s, about 1 run in 5
  it.runIf(process.env.TNI_TIMING === "1")("each event is on the stream and in the entities document within 2 s of its line being written, over 50 lines (AC5)", async () => {
    if (next === 0) await write(40);          // run on its own: today's day file exists before it is watched
    await settled();
    const lines: { at: number; ids: string[]; before: number }[] = [];
    const seen = new Map<string, { seq: number; at: number }>(), docAt = new Map<number, number>();
    let polling = true, docSeq = 0;
    // only what was appended since the last look (re-parsing the whole stream every 20 ms loaded the machine it measures)
    const dayFile = join(events, readdirSync(events).filter((n) => n.endsWith(".jsonl")).sort().at(-1)!);
    let offset = statSync(dayFile).size;
    const fresh = (): GenericEvent[] => {
      const size = statSync(dayFile).size;
      if (size <= offset) return [];
      const fd = openSync(dayFile, "r"), buf = Buffer.alloc(size - offset);
      readSync(fd, buf, 0, buf.length, offset);
      closeSync(fd);
      const end = buf.lastIndexOf(10) + 1;
      offset += end;
      return buf.subarray(0, end).toString("utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    };
    // THE MACHINE'S SHARE (with six agents' checks at 99% CPU this failed at 16 s on unchanged code): how late a
    // 50 ms timer in this process runs while the lines are written. The gatherer's own timers run that late too, so the
    // bound is 2 s plus twice the worst lateness seen; on an idle machine, 2 s as AC5 says
    let lateMax = 0, lateAt = performance.now();
    const late = setInterval(() => { const now = performance.now(); lateMax = Math.max(lateMax, now - lateAt - 50); lateAt = now; }, 50);
    // THE MACHINE'S SPEED, IN THIS RUN (2.34 s against a 2.03 s line with other work holding the machine at ~69%, the
    // gatherer unchanged): a timer's lateness misses CPU contention, which slows the gatherer's own work. So a fixed piece of
    // work like its own (parse and re-serialize the fixture's log lines) is timed on a thread of its own, so it holds up
    // neither this test's polling nor its timer: ten runs just before the lines go in, then one every quarter second while
    // they do, and the bound scales by how much slower the second lot's median was than the first's
    const yardstick = new Worker(`
      const { parentPort, workerData } = require("node:worker_threads");
      const yard = () => { const t = performance.now(); for (let i = 0; i < 20; i++) for (const l of workerData) JSON.stringify(JSON.parse(l)); return performance.now() - t; };
      for (let i = 0; i < 8; i++) yard();   // (warmed: before it's compiled it ran 4-5x its later runs)
      parentPort.postMessage({ calm: Array.from({ length: 10 }, yard) });
      setInterval(() => parentPort.postMessage({ run: yard() }), 250);`, { eval: true, workerData: recs.slice(0, 200).map((r) => r.line) });
    const yards: number[] = [];
    const calm = await new Promise<number>((ok) => yardstick.on("message", (m) => {
      if (m.calm) ok([...m.calm].sort((a: number, b: number) => a - b)[5]); else yards.push(m.run);
    }));
    // AND IN THE GATHERER'S OWN STEPS, which load doesn't change: each append to the stream is one step's events, and a line
    // is due in the first step that starts after it's written, so it's seen in that append or, if the step was under way when
    // it was written, the one after
    let appends = 0;
    const appendOf = new Map<string, number>();
    const poll = (async () => {
      while (polling) {
        const now = performance.now();
        const got = fresh();
        if (got.length) appends++;
        for (const e of got) if (e.call && !seen.has(e.call)) { seen.set(e.call, { seq: e.seq, at: now }); appendOf.set(e.call, appends); }
        try { docSeq = JSON.parse(entitiesFile()).seq; } catch { /* mid-rename */ }
        for (const { seq } of seen.values()) if (seq <= docSeq && !docAt.has(seq)) docAt.set(seq, now);
        await sleep(20);
      }
    })();
    while (lines.length < 50 && next < recs.length) {
      const r = recs[next], o = JSON.parse(r.line);
      const ids = (Array.isArray(o.message?.content) ? o.message.content : []).map((b: any) => b?.id ?? b?.tool_use_id).filter(Boolean);
      await write(1);
      // a record that makes no call or result is written at once; between measured lines, 30 ms, so they span ticks
      if (ids.length && (o.type === "assistant" || o.type === "user")) { lines.push({ at: performance.now(), ids, before: appends }); await sleep(30); }
    }
    await until(() => lines.every((l) => l.ids.some((id) => seen.has(id) && docAt.has(seen.get(id)!.seq))), 60_000);
    polling = false;
    await poll;
    clearInterval(late);
    await yardstick.terminate();
    const lag = lines.map((l) => {
      const s = l.ids.map((id) => seen.get(id)).find(Boolean);
      return { stream: s ? s.at - l.at : Infinity, doc: s && docAt.has(s.seq) ? docAt.get(s.seq)! - l.at : Infinity };
    });
    const q = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))];
    const st = lag.map((x) => x.stream), dc = lag.map((x) => x.doc);
    // (the slowdown: the yardstick's median while the lines went in, against its median just before, never below 1 and never
    // above 2, so the backstop stretches to 4 s at most; against its fastest run it read 1.3-5x on a quiet machine)
    const slow = Math.min(2, Math.max(1, q(yards, 0.5) / calm));
    const steps = lines.map((l) => Math.min(...l.ids.filter((id) => appendOf.has(id)).map((id) => appendOf.get(id)! - l.before)));
    console.log(`AC5 over ${lines.length} lines: stream median ${q(st, 0.5).toFixed(0)} ms, p95 ${q(st, 0.95).toFixed(0)}, max ${Math.max(...st).toFixed(0)}; `
      + `document median ${q(dc, 0.5).toFixed(0)} ms, p95 ${q(dc, 0.95).toFixed(0)}, max ${Math.max(...dc).toFixed(0)}; a 50 ms timer here ran up to ${lateMax.toFixed(0)} ms late; `
      + `the yardstick ran ${(q(yards, 0.5) / calm).toFixed(2)}x its pace just before (${yards.length} runs, ${calm.toFixed(0)} ms before); steps to its event: max ${Math.max(...steps)}`);
    expect(lines.length).toBe(50);
    // in steps, whatever the load: the first step after its line or the one after
    expect(Math.max(...steps)).toBeLessThanOrEqual(2);
    // in time: AC5's 2 s, scaled by how much slower this machine ran its own work in this run
    expect(Math.max(...st, ...dc)).toBeLessThanOrEqual(2000 * slow + 2 * lateMax);
  }, 180_000);

  it("every event kept and the entities document validate against the schema with Python's jsonschema too", () => {
    const out = spawnSync(PYTHON, ["-c", [
      "import json,sys,glob,os", "from jsonschema import Draft202012Validator as V",
      "s=json.load(open(sys.argv[1],encoding='utf-8')); ev=V({**s,'$ref':'#/$defs/event'}); en=V({**s,'$ref':'#/$defs/entities'})",
      "bad=0; n=0",
      "for f in sorted(glob.glob(os.path.join(sys.argv[2],'*.jsonl'))):",
      "  for l in open(f,encoding='utf-8'):",
      "    n+=1; bad+=len(list(ev.iter_errors(json.loads(l))))",
      "bad+=len(list(en.iter_errors(json.load(open(sys.argv[3],encoding='utf-8')))))",
      "print(n, bad)"].join("\n"), join(REPO, "schema", "gatherer.schema.json"), events, join(state, "entities.json")], { encoding: "utf8" });
    expect(out.stderr).toBe("");
    const [n, bad] = out.stdout.trim().split(" ").map(Number);
    expect([n > 100, bad]).toEqual([true, 0]);
    // (no error; the gap log's two lines are a diagnostic, and a loaded machine can delay the first document past 3 s; so is
    // a notice the watch dropped, read at the next scan since the AC4b card; and the line saying what the first document
    // waited for, written at every start; and a slow scan's parts, a diagnostic a loaded machine can show too)
    expect(errs.join("").split("\n").filter((l) => l && !/agents\.json (not written for|written again after)|changed with no notice from the watch|the first document's wait is over|a scan took/.test(l))).toEqual([]);
  }, 60_000);
});
