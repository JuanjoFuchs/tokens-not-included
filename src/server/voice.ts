// The optional link to a running Command Bridge, read-only: who is live, who is speaking, and each agent's working or
// idle. No Command Bridge on this machine: null, and everything else works from the reader alone.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { posix, win32 } from "node:path";
import { bridgeFrom, heldSource, type Bridge } from "./agents.js";
import { programAt } from "./program.js";
import type { Fleet, Voice } from "./reader.js";

// /fleet/state is git + file IO over there: under load a read can take seconds, or fail for a while. A slow read isn't Command Bridge gone: its last word holds for FLEET_HOLD_MS, past IDLE_GRACE_S in
// model.ts, or every lane the reader's own rule calls otherwise flips together and walks to the coffee
export const RETRY_MS = 15_000;
const FIND_GIVE_UP_MS = 180_000, FLEET_TTL_MS = 5000, FLEET_HOLD_MS = 60_000, FLEET_TIMEOUT_MS = 5000;
// WHO SPEAKS, WITHIN A SECOND (JJ: "the animations are behind the reality on Command Bridge"): /status is one
// small HTTP read over there (80-250 ms measured under load), asked at most this often however many pages poll /voice.
// UNDER the page's 250 ms poll: at 300 against a 300 ms poll, one poll in two got the last answer, so it really read
// every 300-600 ms, missed a 0.5 s burst of the user's voice and, behind the /tni/ tab's slower hops, ended the user's speaking 1.7 s late
export const VOICE_TTL_MS = 200;

/** `speakers`: the lanes Command Bridge calls `speaking`, from a clip going out to its `played` receipt (`lane_states`); never
 * `speech_pending`, which is the user's own words closed and still in transcription. `leads`: the liaisons (`status.liaisons`). */
export function parseVoice(snap: any): Voice {
  const leads = snap?.liaisons && typeof snap.liaisons === "object" ? Object.keys(snap.liaisons) : [];
  const states: Record<string, unknown> = snap?.lane_states && typeof snap.lane_states === "object" ? snap.lane_states : {};
  const speakers = Object.keys(states).filter((lane) => states[lane] === "speaking").sort();
  return { live: snap?.lane ?? null, speakers, heSpeaks: !!snap?.user_speaking || !!snap?.speech_active, leads };
}

/** The voice at most `ttlMs` old: a stale ask waits for one fresh read, which every ask in the meantime shares. */
export function voiceSource(get: () => Promise<Voice | null>, ttlMs = VOICE_TTL_MS, clock: () => number = Date.now): () => Promise<Voice | null> {
  let at = -Infinity, last: Voice | null = null, flight: Promise<Voice | null> | null = null;
  return () => {
    if (clock() - at < ttlMs) return Promise.resolve(last);
    flight ??= get().then((v) => { last = v; at = clock(); return v; }).finally(() => { flight = null; });
    return flight;
  };
}

/** `/fleet/state` -> who it calls working, idle or off (closed); a lane it can't call isn't in the result. */
export function parseFleet(snap: any): Fleet {
  const out: Fleet = {};
  for (const [lane, v] of Object.entries<any>(snap?.lanes ?? {})) if (v?.state === "working" || v?.state === "idle" || v?.state === "off") out[lane] = v.state;
  return out;
}

/** The last answer, at once; a slow Command Bridge is asked in the background, at most once per `ttlMs`, and never holds up /state. It counts as gone once no read has landed for `holdMs`. */
export function fleetSource(get: () => Promise<any>, ttlMs = FLEET_TTL_MS, clock: () => number = Date.now, holdMs = FLEET_HOLD_MS): () => Fleet | null {
  let at = -Infinity, good = -Infinity, busy = false, lanes: Fleet | null = null;
  return () => {
    if (!busy && clock() - at >= ttlMs) {
      busy = true; at = clock();
      get().then((s) => { lanes = parseFleet(s); good = clock(); }, () => { if (clock() - good >= holdMs) lanes = null; }).finally(() => { busy = false; });
    }
    return lanes;
  };
}

