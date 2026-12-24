#!/usr/bin/env node
// `tni [--port 8790]`: serve the building on this machine only.
import { spawn } from "node:child_process";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync } from "node:fs";
import { createServer, get, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { agentStatePath, coldSeconds, readAgentState, type AgentState } from "./agents.js";
import { build } from "./builder.js";
import { sceneCache, sceneWorldAt, spendAt, type Scene } from "./contract-fixture.js";
import { demoAnswer, isDemo, snapshotSaver } from "./demo.js";
import { DocLog, docLine, docLogMax, worldLine } from "./doclog.js";
import { Attribution } from "./attribution.js";
import { countFollowed } from "./counts.js";
import { BG_MAX_S } from "./fold.js";
import { TalliesFeed } from "./tallies.js";
import { ran, Runs } from "./runs.js";
import { charted, GitFacts } from "./gitchart.js";
import { GitState, stateOf } from "./gitstate.js";
import { allowedHosts, keptFrames, mayAsk } from "./guard.js";
import { castFrom, NO_CAST, type Cast } from "./faces.js";
import { heated, heatSeriesOf } from "./heat.js";
import { spikeAsk, spikeOf, Trail } from "./spike.js";
import { powered, seriesOf } from "./power.js";
import { fallbackOf, Follower, notReady, pairTarget } from "./follow.js";
import { portOf } from "./port.js";
import { ownPriority } from "./priority.js";
import { herdrHere } from "./herdr.js";
import { lanAddress, lanListener } from "./lan.js";
import { Reader } from "./reader.js";
import { guarded, target } from "./request.js";
import { ownTime, tallied, type Tally } from "./own-time.js";
import { gathererArgs, startsAgain, startsItsOwn } from "./servers.js";
import { replaceOld } from "./replace.js";
import { liveMachine } from "./replace-machine.js";
import { loadSnapshot, saveSnapshot, snapshotPath, snapshotToRead } from "./snapshot.js";
import { listenLine, startLine } from "./startlog.js";
import { castWithHd, sendFile } from "./static.js";
import { answerCalls, answerText, callShown, textShown } from "./text-station.js";
import { bridgeNow, bridgeReads, bridgeSettled, readFleet, voiceNow } from "./voice.js";
import { newWorldMemory, step, transform, withVoice, type Served, type World } from "./world.js";
import { onceEach } from "./overlays.js";
import { KEEPALIVE, PUSH_MS, Pushes, pushKey, worldEvent } from "./push.js";

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), "..", "web");
// (whether this copy has a character's HD sprites: its folder under web/cast/hd, static.ts castWithHd)
const hasHd = (name: string) => /^[\w-]+$/.test(name) && existsSync(join(WEB, "cast", "hd", name));
// a demo server (`--demo`, `TNI_DEMO=1`): fixtures only, nothing live is read or started (demo.ts)
const DEMO = isDemo(process.env, process.argv);
const STATE_TTL_MS = 1000;
// (how long a session the desktop app holds open may be silent before it goes to bed: the gatherer's rule, builder.ts)
const COLD_S = coldSeconds();
// (started from a lowered shell it would wait for a free core while a page waits for it: ./priority.ts)
ownPriority();

// (`--port`, else TNI_PORT, else 8790; one given but unreadable ends the start, said: ./port.ts)
const asked = portOf(process.argv.slice(2), process.env);
if ("error" in asked) { console.error(`tni: ${asked.error}`); process.exit(2); }
const port = asked.port;
// A START SAYS WHEN IT BEGAN, AND THE LISTEN WHEN IT BOUND (startlog.ts): to stderr, which a start script can send to the
// same log, since stdout's first line is the URL that e2e.py and the slow tests wait for
const T0 = Date.now();
// (the package's version, last on the start line: a bug report asks for it, CONTRIBUTING.md. THE BUILD WRITES IT INTO
// THE BUNDLE (scripts/build.mjs, as it does the classifier's hash), so a start reads no file for it: read from the
// package.json beside the build folder, a server whose bundle stood anywhere else died before its first line)
declare const __VERSION__: string;
console.error(startLine(T0, process.pid, port, process.uptime(), __VERSION__));
const reader = new Reader();
herdrHere();                         // (decided at start: a TNI_HERDR it can't read is refused here, not at the first /state)
let cached = { at: 0, body: "{}" };
// ONE WORLD FOR EVERY PAGE (spec 002 FR5): each new agent-state document goes through the transform once, and every client
// gets that world until the next one, so two pages asking in the same second draw the same thing (their radios aside, which
// follow Command Bridge's voice of the moment: `withVoice`)
/** One world and its memories, for each source: `heard`, when the live fold first heard each lane's radio between documents
 * (`withVoice`), its clip's start by this clock; `served`, when each lane's newest move was first answered, its arrival
 * running from then. */
type Lane = { mem: ReturnType<typeof newWorldMemory>; t: number; last: World | null; heard: Map<string, number>; served: Served };
const newLane = (): Lane => ({ mem: newWorldMemory(), t: -Infinity, last: null, heard: new Map(), served: new Map() });
const FIXTURES = join(WEB, "fixtures", "agents");
// (a contract scene, `/world?contract=` and its cards: built once, kept until its files change)
const scene = sceneCache(WEB, transform);
/** A SCENE'S CARDS (`/power?contract=`, `/heat?contract=`; JJ, the zoomed station showing its overlay's
 * hover): the socket card or the heat card from the scene's own stream as it stood at `?t=` (`spendAt`), on the scene's
 * world then, never the live one, so a demo server answers it too. */
function sceneCard(kind: "power" | "heat", url: URL, res: ServerResponse): void {
  const s = scene(url.searchParams.get("contract")!), t = Number(url.searchParams.get("t"));
  const station = url.searchParams.get("station"), agent = url.searchParams.get("agent");
  if (!s || !Number.isFinite(t) || (kind === "power" ? !station : !station === !agent)) {
    res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "a scene, a time and a station (or, for heat, an agent)" }));
    return;
  }
  const w = sceneWorldAt(s, t), a = spendAt(s.fx, t);
  const body = kind === "power" ? seriesOf(w, a, station!, t) : heatSeriesOf(w, a, station ? { station } : { agent: agent! }, t);
  res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(body));
}

