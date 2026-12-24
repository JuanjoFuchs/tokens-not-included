#!/usr/bin/env node
// `tni-agents [--port 8792]`: the standalone gatherer (spec 002 FR10, TC4). It reads the session logs, herdr and Command
// Bridge's roster, writes ~/.agent-state/agents.json about once a second and serves the same document at /agents. Holding
// the port is what makes it the one writer: a second start finds the port taken and exits.
// Spec 005 adds its generic output beside it: the event stream (~/.agent-state/events/, served live at /events) and the
// entities document (~/.agent-state/entities.json, and /entities).
import { execFile } from "node:child_process";
import { statSync, writeSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { isMainThread, parentPort, Worker, workerData, type MessagePort } from "node:worker_threads";
import { agentStatePath, bridgeFrom, coldSeconds, gather, heldSource, newestByName, ranOutOfTime, withHeld, writeAgentState, type AgentState } from "./agents.js";
import { desktopIds } from "./peer.js";
import { systemHome } from "./herdr.js";
import type { GenericEvent } from "./contract.js";
import { DocRing } from "./doc-ring.js";
import { entitiesAnswer, entitiesTag } from "./entities-answer.js";
import { deltaText, EntityBook, indexText, type DeltaIndex } from "./entities-delta.js";
import { bridgeAsked, bridgeSaid, firstDocLine, herdrSaid } from "./first-doc.js";
import { firstWait } from "./first-wait.js";
import { FsCache } from "./fscache.js";
import { allowedHosts, mayAsk } from "./guard.js";
import { entitiesPath, Gatherer, namesKnown, rebuilding } from "./gatherer.js";
import { panesOf, Screens } from "./dialog.js";
import { defaultConfigDirs, FIRST_LOOK_BYTES, Reader, slowScanLine, WARM_BUDGET_MS } from "./reader.js";
import { codexHomes } from "./codex.js";
import { TOOLS } from "./tools.js";
import { herdrHere } from "./herdr.js";
import { installed } from "./program.js";
import { ownPriority } from "./priority.js";
import { guarded, target } from "./request.js";
import { graceOf, leavesWithServers, Servers } from "./servers.js";
import { serveEvents, Stream } from "./stream.js";
import { Tallies, type TalliesDoc } from "./tallies.js";
import { namesOf, textOf } from "./text.js";
import { bridgeSetting, onPath, readStatus } from "./voice.js";
import { BIND_RETRY_MS, bindAgain, SUCCEED_WAIT_MS, type Build } from "./replace.js";

const run = promisify(execFile);
const TICK_MS = 1000;
const WARM_S = 600;                              // the file side's warm-up: the logs' last 10 minutes, as TNI's follower's
const HERDR_TTL_S = 5, HERDR_HOLD_S = 30;     // fleet.py's HERDR_STATUS_TTL_S and HERDR_HOLD_S
// (how long a session the desktop app holds open may be silent before it goes to bed: TNI_COLD_MIN, agents.ts)
const COLD_S = coldSeconds();
// (TNI_FIRST_WAIT_MS: the tests set the first document's bound, to test it apart from the discovery's deadline)
const BRIDGE_TTL_S = 1, BRIDGE_HOLD_S = 5, FIRST_WAIT_MS = Number(process.env.TNI_FIRST_WAIT_MS) || 1000;

const portArg = process.argv.indexOf("--port");
const envPort = process.env.TNI_AGENTS_PORT;
const port = portArg > 0 ? Number(process.argv[portArg + 1]) : envPort !== undefined && envPort !== "" ? Number(envPort) : 8792;
const file = agentStatePath(), entitiesFile = entitiesPath(file);

/** The folders each loop watches (FsCache): every config folder's `projects`. `TNI_NO_WATCH=1` watches none, as if the
 * system dropped every notice (the tests' dropped notice, the AC4b card: the cache must find a log being written anyway). */
const watchRoots = (dirs: string[]) => (process.env.TNI_NO_WATCH === "1" ? [] : [...defaultConfigDirs().map(d => join(d, "projects")), ...dirs.map(d => join(d, "sessions"))]);

/** null, not {}, when herdr can't be read: no answer says nothing about which panes are gone. Never asked at all on a home
 * that isn't the user's own (`herdrAsked`): no process is started. */
const ASK_HERDR = herdrHere();
/** A quiet pane's visible screen, for a dialog on it (./dialog.ts); null when it can't be read. */
const screens = new Screens(async (pane) => {
  try { return (await run(installed("herdr"), ["pane", "read", pane, "--source", "visible", "--lines", "40"], { timeout: 2000, windowsHide: true })).stdout; } catch { return null; }
});
/** A READ THAT RAN OUT OF TIME IS NO ANSWER (undefined: `heldSource` keeps what it had, for as long as it takes): on a
 * busy machine `herdr pane list` passed its 2 s again and again, the held answer lapsed, and every agent was read by the
 * no-herdr rule for a few seconds, up and working, then put back to bed. A herdr that answers with an error, or is not
 * there, is still "can't be read" (null), let go after HERDR_HOLD_S as before. */
async function readHerdr(): Promise<Record<string, string> | null | undefined> {
  if (!ASK_HERDR) return null;
  try { return await screens.words(panesOf(JSON.parse((await run(installed("herdr"), ["pane", "list"], { timeout: 2000, windowsHide: true })).stdout)), Date.now() / 1000); }
  catch (e) { return ranOutOfTime(e) ? undefined : null; }
}

// THREE THREADS. This one only serves, from what the two loops last sent: the reading (each second, a stat of every log by
// each of the two readers, ~0.4 s, and 2 s at a start) never delays an answer (spec 005 rebuild: /entities took 0.3 to 0.5 s
// during a start's rebuild before, once 7.4 s). And the agent-state document's tick has a thread of its own, apart from the
// stream's step (spec 005 tick-apart): sharing one, agents.json once stood still 27.5 s during a start, and stands still
// for as long as any step blocks (a disk or antivirus stall, a long replay of the kept stream).
type Loop = "agent-state" | "stream";
type Herdr = Record<string, string> | null;
// (`logs`: each lane's own session log, for an ask of that lane's text (text.ts): kept in this process, in no document)
type FromLoop = { kind: "agents"; t: number; body: string; herdr: Herdr; held: ReadonlySet<string> | null; logs: Record<string, string> } | { kind: "warm"; t: number; body: string }
  | { kind: "entities"; text: string | null; index: DeltaIndex | null; ready: boolean; tag: string | null } | { kind: "lite"; text: string } | { kind: "stream" }
  | { kind: "events"; evs: GenericEvent[] } | { kind: "read"; t: number } | { kind: "phase"; loop: Loop; phase: string; t: number }
  | { kind: "tallies"; doc: TalliesDoc };
type ToStream = { kind: "herdr"; herdr: Herdr; held: ReadonlySet<string> | null };
/** What each loop's thread is started with: which loop, and who the last run knew (`namesKnown`, for the stream's tallies). */
type LoopStart = { loop: Loop; names: { id: string; name: string | null; parent: string | null }[] };
const GAP_S = 3;                                  // an agents.json gap this long is logged

if (isMainThread) {
  // (started from a lowered shell, or by a server that was, it would fall behind the logs it reads: ./priority.ts)
  ownPriority();
  // THE ENTITIES DOCUMENT SAYS WHEN IT IS BEING REBUILT: from the process's start until a start's rebuild of the totals is
  // done, /entities answers 503 with the marker and entities.json holds it, never a snapshot with partial totals or the
  // last run's (made by other rules)
  const startedAt = Date.now() / 1000;
  const upS = () => (Date.now() / 1000 - startedAt).toFixed(1);
  // EVERY END IS SAID (a live gatherer once went with nothing in its log): the code and how long it ran, written at once
  // (a write the exit could cut short would say nothing). No line at all then means it was stopped from outside
  const said = (line: string) => { try { writeSync(2, `${line}\n`); } catch { /* no stderr */ } };
  process.on("exit", (code) => said(`tni-agents: exiting with code ${code} after ${upS()} s`));
  let body = "", entities = JSON.stringify(rebuilding(startedAt, startedAt, 0)), ready = false, lite = "", written = 0;
  let tag: string | null = null, index: DeltaIndex | null = null;
  let logs: Record<string, string> = {};
  let stream: Stream | null = null;
  // (the stream loop's tallies, as its steps last sent them: this thread answers /tallies from here and never counts, so
  // it places no file; a doc it takes carries its stations already placed)
  let tallies: Tallies | null = null;
  // (the file side's documents of the last 10 minutes, warm-up's included, for a TNI starting on this gatherer: `DocRing`)
  const ring = new DocRing();
  // STARTED BY A SERVER, IT LEAVES WITH THE LAST ONE (servers.ts): each open /events stream is a server; counted from when
  // the stream can first be followed. Started any other way, nothing is counted and it runs until stopped
  const leaves = leavesWithServers(process.argv);
  let servers: Servers | null = null;
  const json = { "Content-Type": "application/json", "Cache-Control": "no-store" };
  // WHICH BUILD THIS IS (replace.ts): the gatherer file it runs, and that file's time when it started, so a server from a
  // later build of the same file knows this one is older than itself
  const self = fileURLToPath(import.meta.url);
  const build: Build = { pid: process.pid, file: self, builtMs: statSync(self).mtimeMs };
  // (the gatherer's documents carry what the page's server does, so it answers only to its own name too: ./guard.ts)
  let hosts = allowedHosts(port, (process.env.TNI_ALLOW_HOSTS ?? "").split(","));
  // (a route that throws is that request's 500 and a line in the log, never the gatherer's end: ./request.ts guarded)
  const server = createServer(guarded("tni-agents", (req, res) => {
    // (a target that can't be read is a 400, never a throw here: ./request.ts)
    const asked = target(req.url);
    if (!asked) { res.writeHead(400, { "Content-Type": "text/plain" }).end("bad request: the path can't be read\n"); return; }
    const { url, path } = asked;
    if (!mayAsk({ host: req.headers.host, origin: req.headers.origin }, hosts)) { res.writeHead(403).end(); return; }
    // (`?since=<t>`: every kept document dated after t, oldest first, a JSON array; 503 until the first, as /agents)
    if (path === "/agents" && url.searchParams.has("since")) { if (!body) res.writeHead(503).end(); else res.writeHead(200, json).end(ring.since(Number(url.searchParams.get("since")) || 0)); }
    // (`X-TNI-Documents`: how many agent-state documents have been written since the start, this one included, so two
    // reads say how many were written between them whatever the reader missed: a count load cannot move)
    else if (path === "/agents") { if (!body) res.writeHead(503).end(); else res.writeHead(200, { ...json, "X-TNI-Documents": String(written) }).end(body); }
    // WHAT ONE AGENT IS WRITING OR READING (`/text?lane=<lane>`, text.ts): read from that lane's own log now, for this
    // answer, and kept nowhere; 404 for a lane with no session here. The one answer that carries a call's text.
    // IN TWO ASKS, SO ONLY THE TEXT THAT WILL BE SHOWN IS EVER READ OUT: `/text?lane=` names that lane's last file calls
    // (tool and path, as its documents do: no text); the asker picks the one whose station its agent stands at and asks
    // again with `&call=<id>` for that one call's text.
    // (read off this thread's turn, text.ts: the documents it serves wait on no disk for it)
    else if (path === "/text") {
      const lane = url.searchParams.get("lane"), log = logs[lane ?? ""], call = url.searchParams.get("call");
      if (!log) res.writeHead(404, json).end(JSON.stringify({ error: "no such lane" }));
      else if (call === null) void namesOf(log).then((calls) => res.writeHead(200, json).end(JSON.stringify({ lane, calls })));
      else void textOf(log, call).then((text) => res.writeHead(200, json).end(JSON.stringify({ lane, text })));
    }
    // `?totals=0` (G3): who exists and in what state, without totals, from the first step; the marker only before it
    else if (path === "/entities" && url.searchParams.get("totals") === "0") res.writeHead(lite ? 200 : 503, json).end(lite || entities);
    // (the snapshot's tag answers a reader that already holds it with a 304 and no body: ./entities-answer.ts; one holding
    // an older snapshot names its seq, `?since=<seq>`, and gets only what changed after it, or the whole document when
    // that seq can't be answered: ./entities-delta.ts)
    else if (path === "/entities") {
      const since = url.searchParams.get("since"), delta = index && since !== null ? deltaText(index, since, url.searchParams.get("run")) : null;
      const a = entitiesAnswer(delta ?? entities, ready, tag, req.headers["if-none-match"] as string | undefined);
      res.writeHead(a.status, a.headers).end(a.body);
    }
    // THE STREAM'S TALLIES (tallies.ts): every station's touches and every call's run, whole, or `?since=<seq>` only what
    // changed after it; 503 until the stream's first step has counted the kept week
    else if (path === "/tallies") {
      const since = url.searchParams.get("since");
      if (!tallies) res.writeHead(503).end();
      else res.writeHead(200, json).end(JSON.stringify(tallies.doc(since === null ? undefined : Number(since))));
    }
    else if (path === "/events") {
      if (!stream) res.writeHead(503).end();
      else { servers?.opened(); res.on("close", () => servers?.closed(Date.now() / 1000)); serveEvents(stream, req, res); }
    }
    else if (path === "/build") res.writeHead(200, json).end(JSON.stringify(build));
    // ASKED TO LEAVE BY A SERVER OF A LATER BUILD (replace.ts): a POST only, behind the same host and origin guard as every
    // route; it says so, answers, and exits as a gatherer with no server left does
    else if (path === "/leave") {
      if (req.method !== "POST") { res.writeHead(405, { Allow: "POST" }).end(); return; }
      console.log("tni-agents: asked to leave by a server of a later build: leaving");
      res.writeHead(202).end(() => process.exit(0));
    }
    else res.writeHead(404).end();
  }, console.error));
  // (a successor, started by a server before it asks the old gatherer to leave, waits for the port: `bindAgain`)
  const waitStart = Date.now(), succeeds = process.env.TNI_GATHERER_SUCCEEDS === "1";
  server.on("error", (e: NodeJS.ErrnoException) => {
    if (e.code !== "EADDRINUSE") throw e;
    const next = bindAgain(succeeds, Date.now() - waitStart);
    if (next === "retry") { setTimeout(() => server.listen(port, "127.0.0.1"), BIND_RETRY_MS); return; }
    console.log(next === "gave-up" ? `tni-agents: the port 127.0.0.1:${port} stayed held ${SUCCEED_WAIT_MS / 1000} s: the gatherer it waited to succeed never left; leaving`
      : `tni-agents: already running on 127.0.0.1:${port}`);
    process.exit(0);
  });
  server.listen(port, "127.0.0.1", async () => {
    const bound = (server.address() as { port: number }).port;
    hosts = allowedHosts(bound, (process.env.TNI_ALLOW_HOSTS ?? "").split(","));
    // (who the last run knew, read before its entities.json is replaced: the stream loop's tallies count each session's calls
    // for its name from the start of its replay, `GathererOptions.names`)
    const names = namesKnown(entitiesFile);
    // the last run's entities.json gives way to the marker at once (before the start is announced)
    try { await writeAgentState(entitiesFile, entities); } catch (e) { console.error(`tni-agents: ${(e as Error).message}`); }
    console.log(`tni-agents: http://127.0.0.1:${bound}/agents, writing ${file}`);
    // only once the port is held (the one-writer lock) does anything read or write
    const loop = (name: Loop) => {
      const w = new Worker(new URL(import.meta.url), { workerData: { loop: name, names } satisfies LoopStart });
      // a loop gone is no gatherer: holding the port while serving what it last said would be a stale one
      w.on("error", (e) => console.error(`tni-agents: ${name}: ${(e as Error).message}`));
      w.on("exit", (code) => {
        said(`tni-agents: the ${name} loop exited with code ${code} after ${upS()} s: leaving`);
        process.exit(code || 1);
      });
      return w;
    };
    // WHAT EACH LOOP IS DOING, so a gap in agents.json says what was running (each loop says so as it starts a phase:
    // a thread blocked in one can say nothing more)
    const phase: Record<Loop, { phase: string; t: number }> = { "agent-state": { phase: "starting", t: Date.now() }, stream: { phase: "not started", t: Date.now() } };
    const doing = (l: Loop, now: number) => `${l}: ${phase[l].phase} for ${((now - phase[l].t) / 1000).toFixed(1)} s`;
    let lastAgents = Date.now(), told = false, streamLoop: Worker | null = null;
    const agentState = loop("agent-state");
    const heard = (m: FromLoop) => {
      if (m.kind === "phase") phase[m.loop] = { phase: m.phase, t: m.t };
      else if (m.kind === "agents") {
        const now = Date.now(), gap = (now - lastAgents) / 1000;
        if (gap > GAP_S) console.error(`tni-agents: agents.json written again after ${gap.toFixed(1)} s`);
        lastAgents = now; told = false; body = m.body; logs = m.logs; written++;
        ring.push(m.t, m.body);
        // the stream's first step (opening the stream, folding the kept days) starts only after the first document (TC3)
        streamLoop ??= loop("stream").on("message", heard);
        streamLoop.postMessage({ kind: "herdr", herdr: m.herdr, held: m.held } satisfies ToStream);
      }
      else if (m.kind === "warm") ring.push(m.t, m.body);
      else if (m.kind === "entities") { index = m.index; entities = m.index ? indexText(m.index) : m.text ?? entities; ready = m.ready; tag = m.tag; }
      else if (m.kind === "lite") lite = m.text;
      else if (m.kind === "stream") {
        stream = new Stream(join(dirname(file), "events"), undefined, true);
        if (leaves) servers = new Servers(Date.now() / 1000, graceOf(process.env));
      }
      else if (m.kind === "read") stream?.markRead(m.t);
      else if (m.kind === "tallies") (tallies ??= new Tallies(() => ({ repo: null, note: null }))).take(m.doc, Date.now() / 1000);
      else stream?.follow(m.evs);
    };
    agentState.on("message", heard);
    // the watch: this thread never reads, so it can say while a gap lasts what each loop is doing
    setInterval(() => {
      const now = Date.now();
      if (told || now - lastAgents <= GAP_S * 1000) return;
      told = true;
      console.error(`tni-agents: agents.json not written for ${((now - lastAgents) / 1000).toFixed(1)} s; ${doing("agent-state", now)}; ${doing("stream", now)}`);
    }, 250);
    // (the leaving itself: asked each second, said once in the log, then a clean exit, which takes both loops with it)
    setInterval(() => {
      const gone = servers?.goneFor(Date.now() / 1000) ?? null;
      if (gone === null) return;
      console.log(`tni-agents: no server for ${gone.toFixed(0)} s, and a server started this gatherer: leaving`);
      process.exit(0);
    }, 1000);
  });
} else {
  const start = workerData as LoopStart;
  loopExit(start.loop);
  if (start.loop === "agent-state") void agentStateLoop(parentPort!);
  else void streamLoop(parentPort!, start.names);
}

/** TNI_LOOP_EXIT=<loop>:<code>: that loop's thread ends with that code a second after it starts (the tests' loop gone). */
function loopExit(loop: Loop): void {
  const m = /^([\w-]+):(\d+)$/.exec(process.env.TNI_LOOP_EXIT ?? "");
  if (m && m[1] === loop) setTimeout(() => process.exit(Number(m[2])), 1000);
}

/** TNI_STALL=<loop>:<seconds>: that loop's first pass blocks its thread that long (the tests' stalled disk). */
let stalled = false;
function stall(loop: "agents" | "stream"): void {
  const m = /^(\w+):(\d+(?:\.\d+)?)$/.exec(process.env.TNI_STALL ?? "");
  if (stalled || !m || m[1] !== loop) return;
  stalled = true;
  console.error(`tni-agents: ${loop}: stalling ${m[2]} s (TNI_STALL)`);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(m[2]) * 1000);
}