/** Command Bridge's own word on each agent, so the two pages can't disagree (JJ). */
export const readFleet = fleetSource(async () => {
  const at = live.base();
  if (!at) throw new Error("no Command Bridge");
  const u = new URL(at);
  u.pathname = "/fleet/state";
  const r = await fetch(u, { signal: AbortSignal.timeout(FLEET_TIMEOUT_MS) });
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
});

// THE SEARCH'S GUARDIAN: `command-bridge status` runs under a small node process tied to this one by
// its IPC channel. When the search is given up (the channel closed), or this process dies however it dies (a hard kill
// runs no handler here, but it closes the channel), the guardian kills the search's whole tree and exits. Killing the
// shell alone left its child running: one orphan per search given up, outliving the gatherer.
const GUARD = `const cp=require("child_process"),w=process.platform==="win32";
const c=cp.spawn(process.argv[1],["status"],{shell:w,detached:!w,windowsHide:true,stdio:["ignore","pipe","ignore"]});
let out="";c.stdout.on("data",(d)=>{out+=d});
const kill=()=>{try{if(w)cp.execFileSync(require("path").join(process.env.SystemRoot||"C:\\\\Windows","System32","taskkill.exe"),["/pid",String(c.pid),"/T","/F"],{stdio:"ignore",windowsHide:true});else process.kill(-c.pid,"SIGKILL")}catch{}process.exit(0)};
process.on("disconnect",kill);
c.on("error",()=>process.exit(0));
c.on("close",()=>{if(process.connected)process.send(out,()=>process.exit(0));else process.exit(0)});`;

/** Command Bridge RESTARTING (`code: server_restarting`, exit 4): a planned restart, for as long as one can take, 180 s at
 * most, then it reads as down. `until`: when its mark lapses, epoch ms, or null if it didn't say. */
export interface Restarting { restarting: true; until: number | null }
export type Found = string | null | Restarting;

/** What `command-bridge status` printed: its url; Restarting, which is "still looking", not "none"; null for no server or
 * anything unreadable. The restart answer has no url, and taking that for none dropped the lanes only Command
 * Bridge names on every restart. */
export function statusAnswer(out: string): Found {
  let j: any;
  try { j = JSON.parse(out); } catch { return null; }
  if (j?.code === "server_restarting") return { restarting: true, until: Number.isFinite(j.until) ? j.until * 1000 : null };
  return typeof j?.url === "string" && j.url ? j.url : null;
}

/** Where Command Bridge says it is (statusAnswer). NO SHORT TIMEOUT: readers never wait on this
 * (FIND_DEADLINE_MS bounds them), so it runs to its answer; a 5 s kill made every search of a slow Command Bridge die and
 * start again, and its facts never came. Only a search hung for minutes is given up.
 * `giveUp`: after that many ms, or when the caller's promise settles: a caller that must give up at a moment of its own
 * choosing (a test, once it has seen the search's process running) says when, rather than race a timer against a
 * process's start. */
export function findServer(giveUp: number | Promise<unknown> = FIND_GIVE_UP_MS): Promise<Found> {
  // (on Windows its launcher is a .cmd, run through the shell, so its path is quoted; not on PATH: not installed)
  const at = programAt("command-bridge", [".cmd"]);
  if (at === null) return Promise.resolve(null);
  const cmd = process.platform === "win32" ? `"${at}"` : at;
  return new Promise((ok) => {
    let guard: ChildProcess;
    // (detached: on Windows libuv puts a child in a job killed with this process, so a guardian in it died before it could
    // act, while the search's grandchild, free to break away from the job, lived on)
    try { guard = spawn(process.execPath, ["-e", GUARD, cmd], { stdio: ["ignore", "ignore", "ignore", "ipc"], windowsHide: true, detached: true }); } catch { ok(null); return; }
    const stop = () => { if (guard.connected) guard.disconnect(); ok(null); };
    const timer = typeof giveUp === "number" ? setTimeout(stop, giveUp) : null;
    if (typeof giveUp !== "number") void giveUp.then(stop, stop);
    const done = (found: Found) => { if (timer) clearTimeout(timer); ok(found); };
    guard.on("message", (out) => done(statusAnswer(String(out))));
    guard.on("exit", () => done(null));
    guard.on("error", () => done(null));
  });
}