// WHERE TNI'S AGENT STATE COMES FROM (spec 005 stage 4, FR12-FR16; JJ: "Is TNI using the new gatherer? I think that
// should be already switched"): `contract` builds it from the gatherer's contract (`/entities`, `/events`) with Command
// Bridge's facts from Command Bridge; `file` reads `agents.json` as before. Both are made at the same document times, each
// through its own transform memory; `?source=contract` or `?source=file` asks for one, `X-TNI-Source` names who answered.
// THE DEFAULT HERE IS THE FILE, FOR THE CHECKS AND REPLAYS THAT COMPARE AGAINST IT (the brief); `TNI_SOURCE=contract`
// makes the contract the default. LIVE IS THE CONTRACT (JJ, "I approve the switch", after the both-ways
// comparison came clean): a live server is started with `TNI_SOURCE=contract` unless told otherwise.
const SOURCE: "contract" | "file" = process.env.TNI_SOURCE === "contract" ? "contract" : "file";
const GATHERER_URL = process.env.TNI_GATHERER || `http://127.0.0.1:${process.env.TNI_AGENTS_PORT || 8792}`;
// A START WARMS UP: while the follower catches up, a document a second over the stream's last 10 minutes, each the next's
// `prev`, so a `since` is dated as if TNI had been running (a lane read as working since its state changed 39 s before TNI
// started, where the gatherer, running for minutes already, had seen its delegating end at the start)
// ...AND ITS WORLD WITH IT (the stage-4 commit's hook: the warm-up built its documents but stepped no world, so the
// world saw one warm document from before a lane's edit, then the first live one, and dated its arrival 3.7 s late): each warm
// document steps the contract's world too, as a running TNI's would have
// `TNI_DOC_LOG=<file>`: every document each side builds (the contract's warm ones too) and every world stepped, one line
// each, so a both-ways difference is traced from what each side saw, not reasoned (AC11 chunk 2)
// (a debug tool, never set by a start script: at DOC_LOG_MAX bytes it rolls to `<file>.1` and starts again, so a forgotten one
// holds at most twice the cap on disk and always the latest lines, doclog.ts docLogNext; a replay chunk wrote ~10 MB before
// lines kept calls whole; `TNI_DOC_LOG_MAX` bytes moves it; a write that fails never stops the world stepping, DocLog)
const DOC_LOG = process.env.TNI_DOC_LOG ? new DocLog(process.env.TNI_DOC_LOG, docLogMax(process.env.TNI_DOC_LOG_MAX)) : null;
function logDoc(side: string, doc: AgentState, warm = false): void {
  if (DOC_LOG) DOC_LOG.write(docLine(side, doc, warm, Date.now() / 1000));
}
function logWorld(side: string, t: number, w: World | null): void {
  if (DOC_LOG && w) DOC_LOG.write(worldLine(side, t, w, Date.now() / 1000));
}
const follower = new Follower(GATHERER_URL, (t) => {
  if (built && t <= built.doc.t) return;
  const doc = build(follower.mem, { now: t, bridge: null, files: (p) => reader.fileFacts(p), prev: built?.doc ?? null, coldS: COLD_S });
  built = { doc, body: JSON.stringify(doc), warm: true };
  logDoc("contract", doc, true);
  if (doc.t > lanes.contract.t) { lanes.contract.last = step(lanes.contract.mem, doc, ROSTER, CAST); lanes.contract.t = doc.t; logWorld("contract", doc.t, lanes.contract.last); }
});
// WITH THE FILE THE SOURCE, THE CONTRACT IS THE STREAM AS OF EACH FILE DOCUMENT'S TIME (AC11 chunk 2: a
// file document read 4.8 s late was paired with a contract document holding a Read from 2.9 s after its date). Held from
// the start at the start: what came before is history and the warm-up's, what comes after waits for the file document
// that covers it (`current` moves the hold); no file document, no hold (and the follower lets go of one that stops moving)
const lanes = { file: newLane(), contract: newLane() };
/** A STEPPED WORLD'S OVERLAYS, MADE ONCE FOR IT (`onceEach`) and served with every ask of it: overlay 6's runs, 7's heat,
 * 8's power and 9's git chart, as of the world's own moment, `world.t`, never an ask's clock, so two clients asking at once
 * get one world, overlays included (AC7, which failed on git's `now` 4 ms apart). Made from the world as stepped, before the
 * voice: they read only its stations and its lanes, which the voice never changes. Overlay 8's power: the attribution
 * settled once the stream is caught up. A change the stream brings after the world's first ask shows with the next world,
 * about a second on. */
