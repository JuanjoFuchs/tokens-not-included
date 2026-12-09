// SPEC 005 STAGE 4, AC15: THE TRANSPORT. TNI's server against a real gatherer process on a throwaway home, log lines
// written as a session writes them: the snapshot, then every event once; the gatherer killed and restarted, TNI resumes by
// `Last-Event-ID` with no gap or repeat; a log line reaches /world within NFR4's 2 s at p95. And, against a stand-in
// gatherer (the only way to make a kept stream lose what a reader hasn't read), a cursor older than the oldest kept event
// makes the follower start over from the snapshot.
//
// Ports from the system: the gatherer binds 0 and says what it got (../gatherer-port.ts), kept so a restart comes back on
// it; TNI's is `--port 0`. A port nothing may listen on comes from this file's block (../ports.ts). TNI runs from a folder
// with no `agents.js` beside it, so it never starts a gatherer of its own.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, get } from "node:http";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { build } from "../../src/server/builder";
import { Follower } from "../../src/server/follow";
import { childEnv } from "../child-env";
import { boundPort } from "../gatherer-port";
import { nfr4Bound, p95 } from "../nfr4-bound";
import { portsFrom } from "../ports";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
mkdirSync(join(REPO, ".vitest", "tmp"), { recursive: true });
const root = mkdtempSync(join(REPO, ".vitest", "tmp", "contract-")), dist = join(root, "dist"), tniDir = join(root, "tni"), state = join(root, "state");
const logs = join(root, "cfg", "projects", "p"), log = join(logs, "11111111-2222-4333-8444-555555555555.jsonl"), repo = join(root, "shop");
const procs: ChildProcess[] = [];
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const getJson = (url: string): Promise<any> => new Promise((ok, no) => get(url, (r) => { let b = ""; r.setEncoding("utf8").on("data", (c) => { b += c; }).on("end", () => { try { ok(JSON.parse(b)); } catch (e) { no(e); } }); }).on("error", no));
// (its wait is for a hang, a minute: 20 s was a busy machine's catch-up more than once, with nothing wrong)
async function until<T>(what: string, f: () => Promise<T | null | undefined | false>, ms = 60_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    try { const v = await f(); if (v) return v; } catch { /* not up yet */ }
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(50);
  }
}

let gport = 0, tniUrl = "", calls = 0;
const env = () => ({ TNI_CLAUDE_DIRS: join(root, "cfg"), TNI_AGENTS_PORT: String(gport), TNI_AGENT_STATE: join(state, "agents.json"), TNI_GATHERER: `http://127.0.0.1:${gport}`,
  TNI_SOURCE: "contract", ...childEnv(root) });
function start(file: string, ...args: string[]) {
  const proc = spawn(process.execPath, [file, ...args], { env: env(), stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  procs.push(proc);
  return { proc, out: new Promise<string>((ok) => proc.stdout!.once("data", (b) => ok(String(b)))), exit: new Promise<unknown>((ok) => proc.once("exit", ok)) };
}
let gatherer: ReturnType<typeof start>;

const at = () => new Date().toISOString();
const line = (o: object) => appendFileSync(log, JSON.stringify(o) + "\n");
/** One Read of a file in the throwaway repository, its call and its result: the time its call was written. */
function read(file: string): number {
  const id = `toolu_${String(++calls).padStart(24, "0")}`, t = Date.now() / 1000;
  line({ type: "assistant", timestamp: at(), sessionId: "11111111-2222-4333-8444-555555555555", message: { model: "claude-opus-5-5", role: "assistant",
    content: [{ type: "tool_use", id, name: "Read", input: { file_path: join(repo, file) } }], usage: { input_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 1 } } });
  line({ type: "user", timestamp: at(), message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } });
  return t;
}
/** Every event the gatherer kept, by its day files. */
const kept = () => readdirSync(join(state, "events")).flatMap((n) => readFileSync(join(state, "events", n), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).seq as number));

beforeAll(async () => {
  const built = spawnSync(process.execPath, [join("scripts", "build.mjs"), "--outdir", dist], { encoding: "utf8", cwd: REPO });
  if (built.status !== 0) throw new Error(built.stderr);
  mkdirSync(tniDir); copyFileSync(join(dist, "main.js"), join(tniDir, "main.js"));
  mkdirSync(logs, { recursive: true }); mkdirSync(join(repo, ".git"), { recursive: true }); mkdirSync(state);
  line({ type: "agent-name", agentName: "worker-a", sessionId: "11111111-2222-4333-8444-555555555555" });
  line({ type: "user", timestamp: at(), message: { role: "user", content: "go" } });
  read("first.ts");
  gatherer = start(join(dist, "agents.js"));
  gport = boundPort(await gatherer.out);
  const tni = start(join(tniDir, "main.js"), "--port", "0");
  tniUrl = /http:\/\/127\.0\.0\.1:\d+/.exec(await tni.out)![0];
}, 60_000);

afterAll(async () => {
  for (const p of procs) if (p.exitCode === null && p.signalCode === null) { p.kill(); await Promise.race([new Promise((ok) => p.once("exit", ok)), sleep(5000)]); }
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}, 60_000);