/** WHERE COMMAND BRIDGE IS, AS THIS MACHINE SAYS (`TNI_BRIDGE`): unset or `auto` searches for it, `off` never asks, and
 * a URL (with its token) is that server, with no search. Any other value is refused at start, never guessed. */
export type BridgeSetting = { kind: "auto" } | { kind: "off" } | { kind: "url"; url: string };
export function bridgeSetting(value: string | undefined): BridgeSetting {
  const v = (value ?? "").trim();
  if (!v || v.toLowerCase() === "auto") return { kind: "auto" };
  if (v.toLowerCase() === "off") return { kind: "off" };
  let u: URL | null = null;
  try { u = new URL(v); } catch { /* refused below */ }
  if (u && (u.protocol === "http:" || u.protocol === "https:")) return { kind: "url", url: v };
  throw new Error(`TNI_BRIDGE is "${v}": it takes auto, off, or Command Bridge's URL with its token`);
}

/** Whether `name` is a command on PATH, by looking in its folders: no process. On Windows each PATHEXT extension. */
export function onPath(name: string, env: Record<string, string | undefined> = process.env, platform: string = process.platform,
                       exists: (path: string) => boolean = existsSync): boolean {
  const win = platform === "win32";
  const dirs = (env.PATH ?? env.Path ?? "").split(win ? ";" : ":").filter(Boolean);
  const exts = win ? (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean) : [""];
  const join = win ? win32.join : posix.join;
  return dirs.some((d) => exts.some((e) => exists(join(d, name + e))));
}

/** A MACHINE WITHOUT COMMAND BRIDGE SPAWNS NOTHING: the search (`command-bridge status`, a node guardian and a Python
 * each time) runs only once the command is on PATH. Without it, none at once, and PATH is looked at again only every
 * PATH_RECHECK_MS, so one installed later is found. A search every RETRY_MS on a machine that has none was two processes
 * per reader every 15 s, forever. */
export const PATH_RECHECK_MS = 300_000;
export function finder(setting: BridgeSetting, { onPath: there, search, now = Date.now }: { onPath: () => boolean; search: () => Promise<Found>; now?: () => number }): () => Promise<Found> {
  if (setting.kind === "off") return async () => null;
  if (setting.kind === "url") return async () => setting.url;
  let lookAgain = -Infinity;
  return async () => {
    if (now() < lookAgain) return null;
    if (!there()) { lookAgain = now() + PATH_RECHECK_MS; return null; }
    lookAgain = -Infinity;
    return search();
  };
}

// FINDING IT HAS A DEADLINE (spec 005 tick-apart): `command-bridge status` took 28 s once, a Command Bridge just
// restarted, and the first agents.json waited on it. On Windows the exec's own timeout doesn't hold: killing the
// shell leaves its child holding the pipe. Past the deadline the answer is "none yet"; the search goes on, and what it
// finds is used from the next read on
export const FIND_DEADLINE_MS = 1500;
/** WHILE COMMAND BRIDGE RESTARTS, WATCH FOR IT WITHOUT A PROCESS (exit 4). Each search is a
 * `command-bridge status` Python; re-run every 2 s it cost ~90 per reader per restart. So the address it last answered on
 * is probed at `/health` (a plain fetch: no token, no process) every RESTART_PROBE_MS, and the search runs again only when
 * that answers, or at the latest RESTART_SEARCH_MS on (never past the restart's own `until`), in case it came back
 * elsewhere. */
export const RESTART_PROBE_MS = 2000, RESTART_SEARCH_MS = 15_000;
/** BUSY HAS A BOUND: `/status` failing while `/health` answers is still looking only this long from the last
 * good `/status`, then none, so heldSource stops showing old lanes as current. The same 180 s Command Bridge gives a
 * restart (its RESTART_MARK_S). No search either way: the address is the right one; it answers again or it doesn't. */
export const BUSY_MAX_MS = 180_000;

/** A COMMAND BRIDGE INSTALLED BUT NOT RUNNING IS SEARCHED FOR LESS AND LESS OFTEN: each search is a node guardian and a
 * Python, so after the `misses`th search in a row to find none, the next waits RETRY_MS doubled that many times, up to
 * PATH_RECHECK_MS. Every 15 s for good was eight processes a minute per reader on a machine that had Command Bridge
 * installed and never ran it. A Command Bridge started again where it last answered is still found within RETRY_MS: its
 * address is probed at /health meanwhile (statusReader). */