const overlaysOf = onceEach((world: World) => {
  const { power, heat, git, runs } = { ...ran(charted(heated(powered(world, spend, world.t, follower.status().ready && !feeding.pending()), spend, world.t), gitFacts, world.t), callRuns, world.t) };
  void gitState.refresh(Date.now() / 1000);
  return { power, heat, git: { ...git, state: stateOf(world, gitState.read()) }, runs };
});
// A RESTART KEEPS THE FLOORS: the default source's memory comes back from its snapshot beside the agent
// state, written every SNAPSHOT_MS while documents come (the other source's starts empty, as both did before)
// (its own file, by its port, so two servers on one machine never read each other's: ./snapshot.ts)
const SNAPSHOT = snapshotPath(dirname(agentStatePath()), port), SNAPSHOT_FROM = snapshotToRead(dirname(agentStatePath()), port), SNAPSHOT_MS = 30_000;
if (!DEMO) lanes[SOURCE].mem = loadSnapshot(SNAPSHOT_FROM, Date.now() / 1000, console.error);
// (the file's world's starting memory, a second copy: its warm-up rebuilds from it, `warmFileWorld`)
const fileStart = SOURCE === "file" && !DEMO ? loadSnapshot(SNAPSHOT_FROM, Date.now() / 1000) : newWorldMemory();
// ONE STATION COUNT FOR BOTH WORLDS, COUNTED BY THE GATHERER (tallies.ts; JJ: "I would assume the counting comes from the
// gatherer. And it's just interpretation on our side when it's converted for TNI."): taken whole at the start, then what
// changed each second; the default source's snapshot brings it back meanwhile
const counts = lanes[SOURCE].mem.counts;
lanes[SOURCE === "file" ? "contract" : "file"].mem.counts = counts;
fileStart.counts = counts;
// AND HOW LONG EACH STATION'S CALLS RUN (runs.ts, the long-running overlay's data), from the same tallies
const callRuns = new Runs((p) => reader.placeOf(p));
const tallies = new TalliesFeed((path) => getText(`${GATHERER_URL}${path}`, 5000), counts, callRuns);
// AND THE ONE SPEND ATTRIBUTION, FROM THE STREAM (overlay 8; attribution.ts, power.ts): fed each event as the follower reads
// it, settling at the event's own time, so a restart's replay of the stream's last hours rebuilds its last two
const spend = new Attribution((p) => reader.placeOf(p));
// (and each event applied asks for its count, `behind`: the tallies' second-by-second poll alone left a new station a
// second without one)
// (the calls and turns of the same two hours, fed after the attribution has placed each call: spike.ts)
const trail = new Trail((e) => spend.stationsOf(e));
const feeding = countFollowed(follower, { event: (e) => { spend.fed(e); trail.fed(e); tallies.behind(e.seq); }, snapshot: (s) => spend.snapshot(s) });
// THE FOLLOWER READS ONLY THE HOURS ITS BUILDER LOOKS BACK: the counts and runs no longer need the kept week
follower.fromS = BG_MAX_S;
// AND EACH REPO FLOOR'S GIT CHART (overlay 9; gitchart.ts): its log read once a minute off the request path, by the roots the
// reader has met
const gitFacts = new GitFacts(() => reader.repoRoots());
// AND EACH REPO FLOOR'S STATE BESIDE IT (gitstate.ts): every worktree an agent worked in, its `git status` once a minute
const gitState = new GitState(() => reader.metRoots());
if (!DEMO) {
  // (the tallies each second: whole the first time, then what changed)
  void tallies.poll();
  setInterval(() => void tallies.poll(), 1000).unref();
  if (SOURCE === "file") follower.holdUntil(Date.now() / 1000);
  follower.start();
}
// (never on a demo: demo.ts snapshotSaver)
const saveTick = snapshotSaver(DEMO, (mem: ReturnType<typeof newWorldMemory>, t: number) => saveSnapshot(SNAPSHOT, mem, t), console.error);
setInterval(() => saveTick(lanes[SOURCE]), SNAPSHOT_MS).unref();
// `warm`: a warm-up document, built with no Command Bridge facts (a past second's lanes, liaisons and voice can't be known).
// It dates the next one and steps the world, but is never served (the slow AC2 check: asked within a second of the
// warm-up's last second, /agents served it, and a lane only Command Bridge names was missing)
let built: { doc: AgentState; body: string; warm?: boolean } | null = null;

// THE FILE'S WORLD WARMS UP TOO (AC11 chunk 2): stepped only from the documents read after a
// start, it knew nothing of the 10 minutes the contract's world was warmed through, and a lane thinking at its last station
// stood at the cafe in it. The gatherer keeps the file side's documents of those minutes (`DocRing`, its /agents?since=):
// at a start they step the file's world, oldest first. A gatherer not up yet, or still on its first document, is asked
// again; past FILE_WARM_WAIT_MS, or with none to give, the file's world goes on from what it reads, as before.
// ...NEVER EMPTY WHILE IT WAITS (held back, the file's world drew nothing for up to 15 s after a restart,
// where it had drawn at once): meanwhile it is stepped as before, from its starting memory, and the documents read are
// kept (`fileWaiting`). When the history comes, the world is made again from that starting memory (`fileStart`): the
// history, then the documents read meanwhile, in time order. The gatherer is normally up already, so the wait is short;
// this is for both starting together
const FILE_WARM_S = 600, FILE_WARM_WAIT_MS = 15_000;
let fileWaiting: AgentState[] | null = [];
function getText(url: string, ms: number): Promise<{ status: number; text: string }> {
  return new Promise((ok, no) => {
    const req = get(url, (r) => { let b = ""; r.setEncoding("utf8").on("data", (c) => { b += c; }).on("end", () => ok({ status: r.statusCode ?? 0, text: b })); });
    req.setTimeout(ms, () => req.destroy(new Error(`no answer in ${ms} ms`)));
    req.on("error", no);
  });
}
async function warmFileWorld(): Promise<void> {
  const t0 = Date.now(), from = t0 / 1000 - FILE_WARM_S, end = t0 + FILE_WARM_WAIT_MS;
  try {
    for (;;) {
      const r = await getText(`${GATHERER_URL}/agents?since=${from}`, 5000).catch(() => null);
      if (r?.status === 200) {
        const read = fileWaiting ?? [], history = (JSON.parse(r.text) as AgentState[]).filter((d) => !read.some((x) => x.t === d.t));
        // (the history and what was read meanwhile, one document a time, oldest first; a time in both, the one read)
        const docs = [...history.map((d) => ({ d, warm: true })), ...read.map((d) => ({ d, warm: false }))].sort((a, b) => a.d.t - b.d.t);
        const lane = { mem: fileStart, t: -Infinity, last: null as World | null };
        for (const { d, warm } of docs) {
          if (d.t <= lane.t) continue;
          if (warm) logDoc("file", d, true);
          lane.last = step(lane.mem, d, ROSTER, CAST); lane.t = d.t; logWorld("file", d.t, lane.last);
          // (a pair's file world is the one made again)
          const s = seen.find((e) => e.doc.t === d.t);
          if (s) s.world = lane.last;
        }
        if (lane.last) { lanes.file.mem = lane.mem; lanes.file.last = lane.last; lanes.file.t = lane.t; }
        console.error(`tni: the file's world warmed after ${Date.now() - t0} ms: ${history.length} documents of history, ${read.length} read meanwhile`);
        return;
      }
      if (Date.now() > end) { console.error(`tni: the file's world not warmed: ${r ? `/agents?since= answered ${r.status}` : "no gatherer"} in ${FILE_WARM_WAIT_MS} ms`); return; }
      await new Promise((ok) => setTimeout(ok, 250));
    }
  } catch (e) { console.error(`tni: the file's world not warmed: ${(e as Error).message}`); }
  finally { fileWaiting = null; }
}
// (never on a demo: it asks the live gatherer for its history. Ungated before the guard, a demo server held the
// live last 10 minutes of documents; tests/demo-guard.test.ts holds every live read behind the gate)
if (!DEMO) void warmFileWorld();