/** The roots no watch covers (a WSL share), said once at a loop's start: looked at by listing and the sweep, not notices. */
function unwatchedLine(loop: Loop, cache: FsCache): void {
  if (cache.unwatched.length) console.error(`tni-agents: ${loop}: no watch on ${cache.unwatched.join(", ")}: its folders listed each scan, its files looked at when recent or on the sweep`);
}

/** A scan's logs found changed with no notice from the watch (fscache.ts, the AC4b card): said, so a dropped notice shows. */
function unnoticed(loop: Loop, cache: FsCache): void {
  for (const by of ["scan", "sweep"] as const) {
    const found = cache.unnoticed.filter((u) => u.by === by), n = found.length;
    if (n) console.error(`tni-agents: ${loop}: ${n} log${n === 1 ? "" : "s"} changed with no notice from the watch, found by the ${by === "scan" ? "next scan" : "sweep"}, first ${found[0].path}`);
  }
}

/** The agent-state document, each second (spec 002): its own thread, so nothing the stream does can delay it. */
async function agentStateLoop(main: MessagePort): Promise<void> {
  const send = (m: FromLoop) => main.postMessage(m);
  const at = (phase: string) => send({ kind: "phase", loop: "agent-state", phase, t: Date.now() });
  const dirs = codexHomes(process.env, homedir(), TOOLS.codexDirs);
  const reader = new Reader(undefined, undefined, dirs), cache = new FsCache(watchRoots(dirs));
  reader.fsCache = cache;
  unwatchedLine("agent-state", cache);
  const herdr = heldSource(readHerdr, HERDR_TTL_S, HERDR_HOLD_S);
  // (which sessions the desktop app still holds open, from its own records: peer.ts `held`)
  const desk = desktopIds(systemHome);
  const bridge = heldSource(async () => bridgeFrom(await readStatus()), BRIDGE_TTL_S, BRIDGE_HOLD_S);
  // THE FIRST DOCUMENT WITHIN ABOUT A SECOND (spec 005 contract-adds): it waits for herdr's and Command Bridge's first word,
  // both together at most FIRST_WAIT_MS (Command Bridge's discovery took 28 s once, a Command Bridge just restarted; herdr's
  // exec can take its 2 s on a loaded machine). Later, the document is written without what hasn't come (one second of the
  // no-herdr rule at worst), and the asks, still going, fill it in on a later tick
  // ...A "STILL LOOKING" IS NO WORD: within the bound, Command Bridge is asked again until it answers, with its
  // facts or that there is none
  at("asking herdr and Command Bridge");
  // (the wait's own rules, and the asks, are first-wait.ts's; both asks are out from here, while the warm-up runs. Which
  // of the two had answered when the wait ended is said once, below: `firstDocLine`)
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<void>((ok) => { timer = setTimeout(ok, FIRST_WAIT_MS); });
  const waited = firstWait(herdr.ask, bridge, late);
  // THE FILE SIDE WARMS UP (`Reader.warm`): the logs written in the last WARM_S, a document each second, each the
  // next's `prev`, so the first document dates each agent's since as if the gatherer had been running, not by first sight.
  // Herdr's and Command Bridge's words for past seconds can't be known (null, as the contract's warm-up has them). Run while
  // the asks above are out: measured, 0.8 s for 8 logs, inside their wait
  at("warming up");
  let prev: AgentState | null = null;
  // ONE WINDOW WITH THE STREAM (AC11): with a stream start set (TNI_STREAM_SINCE, a
  // replay's), the warm-up begins at the later of it and WARM_S back, as the contract's follower warms over the later of
  // the stream's start and its own WARM_S, so both sides see the same history; never further back (a
  // stream from the epoch, as a fixture cutter's is, warmed over every log until the budget cut it). Without one, the last WARM_S
  const streamSince = Number(process.env.TNI_STREAM_SINCE) || 0;
  const warmS = streamSince ? Math.max(0, Math.min(WARM_S, Date.now() / 1000 - streamSince)) : WARM_S;
  // (within WARM_BUDGET_MS: past it, the rest is left to the first looks, and said so)
  // (each warm document kept for the ring too, `DocRing`: sent once the warm-up is done, so its time stays the warm-up's)
  const warmDocs: AgentState[] = [];
  const warmed = reader.warm(Date.now() / 1000, warmS, (s) => {
    prev = gather({ now: s, sessions: reader.sessions.values(), herdr: null, bridge: null, prev, files: (p) => reader.fileFacts(p) });
    warmDocs.push(prev);
  });
  if (warmed.cut) console.error(`tni-agents: warm-up cut at its ${WARM_BUDGET_MS} ms budget: the rest of the logs by first sight`);
  for (const d of warmDocs) send({ kind: "warm", t: d.t, body: JSON.stringify(d) });
  warmDocs.length = 0;
  const answered = await waited;
  clearTimeout(timer);
  console.error(firstDocLine(FIRST_WAIT_MS, herdrSaid(ASK_HERDR, answered.herdr), bridgeSaid(bridgeAsked(bridgeSetting(process.env.TNI_BRIDGE), () => onPath("command-bridge")), answered.bridge)));
  const tick = async () => {
    const t0 = Date.now(), now = t0 / 1000;
    try {
      at("scan");
      stall("agents");
      // (the first scan bounded: logs not looked at yet, newest first, FIRST_LOOK_BYTES a tick, so the first document comes
      // in about a second on a cold start, with the newest sessions; a week of older ones fills in over the next ticks)
      reader.scan(now, FIRST_LOOK_BYTES);
      const slow = slowScanLine("agent-state", reader.lastScan);
      if (slow) console.error(slow);
      unnoticed("agent-state", cache);
      at("gather");
      const h = herdr.read(now), held = desk.held();
      prev = gather({ now, sessions: reader.sessions.values(), herdr: h, bridge: bridge.read(now), prev, files: (p) => reader.fileFacts(p), held, coldS: COLD_S });
      const body = JSON.stringify(prev);
      at("write");
      await writeAgentState(file, body);
      send({ kind: "agents", t: prev.t, body, herdr: withHeld(h, prev, held, newestByName(reader.sessions.values())), held,
             logs: Object.fromEntries([...newestByName(reader.sessions.values())].map(([lane, s]) => [lane, s.log])) });
    } catch (e) { console.error(`tni-agents: ${(e as Error).message}`); }
    at("waiting");
    setTimeout(tick, Math.max(50, TICK_MS - (Date.now() - t0)));
  };
  void tick();
}