export const downWait = (misses: number): number => Math.min(RETRY_MS * 2 ** misses, PATH_RECHECK_MS);

/** `/health` from THIS kind of server: Command Bridge says `service: "command-bridge"` and its `server_id`, random per
 * process, which `/status` also gives (no token, no secret). `id`: the one the last good `/status` gave, for
 * "the same server, only busy"; omitted, any Command Bridge, for "it is back". A body without them (another process on
 * the port, or a Command Bridge from before) proves nothing. */
export function isCommandBridge(health: any, id?: unknown): boolean {
  if (!health || typeof health !== "object" || health.service !== "command-bridge") return false;
  return id === undefined || (typeof id === "string" && health.server_id === id);
}

/** `/status` refused with an HTTP status (a 403 after a restart changed the token): only a search can fix it. Anything
 * else thrown (a timeout, a refused connection) is the server busy or gone, which `/health` tells apart. */
export class HttpStatusError extends Error {}

export interface StatusDeps {
  find: () => Promise<Found>;
  fetchStatus: (url: string) => Promise<any>;
  /** `/health`'s body at the address, or null when nothing answers: a plain fetch, never a process. */
  probe: (url: string) => Promise<any>;
  now?: () => number;
  /** The discovery's deadline for one read: `late` settles when it has passed, `done` lets go of it. FIND_DEADLINE_MS by
   * default; a test gives one it releases itself, so "past the deadline" is its act and not a timer's against a search. */
  deadline?: () => { late: Promise<void>; done: () => void };
}

const findDeadline = (): { late: Promise<void>; done: () => void } => {
  let timer: NodeJS.Timeout | undefined;
  return { late: new Promise<void>((ok) => { timer = setTimeout(ok, FIND_DEADLINE_MS); }), done: () => clearTimeout(timer) };
};

/** A running Command Bridge's `/status`, as it says it; null when none answers or the search found none; undefined ("still
 * looking": heldSource keeps the last facts) while its search runs past the deadline (under load
 * `command-bridge.cmd` outlasts it, and taking that for "none" built documents without the lanes only Command Bridge
 * names), while Command Bridge says it is RESTARTING (exit 4), and while it is up (`/health` answers) but too busy for
 * `/status`. A /status read that fails on the address it had, with `/health` not answering either, is searched again
 * rather than taken for none: a restart takes the old server down first, and only the search can tell a restart from a
 * Command Bridge that is gone. */
export function statusReader({ find, fetchStatus, probe, now = Date.now, deadline = findDeadline }: StatusDeps) {
  let at: string | null = null, lastAt: string | null = null, nextTry = 0, misses = 0, idleProbeAt = -Infinity;
  let lastId: unknown = null, busySince: number | null = null;
  let restart: { searchAt: number; probedAt: number } | null = null;
  let finding: Promise<Found> | null = null;

  const search = async (): Promise<Found | undefined> => {
    finding ??= find().then((f) => {
      if (f !== null && typeof f === "object") {
        const t = now();
        restart = { searchAt: Math.max(t + RESTART_PROBE_MS, Math.min(f.until ?? Infinity, t + RESTART_SEARCH_MS)), probedAt: t };
      } else {
        restart = null;
        if (f) { at = lastAt = f; misses = 0; } else nextTry = now() + downWait(misses++);
      }
      return f;
    }).finally(() => { finding = null; });
    const { late, done } = deadline();
    return Promise.race([finding, late.then(() => undefined)]).finally(done);
  };

  /** No address to read: search, or while restarting, wait cheaply for it to come back. */
  const locate = async (): Promise<"found" | null | undefined> => {
    if (finding) return answer(await search());
    if (restart) {
      const t = now();
      if (t >= restart.searchAt) return answer(await search());
      if (lastAt && t - restart.probedAt >= RESTART_PROBE_MS) {
        restart.probedAt = t;
        if (isCommandBridge(await probe(lastAt).catch(() => null))) return answer(await search());   // a Command Bridge is back
      }
      return undefined;
    }
    if (now() < nextTry) {
      // (waiting out a down Command Bridge: where it last answered is asked at /health, a plain fetch, every RETRY_MS, and a
      // Command Bridge back there is searched for at once)
      const t = now();
      if (!misses || !lastAt || t - idleProbeAt < RETRY_MS) return null;
      idleProbeAt = t;
      if (!isCommandBridge(await probe(lastAt).catch(() => null))) return null;
    }
    return answer(await search());
  };
  const answer = (f: Found | undefined): "found" | null | undefined =>
    f === undefined || (f !== null && typeof f === "object") ? undefined : f ? "found" : null;

  const read = async (searchAgain = true): Promise<any | null | undefined> => {
    if (!at) {
      const where = await locate();
      if (where !== "found") return where;
    }
    const here = at as string;
    try {
      const s = await fetchStatus(here);
      busySince = null;
      if (s && typeof s === "object") lastId = s.server_id ?? null;
      return s;
    } catch (e) {
      if (!(e instanceof HttpStatusError) && isCommandBridge(await probe(here).catch(() => null), lastId ?? null)) {
        busySince ??= now();                              // the same server, up, only busy: no search
        return now() - busySince < BUSY_MAX_MS ? undefined : null;
      }
      at = null; busySince = null;
      if (!searchAgain) { nextTry = now() + RETRY_MS; return null; }   // found again and still failing: back off
      nextTry = 0;                                        // gone from where it was: let the search say restarting or none
      return read(false);
    }
  };
  return { read, base: () => at };
}