/**
 * Both documents as of now: the gatherer's file, and the contract's. Each new one steps its own world. With the file the
 * setting (4b, the comparison), the contract's is built at the file's own times (the same document times, FR16), or a
 * second at a time when the file is gone. With the contract the setting it is built whenever the stream has moved (at most
 * every BUILD_MS): it waits for nothing but the stream, not for the file's once-a-second write (NFR4). The contract's waits
 * for the follower to catch up (seconds: `/entities?totals=0` answers during the gatherer's rebuild); until then it is a 503.
 */
const BUILD_MS = 200;
let builtSeq = -1;
/** Whether the stream had read at or past the built document's time when it was built (`coverage`); false: built anyway. */
let builtCovered = true;
/** What building the contract's document costs (NFR5, 50 ms): each build's wall time, the document and its JSON. */
let buildMs = { n: 0, last: 0, max: 0, total: 0 };
/** Each live world made, for a /world ask or a push: how many, and this process's own time on each. */
let worldMs: Tally = { n: 0, last: 0, max: 0, total: 0 };
let pair: { t: number; seq: number; covered: boolean; contract: AgentState; file: AgentState; worlds: { contract: World; file: World } } | null = null;
/** The file documents seen, oldest first, each with the file's world as stepped at it: with the file the setting, the
 * contract is built at one of them (`pairTarget`), and the pair is that one. */
const SEEN_KEPT = 15;
const seen: { doc: AgentState; world: World }[] = [];
function current(): { file: ReturnType<typeof readAgentState>; contract: { doc: AgentState; body: string } | null } {
  const now = Date.now() / 1000, file = readAgentState(agentStatePath(), now);
  const fileDoc = "error" in file ? null : file.doc;
  // (each new file document steps the file's own world, kept beside it for the pair; and kept while its warm-up waits, to be
  // stepped again after the history: `warmFileWorld`)
  if (fileDoc && fileDoc.t > lanes.file.t) {
    fileWaiting?.push(fileDoc);
    logDoc("file", fileDoc); lanes.file.last = step(lanes.file.mem, fileDoc, ROSTER, CAST); lanes.file.t = fileDoc.t; logWorld("file", fileDoc.t, lanes.file.last);
    seen.push({ doc: fileDoc, world: lanes.file.last });
    if (seen.length > SEEN_KEPT) seen.shift();
  }
  // WITH THE FILE THE SETTING, BUILT AT THE NEWEST FILE DOCUMENT THE STREAM'S READ COVERS (`pairTarget`, AC11),
  // so what that file read is all in the stream (`coverage`); READ_MAX_S behind, the newest, built
  // anyway and the pair marked uncovered. The follower is held at that document's time: the stream as of it
  const target = SOURCE === "file" && fileDoc ? pairTarget(seen.map((e) => e.doc.t), follower.status().readAt, built?.doc.t ?? -Infinity) : null;
  if (SOURCE === "file") {
    if (target) follower.holdUntil(target.t);
    else follower.holdUntil(fileDoc ? fileDoc.t : Infinity);       // (none newer than the last built, or no file: as before)
  }
  const seq = follower.status().seq;
  const warm = built?.warm === true;
  const t = SOURCE === "contract" ? (warm || seq !== builtSeq || !built || now - built.doc.t >= 1 ? now : -Infinity) : target ? target.t : fileDoc ? fileDoc.t : Math.floor(now);
  // (after a warm-up document, a live one is built at once, at its second or later: the warm one is never what's served)
  // (and none before Command Bridge's status has answered once: until then the bridge's null is "not asked yet")
  const read = SOURCE !== "file" || !fileDoc || !target ? "covered" : target.read;
  let replaced = false;
  const bridge = bridgeNow(now);
  if (read !== "waiting" && follower.status().ready && bridgeSettled() && (!built || (warm ? t >= built.doc.t : t > built.doc.t && (SOURCE === "file" || now - built.doc.t >= BUILD_MS / 1000)))) {
    const t0 = performance.now();
    const doc = build(follower.mem, { now: t, bridge, files: (p) => reader.fileFacts(p), prev: built?.doc ?? null, coldS: COLD_S });
    replaced = warm && doc.t === built!.doc.t;
    built = { doc, body: JSON.stringify(doc) };
    logDoc("contract", doc);
    builtSeq = seq;
    builtCovered = read === "covered";
    const ms = performance.now() - t0;
    buildMs = { n: buildMs.n + 1, last: ms, max: Math.max(buildMs.max, ms), total: buildMs.total + ms };
  }
  if (built && (built.doc.t > lanes.contract.t || replaced)) { lanes.contract.last = step(lanes.contract.mem, built.doc, ROSTER, CAST); lanes.contract.t = built.doc.t; logWorld("contract", built.doc.t, lanes.contract.last); }
  // THE PAIR FOR THE COMPARISON (`GET /both`): both documents and both worlds made at one document time, the contract's from
  // the stream as of one `seq`, kept together so a reader never has to catch the two at the same wall-clock moment
  // (the file document it was built at, with the file's world as stepped at that document: not always the newest one)
  const at = built && !built.warm ? seen.find((e) => e.doc.t === built!.doc.t) : undefined;
  if (at && built && lanes.contract.t === at.doc.t && (!pair || pair.t < at.doc.t))
    pair = { t: at.doc.t, seq: builtSeq, covered: builtCovered, contract: built.doc, file: at.doc, worlds: { contract: lanes.contract.last!, file: at.world } };
  return { file, contract: built && !built.warm && contractUp() ? built : null };
}
/** THE CONTRACT ANSWERS WHILE IT IS CURRENT: caught up, and following the gatherer, or lost it under LOST_S ago (the file's
 * own staleness bound: a restarting gatherer is held through, its stream resumes by `Last-Event-ID`). */