// A TEST-STARTED GATHERER THAT CAN'T HAVE ITS PORT STOPS THE TEST (../gatherer-port.ts): on a port another process holds it
// says "already running" and exits 0, as a second gatherer on one machine should, and a test that read past that line would
// follow the stranger holding the port
describe("a gatherer started on a port someone else holds", () => {
  it("is no port of the test's own: boundPort throws on its line, never hands the held port on", async () => {
    const held = createServer();
    await new Promise<void>((ok) => held.listen(0, "127.0.0.1", ok));
    const port = (held.address() as { port: number }).port;
    try {
      const p = spawn(process.execPath, [join(dist, "agents.js")], { env: { ...env(), TNI_AGENTS_PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
      procs.push(p);
      const first = await new Promise<string>((ok) => p.stdout!.once("data", (b) => ok(String(b))));
      expect(first).toContain("already running");
      expect(() => boundPort(first)).toThrow(/no port of its own/);
    } finally { held.close(); }
  }, 120_000);
});

describe("AC15: TNI's server follows a real gatherer's contract", () => {
  it("reads the snapshot, then gets every event once, as lines are written", async () => {
    for (let i = 0; i < 20; i++) { read(`a${i}.ts`); await sleep(60); }
    const g = await until("the gatherer's snapshot", async () => { const e = await getJson(`http://127.0.0.1:${gport}/entities`); return e.status === "rebuilding" ? null : e; });
    expect(g.agents.some((a: any) => a.name === "worker-a")).toBe(true);
    const f = await until("TNI to catch up", async () => { const s = await getJson(`${tniUrl}/follow`); const k = kept(); return s.ready && s.seq === Math.max(...k) && s; });
    // (the snapshot: 200, or the rebuild's 503 when TNI asked first; the stream is followed from the start either way)
    expect(f).toMatchObject({ applied: kept().length, repeats: 0, gaps: 0, resets: 0, connects: 1 });
    expect([200, 503]).toContain(f.snapshot);
  }, 240_000);

  it("the gatherer killed and restarted: TNI resumes by Last-Event-ID, no gap, no repeat", async () => {
    const before = await getJson(`${tniUrl}/follow`);
    gatherer.proc.kill(); await gatherer.exit;
    for (let i = 0; i < 10; i++) read(`down${i}.ts`);       // written while it is down: the restarted gatherer reads them
    gatherer = start(join(dist, "agents.js"));
    // (back on its own port, or the test stops: another process holding it would be followed in its place)
    expect(boundPort(await gatherer.out)).toBe(gport);
    for (let i = 0; i < 10; i++) { read(`b${i}.ts`); await sleep(60); }
    const f = await until("TNI to catch up after the restart", async () => { const s = await getJson(`${tniUrl}/follow`); const k = kept(); return s.connects > before.connects && s.seq === Math.max(...k) && s; }, 30_000);
    expect(f).toMatchObject({ applied: kept().length, repeats: 0, gaps: 0, resets: 0 });
    // and what it built since equals what a cold start builds from the same stream (`since` aside: a cold start has no
    // earlier document to hold it by). Both follow the live stream, which goes on (an idle expiry 20 s after the last work),
    // so they are compared once they stand at one `seq`, the served document built from it: its server makes one every tick,
    // so the one served can be a tick behind its follower (`/follow` names the `seq` and time of the one built)
    const cold = new Follower(`http://127.0.0.1:${gport}`);
    cold.start();
    const warm = await until("a cold follower and TNI's document at one seq", async () => {
      const s = await getJson(`${tniUrl}/follow`), seq = cold.status().seq;
      if (!cold.status().ready || s.seq !== seq || s.builtSeq !== seq) return null;
      const doc = await getJson(`${tniUrl}/agents?source=contract`), again = await getJson(`${tniUrl}/follow`);
      return again.builtSeq === seq && again.built === doc.t && cold.status().seq === seq && doc;
    }, 120_000);
    cold.stop();
    // the same facts both ways: the repository by its folder, no Command Bridge (terminals and context are the stream's)
    const root = repo.replaceAll("\\", "/");
    const facts = { now: warm.t, bridge: null, files: (p: string) => (p.startsWith(`${root}/`) ? { repo: "shop", note: null, rel: p.slice(root.length + 1) } : { repo: null, note: null }) };
    const noSince = (d: { agents: object[] }) => d.agents.map((a) => ({ ...a, since: undefined }));
    expect(noSince(build(cold.mem, facts))).toEqual(noSince(warm));
  }, 240_000);

  // THE SERVER'S PART OF NFR4, IN ITS OWN BUILDS, NOT IN SECONDS: from a line's write to its station on /world there are two
  // programs, and on this test's clock their sum was the machine's pace (2 s at p95 failed on a busy machine with neither
  // slow). The gatherer's part, a line to its event, is held in the gatherer's own steps (gatherer.test.ts, AC5). The
  // server's is held here, in asks: once its follower has the line's event (/follow's `seq` at or past the event's; /follow
  // builds nothing), the contract's DOCUMENT carries the line's call by the second ask of /agents, the two a build's own
  // pause apart. The first may come inside the pause after a build just made (the server builds at most every 200 ms); the
  // second cannot. A slow machine only puts the asks further apart.
  // THE DOCUMENT, NOT THE STATION ON /world, IS WHAT THE SERVER OWES AT ONCE: the world plays one call at a time for each
  // agent, by design (src/server/queue.ts; the owner: "The animations should queue up"), so a line's station can wait a
  // document behind the call still playing at the one before. Held in asks of /world, that wait read as a slow server:
  // the document was built with the event at the first ask, and the station came with the next document, four asks on.
  // The station on /world is held where it belongs, in the timed half below.
  // AND NFR4'S 2 s ITSELF, SCALED BY THIS RUN'S OWN PACE, as the gatherer's AC5 is (gatherer.test.ts): a fixed piece of
  // work like the two programs' own (log lines parsed and serialized again), timed on a thread of its own just before the
  // lines go in and every quarter second while they do, says how much slower the machine ran meanwhile (never under 1,
  // never over 2), and a 50 ms timer here says how late timers ran. So a real regression is still red, and load alone is
  // not. How far the pace may move the bound is its own rule (tests/nfr4-bound.ts): the timer's p95 lateness, capped.
  // The seconds are kept beside the run, as the spec's Findings read them.
  it("a log line reaches /world within 2 s at p95 (NFR4), over 50 lines", async () => {
    const lag: number[] = [], asks: number[] = [];
    let worst: { n: number; seen: string[] } = { n: 0, seen: [] };
    const seqOf = (name: string): number | undefined => readdirSync(join(state, "events")).flatMap((n) => readFileSync(join(state, "events", n), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { seq: number; kind: string; path?: string | null }))
      .find((e) => e.kind === "call" && (e.path ?? "").replaceAll("\\", "/").endsWith(`/${name}`))?.seq;
    const lates: number[] = [];
    let lateAt = performance.now();
    const late = setInterval(() => { const now = performance.now(); lates.push(now - lateAt - 50); lateAt = now; }, 50);
    const work = readFileSync(log, "utf8").split("\n").filter(Boolean).slice(0, 200);
    const yardstick = new Worker(`
      const { parentPort, workerData } = require("node:worker_threads");
      const yard = () => { const t = performance.now(); for (let i = 0; i < 20; i++) for (const l of workerData) JSON.stringify(JSON.parse(l)); return performance.now() - t; };
      for (let i = 0; i < 8; i++) yard();   // (warmed: before it's compiled it runs several times its later pace)
      parentPort.postMessage({ calm: Array.from({ length: 10 }, yard) });
      setInterval(() => parentPort.postMessage({ run: yard() }), 250);`, { eval: true, workerData: work });
    const yards: number[] = [];
    const calm = await new Promise<number>((ok) => yardstick.on("message", (m) => {
      if (m.calm) ok([...m.calm].sort((a: number, b: number) => a - b)[5]); else yards.push(m.run);
    }));
    for (let i = 0; i < 50; i++) {
      const name = `n${i}.ts`, t0 = Date.now();
      read(name);
      await until(`the server's follower to have ${name}'s event`, async () => { const seq = seqOf(name); return seq !== undefined && (await getJson(`${tniUrl}/follow`)).seq >= seq; }, 60_000);
      // (each ask kept with what the server said of itself at that moment, so a line that took more asks than it should
      // says what it was waiting for: the follower's cursor, the document built, the world's time, where the agents stand)
      const seen: string[] = [];
      let n = 1;
      for (; ; n++) {
        const d = await getJson(`${tniUrl}/agents?source=contract`), f = await getJson(`${tniUrl}/follow`);
        const calls: string[] = (d.agents ?? []).flatMap((a: any) => [a.doing, ...(a.recent ?? [])]).filter(Boolean)
          .map((c: any) => String(c.rel ?? c.target ?? "").replaceAll("\\", "/"));
        const has = calls.some((p) => p === name || p.endsWith(`/${name}`));
        seen.push(`ask ${n} at ${Date.now() - t0} ms: the document ${has ? "carries" : "does not carry"} the call; document t ${d.t}; follower seq ${f.seq}, built with seq ${f.builtSeq} at ${f.built}, builds ${f.buildMs.n}; `
          + `the event's seq ${seqOf(name)}; the document's calls ${JSON.stringify(calls.slice(0, 6))}`);
        if (has || n >= 10) break;
        await sleep(250);
      }
      asks.push(n);
      if (n > worst.n) worst = { n, seen };
      // (and the station on /world, for the timed half: that it comes, a minute only for a hang)
      await until(`${name} on /world`, async () => (await getJson(`${tniUrl}/world?source=contract`)).floors.some((fl: any) => fl.stations.some((s: any) => s.key === `shop|o|${name}`)), 60_000);
      lag.push((Date.now() - t0) / 1000);
    }
    clearInterval(late);
    await yardstick.terminate();
    lag.sort((a, b) => a - b);
    const mid = [...yards].sort((a, b) => a - b)[Math.floor(yards.length / 2)] ?? calm;
    const said = `NFR4: median ${lag[25].toFixed(2)} s, p95 ${lag[47].toFixed(2)} s, max ${lag[49].toFixed(2)} s; asks of /agents until the document carried the call, once the follower had the event: max ${Math.max(...asks)}; `
      + `the yardstick ran ${(mid / calm).toFixed(2)}x its pace just before (${yards.length} runs), a 50 ms timer ${p95(lates).toFixed(0)} ms late at p95 and up to ${Math.max(0, ...lates).toFixed(0)} ms; the bound ${nfr4Bound(mid / calm, lates).toFixed(2)} s`;
    // (kept beside the run: the measurement for the spec's Findings)
    writeFileSync(join(REPO, ".vitest", "tmp", "nfr4.txt"), `${said}\n`);
    console.log(said);
    // in asks, whatever the load
    expect(Math.max(...asks), `the line that took the most asks:\n${worst.seen.join("\n")}`).toBeLessThanOrEqual(2);
    // in time: NFR4's 2 s at p95, scaled by how much slower this machine ran its own work in this run, and by its timer's
    // own p95 lateness, capped (tests/nfr4-bound.ts: one stall never loosens it)
    expect(lag[47]).toBeLessThanOrEqual(nfr4Bound(mid / calm, lates));
  }, 600_000);

  // (main.ts's wiring of the call runs, runs.ts: the stream feeds them and /world carries them; a unit test can't hold it,
  // main.ts runs a server when imported. Each Read above ended with its result, so each lit station has run at least once)
  it("/world carries each drawn station's call runs over the window, fed by the stream", async () => {
    const w = await until("runs on /world", async () => { const x = await getJson(`${tniUrl}/world?source=contract`); return Object.keys(x.runs?.stations ?? {}).some((k) => k.startsWith("shop|o|n")) && x; });
    expect(w.runs.window_s).toBe(7 * 24 * 3600);
    const lit = w.floors.find((f: any) => f.key === "shop").stations.map((s: any) => s.key).filter((k: string) => k.startsWith("shop|o|n"));
    for (const k of lit) expect(w.runs.stations[k]?.n, k).toBeGreaterThanOrEqual(1);
  }, 120_000);
});

describe("the kept stream is history up to the snapshot's seq", () => {
  it("a stale end in it (one its gatherer has since undone) doesn't end a session the snapshot has running", async () => {
    const base = { harness: "claude-code", schema: 1, agent: "s1", name: "worker-a", parent: null };
    const events = [{ ...base, seq: 1, t: 1584781200, kind: "agent_start", type: null, desc: null },
      { ...base, seq: 2, t: 1584781300, kind: "call", tool: "Read", op: "read", path: "D:\\x\\a.ts", cmd: null, sub: null, runs: [], chars: 1, call: "c1", bg: false },
      { ...base, seq: 3, t: 1584780200, kind: "agent_end" }];
    const stub = createServer((req, res) => {
      if (req.url!.startsWith("/entities")) { res.writeHead(200).end(JSON.stringify({ schema: 1, t: 1584781400, seq: 3, oldest: 1, window_s: 1,
        agents: [{ id: "s1", name: "worker-a", parent: null, started: 1584781200, ended: null, state: "working", since: 1584781300 }] })); return; }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      for (const e of events) res.write(`id: ${e.seq}\ndata: ${JSON.stringify(e)}\n\n`);
    });
    await new Promise<void>((ok) => stub.listen(0, "127.0.0.1", ok));
    const f = new Follower(`http://127.0.0.1:${(stub.address() as { port: number }).port}`);
    f.start();
    await until("the follower", async () => f.status().seq === 3);
    f.stop(); stub.close();
    expect(f.mem.minds.get("s1")).toMatchObject({ ended: null, state: "working" });
  }, 120_000);
});

// A CONTRACT DOCUMENT HOLDS NOTHING FROM AFTER ITS OWN TIME (AC11 chunk 2): with the file the source,
// the contract is built at each file document's time, and the follower had folded the stream up to the moment it was
// read: a file document read 4.8 s late gave a contract document dated 444.873 with an agent's Read of 447.762, working
// where it was still delegating. Held at a time, the follower folds no event dated after it until the hold moves on
describe("a follower held at a time folds nothing dated after it", () => {
  it("an event after the hold waits, in order, and is folded once the hold reaches it", async () => {
    const T = 1584781200, base = { harness: "claude-code", schema: 1, agent: "s1", name: "worker-a", parent: null };
    const call = (seq: number, t: number, c: string) => ({ ...base, seq, t, kind: "call", tool: "Read", op: "read", path: "D:\\x\\a.ts", cmd: null, sub: null, runs: [], chars: 1, call: c, bg: false });
    const events = [call(1, T - 10, "c1"), call(2, T + 3, "c2"), call(3, T + 1, "c3")];
    const stub = createServer((req, res) => {
      if (req.url!.startsWith("/entities")) { res.writeHead(200).end(JSON.stringify({ schema: 1, t: T + 5, seq: 3, oldest: 1, totals: false, terminals: null,
        agents: [{ id: "s1", name: "worker-a", parent: null, started: T - 10, ended: null, state: "working", since: T - 10 }] })); return; }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      for (const e of events) res.write(`id: ${e.seq}\ndata: ${JSON.stringify(e)}\n\n`);
    });
    await new Promise<void>((ok) => stub.listen(0, "127.0.0.1", ok));
    const f = new Follower(`http://127.0.0.1:${(stub.address() as { port: number }).port}`);
    f.holdUntil(T);
    f.start();
    await until("the follower", async () => f.status().ready);
    // c2 is after the hold, and c3, though dated before it, comes after c2 in the stream: both wait
    expect(f.status().seq).toBe(1);
    f.holdUntil(T + 2);
    expect(f.status().seq).toBe(1);
    f.holdUntil(T + 3);
    expect(f.status().seq).toBe(3);
    f.stop(); stub.close();
  }, 120_000);
  // ...AND A HOLD THAT STOPS MOVING LETS GO: with the file side gone quiet nothing moves the hold, and every
  // event would wait in memory; after holdMaxS without a move it is released and what waited is folded
  it("a hold that doesn't move for holdMaxS is released, and what waited is folded", async () => {
    const T = 1584781200, base = { harness: "claude-code", schema: 1, agent: "s1", name: "worker-a", parent: null };
    const call = (seq: number, t: number, c: string) => ({ ...base, seq, t, kind: "call", tool: "Read", op: "read", path: "D:\\x\\a.ts", cmd: null, sub: null, runs: [], chars: 1, call: c, bg: false });
    const stub = createServer((req, res) => {
      if (req.url!.startsWith("/entities")) { res.writeHead(200).end(JSON.stringify({ schema: 1, t: T + 5, seq: 2, oldest: 1, totals: false, terminals: null,
        agents: [{ id: "s1", name: "worker-a", parent: null, started: T - 10, ended: null, state: "working", since: T - 10 }] })); return; }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      for (const e of [call(1, T - 10, "c1"), call(2, T + 3, "c2")]) res.write(`id: ${e.seq}\ndata: ${JSON.stringify(e)}\n\n`);
    });
    await new Promise<void>((ok) => stub.listen(0, "127.0.0.1", ok));
    const f = new Follower(`http://127.0.0.1:${(stub.address() as { port: number }).port}`, undefined, 600, 1);
    f.holdUntil(T);
    f.start();
    await until("the follower", async () => f.status().ready);
    expect(f.status().seq).toBe(1);
    await until("the hold let go", async () => f.status().seq === 2);
    f.stop(); stub.close();
  }, 120_000);
});

// ...AND THE REAL GATHERER SENDS THEM, each step: agents-main.ts's stream loop tells the main thread, whose /events writes them
describe("the gatherer's /events says when its stream last read", () => {
  it("a `: read <t>` comes within a few steps, its time a step's start, not far in the past", async () => {
    const t0 = Date.now() / 1000;
    // (a gatherer still starting answers /events with a 503 until its stream exists: asked again, as the follower does)
    const once = () => new Promise<number | null>((ok) => {
      const req = get(`http://127.0.0.1:${gport}/events`, { headers: { Accept: "text/event-stream" } }, (r) => {
        if (r.statusCode !== 200) { r.resume(); ok(null); return; }
        let buf = "";
        r.setEncoding("utf8").on("data", (c: string) => {
          buf += c;
          const m = /^: read (\d+(?:\.\d+)?)$/m.exec(buf);
          if (m) { req.destroy(); ok(Number(m[1])); }
        });
      });
      req.on("error", () => ok(null));
      setTimeout(() => { req.destroy(); ok(null); }, 5_000);
    });
    const read = await until("a `: read`", once);
    expect(read).toBeGreaterThan(t0 - 5);
  }, 120_000);
});

// WHEN THE STREAM LAST READ (AC11 chunk 1): the gatherer's `: read <t>` comments; the follower keeps
// the newest, and folds nothing from them (they aren't events)
describe("a follower hears when the stream last read the logs", () => {
  it("keeps the newest `: read`, and the seq moves only with events", async () => {
    const T = 1584781200, base = { harness: "claude-code", schema: 1, agent: "s1", name: "worker-a", parent: null };
    const ev = { ...base, seq: 1, t: T - 10, kind: "call", tool: "Read", op: "read", path: "D:\\x\\a.ts", cmd: null, sub: null, runs: [], chars: 1, call: "c1", bg: false };
    const stub = createServer((req, res) => {
      if (req.url!.startsWith("/entities")) { res.writeHead(200).end(JSON.stringify({ schema: 1, t: T, seq: 1, oldest: 1, totals: false, terminals: null,
        agents: [{ id: "s1", name: "worker-a", parent: null, started: T - 10, ended: null, state: "working", since: T - 10 }] })); return; }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(`id: 1\ndata: ${JSON.stringify(ev)}\n\n: read ${T - 2.5}\n\n: read ${T + 0.25}\n\n`);
    });
    await new Promise<void>((ok) => stub.listen(0, "127.0.0.1", ok));
    const f = new Follower(`http://127.0.0.1:${(stub.address() as { port: number }).port}`);
    expect(f.status().readAt).toBeNull();
    f.start();
    await until("the read", async () => f.status().readAt === T + 0.25);
    f.stop(); stub.close();
    expect(f.status().seq).toBe(1);
  }, 120_000);
});

describe("a start warms up", () => {
  it("while catching up, it sees each second of the stream's last 10 minutes as it stood then, so a since holds as if it had been running", async () => {
    const now = Math.floor(Date.now() / 1000), base = { harness: "claude-code", schema: 1, agent: "s1", name: "worker-a", parent: null };
    const events = [{ ...base, seq: 1, t: now - 120, kind: "state", state: "working" }, { ...base, seq: 2, t: now - 60, kind: "state", state: "idle" },
      { ...base, seq: 3, t: now - 5, kind: "state", state: "working" }];
    const stub = createServer((req, res) => {
      if (req.url!.startsWith("/entities")) { res.writeHead(200).end(JSON.stringify({ schema: 1, t: now, seq: 3, oldest: 1, totals: false, terminals: null,
        agents: [{ id: "s1", name: "worker-a", parent: null, started: now - 120, ended: null, state: "working", since: now - 5 }] })); return; }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      for (const e of events) res.write(`id: ${e.seq}\ndata: ${JSON.stringify(e)}\n\n`);
    });
    await new Promise<void>((ok) => stub.listen(0, "127.0.0.1", ok));
    const seen = new Map<number, string>();
    const f = new Follower(`http://127.0.0.1:${(stub.address() as { port: number }).port}`, (t) => seen.set(t, f.mem.minds.get("s1")!.state));
    f.start();
    await until("the follower", async () => f.status().ready);
    f.stop(); stub.close();
    expect([seen.get(now - 100), seen.get(now - 30)]).toEqual(["working", "idle"]);
    expect(Math.min(...seen.keys())).toBe(now - 120);       // from the first event's second, not 10 minutes of nothing
    // ON TO THE MOMENT IT IS READY, not only to the last event's second (a flip between the last event replayed
    // and the first live document was dated 1.7 s late, at that document)
    expect(Math.max(...seen.keys())).toBeGreaterThanOrEqual(now - 1);
  }, 120_000);
  // ...AND STILL WITH MAIN.TS'S START HOLD (a live TNI start on a running gatherer really builds warm
  // documents): held at its start, everything already in the stream is before the hold, so the warm-up runs over it all
  it("held at its start, as main.ts holds it with the file the setting, it still warms up over the history", async () => {
    const now = Math.floor(Date.now() / 1000), base = { harness: "claude-code", schema: 1, agent: "s1", name: "worker-a", parent: null };
    const events = [{ ...base, seq: 1, t: now - 120, kind: "state", state: "working" }, { ...base, seq: 2, t: now - 60, kind: "state", state: "idle" },
      { ...base, seq: 3, t: now - 5, kind: "state", state: "working" }];
    const stub = createServer((req, res) => {
      if (req.url!.startsWith("/entities")) { res.writeHead(200).end(JSON.stringify({ schema: 1, t: now, seq: 3, oldest: 1, totals: false, terminals: null,
        agents: [{ id: "s1", name: "worker-a", parent: null, started: now - 120, ended: null, state: "working", since: now - 5 }] })); return; }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      for (const e of events) res.write(`id: ${e.seq}\ndata: ${JSON.stringify(e)}\n\n`);
    });
    await new Promise<void>((ok) => stub.listen(0, "127.0.0.1", ok));
    const seen = new Map<number, string>();
    const f = new Follower(`http://127.0.0.1:${(stub.address() as { port: number }).port}`, (t) => seen.set(t, f.mem.minds.get("s1")!.state));
    f.holdUntil(Date.now() / 1000);
    f.start();
    await until("the follower", async () => f.status().ready);
    f.stop(); stub.close();
    expect(f.status().seq).toBe(3);
    expect([seen.get(now - 100), seen.get(now - 30)]).toEqual(["working", "idle"]);
  }, 120_000);
});

// THE 14 s (spec 005 stage 4 Findings, "not traced"; the gatherer workstream's hand-back): the builder dates a
// flip by the document that first sees it (`since` is that document's `now`), and the gatherer writes a document every
// second whoever asks. TNI's server built its contract document only when asked: between two of a live check's samples,
// 18 s apart, no document saw the flip, so the next sample dated it. Nobody asks this server between the two reads
describe("the contract's documents are made every second, asked for or not", () => {
  it("an agent that starts working between two reads is working since it started, not since the second read", async () => {
    const now = Date.now() / 1000, base = { harness: "claude-code", schema: 1, agent: "s1", name: "worker-a", parent: null };
    const old = [{ ...base, seq: 1, t: now - 60, kind: "call", tool: "Read", op: "read", path: "D:\\x\\a.ts", cmd: null, sub: null, runs: [], chars: 1, call: "c1", bg: false },
      { ...base, seq: 2, t: now - 59, kind: "result", call: "c1", chars: 2 }];
    let live: import("node:http").ServerResponse | null = null;
    const stub = createServer((req, res) => {
      if (req.url!.startsWith("/entities")) { res.writeHead(200).end(JSON.stringify({ schema: 1, t: now, seq: 2, oldest: 1, totals: false, terminals: null,
        agents: [{ id: "s1", name: "worker-a", parent: null, started: now - 60, ended: null, state: "idle", since: now - 39 }] })); return; }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      for (const e of old) res.write(`id: ${e.seq}\ndata: ${JSON.stringify(e)}\n\n`);
      live = res;
    });
    await new Promise<void>((ok) => stub.listen(0, "127.0.0.1", ok));
    const env = { TNI_CLAUDE_DIRS: join(root, "none"), TNI_AGENT_STATE: join(root, "none", "agents.json"), TNI_GATHERER: `http://127.0.0.1:${(stub.address() as { port: number }).port}`,
      TNI_SOURCE: "contract", ...childEnv(root) };
    const proc = spawn(process.execPath, [join(tniDir, "main.js"), "--port", "0"], { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    procs.push(proc);
    const url = /http:\/\/127\.0\.0\.1:\d+/.exec(await new Promise<string>((ok) => proc.stdout!.once("data", (b) => ok(String(b)))))![0];
    // (a document, not the 503 "catching up": none is built until Command Bridge's search has answered, here that
    // there is none)
    const first = await until("the contract's document", async () => {
      const s = await getJson(`${url}/follow`);
      if (!s.ready || !live) return null;
      const d = await getJson(`${url}/agents?source=contract`);
      return d && Array.isArray(d.agents) ? d : null;
    });
    expect(first.agents.find((a: any) => a.lane === "worker-a")).toMatchObject({ activity: "idle" });
    // it starts working, and nobody asks for a document: only /follow is read, which builds nothing and steps no world
    // IN THE SERVER'S OWN BUILDS, NOT IN SECONDS (a sleep of 5 s and "since within 1.5 s of the event" was this test's
    // clock against the server's tick, late on a busy machine): unasked, the server builds a document that has the event
    // (`builtSeq` 4), at the time /follow names (`built`), and then two more; only then is one asked for, and the agent's
    // since in it is no later than that first unasked document. Built only when asked, there is no build to wait for
    // (the wait runs out), and since would be the asked document's own time, builds later
    const t = Date.now() / 1000, call = { ...base, seq: 3, t, kind: "call", tool: "Read", op: "read", path: "D:\\x\\b.ts", cmd: null, sub: null, runs: [], chars: 1, call: "c2", bg: false };
    const before = (await getJson(`${url}/follow`)).buildMs.n as number;
    live!.write(`id: 3\ndata: ${JSON.stringify(call)}\n\nid: 4\ndata: ${JSON.stringify({ ...base, seq: 4, t, kind: "state", state: "working" })}\n\n`);
    const unasked = await until("a document built with the event, nobody asking", async () => { const f = await getJson(`${url}/follow`); return f.builtSeq >= 4 && f.buildMs.n > before && { t: f.built as number, n: f.buildMs.n as number }; }, 60_000);
    await until("two more documents built, nobody asking", async () => (await getJson(`${url}/follow`)).buildMs.n >= unasked.n + 2, 60_000);
    const doc = await getJson(`${url}/agents?source=contract`);
    proc.kill(); stub.close();
    const a = doc.agents.find((x: any) => x.lane === "worker-a");
    expect(a.activity).toBe("working");
    expect(doc.t).toBeGreaterThan(unasked.t);
    expect(a.since, `since ${a.since}; the event ${t}; the first document built with it ${unasked.t}; the one asked for ${doc.t}`).toBeLessThanOrEqual(unasked.t);
    expect(a.since).toBeGreaterThanOrEqual(Math.floor(t));
  }, 180_000);
});

// THE CONTRACT THE SETTING, THE FILE ITS FALLBACK: with no gatherer to follow, or one lost past the file's own 10 s, TNI
// answers from agents.json and says so; asked for the contract by name, it says it can't
describe("the contract the setting, agents.json the fallback", () => {
  const fresh = (dir: string) => {
    const doc = JSON.parse(readFileSync(join(REPO, "web", "fixtures", "agents", "leads-one-talking.json"), "utf8"))[0];
    writeFileSync(join(dir, "agents.json"), JSON.stringify({ ...doc, t: Date.now() / 1000 }));
  };
  const head = (url: string): Promise<{ status: number; source: string | undefined }> =>
    new Promise((ok, no) => get(url, (r) => { r.resume(); ok({ status: r.statusCode ?? 0, source: r.headers["x-tni-source"] as string | undefined }); }).on("error", no));
  async function tni(gatherer: string, dir: string, source?: string) {
    const env: Record<string, string> = { TNI_CLAUDE_DIRS: join(root, "none"), TNI_AGENT_STATE: join(dir, "agents.json"), TNI_GATHERER: gatherer,
      ...childEnv(root) };
    if (source) env.TNI_SOURCE = source;
    const proc = spawn(process.execPath, [join(tniDir, "main.js"), "--port", "0"], { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    procs.push(proc);
    return { proc, url: /http:\/\/127\.0\.0\.1:\d+/.exec(await new Promise<string>((ok) => proc.stdout!.once("data", (b) => ok(String(b)))))![0] };
  }
  it("no gatherer to follow: /agents and /world from agents.json, named; ?source=contract a 503", async () => {
    const dir = mkdtempSync(join(root, "fb-")), [closed] = await portsFrom("contract", 1);
    fresh(dir);
    const { proc, url } = await tni(`http://127.0.0.1:${closed}`, dir, "contract");
    await sleep(1500); fresh(dir);
    const [agents, world, asked] = await Promise.all([head(`${url}/agents`), head(`${url}/world`), head(`${url}/agents?source=contract`)]);
    proc.kill();
    expect([agents, world, asked]).toEqual([{ status: 200, source: "file" }, { status: 200, source: "file" }, { status: 503, source: "contract" }]);
  }, 120_000);
  // LATENCY CAN'T MAKE THE PAIR DIFFER (AC11 chunk 1): the file's document at T has read a call the
  // stream sends only 1.5 s later; the contract paired with it (/both) must hold that call, built once the stream's
  // `: read` reaches T, never before. With the file the setting, as the comparison runs
  it("the pair at a file document's time holds a call the stream sent late, once the stream's read covers that time", async () => {
    const dir = mkdtempSync(join(root, "rd-")), T = Math.floor(Date.now() / 1000) + 0.5, base = { harness: "claude-code", schema: 1, agent: "s1", name: "worker-a", parent: null };
    const call = { ...base, seq: 1, t: T - 0.5, kind: "call", tool: "Read", op: "read", path: "D:\\x\\a.ts", cmd: null, sub: null, runs: [], chars: 1, call: "c1", bg: false };
    const doc = JSON.parse(readFileSync(join(REPO, "web", "fixtures", "agents", "leads-one-talking.json"), "utf8"))[0];
    writeFileSync(join(dir, "agents.json"), JSON.stringify({ ...doc, t: T }));
    const stub = createServer((req, res) => {
      if (req.url!.startsWith("/entities")) { res.writeHead(200).end(JSON.stringify({ schema: 1, t: T - 1, seq: 0, oldest: null, totals: false, terminals: null,
        agents: [{ id: "s1", name: "worker-a", parent: null, started: T - 60, ended: null, state: "working", since: T - 60 }] })); return; }
      res.writeHead(200, { "Content-Type": "text/event-stream" }).write(`: read ${T - 5}\n\n`);
      // the stream's read of the call's log comes 1.5 s later, then the read that covers T
      setTimeout(() => res.write(`id: 1\ndata: ${JSON.stringify(call)}\n\n: read ${T + 0.2}\n\n`), 1500);
    });
    await new Promise<void>((ok) => stub.listen(0, "127.0.0.1", ok));
    const { proc, url } = await tni(`http://127.0.0.1:${(stub.address() as { port: number }).port}`, dir);
    const pair = await until("the pair at T", async () => { const b = await getJson(`${url}/both`).catch(() => null); return b && b.t === T ? b : null; });
    proc.kill(); stub.closeAllConnections(); stub.close();
    const a = pair.contract.agents.find((x: { lane: string }) => x.lane === "worker-a");
    expect(a?.doing?.t, "the late call is in the contract paired at T").toBe(T - 0.5);
  }, 120_000);
  // ...AND A STREAM WHOSE READ STALLED DOESN'T FREEZE THE PAIR: its last read 20 s behind the file document, the
  // contract is built anyway, and the pair says it wasn't covered
  it("a stream whose read stalled far behind: the pair is still made, marked uncovered", async () => {
    const dir = mkdtempSync(join(root, "rd-")), T = Math.floor(Date.now() / 1000) + 0.5;
    const doc = JSON.parse(readFileSync(join(REPO, "web", "fixtures", "agents", "leads-one-talking.json"), "utf8"))[0];
    writeFileSync(join(dir, "agents.json"), JSON.stringify({ ...doc, t: T }));
    const stub = createServer((req, res) => {
      if (req.url!.startsWith("/entities")) { res.writeHead(200).end(JSON.stringify({ schema: 1, t: T - 20, seq: 0, oldest: null, totals: false, terminals: null, agents: [] })); return; }
      res.writeHead(200, { "Content-Type": "text/event-stream" }).write(`: read ${T - 20}\n\n`);
    });
    await new Promise<void>((ok) => stub.listen(0, "127.0.0.1", ok));
    const { proc, url } = await tni(`http://127.0.0.1:${(stub.address() as { port: number }).port}`, dir);
    const pair = await until("the pair at T", async () => { const b = await getJson(`${url}/both`).catch(() => null); return b && b.t === T ? b : null; });
    proc.kill(); stub.closeAllConnections(); stub.close();
    expect(pair.covered).toBe(false);
  }, 120_000);
  it("the gatherer lost after catching up: the contract for 10 s, then agents.json", async () => {
    const dir = mkdtempSync(join(root, "fb-"));
    const stub = createServer((req, res) => {
      if (req.url!.startsWith("/entities")) { res.writeHead(200).end(JSON.stringify({ schema: 1, t: Date.now() / 1000, seq: 0, oldest: null, totals: false, terminals: null, agents: [] })); return; }
      res.writeHead(200, { "Content-Type": "text/event-stream" }).write(": hello\n\n");
    });
    await new Promise<void>((ok) => stub.listen(0, "127.0.0.1", ok));
    fresh(dir);
    const { proc, url } = await tni(`http://127.0.0.1:${(stub.address() as { port: number }).port}`, dir, "contract");
    await until("the follower", async () => (await getJson(`${url}/follow`)).ready);
    // (ready is caught up, not built: the first contract document follows at the next build, so wait for it to be served;
    // a snapshot at seq 0 makes ready come at the connect itself)
    await until("the contract served", async () => (await head(`${url}/agents`)).source === "contract");
    expect(await head(`${url}/agents`)).toEqual({ status: 200, source: "contract" });
    stub.closeAllConnections(); stub.close();
    // BY THE LOSS'S OWN AGE, AS THE SERVER DATED IT (/follow's `lost`), NOT BY THIS TEST'S SLEEPS: a look 3 s after the
    // close and another 12 s after left 2 s over the 10 s hold for a busy machine to use up. Each answer is taken with the
    // loss's age just before the ask and just after: asked and answered under 10 s, it is the contract's; asked past 10 s,
    // the file's; an ask that straddles the 10 s may be either. Both sides must be seen.
    const lost = await until("the server to date its loss", async () => (await getJson(`${url}/follow`)).lost as number | null, 60_000);
    const seen: { before: number; after: number; source: string | undefined; status: number }[] = [];
    while (!seen.some((s) => s.before >= 10_000)) {
      fresh(dir);
      const before = Date.now() - lost, h = await head(`${url}/agents`);
      seen.push({ before, after: Date.now() - lost, ...h });
      await sleep(500);
    }
    fresh(dir);
    const world = await head(`${url}/world`);
    proc.kill();
    const held = seen.filter((s) => s.after < 10_000), past = seen.filter((s) => s.before >= 10_000);
    expect(held.length, `held through a short loss: ${JSON.stringify(seen)}`).toBeGreaterThan(0);
    expect(held.map((s) => [s.status, s.source])).toEqual(held.map(() => [200, "contract"]));
    expect(past.map((s) => [s.status, s.source])).toEqual(past.map(() => [200, "file"]));
    expect(world).toEqual({ status: 200, source: "file" });
  }, 120_000);
});

describe("AC15: a cursor older than the oldest kept event", () => {
  it("makes the follower start over: it re-reads the snapshot and follows from the oldest kept event", async () => {
    // a stand-in gatherer whose stream lost 1-49 while the follower was away: it has 50-52, and answers a cursor before
    // 49 with the contract's error event
    const ev = (seq: number) => ({ seq, t: 1584781200 + seq, harness: "claude-code", schema: 1, agent: "s1", name: "worker-a", parent: null, kind: "compact" });
    let snaps = 0;
    const asked: string[] = [];
    const stub = createServer((req, res) => {
      const u = new URL(req.url!, "http://x");
      if (u.pathname === "/entities") { snaps++; res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ schema: 1, t: 1, seq: 52, oldest: 50, window_s: 1, agents: [] })); return; }
      const since = Number(req.headers["last-event-id"] ?? u.searchParams.get("since"));
      asked.push(`${req.headers["last-event-id"] ? "Last-Event-ID" : "since"} ${since}`);
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      if (since < 49) { res.end(`event: error\ndata: ${JSON.stringify({ error: "cursor older than the oldest kept event", oldest: 50 })}\n\n`); return; }
      for (const s of [50, 51, 52].filter((s) => s > since)) res.write(`id: ${s}\ndata: ${JSON.stringify(ev(s))}\n\n`);
    });
    await new Promise<void>((ok) => stub.listen(0, "127.0.0.1", ok));
    const f = new Follower(`http://127.0.0.1:${(stub.address() as { port: number }).port}`);
    f.start(10);     // as if it had followed to 10 before it was away: its first ask is a resume from 10
    await until("the follower to start over", async () => f.status().seq === 52);
    f.stop();
    stub.close();
    expect(asked).toEqual(["Last-Event-ID 10", "since 49"]);
    expect(f.status()).toMatchObject({ resets: 1, repeats: 0, gaps: 0, applied: 3 });
    expect(snaps).toBe(1);
  }, 120_000);
});