/** The live reader's find, from this process's environment. */
export const bridgeFinder = (env: Record<string, string | undefined> = process.env, search: () => Promise<Found> = () => findServer(),
                             platform: string = process.platform, exists?: (path: string) => boolean) =>
  finder(bridgeSetting(env.TNI_BRIDGE), { onPath: () => onPath("command-bridge", env, platform, exists), search });

/** Every `data:` event whole in `buf`, parsed (one that isn't JSON is skipped), and what follows the last one, kept for the
 * next chunk. Server-sent events end at a blank line; a line that isn't `data:` (a comment, an `event:`) is ignored. */
export function sseEvents(buf: string): { events: any[]; rest: string } {
  const text = buf.replace(/\r\n/g, "\n"), events: any[] = [];
  let at = 0, end: number;
  while ((end = text.indexOf("\n\n", at)) >= 0) {
    const data = text.slice(at, end).split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).replace(/^ /, "")).join("\n");
    at = end + 2;
    if (!data) continue;
    try { events.push(JSON.parse(data)); } catch { /* not a snapshot: skipped */ }
  }
  return { events, rest: text.slice(at) };
}

/** STATUS PUSHED, NOT POLLED: Command Bridge sends its `/status` snapshot on `/status/stream` at once, then whenever it
 * changes (a clip starting or ending pushes at once), with a keepalive every 5 s. Polled instead, the page's voice and the
 * two documents asked it up to five times a second, a third of its main thread. A stream silent for STREAM_SILENT_MS
 * (two keepalives and more) counts as down. */
export const STREAM_SILENT_MS = 12_000, STREAM_RETRY_MAX_MS = 15_000;

export interface StreamDeps {
  /** The stream's text as it arrives, from `url`; throws (an HttpStatusError for a refusal) when it can't open. */
  connect: (url: string, signal: AbortSignal) => AsyncIterable<string>;
  now?: () => number;
}

/** One stream to the Command Bridge the poll found (`follow(base)`), and its newest snapshot while it is up (`current`).
 * Down (ended, failed, refused or silent), `current` is undefined and the caller polls; `follow` opens it again at once the
 * first time, then 1, 2, 4 s on, up to STREAM_RETRY_MAX_MS. A new address (a restart, a new token) closes the old stream. */