const LOST_S = 10;
const contractUp = () => { const s = follower.status(); return s.ready && (s.connected || (s.lost !== null && Date.now() - s.lost < LOST_S * 1000)); };
/** Which one answers: the one asked for (`?source=`), else the setting's; the contract the setting but not current (no
 * gatherer to follow, not caught up, or lost), the file, named so in `X-TNI-Source`. */
const answers = (url: URL, c: { contract: unknown }): "contract" | "file" => {
  const asked = url.searchParams.get("source");
  if (asked === "contract" || asked === "file") return asked;
  return SOURCE === "contract" && !c.contract ? "file" : SOURCE;
};
const CATCHING_UP = JSON.stringify({ error: "agent state unavailable: catching up on the gatherer's stream" });
// (say which it waits on: no contract document is built until Command Bridge's search has answered)
const WAITING_ON_BRIDGE = JSON.stringify({ error: "agent state unavailable: waiting for Command Bridge's first answer (its lanes)" });
// (how far, and since when: a replay slow to start, or stalled short of the snapshot, shows here;
// once caught up, that the first document is being built)
const notYet = () => {
  const s = follower.status();
  if (s.ready && !bridgeSettled()) return WAITING_ON_BRIDGE;
  if (!s.ready && s.target === null) return CATCHING_UP;
  return JSON.stringify({ error: `agent state unavailable: ${notReady(s)}`, seq: s.seq, target: s.target, since: s.since });
};
/** Every agent of YOUR fleet, by name: `TNI_ROSTER`, a JSON file whose keys are the names (web/cast/roster.json's shape),
 * so the ones that aren't up sleep in their own beds. A fleet list, not art: the cast ships in web/cast, but whose
 * characters sleep here is yours, so a stranger's bunks stay empty. Read once: a new name takes a restart. */
/** The cast this copy can draw (./faces.ts): the characters web/cast/colony.json names and the ones whose HD sprites are
 * here, so an agent with no character of its own is given one of them as its face, the HD ones first. Read once. The live
 * world's alone: a fixture's world (`?agents=`, the demo) is a made-up team already named, and keeps the look it was made with. */
const CAST: Cast = (() => {
  try { return castFrom(readFileSync(join(WEB, "cast", "colony.json"), "utf8"), hasHd); } catch { return NO_CAST; }
})();
const ROSTER: string[] = (() => {
  const file = process.env.TNI_ROSTER;
  try { return file ? Object.keys(JSON.parse(readFileSync(file, "utf8"))) : []; } catch { return []; }
})();
// THE DOCUMENTS ARE MADE WHETHER ANYONE ASKS OR NOT (spec 005 stage 4, a 14 s miss): the builder dates a change of activity
// by the first document that sees it, as `gather` does at its tick. Built only when asked, a flip between two asks was
// dated at the second (a live check's samples 18 s apart, a hidden page that stops polling). Every TICK_MS, the page's own poll
// rate, so each of the file's documents is paired and the stream's are built at most BUILD_MS late
const TICK_MS = 250;
if (!DEMO) setInterval(() => { try { current(); } catch { /* the next tick, or the next ask, tries again */ } }, TICK_MS);

/** `?agents=<name>` (FR7): an agent-state fixture through the transform, here, so the page never holds its rules (stage 4).
 * Its roster, if it has one, is `web/fixtures/roster/<name>.json` (generic names, TC3). */
function fixtureWorlds(name: string): World[] | null {
  if (!/^[\w-]+$/.test(name)) return null;
  // a demo world (`scripts/demo_world.py`) beside the test fixtures, in its own folder: a film, not a case to hold
  const demo = join(WEB, "fixtures", "demo");
  const file = [join(FIXTURES, `${name}.json`), join(demo, `${name}.json`)].find(existsSync);
  if (!file) return null;
  const docs = JSON.parse(readFileSync(file, "utf8"));
  const rosterFile = file.startsWith(demo) ? join(demo, `${name}.roster.json`) : join(WEB, "fixtures", "roster", `${name}.json`);
  return transform(Array.isArray(docs) ? docs : [docs], existsSync(rosterFile) ? JSON.parse(readFileSync(rosterFile, "utf8")) : []);
}


// (the reader's first look at the logs, the slow one, comes AFTER the bind and in slices: `reader.firstLook`, in listen's callback)
const FIRST_LOOK_SLICE = 16 << 20;

// THE GATHERER RUNS WHOEVER STARTS FIRST (spec 002 FR12): TNI or Command Bridge starts it, and one already running makes
// this one exit at once. Detached, so it outlives this server and the other reader keeps its agent state. NO WINDOW, EVER
// (JJ: "Why does TNI have to open a new window to run?"): hidden, its output appended to a log beside the file
// it writes
const GATHERER = join(dirname(fileURLToPath(import.meta.url)), "agents.js");
if (!DEMO && existsSync(GATHERER)) {
  let startedAt = 0;
  // (`succeeds`: started before the old one leaves, so it waits for the port instead of exiting: agents-main.ts `bindAgain`)
  const startGatherer = (succeeds = false) => {
    startedAt = Date.now();
    const log = join(dirname(agentStatePath()), "tni-agents.log");
    mkdirSync(dirname(log), { recursive: true });
    const out = openSync(log, "a");
    const env = succeeds ? { ...process.env, TNI_GATHERER_SUCCEEDS: "1" } : process.env;
    const g = spawn(process.execPath, [GATHERER, ...gathererArgs(process.env)], { detached: true, stdio: ["ignore", out, out], windowsHide: true, env }).on("error", () => {});
    g.unref();
    closeSync(out);
    console.error(`tni: started the gatherer, pid ${g.pid}, its output in ${log} (${succeeds ? "it takes the port once the old one leaves" : "it exits at once if one is running"})`);
  };
  // AN OLDER GATHERER OF THIS FILE IS REPLACED (replace.ts): ours started first, as its successor, then the old one asked
  // to leave or, from before it could be asked, stopped; with none to replace, ours as before. Another checkout's gatherer
  // is left running
  let succeeded = false;
  void replaceOld({ file: GATHERER, mtimeMs: statSync(GATHERER).mtimeMs }, liveMachine(GATHERER_URL), () => { succeeded = true; startGatherer(true); })
    .catch((e) => console.error(`tni: replacing an older gatherer failed: ${(e as Error).message}`))
    .finally(() => { if (!succeeded) startGatherer(); });
  // AND AGAIN WHENEVER NONE HOLDS THE PORT (servers.ts `startsAgain`): a gatherer leaves with its last server, so one
  // found running at this start may be at the end of its grace and gone before this server has followed it
  if (startsItsOwn(process.env)) setInterval(() => {
    try { if (startsAgain(follower.status().refused !== null, (Date.now() - startedAt) / 1000)) startGatherer(); } catch { /* the next look tries again */ }
  }, 1000).unref();
}