/** The stream's step, each second (spec 005): the logs into events, the entities document. herdr's word comes from the
 * agent-state loop, which asks it. shortcut: the stream reads the logs with its own offsets, beside the agent-state
 * reader's (each new byte read twice); merge the two tailers if AC10's CPU measurement shows it matters. */
async function streamLoop(main: MessagePort, names: LoopStart["names"]): Promise<void> {
  const send = (m: FromLoop) => main.postMessage(m);
  const at = (phase: string) => send({ kind: "phase", loop: "stream", phase, t: Date.now() });
  let herdr: Herdr = null, held: ReadonlySet<string> | null = null;
  main.on("message", (m: ToStream) => { herdr = m.herdr; held = m.held; });
  let gatherer: Gatherer | null = null, written = -1, marked = 0, ready = false, lite = -1, talliesSent: number | null = null;
  // (what it published, record by record, so /entities?since=<seq> answers only what changed: ./entities-delta.ts)
  // (named for this run, its pid and start, so a reader's seq from another run is never answered as if it were this one's)
  const book = new EntityBook(`${process.pid}-${Date.now()}`);
  const codexDirs = codexHomes(process.env, homedir(), TOOLS.codexDirs);
  const cache = new FsCache(watchRoots(codexDirs));
  unwatchedLine("stream", cache);
  const streamTick = async () => {
    const t0 = Date.now(), now = t0 / 1000;
    try {
      // TNI_STREAM_SINCE (epoch s): the stream holds exactly what is logged from then on (a check of the entities against the logs compares totals
      // over that window with fleet.py's; the default reads the tail of the last 3 h's logs, history included)
      // TNI_TOTALS_WINDOW_S: the totals' window (default 24 h, fleet.py's board); a replay of a past day widens it
      if (!gatherer) {
        at("opening the stream");
        gatherer = new Gatherer({ configDirs: defaultConfigDirs(), codexDirs, stateDir: dirname(file), since: Number(process.env.TNI_STREAM_SINCE) || undefined,
                                  windowS: Number(process.env.TNI_TOTALS_WINDOW_S) || undefined, fsCache: cache, names });
        send({ kind: "stream" });
      }
      const g = gatherer;
      at(g.caughtUp ? "step" : "step (rebuilding)");
      stall("stream");
      const evs = await g.step(now, herdr, held);
      unnoticed("stream", cache);
      send({ kind: "events", evs });
      // (the tallies: whole after the start's replay, then only what each step changed)
      if (talliesSent === null || g.tallies.seq !== talliesSent) {
        send({ kind: "tallies", doc: g.tallies.doc(talliesSent ?? undefined) });
        talliesSent = g.tallies.seq;
      }
      // (then when this step began reading: after its events on the same port, so a follower hears the read only once what
      // it read is in the stream; the comparison's pairing)
      send({ kind: "read", t: now });
      at("publish");
      // the snapshot only once a start's rebuild is done; until then the marker, with its progress
      // (the snapshot without totals, G3: from the first step, rebuilding or not, whenever the stream moves)
      if (g.stream.lastSeq !== lite) {
        send({ kind: "lite", text: JSON.stringify(g.entitiesNoTotals(now)) });
        lite = g.stream.lastSeq;
      }
      // (the full snapshot only when the stream moved: built every second regardless, its totals' merge and copy were a
      // tenth of the stream loop's time at steady state)
      const p = ready && g.caughtUp && g.stream.lastSeq === written ? null : g.publication(now);
      if (p && (p.ready ? !ready || g.stream.lastSeq !== written : (p.doc.progress !== marked))) {
        // (a ready snapshot goes over as its book index alone, the serving thread making its text from it, so the port
        // carries the document once, as before)
        const pub = p.ready ? book.publish(p.doc) : null;
        const text = pub ? pub.text : JSON.stringify(p.doc);
        await writeAgentState(entitiesFile, text);
        send(pub ? { kind: "entities", text: null, index: pub.index, ready: true, tag: entitiesTag(p.doc) }
                 : { kind: "entities", text, index: null, ready: false, tag: null });
        ready = p.ready;
        if (p.ready) written = g.stream.lastSeq; else marked = p.doc.progress;
      }
    } catch (e) { console.error(`tni-agents: stream: ${(e as Error).message}`); }
    at("waiting");
    setTimeout(streamTick, Math.max(50, TICK_MS - (Date.now() - t0)));
  };
  void streamTick();
}