export function statusStream({ connect, now = Date.now }: StreamDeps) {
  let last: any = undefined, lastAt = -Infinity, url: string | null = null, abort: AbortController | null = null;
  let nextTry = 0, fails = 0, connects = 0;
  const down = () => {
    abort?.abort(); abort = null; last = undefined; lastAt = -Infinity;
    nextTry = now() + (fails === 0 ? 0 : Math.min(1000 * 2 ** (fails - 1), STREAM_RETRY_MAX_MS));
    fails++;
  };
  const run = async (u: string, ctl: AbortController) => {
    try {
      let buf = "";
      for await (const chunk of connect(u, ctl.signal)) {
        if (ctl !== abort) return;                        // (replaced: a newer stream owns the state)
        const { events, rest } = sseEvents(buf + chunk);
        buf = rest;
        if (events.length) { last = events[events.length - 1]; lastAt = now(); fails = 0; }
      }
    } catch { /* ended by a failure: down below */ }
    if (ctl === abort) down();
  };
  // (silence counts from the last snapshot, or from the opening: one that never sends is down as surely as one gone quiet)
  const up = () => abort !== null && now() - lastAt < STREAM_SILENT_MS;
  return {
    current: (): any | undefined => (up() ? last : undefined),
    follow(base: string | null): void {
      if (!base) return;
      if (base === url && up()) return;
      if (abort) down();                                  // (silent past STREAM_SILENT_MS, or a new address)
      if (now() < nextTry) return;
      url = base; connects++; lastAt = now();
      const ctl = new AbortController();
      abort = ctl;
      void run(base, ctl);
    },
    stats: () => ({ up: up(), connects }),
  };
}

/** THE STATUS A READ ANSWERS WITH: the stream's snapshot while it is up, and no request; else one poll, after which the
 * stream is (re)opened to the address the poll found, so a Command Bridge found, restarted or given a new token is followed
 * by the same search and restart rules the poll has. */
export function streamedReader(stream: Pick<ReturnType<typeof statusStream>, "current" | "follow">, poll: () => Promise<any>,
                               base: () => string | null): () => Promise<any> {
  return async () => {
    const s = stream.current();
    if (s !== undefined) return s;
    const r = await poll();
    stream.follow(base());
    return r;
  };
}

/** How the status was read (`/follow`'s `bridge`): `/status` requests made, and the stream's own account. */
let polls = 0;
export const bridgeReads = () => ({ polls, ...stream.stats() });

const live = statusReader({
  find: bridgeFinder(),
  fetchStatus: async (at) => {
    const u = new URL(at);
    u.pathname = "/status";
    polls++;
    const r = await fetch(u, { signal: AbortSignal.timeout(1500) });
    if (!r.ok) throw new HttpStatusError(String(r.status));
    return r.json();
  },
  probe: async (at) => {
    const u = new URL(at);
    u.pathname = "/health";
    u.search = "";
    const r = await fetch(u, { signal: AbortSignal.timeout(1000) });
    return r.ok ? r.json() : null;
  },
});
const stream = statusStream({
  connect: async function* (at, signal) {
    const u = new URL(at);
    u.pathname = "/status/stream";
    const r = await fetch(u, { signal });
    if (!r.ok || !r.body) throw new HttpStatusError(String(r.status));
    const text = new TextDecoder();
    for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) yield text.decode(chunk, { stream: true });
  },
});
export const readStatus = streamedReader(stream, () => live.read(), live.base);

export async function readVoice(): Promise<Voice | null> {
  const snap = await readStatus();
  return snap ? parseVoice(snap) : null;
}

/** What /state and /voice both read: one Command Bridge read per VOICE_TTL_MS. */
export const voiceNow = voiceSource(readVoice);

/** COMMAND BRIDGE'S FACTS FOR THE AGENT-STATE DOCUMENT (spec 005 stage 4, C1, FR14): its lanes, who leads whom, who speaks
 * and whose clips are held, from its own `/status`, parsed as the gatherer's `gather` parses them; never from the gatherer.
 * Asked at most once a second; a failed read keeps the last answer BRIDGE_HOLD_S, then none (no Command Bridge: null). */
export const BRIDGE_TTL_S = 1, BRIDGE_HOLD_S = 30;
const bridgeSource = heldSource<Bridge>(async () => bridgeFrom(await readStatus()), BRIDGE_TTL_S, BRIDGE_HOLD_S);
export const bridgeNow = (now: number): Bridge | null => bridgeSource.read(now);
/** Whether Command Bridge's status has answered once (with facts, or that there is none): a document built before it lacks
 * the lanes only it names. */
export const bridgeSettled = (): boolean => bridgeSource.settled();