// what the page showed: pushed by the page each few seconds, kept in memory for FRAMES_S, and never more than
// FRAMES_MAX of them or FRAMES_MAX_BYTES of image, whoever sends them (./guard.ts keptFrames)
const FRAMES_S = 900, MAX_BODY = 8_000_000, FRAMES_MAX = 600, FRAMES_MAX_BYTES = 64_000_000;
let frames: { t: number; jpeg?: string }[] = [];
// (the names this server answers to, set once it has bound, since `--port 0` binds a port the system picks: ./guard.ts)
let hosts = allowedHosts(port, (process.env.TNI_ALLOW_HOSTS ?? "").split(","));

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((ok, no) => {
    let body = "";
    req.on("data", (c) => { body += c; if (body.length > MAX_BODY) { no(new Error("too large")); req.destroy(); } });
    req.on("end", () => ok(body));
    req.on("error", no);
  });
}

function framesAt(url: URL, res: ServerResponse) {
  const at = url.searchParams.has("t") ? Number(url.searchParams.get("t")) : Infinity;
  const near = <T extends { t: number }>(list: T[]) => list.reduce<T | null>((b, f) => (!b || Math.abs(f.t - at) < Math.abs(b.t - at) ? f : b), null);
  if (url.searchParams.has("image")) {
    const f = near(frames.filter((x) => x.jpeg));
    if (!f) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "Content-Type": "image/jpeg" }).end(Buffer.from(f.jpeg as string, "base64"));
    return;
  }
  const f = near(frames);
  res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ kept: frames.length, oldest: frames[0]?.t ?? null, newest: frames.at(-1)?.t ?? null, frame: f ? { ...f, jpeg: undefined } : null }));
}

// (a route that throws is that request's 500 and a line in the log, never the server's end: ./request.ts guarded)
/** THE LIVE WORLD, AS /world AND /world/stream ANSWER IT: a 503 while its source has none, else the stepped world with the
 * voice of this moment folded in, and its overlays. */
type Live = { status: 503; from: "file" | "contract"; body: string }
  | { status: 200; from: "file" | "contract"; now: number; stepped: World; world: World; fallback: unknown; body: string };
async function liveWorld(url: URL): Promise<Live> {
  // THE WORLD'S OWN WORK IS TIMED HERE, ON THE SERVER (`worldMs`, in /follow beside `buildMs`): what this process does to
  // make one live world, the wait for the voice read left out (./own-time.ts)
  const own = ownTime();
  const c = current(), from = answers(url, c), lane = lanes[from];
  if (from === "file" && "error" in c.file) return { status: 503, from, body: JSON.stringify({ error: c.file.error }) };
  if (from === "contract" && (!c.contract || !lane.last)) return { status: 503, from, body: notYet() };
  // the world steps once a second; its radios are redone from the voice of this moment, so talking keeps time with the clip,
  // and it says what time this moment is, so the page meets each move's arrival on its own clock
  own.pause();
  const v = await voiceNow(), now = Date.now() / 1000;
  own.resume();
  // (from the file though the contract is the setting: said in the world, for the checks and agents, never on the page)
  const askedFor = url.searchParams.get("source");
  const fallback = fallbackOf(SOURCE, from, follower.status(), askedFor === "file" || askedFor === "contract" ? askedFor : null);
  // (`?peek=1`: what the page would get now, changing nothing, so a check or a diagnostic watching /world doesn't set the
  // timing the page then gets: a move and a meeting's walk are dated from when first served, e2e's walker
  // diagnostics; `withVoice`'s read-only peek)
  const peek = url.searchParams.has("peek");
  // (and the overlays of the stepped world, made once for it: `overlaysOf`)
  const stepped = lane.last!, world = withVoice(lane.last!, lane.mem, v, now, lane.heard, lane.served, peek);
  const made: Live = { status: 200, from, now, stepped, world, fallback, body: JSON.stringify({ ...world, ...overlaysOf(lane.last!), ...(fallback ? { fallback } : {}) }) };
  worldMs = tallied(worldMs, own.end());
  return made;
}

/** THE WORLD PUSHED (`GET /world/stream`, ./push.ts): the pages that follow it, by the source they asked for (`?source=`),
 * each group served by one making of the world per PUSH_MS, sent only when it changed. The pump runs only while a page
 * follows. A world is first served when it is pushed, so a move or a walk is dated from that moment, as a poll dates it. */
const followers = new Map<string, { url: URL; pages: Set<ServerResponse>; joined: Set<ServerResponse>; pushes: Pushes }>();
let pump: ReturnType<typeof setInterval> | null = null;
async function pushAll(): Promise<void> {
  for (const [key, g] of followers) {
    if (!g.pages.size) { followers.delete(key); continue; }
    const a = await liveWorld(g.url);
    if (a.status === 503) continue;                       // (none yet: the stream waits, the page keeps its last picture)
    const what = g.pushes.decide(pushKey(a.stepped, a.world, a.fallback), Date.now());
    if (!what && !g.joined.size) continue;
    // (a page that has just joined gets this world whatever was decided; the pages already following get it only when
    // it changed: resetting the group for a newcomer sent each of them the world they already had)
    const event = worldEvent(a.now, a.body);
    for (const page of g.pages) {
      if (g.joined.delete(page) || what === "world") page.write(event);
      else if (what === "keepalive") page.write(KEEPALIVE);
    }
  }
  if (!followers.size && pump) { clearInterval(pump); pump = null; }
}
let pushing = false;
const tick = () => { if (pushing) return; pushing = true; void pushAll().catch((e) => console.error(`tni: /world/stream: ${(e as Error).message}`)).finally(() => { pushing = false; }); };
function follow(url: URL, req: IncomingMessage, res: ServerResponse): void {
  const key = url.searchParams.get("source") ?? "";
  let g = followers.get(key);
  if (!g) followers.set(key, (g = { url, pages: new Set(), joined: new Set(), pushes: new Pushes() }));
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", "X-Accel-Buffering": "no" });
  res.write(KEEPALIVE);
  g.pages.add(res);
  // (a page joining gets the world at once, not at the next change, and only it: pushAll)
  g.joined.add(res);
  req.on("close", () => { g!.pages.delete(res); g!.joined.delete(res); });
  pump ??= setInterval(tick, PUSH_MS);
  tick();
}

const server = createServer(guarded("tni", async (req, res) => {
  // (a target that can't be read is a 400, never a throw here: ./request.ts)
  const asked = target(req.url);
  if (!asked) { res.writeHead(400, { "Content-Type": "text/plain" }).end("bad request: the path can't be read\n"); return; }
  const { url, path } = asked;
  if (!mayAsk({ host: req.headers.host, origin: req.headers.origin }, hosts)) {
    res.writeHead(403, { "Content-Type": "text/plain" }).end("refused: this server answers only to 127.0.0.1 and localhost (TNI_ALLOW_HOSTS adds more)\n");
    return;
  }
  const demo = DEMO ? demoAnswer(path, url.searchParams, Date.now() / 1000) : null;
  if (demo) {
    res.writeHead(demo.status, { "Content-Type": "application/json", "Cache-Control": "no-store", ...(demo.location ? { Location: demo.location } : {}) }).end(demo.body);
  } else if (path === "/frames" && req.method === "POST") {
    try {
      frames.push(...JSON.parse(await readBody(req)));
      frames = keptFrames(frames, Date.now() / 1000, FRAMES_S, FRAMES_MAX, FRAMES_MAX_BYTES);
      res.writeHead(204).end();
    } catch { res.writeHead(400).end(); }
  } else if (path === "/frames") {
    framesAt(url, res);
  } else if (path === "/build") {
    // what's on disk now: the page reloads itself when this changes
    const stamp = ["app.js", "index.html"].map((n) => statSync(join(WEB, n)).mtimeMs).join("-");
    res.writeHead(200, { "Content-Type": "text/plain", "Cache-Control": "no-store" }).end(stamp);
  } else if (path === "/state") {
    if (Date.now() - cached.at > STATE_TTL_MS) cached = { at: Date.now(), body: JSON.stringify(await reader.state(undefined, await voiceNow(), readFleet())) };
    res.writeHead(200, { "Content-Type": "application/json" }).end(cached.body);
  } else if (path === "/agents") {
    // the contract's document (FR16: named in X-TNI-Source); `?source=file` the gatherer's file as it wrote it, too old is no
    // agent state, said so, never one derived here
    const c = current(), from = answers(url, c);
    if (from === "contract" && !c.contract) res.writeHead(503, { "Content-Type": "application/json", "X-TNI-Source": "contract" }).end(notYet());
    else if (from === "contract") res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store", "X-TNI-Source": "contract" }).end(c.contract!.body);
    else if ("error" in c.file) res.writeHead(503, { "Content-Type": "application/json", "X-TNI-Source": "file" }).end(JSON.stringify({ error: c.file.error }));
    else res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store", "X-TNI-Source": "file" }).end(c.file.body);
  } else if (path === "/both") {
    // the comparison's pair (spec 005 AC16): with the file the setting the contract's is built at the file's own times, so
    // there is one each second; with the contract the setting it is built on its own clock, and there is none
    current();
    if (!pair) res.writeHead(503, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "no pair yet: the follower is catching up, or the contract is the setting" }));
    else res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(pair));
  } else if (path === "/follow") {
    // the contract follower's own account: its cursor, whether it caught up, its connects, resets, repeats and gaps
    // (and how Command Bridge's status was read: its `/status` requests, and whether its stream is up: `bridge`)
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify({ source: SOURCE, gatherer: GATHERER_URL, ...follower.status(), built: built?.doc.t ?? null, builtSeq, buildMs, worldMs, talliesSeq: tallies.seq, bridge: bridgeReads() }));
  } else if (path === "/world" && url.searchParams.has("contract")) {
    // a contract fixture (AC13): its documents through the builder, then the transform, then its overlays, as the live path
    // runs them (contract-fixture.ts withOverlays)
    // (built once and kept until its files change: `sceneCache`)
    let s: Scene | null = null;
    try { s = scene(url.searchParams.get("contract")!); } catch (e) { res.writeHead(500, { "Content-Type": "application/json" }).end(JSON.stringify({ error: String(e) })); return; }
    if (!s) res.writeHead(404, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "no such contract fixture" }));
    else res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(s.body);
  } else if (path === "/power" && url.searchParams.has("contract")) {
    // a scene's socket card, from the scene itself (`sceneCard`)
    sceneCard("power", url, res);
  } else if (path === "/heat" && url.searchParams.has("contract")) {
    // a scene's heat card, from the scene itself (`sceneCard`)
    sceneCard("heat", url, res);
  } else if (path === "/world" && url.searchParams.has("agents")) {
    let worlds: World[] | null;
    try { worlds = fixtureWorlds(url.searchParams.get("agents")!); } catch (e) { res.writeHead(500, { "Content-Type": "application/json" }).end(JSON.stringify({ error: String(e) })); return; }
    if (!worlds) res.writeHead(404, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "no such agent-state fixture" }));
    else res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(worlds));
  } else if (path === "/world/stream") {
    follow(url, req, res);
  } else if (path === "/world") {
    const a = await liveWorld(url);
    if (a.status === 503) { res.writeHead(503, { "Content-Type": "application/json", "X-TNI-Source": a.from }).end(a.body); return; }
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store", "X-TNI-Source": a.from, "X-TNI-Now": String(a.now) })
      .end(a.body);
  } else if (path === "/power") {
    // THE SOCKET CARD (overlay 8): one drawn station's last hour by 5 minutes, its calls and its cost a call, in the default
    // source's world (`?station=<world station key>`)
    const lane = lanes[SOURCE], station = url.searchParams.get("station");
    if (!lane.last || !station) { res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "a station, and a world built" })); return; }
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(seriesOf(lane.last, spend, station, Date.now() / 1000)));
  } else if (path === "/heat") {
    // THE HEAT CARD (overlay 7, JJ): one drawn station's or one agent's last hour of new tokens by 5 minutes, from
    // the socket card's own bucketing (`?station=<world station key>` or `?agent=<lane>`)
    const lane = lanes[SOURCE], station = url.searchParams.get("station"), agent = url.searchParams.get("agent");
    if (!lane.last || (!station === !agent)) { res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "a station or an agent, one, and a world built" })); return; }
    // ONE BUCKET OF AN AGENT'S HOUR, OPENED (`&bucket=<0..11>`, 0 the oldest, as the series runs): where its tokens
    // went, how many times each station was worked and with which tool, and the turns running in it; no text (spike.ts)
    const asked = spikeAsk(url.searchParams.get("bucket"), !!agent, url.searchParams.get("now"), Date.now() / 1000);
    if (asked.error) { res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: asked.error })); return; }
    if (asked.bucket !== null) {
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" })
        .end(JSON.stringify(spikeOf(lane.last, spend, trail, { agent: agent! }, asked.bucket, asked.now)));
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" })
      .end(JSON.stringify(heatSeriesOf(lane.last, spend, station ? { station } : { agent: agent! }, Date.now() / 1000)));
  } else if (path === "/text") {
    // WHAT ONE AGENT IS WRITING OR READING (JJ: "If I zoom in to an agent working at a station. I would like to see what
    // is being written. or read."): asked of the gatherer for that one lane and passed on as it answers, kept nowhere here
    // (src/server/text.ts). In no document, event or world: the page asks, for the agent it is zoomed in on, and only then.
    // THE CALL AT THE STATION IT STANDS AT (text-station.ts): the gatherer names that lane's last file calls, the one whose
    // station the agent is shown at is picked (the one the page draws it at, sent as `at`; the world's own without it),
    // and only that call's text is then asked for; at no such station the answer carries none, and no text was read out
    // (`at`: the station the page draws that agent at, a key of the world it was given: the call picked is the one there)
    const who = url.searchParams.get("lane"), drawnAt = url.searchParams.get("at");
    const gatherer = (more: string) => getText(`${GATHERER_URL}/text?lane=${encodeURIComponent(who ?? "")}${more}`, 2000).catch(() => null);
    const json = { "Content-Type": "application/json", "Cache-Control": "no-store" };
    const names = who ? await gatherer("") : null;
    const picked = names?.status === 200 ? callShown(answerCalls(names.text), who!, lanes[SOURCE].last, (p) => reader.placeOf(p), drawnAt) : null;
    const got = picked ? await gatherer(`&call=${encodeURIComponent(picked.call)}`) : null;
    if (!who) res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "a lane" }));
    else if (!names || (picked && !got)) res.writeHead(503, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "no gatherer to ask" }));
    else if (names.status !== 200) res.writeHead(names.status, json).end(names.text);
    else res.writeHead(200, json).end(JSON.stringify({ lane: who, text: picked && got ? textShown(answerText(got.text), picked, drawnAt) : null }));
  } else if (path === "/voice") {
    // who's live and who speaks, at most VOICE_TTL_MS old (the page reads it folded into /world now; kept for checks that read the voice alone)
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(await voiceNow()));
  } else if (path === "/cast/colony.json" && existsSync(join(WEB, "cast", "colony.json"))) {
    // (its HD list cut to the characters whose HD sprites this copy has, so the page asks for no others, static.ts castWithHd)
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-cache" })
      .end(castWithHd(readFileSync(join(WEB, "cast", "colony.json"), "utf8"), hasHd));
  } else await sendFile(req, res, WEB, path === "/" ? "/index.html" : path);
}, console.error));
// THE SAME PAGE ON ONE ADDRESS OF YOUR OWN NETWORK, TO LOOK AT ONLY (./lan.ts `lanListener`): asked for with TNI_LAN, never
// on a demo. A listener of its own, in front of this one's routes: what it refuses never reaches them
const LAN = DEMO ? null : (() => { try { return lanAddress(); } catch (e) { console.error(`tni: ${(e as Error).message}`); return process.exit(2); } })();
// (`--port 0`: a port the system picks, named in the start line, as the gatherer's TNI_AGENTS_PORT=0)
server.listen(port, "127.0.0.1", () => {
  const bound = (server.address() as AddressInfo).port;   // (the port bound, not the one asked: --port 0 binds a free one)
  hosts = allowedHosts(bound, (process.env.TNI_ALLOW_HOSTS ?? "").split(","));
  if (LAN) lanListener(server, LAN, bound, join(dirname(agentStatePath()), "tni-lan-token"), console.error, (own) => hosts.add(own));
  console.log(`http://127.0.0.1:${bound}/`);
  console.error(listenLine(T0, Date.now(), bound));
  // THE READER WARMS AFTER THE BIND, A SLICE AT A TIME (restarts: 9.6-17.5 s between node up and listening,
  // the loop held by one synchronous scan of the week's logs): bound first, so a restart answers at once, and FIRST_LOOK_BYTES
  // a slice, the loop given back between, so it keeps answering while the logs are read. FIRST_LOOK_SLICE, not the gatherer's
  // 2 MB: a busy week runs past a gigabyte of logs, read at ~70 MB/s, and each scan lists and stats every log again (TNI's
  // reader has no fs cache), so 2 MB slices took over a minute; 16 MB blocks ~0.25 s a slice
  if (!DEMO) {
    const w0 = Date.now();
    void reader.firstLook(FIRST_LOOK_SLICE).then((n) => console.error(`tni: the reader's first look took ${n} scans, done ${Date.now() - w0} ms after the bind`),
      (e: Error) => console.error(`tni: the reader's first look failed: ${e.message}`));
  }
});
// (a port still held, by the server a restart stopped a moment ago, fails the bind: said with its time, not just a stack)
server.on("error", (e: NodeJS.ErrnoException) => { console.error(`tni: listen failed on ${port} at ${new Date().toISOString()}: ${e.code ?? e.message}`); process.exit(1); });
