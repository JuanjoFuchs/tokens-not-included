// Read a fleet of Claude Code sessions into a building: floors, objects and workers.
//
// Everything comes from two places: the session logs Claude Code writes (<config>/projects/*/*.jsonl) and
// `herdr pane list`. Only tool names, file paths and command names leave this module; prompts, replies and
// command text never do.
import { execFile } from "node:child_process";
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import type { FsCache } from "./fscache.js";
import { homedir } from "node:os";
import { basename, delimiter, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { herdrHere, systemHome } from "./herdr.js";
import { desktopIds, peerOf, senderOf, type DesktopIds, type Main, type Peer } from "./peer.js";
import { codeOf, ecoTool, hasSubs, isInterpreter, normalizeCommand, inFolder, openBodies, openShells, ownFunctions, pastTexts, realSub, unwrapped, programOf, type Eco } from "./shell.js";
import { declaresIn, isNetworkPath } from "./declared.js";
import { installed } from "./program.js";
import { gitdirLine, loggedExists, loggedHead, loggedPath, loggedStat } from "./logged-path.js";
import { TOOLS, type NoteTyping } from "./tools.js";
import { ACTIVE_S, AT_MAX_S, CMD_BOXES, MAX_OBJECTS, MAX_SUBS, RETAIN_S, SCRATCH_FLOOR, SCRATCH_PILE, SHARED_FLOOR, SHARED_MAX_SUBS, familyOf, fileKind, isAbsolutePath, scratchId, scratchThings, taskOutputId } from "./kinds.js";

import { codexLine, primeRollout, rolloutState, rolloutLogs } from "./codex.js";
import { newLogState, type LogState } from "./claude-code.js";

export { ACTIVE_S, AT_MAX_S, MAX_OBJECTS, SHARED_FLOOR, familyOf, fileKind };
const run = promisify(execFile);

const WINDOW_S = 7 * 24 * 3600;     // what furnishes a floor: the last week's touches
const PROMPTS_KEPT = 50;
const PEERS_KEPT = 50;
// its sub-agents are working when one of them wrote this recently, or its own Agent call is open: it stands at this station
export const DELEGATE_S = 60;
const IDLE_S = 180;                // idle only this long after its last work: a coffee grace
export const WORK_RECENT_S = 20;    // with no Herdr to ask, work this recent is working: Command Bridge's laneBusy
export const RECENT_CALLS = 12;     // an agent's own newest calls kept for the agent-state document's `recent` (spec 002 stage 4)
export const CALL_MAX_S = 600;      // a tool call open longer is a dead session: the harness's ceiling
const THINK_S = 8;                  // working, with nothing touched this long: thinking
export const MEET_S = 30;           // a brief is a meeting this long, extended by the next
// A BACKGROUND JOB THAT ONLY LISTENS IS NOT WORK: Command Bridge's fleet.py _LISTENER, ported whole: a watch or wait
// subcommand, a follower, a watcher script (a test of the watch code is work), a polling loop; and (a change, from
// an audit: an idle agent read "working" in every sample) a script with watch, poll, monitor or tail as a word of its name, and
// a server started in the background
// THE WORDS ARE THE LINE'S CODE, THE NAMES ITS PROGRAMS' (a kept week's background commits all read
// as waits, by a message's "wait on /health" and by a test file's name given to `git add`): LISTENER and SERVICE read the
// line with its text out (shell.ts `codeOf`), and NAMED reads only the name of a program the line runs
const LISTENER = /(^|[\s;&|])(watch|wait)(\s|$)|\btail\s+(-\w*[fF]\w*|--follow)\b|\bGet-Content\b.*\s-Wait\b|\bwhile\b.*\b(Start-Sleep|sleep)\b/is;
// (wait as a word of a script's name: a timer-wait.ps1, JJ. This is the one table:
// Command Bridge reads agent state from the gatherer, its own `_LISTENER` gone)
const NAMED = /^(?!test_)(?:[\w-]*watch(?:er)?|(?:[\w-]*[_-])?(?:watch|poll|monitor|tail|wait)(?:er|ing)?(?:[_-][\w-]*)?)\.(?:py|js|mjs|ts|ps1|sh)$/i;
const SERVES = /^serve\.(?:py|js|mjs|ts|ps1|sh)$/i;
// a launched long-lived app is kept up like a server (an `app.py launch`): a script's `launch` subcommand
const SERVICE = /\s-m\s+[\w.]+\.app\b|\b(uvicorn|gunicorn|hypercorn)\b|\bflask\s+run\b|(^|[\s;&|(])serve(\s|$)|\b(npm|pnpm|yarn)\s+(run\s+)?(dev|start)\b|\bnode\b[^\n;|&]*\bserver\b|\bhttp\.server\b|\.(py|js|mjs|ps1|sh)["']?\s+launch\b/i;
// A TIMER ONLY WAITS (a sleep until a clock time, a check-then-sleep script): a sleep until a computed time, or for a
// computed number of seconds. A fixed short sleep before real work stays work
const WAITER = /(\[datetime\]|\bGet-Date\b|\bdate\s+-d\b|\bdatetime\.)[\s\S]*\b(Start-Sleep|sleep)\b|\b(Start-Sleep|sleep)\s+(-Seconds\s+|-s\s+)?\$\w+/i;
// inside a script (one the line runs, by an interpreter or by its own path, as PowerShell runs a timer-wait.ps1), only a loop that sleeps until a clock time: a worker's own polling (`time.sleep` while a child runs) stays work
const CLOCK_LOOP = /\b(while|until)\b[^\n]*(Get-Date|datetime\.now|time\.time\(\)|\bdate\b)[^\n]*(<|-lt|-le)[\s\S]{0,200}?\b(Start-Sleep|sleep)\b/i;
// ...and a loop forever that sleeps between looks: a poll that waits for something to happen (sleep-and-check
// loops, poll scripts). A loop on its own child (`while p.poll() is None`) has a condition, and stays work.
// ACCEPTED: a forever loop that does real work each round (a queue worker) reads as waiting too. It is
// the shape of a service kept up in the background, which this table already calls not work (SERVICE); its rounds' own work
// isn't the agent's calls, and a script's body can't be told apart by its words without running it
// ACCEPTED TOO, no code for them: the name rule reads deploy-and-wait.ps1 and run_and_wait.py as
// waiting, and so does the retry shape `while True: try work; break / except: sleep`. A loop with a break isn't excluded:
// a real wait-until-done loop breaks too
// (the forever value stands alone, then the loop's body opens: the 1 of `while (10 -gt $n)` or `while 1 < tries:` is a count)
const POLL_LOOP = /(\bwhile\s*\(?\s*(?:(?:\$true|true|1)\b\s*\)?\s*[:{;\n]|:\s*[;\n])|\bfor\s*\(\s*;\s*;\s*\))[\s\S]{0,800}?\b(Start-Sleep|time\.sleep|sleep)\b/i;
// A BACKGROUND SLEEP WAITS TOO (two agents idle at their prompts stood at their stations 8 and 13 minutes, each with a
// background `sleep 1800`, a `sleep 840` reminder, or a `for i in $(seq 1 60); do git ls-remote …; sleep 60; done` open):
// a line that only sleeps, or sleeps and then only prints or discards (a reminder, an `| Out-Null`), and a counted loop
// (for, foreach, until) that sleeps NAP_MIN_S or more between its looks. A shorter sleep in a counted loop throttles rounds
// of work, and a sleep before real work is still work (`Start-Sleep 5; npm test`). `while … sleep` is LISTENER's already.
// Windows' own sleeps count: `timeout /t N` (cmd's, never the wrapper `timeout N cmd`) and `ping -n N` to this machine
const NAP_MIN_S = 10;
const NAPS = /^\s*(?:sleep|Start-Sleep|timeout\s+\/t|ping\s+-n\s+\d+\s+(?:127\.0\.0\.1|localhost))\b/i;
const SAYS = /^\s*(?:(?:echo|printf|Write-Host|Write-Output|Out-Null)\b|$)/i;
// (loop syntax, not the word: bash's `for x in` / `for ((` / `until`, PowerShell's `for (`, `foreach (`, `ForEach-Object {`,
// `% {`, so a `--for` flag or a `format` is no loop)
const COUNTED_LOOP = /(?:^|[\s;&|{(])(?:for\s+\w+\s+in\b|for\s*\(|foreach\s*\(|until\s|ForEach-Object\s*\{|%\s*\{)/i;
// (a sleep's length: seconds, or milliseconds by its flag, or GNU sleep's s/m/h/d suffix (`sleep 5m` is 300 s); a
// variable's is unknown, and WAITER already reads it as waiting. `timeout /t N` waits N s, `ping -n N` about N - 1)
const SLEEP_FOR = /\b(?:(Start-Sleep|time\.sleep|sleep)\b\s*\(?\s*(?:-(Milliseconds|ms|m|Seconds|s)\s+)?(\$\w+|\d+(?:\.\d+)?)([smhd]\b)?|timeout\s+\/t\s+(\d+)|ping\s+-n\s+(\d+)\s+(?:127\.0\.0\.1|localhost)\b)/gi;
const UNIT_S: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 };
function sleepsLong(code: string): boolean {
  for (const m of code.matchAll(SLEEP_FOR)) {
    const s = m[5] ? Number(m[5]) : m[6] ? Number(m[6]) - 1
      : m[3].startsWith("$") ? Infinity : Number(m[3]) * UNIT_S[(m[4] ?? "s").toLowerCase()] / (/^m/i.test(m[2] ?? "") ? 1000 : 1);
    if (s >= NAP_MIN_S) return true;
  }
  return false;
}
function naps(code: string): boolean {
  const segs = code.split(/&&|\|\||;|\n|\|/);
  return (segs.some((s) => NAPS.test(s)) && segs.every((s) => NAPS.test(s) || SAYS.test(s))) || (COUNTED_LOOP.test(code) && sleepsLong(code));
}
/** A background job that only waits: by its command line's code, by the name of a program it runs, or, for a script it runs,
 * by the script's own text (its name may not say). Code it hands an interpreter is read the same way. */
export function listens(command: string): boolean {
  const { code, bodies } = codeOf(command);
  if (follows(command) || SERVICE.test(code) || WAITER.test(code) || naps(code) || bodies.some(listens)) return true;
  return parseCommands(command).some((c) => SERVES.test(c.cmd) || (!!c.ran && scriptWaits(c.ran)));
}

/** A watch, a wait, a follower or a watcher (LISTENER, NAMED): by the line's code, by a program it runs, or by code it hands
 * an interpreter. A foreground call too (the file reader's `listenIds`). */
export function follows(command: string): boolean {
  const { code, bodies } = codeOf(command);
  return LISTENER.test(code) || bodies.some(follows) || parseCommands(command).some((c) => NAMED.test(c.cmd));
}

/** A script that loops on a clock or forever, sleeping: by its first 8 KB, when it's a whole path that's there. */
function scriptWaits(script: string): boolean {
  const text = isAbsolute(script) ? loggedHead(script, 8192) : null;
  return text !== null && (CLOCK_LOOP.test(text) || POLL_LOOP.test(text));
}
// fleet.py _is_wait: the agent parked in Command Bridge's watch, or a service it keeps up. Neither is work, even in flight
// A WATCH ON PEOPLE TALKING PARKS: Command Bridge's watch (the user's words), and any watch a user's `TNI_TOOLS` names `park` (a
// meeting's, say): idle and listening, its hand down. A raised hand must mean the agent needs its person, and a tool
// listening to a meeting doesn't. One list, the reader's and the builder's (`away` here, `onlyWaitsAway` there)
export const PARK = new Map<string, RegExp>([["command-bridge", /^(watch|serve)$/],
  ...Object.entries(TOOLS.park).map(([cmd, re]) => [cmd, new RegExp(re)] as [string, RegExp])]);
export const parksBy = (runs: readonly (readonly [string, string | null])[] | undefined) => (runs ?? []).some(([c, s]) => !!s && !!PARK.get(c)?.test(s));
const isWait = (command: string) => (command.includes("command-bridge") && /\b(watch|serve)\b/.test(command)) || /\bhttp\.server\b/.test(command);
export const BG_MAX_S = 21600;             // a background job past this is forgotten; Command Bridge's 2 h is too short: a long test run goes longer
const HOLD_MIN_S = 3, HOLD_MAX_S = 45, TOKENS_PER_S = 250, CHARS_PER_TOKEN = 4;   // more tokens, longer at a note
const HERDR_TTL_S = 3;
const TAIL_BYTES = 8_000_000, SUB_TAIL_BYTES = 1_000_000;
/** The gatherer's first-look budget a tick (agents-main): about 2 MB, so one tick's reading stays short. 16 MB left
 * agents.json 5.6 s unwritten on a cold start (before the bound, the worst was about 1.1 s). A log
 * bigger than it is still read whole, one a tick. */
export const FIRST_LOOK_BYTES = 2 << 20;
/** The file side's warm-up's time budget, before the first document: `Reader.warm`. */
export const WARM_BUDGET_MS = 3000;

/** A scan's parts (ms; `logs` listed, `bytes` read): its total, the reading of the logs, of their sub-agents' logs; the
 *  rest is the listing and the stats. */
export interface ScanParts { ms: number; logs: number; bytes: number; readMs: number; subMs: number }
/** A scan this long is said, with its parts (the agent-state document stood 14 s unwritten during one, the write waiting
 *  behind it, and nothing said which part took the time). */
export const SLOW_SCAN_MS = 2000;
export function slowScanLine(loop: string, p: ScanParts): string | null {
  if (p.ms < SLOW_SCAN_MS) return null;
  const rest = Math.max(0, p.ms - p.readMs - p.subMs), mb = (p.bytes / (1 << 20)).toFixed(1);
  return `tni-agents: ${loop}: a scan took ${(p.ms / 1000).toFixed(1)} s: ${p.logs} logs listed and stat'ed in ${(rest / 1000).toFixed(1)} s, `
    + `${mb} MB read in ${(p.readMs / 1000).toFixed(1)} s, sub-agents' logs in ${(p.subMs / 1000).toFixed(1)} s`;
}

const FILE_TOOLS: Record<string, "read" | "write"> = { Read: "read", Edit: "write", Write: "write", MultiEdit: "write", NotebookEdit: "write" };
const SHELLS = new Set(["Bash", "PowerShell"]);
// how an agent LOOKS at things isn't a command it runs, and shell syntax isn't one either: Command Bridge's own lists
const NOISE = new Set(["cd", "echo", "sleep", "set-location", "write-host", "write-output", "cat", "ls", "dir", "head", "tail", "grep", "rg", "sed", "awk", "find", "wc",
  "sort", "uniq", "cut", "tr", "mkdir", "rm", "cp", "mv", "touch", "pwd", "true", "false", "test", "which", "where", "get-content", "get-childitem", "get-process", "get-ciminstance", "select-object",
  // (a quick check only looks too, in a chain as in a pipe's first stage: the fixtures' `node x; Test-Path y`)
  "test-path", "get-item", "get-itemproperty", "resolve-path", "get-location", "get-date", "get-command", "get-filehash",
  // (and a directory pushed and popped is a `cd`: AC11 chunk 1, `Push-Location <repo>; uv run ...; Pop-Location`
  // walked three stations)
  "push-location", "pop-location", "pushd", "popd",
  // (nor do the shell's own words do any work of their own: a `wait` for what runs already)
  "wait", "case", "esac", "alias", "set", "unset", "eval", "trap", "shift", "local", "read",
  // (and what only feeds or formats a pipe is glue: select, head, sort, where, ft)
  "select", "sort-object", "group-object", "ft", "format-table", "fl", "format-list", "out-host", "out-null", "out-file", "tee-object",
  "select-string", "out-string", "convertfrom-json", "foreach-object", "where-object", "measure-object", "start-sleep", "type", "tee", "xargs", "diff", "printf", "export",
  "source", "chmod", "stat", "file", "date", "for", "if", "else", "elif", "import", "from", "print", "def", "return", "foreach", "try", "catch", "while", "with", "fi", "done",
  "do", "then", "param", "function", "end", "begin", "process", "exit", "break", "continue", "null", "the", "a", "an", "and", "to", "of", "this", "until", "case", "esac"]);
const CMD_NAME = /^[a-z0-9][a-z0-9._+-]*$/;
const DAILY = /\d{4}-\d{2}-\d{2}\.md$/;

export interface Command { cmd: string; family: string; sub: string | null; to: string | null; ran?: string; eco?: Eco }
/** A tool call by name, file path and command name only: never its text. */
/** `ran`: the file a shell call runs, a whole path, there when the call was read (only on a shell call; `target` is a file
 * tool's). */
/** `output`: it reads the output file of a background job this session launched (kinds.ts TASK_OUTPUT): the job's, no place. */
export interface Call { tool: string; id: string | null; t: number; target: string | null; command: string | null; sub: string | null; op: "read" | "write" | null; ran?: string; output?: true;
  /** The Python or Node tool its command started (shell.ts ecoTool, the contract's `ecos`), for where it is drawn. */
  eco?: Eco }
export type Job = Pick<Call, "tool" | "command" | "sub" | "ran">;
export interface Touch { n: number; chars: number; t: number; op: "read" | "write" }
export interface LastTouch { kind: "file" | "machine"; path?: string; cmd?: string; sub?: string; family?: string; t: number; op: string; chars: number; voice?: boolean }
export interface Session {
  parent?: string; born?: number;
  id: string; log: string; offset: number; name: string | null; cwd: string | null; last: number; tokens: number;
  touches: Record<string, Touch>; machines: Record<string, { n: number; t: number; cmd: string; sub: string; family: string }>; recent: LastTouch[]; lastWork: number; subLast: number;
  noteHold: (LastTouch & { until: number }) | null; brief: { to: string; t0: number; t: number } | null; prompts: number[]; bg: Record<string, number>; bgIds: Record<string, string>;
  /** Messages other sessions sent it, as they arrived, whose sender isn't told yet (`Reader.heard`): who and when only. */
  peers: Peer[];
  pending: Record<string, number>; waitOpen: Record<string, number>; agentCalls: Record<string, true>;
  /** Its first look's tail not all read yet: the rest comes out of the next ticks' budget. */
  catchUp?: boolean;
  /** `name` is `unnamed()`'s, not its own: a title it is given replaces it. */
  madeUpName?: boolean;
  /** For the gatherer (agents.ts), as fleet.py counts: a result is work too, and a sub-agent's open call is its parent's pending work. */
  lastResult: number; subPending: Record<string, number>; lastCall: Call | null; bgWhat: Record<string, Job>;
  /** Its background calls that only wait (a watch, a follower, a server), by call id, from their start until the harness
   *  ends them as it ends a job: no work, but the agent is listening, which a reader that sees only its jobs can't tell. */
  bgWaits: Record<string, Job & { t: number }>;
  /** Which of its jobs (`bg`) a sub-agent started: while one runs, its sub-agents are at work (`subsAtWork`). */
  subBg: Record<string, true>;
  /** Its open launch calls run in the background: until the receipt, no job and no sub-agent at work (an `agentCalls` subset). */
  bgLaunches: Record<string, true>;
  /** Its own newest calls, oldest first, at most RECENT_CALLS: what a second's sample of `lastCall` alone would miss. */
  calls: Call[];
  /** Open foreground calls that only listen (`agent-mail wait`, `tail -f`): waiting, not work. */
  listenIds: Record<string, true>;
  /** When a watch call also said or briefed something first (`say …; watch`): the say is work. */
  waitWork: number;
  /** Its own newest assistant record, and its newest record from the other side (a prompt, a result, a notification):
   * the second newer means its turn is open, the model working out what's next. */
  assistantT: number; userSideT: number;
  /** Its newest end of turn, as the harness records it (`system` / `turn_duration`): newer than both of the above, the turn is over. */
  turnEndT: number;
  /** When its newest sub-agent ended: its background launch's notice (a foreground one's end is its call's result, already
   * work). An idle agent is idle since then at the earliest (`idleSince`). */
  subEnd: number;
  /** When its newest job that counted as work ended (its own or a sub-agent's: its notice): an idle agent is idle since then
   * at the earliest, as after a sub-agent's end. Not `lastWork`, which would make it working 20 s on: the fold's isn't */
  jobEnd: number;
  /** Every job started at or before this died with its harness's process; Infinity while the process is down (exited,
   * not yet resumed). */
  restartT: number;
  /** Task ids whose end came before the job's receipt was read: a TaskStop's (a sub-agent's job, its log read after its
   *  parent's), `true`; or a notice's, its time (the harness writes the notices queued during a turn before the turn's own
   *  launch and receipt, so a quick background sub-agent's end is read first). The receipt then opens no job. */
  stopped: Record<string, true | number>;
  /** The context its model last saw (spec 004 FR1): its newest assistant message's input, cache-read and cache-creation
   * tokens, or a compaction's `postTokens` when that is newer; `model` the id that message names; `autoAt` the smallest
   * size an automatic compaction fired at (a window's own evidence). Null before any. */
  context: { used: number; t: number; model: string | null; autoAt: number | null; window?: number } | null;
  /** EACH SUB-AGENT APART, by its agentId (its transcript `subagents/agent-<id>.jsonl`): its first record, its own newest
   * calls (at most RECENT_CALLS) and its end, null while it runs. Each is drawn as a smaller copy of its parent (`gather`'s
   * `subs`); every other fact above merges them into the parent, as fleet.py does. */
  subAgents: Record<string, SubRecord>;
  /** Its own newest work and its own counted job's end, its sub-agents' left out: what its main session alone did (`own`). */
  ownWork: number; ownJobEnd: number;
}

/** The stamp of a transcript's first stamped record that isn't a queued notice (a queued notice starts no one: the
 * contract's `agent_start` rule), from its first 64 KB; null when none is there. */
function firstStamp(log: string): number | null {
  let head: string;
  try { const fd = openSync(log, "r"), b = Buffer.alloc(64 * 1024), n = readSync(fd, b, 0, b.length, 0); closeSync(fd); head = b.toString("utf8", 0, n); } catch { return null; }
  for (const line of head.split("\n")) {
    if (/^\{\s*"type"\s*:\s*"queue-operation"/.test(line)) continue;
    const t = Date.parse(/"timestamp":\s*"([^"]+)"/.exec(line)?.[1] ?? "") / 1000;
    if (Number.isFinite(t)) return t;
  }
  return null;
}

/** One sub-agent apart (`Session.subAgents`): its first record, its newest assistant record (`last`), its own newest calls
 * and its end, null while it runs. */
export interface SubRecord { started: number; last: number; calls: Call[]; ended: number | null }
/** A sub-agent's id as the harness gives it (the adapter's own form, claude-code.ts): an end naming one is a sub-agent's, a
 * shell job's task id never is. */
const AGENT_ID = /^a[0-9a-f]{16}$/;

/** A SUB-AGENT'S END, at `t`, KEPT EVEN WHEN ITS TRANSCRIPT HASN'T BEEN READ YET: a scan reads the parent's log before the
 * transcripts, so on a first look, or for a sub-agent shorter than a tick, the end comes first; the transcript read after
 * it finds the sub-agent already ended and can't revive it with records from before that end. */
function subOver(s: Session, id: string, t: number): void {
  if (!Number.isFinite(t)) return;
  const r = (s.subAgents[id] ??= { started: t, last: t, calls: [], ended: null });
  if (r.ended === null) r.ended = t;
}
/** `f`: its frecency score as of its last touch `t` (kinds.ts `scoreAt`); the transform keeps it, the reader doesn't. */
export interface Thing { id: string; kind: string; top: string; t: number; n: number; lit: boolean; shares: Record<string, number>; f?: number }
/** `cap`: the most stations the floor shows besides the ones stood at (the world's, kinds.ts MIN_STATIONS); a station it
 * dropped lingers only into room under it. */
export interface Floor { repo: string; command?: boolean; t: number; objects: Thing[]; machines: Thing[]; cap?: number }
export interface At { floor: string; object?: string; machine?: string; family?: string; op: string; file?: string }
/** `at`: what it's doing now, its own call, recent or open. `was`: where it last really was, however long ago. */
export interface Worker { id: string; name: string | null; status: string; tokens: number; last: number; home: string | null; at: At | null; was?: At | null; thinking: boolean; up: boolean; delegating?: boolean;
  /** A lead in its Command Bridge watch loop (the transform's): it stays at its `at`, idle or not. */
  listening?: boolean;
  /** A lead with a call of its own playing or running: it goes there, even from the cafe. */
  inHand?: boolean;
  /** A sub-agent's copy (the transform's): the lane it is a copy of, whose look and hue it takes; it has no bed. */
  copy?: string }
/** `speaker`: who is talking in it now (the transform's turns); absent, the one who briefed. */
export interface Meet { from: string; to: string; t0: number; speaker?: string }
export interface Voice { live: string | null; speakers: string[]; heSpeaks: boolean; leads?: string[] }
/** Command Bridge's own call on each agent, when it's running. */
export type Fleet = Record<string, "working" | "idle" | "off">;
export interface State { now: number; floors: Floor[]; workers: Worker[]; meets: Meet[]; voice: Voice | null }

/** A vault note's type: a fact for the agent state (`doing.note`); no floor reads it. "note" for every note, unless a user's
 * `TNI_TOOLS` gives `notes`: then its first tag that `notes.tags` knows, a dated file name (YYYY-MM-DD.md) as `notes.daily`,
 * else `notes.otherwise`. */
export function noteKind(path: string, rel: string, typing: NoteTyping | null = TOOLS.notes): string {
  if (!typing) return "note";
  const otherwise = typing.otherwise ?? "note";
  if (typing.daily && DAILY.test(rel)) return typing.daily;
  const tags = typing.tags ?? {};
  const head = loggedHead(path, 1200) ?? "";
  if (head.startsWith("---")) {
    const m = /^tags:\s*(\[[^\]\n]*\]|\n(?:\s*-\s*.*\n?)+)/m.exec(head);
    for (const tag of m ? m[1].match(/[\w/-]+/g) ?? [] : []) if (Object.hasOwn(tags, tag)) return tags[tag];
  }
  return otherwise;
}

const CDS = new Set(["cd", "chdir", "pushd", "set-location", "sl"]);
const SP = "\u0001";
/** The file a shell call runs, from the folder its own record was made in, and only if it's there: a script that doesn't
 * exist is no station, and neither is one on a share, never looked at. Undefined when there's no telling. */
export function ranFile(ran: string | undefined, cwd: string | null): string | undefined {
  const path = ran ? loggedPath(ran, cwd) : null;
  return path && loggedExists(path) ? resolve(path).replaceAll("\\", "/") : undefined;
}
/** A path, if it names a file there now (never a folder, never one on a share), resolved, with forward slashes. */
export function fileAt(p: string): string | undefined {
  return isAbsolute(p) && loggedStat(p)?.isFile() ? resolve(p).replaceAll("\\", "/") : undefined;
}
/** A shell line's command, by the first word that isn't plumbing; null for looking around. `cwd`: the folder it ran in, where a
 * relative script is found for the verbs it declares (declared.ts); with none, a script has no subcommand. */
export const parseCommand = (line: string, cwd: string | null = null): Command | null => parseCommands(line, cwd)[0] ?? null;

// (git's own `-c name=value`, its value whole: cut at the first blank, `-c user.name="ann smith" commit` made `smith` the subcommand)
const GIT_SETTINGS = /\bgit((?:\s+-C\s+(?:"[^"]*"|'[^']*'|[^\s"'])+)?)(?:\s+-c\s+(?:"[^"]*"|'[^']*'|[^\s"'])+)+/g;
/** EVERY COMMAND OF A SHELL LINE, IN ORDER, each read as `parseCommand` reads its first (each stage takes
 * its own target): the file a chain's later command runs is its own. */
export function parseCommands(line: string, cwd: string | null = null): Command[] {
  const out: Command[] = [];
  // (a shell given its commands as text runs them, and what follows a typed text runs too: shell.ts, the contract's rules)
  line = openShells(pastTexts(line));
  // git's own -c isn't a shell's: splitting there lost the subcommand, and git got a station called "git". What a
  // here-string holds is words, not commands
  // ...and neither does a quoted string's: a line of prose inside quotes made floors called "private" and "sampler", and
  // an agent ran to them. Words in quotes are gone; a quoted path keeps its place, its separators out of the way
  // (a quoted path's spaces are its own: held as SP until the file it runs is read off: `D:/my repo/x.py`)
  // (a loop's or an if's body is read: `do`, `then` and `else` open a command, shell.ts `openBodies`)
  const code = openBodies(line.replace(GIT_SETTINGS, "git$1").replace(/@(["'])[\s\S]*?\1@/g, " ")
    .replace(/"[^"]*"|'[^']*'/g, (q) => (/\s/.test(q) && !/[\\/]/.test(q) ? " " : q.replace(/[\n;|&]/g, " ").replace(/ /g, SP))));
  // (a word in quotes is a text, never a subcommand: `claude -p "zebra"`)
  const said = new Set([...line.matchAll(/(["'])([a-z-]+)\1/g)].map((m) => m[2]));
  let dir: string | null = null;
  const defined = ownFunctions(code);
  const inline = /\b(python3?|py)\s+-c\s/.test(line);
  // POWERSHELL'S VARIABLES (an audit: an agent's notebook work was all `$py='...python.exe'; $p='...cells.py';
  // & $py $p run`, and a line starting with `$` was skipped): a quoted value names a program for a later `& $x` on the line,
  // and `$x = <command>` runs that command. A number, another variable or an expression is a value, never a command
  const vars: Record<string, string> = {};
  for (let seg of code.split(/\s-c\s|<<|\s-Command\s/)[0].split(/&&|\|\||;|\n|\|/)) {
    const asg = /^\s*\$(\w+)\s*=(?!=)\s*([\s\S]*)$/.exec(seg);
    if (asg) {
      const name = asg[1].toLowerCase(), rhs = asg[2].trim(), lit = /^(["'])([^"']*)\1$/.exec(rhs), ref = /^\$(\w+)$/.exec(rhs);
      if (lit) { vars[name] = lit[2]; continue; }
      if (ref) { if (vars[ref[1].toLowerCase()]) vars[name] = vars[ref[1].toLowerCase()]; continue; }
      if (!/^[&A-Za-z]/.test(rhs)) continue;
      seg = rhs;
    }
    // (a value's spaces are held as SP already: it was quoted)
    seg = seg.replace(/\$(\w+)/g, (m, n: string) => vars[n.toLowerCase()] ?? m);
    const typedWords = seg.replace(/["']/g, " ").trim().split(/\s+/).filter((t) => t && t !== "&");
    while (typedWords.length && /^[A-Za-z_]\w*=/.test(typedWords[0])) typedWords.shift();
    // (past timeout, nice, nohup, env and a script that only sets up: shell.ts `unwrapped`, the contract's rule)
    const { toks, dir: own } = unwrapped(typedWords);
    if (!toks.length || toks[0].startsWith("$")) continue;
    // A CD EARLIER ON THE LINE is where a relative script is (`cd D:/x && python <its relative path>`)
    // (its folder, not its flags: `Set-Location -Path X`, cmd's `cd /d X`)
    if (CDS.has(toks[0].toLowerCase())) { const to = toks.slice(1).find((x) => !/^-\w+$|^\/[a-z]$/i.test(x)); if (to) dir = to.replaceAll(SP, " "); continue; }
    // (a program's own name may have a space: `& 'D:/w/my shop/tools/serve me.ps1'`)
    const from = inFolder(dir, own?.replaceAll(SP, " ") ?? null);
    const head = basename(toks[0].replaceAll("\\", "/")).toLowerCase().replace(/\.(exe|cmd|bat)$/, "").replaceAll(SP, " ");
    if (NOISE.has(head) || defined.has(head) || !CMD_NAME.test(head.replaceAll(" ", "-"))) continue;
    if (/[\\/]/.test(toks[0]) && !extname(toks[0]) && !/[\\/]bin[\\/][^\\/]+$/.test(toks[0])) continue;   // a folder, not a program
    // git's -C takes a folder, which isn't its subcommand
    const rest = toks.slice(1).filter((t, i, all) => t !== "-C" && all[i - 1] !== "-C");
    // (the program an interpreter runs: its script, else its `-m` module, the contract's rule, `programOf`)
    const prog = programOf(head, rest), script = prog.script;
    const name = prog.name.replaceAll(SP, " "), cmd = TOOLS.aliases[name] ?? name;
    const word = realSub(cmd, prog.rest.find((t) => /^[a-z][a-z-]{1,19}$/.test(t) && !said.has(t)) ?? null, prog.rest[0]);
    const family = familyOf(cmd, word);
    if (!family) continue;      // shell plumbing (out-null, select-object) is no tool
    const lane = rest.indexOf("--lane");
    // (a script's word is its subcommand only when the table names the script or the script declares the word: shell.ts
    // `scriptSub`, declared.ts; found from a cd earlier on the line, else the folder the call ran in)
    const declares = declaresIn(from ? (cwd ? resolve(cwd, from) : from) : cwd);
    // THE FILE IT RUNS, AS TYPED (JJ: "commands that belong to a repo, that are files that are being executed from a
    // repo, should show in that repo"): the script, or a program named by its path. An interpreter is only how it runs, and
    // Command Bridge's shim stays its command: its watch station is where a lead listens
    const typed = family === "bridge" ? undefined : script ?? (isInterpreter(head) || !/[\\/]/.test(toks[0]) ? undefined : toks[0]);
    const file = typed?.replaceAll(SP, " ");
    // (absolute by its own text, on any host: a log written on Windows names `D:/other/b.py`, which node's isAbsolute on
    // Linux or macOS reads as relative and would join onto the cd)
    const ran = file && from && !isAbsolutePath(file) ? `${from.replace(/[\\/]+$/, "")}/${file}` : file;
    // (the Python or Node tool it started, by the contract's one rule: shell.ts ecoTool, the words as typed)
    const eco = ecoTool(head, toks.slice(1).map((t) => t.replaceAll(SP, " ")), inline, declares);
    // (a script's subcommand is only the word right after it, so a flag's value never is one: shell.ts takes the same)
    const after = prog.rest[0];
    const scriptVerb = !hasSubs(cmd) && /\.(py|ps1|js|sh)$/.test(cmd) && !!file && after !== undefined && /^[a-z][a-z0-9-]*$/.test(after)
      && declares(file, after) ? after : null;
    out.push({ cmd, family, sub: hasSubs(cmd) ? (word !== cmd ? word : null) : scriptVerb, to: family === "bridge" && word === "brief" && lane >= 0 ? rest[lane + 1] ?? null : null, ...(ran ? { ran } : {}), ...(eco ? { eco } : {}) });
  }
  return out;
}

/** The file each of the contract's `runs` runs, by the line's own commands (`parseCommands`), taken in order by name: a run's
 * file is the next command of its name's `ran`, resolved by `ranFile`; null where it runs none, or none that's there. */
export function ransOf(line: string, runs: readonly (readonly [string, string | null])[], cwd: string | null): (string | null)[] {
  const cmds = parseCommands(line);
  let from = 0;
  return runs.map(([program]) => {
    // (a quoted program's spaces are `_` in a run, `stripQuoted`)
    const j = cmds.findIndex((c, k) => k >= from && c.cmd.replaceAll(" ", "_") === program);
    if (j < 0) return null;
    from = j + 1;
    return ranFile(cmds[j].ran, cwd) ?? null;
  });
}

export const commandFamily = (line: string) => parseCommand(line)?.family ?? null;

/** The gatherer's contract (spec 005) gives a call's programs, not its line: `runs`, each program and its first subcommand
 * word, quoted text already out. This is `parseCommand`'s choice over them: the first that isn't plumbing, a script by its
 * name (or the tool a user's `TNI_TOOLS` alias makes it), its subcommand only for a command that has them. */
export function commandOfRuns(runs: readonly (readonly [string, string | null])[], tails: readonly number[] = []): { cmd: string; sub: string | null } | null {
  const c = commandsOfRuns(runs, tails)[0];
  return c ? { cmd: c.cmd, sub: c.sub } : null;
}

/** EVERY COMMAND OF A CHAIN, IN ORDER (JJ: "in that case I would need to see both or all of them"): each that
 * `commandOfRuns` would choose, a repeat of the one before it once. */
export function commandsOfRuns(runs: readonly (readonly [string, string | null])[], tails: readonly number[] = [], rans: readonly (string | null)[] = []): { cmd: string; sub: string | null; run: number }[] {
  const out: { cmd: string; sub: string | null; run: number }[] = [];
  // A PIPE GOES TO ITS FIRST STAGE THAT DOES THE WORK (JJ): a run
  // that isn't one of `tails` starts a pipe (or stands alone), its tails follow it; each pipe gives the first of its stages that
  // isn't a look or glue (NOISE), or nothing when every one is
  let done = false;
  for (const [i, [program, saved]] of runs.entries()) {
    if (!tails.includes(i)) done = false;
    else if (done) continue;
    const head = basename(program.replaceAll("\\", "/")).toLowerCase().replace(/\.(exe|cmd|bat)$/, "");
    if (NOISE.has(head) || !CMD_NAME.test(head)) continue;
    const cmd = TOOLS.aliases[head] ?? head;
    // (an older version saved any word as a subcommand: one its tool doesn't have is not shown)
    const word = realSub(cmd, saved, saved ?? undefined);
    if (!familyOf(cmd, word)) continue;
    const hasSub = hasSubs(cmd) || /\.(py|ps1|js|sh)$/.test(cmd);
    const c = { cmd, sub: hasSub && word !== cmd && word !== null && SUB_WORD.test(word) ? word : null, run: i };
    done = true;
    // (`run`: its index in `runs`; a repeat that runs another file, by `rans`, is a stop of its own)
    const prev = out.at(-1);
    if (!prev || prev.cmd !== c.cmd || prev.sub !== c.sub || (rans[prev.run] ?? null) !== (rans[i] ?? null)) out.push(c);
  }
  return out;
}
/**
 * A STATE CARRIED FROM THE LAST DOCUMENT KEEPS ITS SINCE, BUT AN IDLE NEVER PREDATES ITS LAST WORK (AC11 chunk 3:
 * a lead's short turns fell between two documents, unseen, and the second kept the first's idle since; the contract's builder
 * and the file's reader both did it). One rule for both. Undefined: nothing to carry (a new state, or none before).
 */
export function carriedSince(before: { activity: string; since: number } | undefined, activity: string, lastWork: number | null): number | undefined {
  if (!before || before.activity !== activity) return undefined;
  return activity === "idle" ? Math.max(before.since, lastWork ?? -Infinity) : before.since;
}
/**
 * AN IDLE AGENT'S LAST WORK IS ITS SUB-AGENTS' TOO, UP TO THEIR END: their calls already count
 * in both readers, but not the minutes from a sub-agent's last call to its end, its answer and its notice. So a lead whose
 * own last call was the launch, idle the moment its sub-agent's notice came, read idle since that last call, and with the
 * grace dated by the record's since went for coffee at once. One rule for both readers: its own last work, or its
 * sub-agents' end, whichever is later. Null: neither. `subsEnded` also takes a counted job's end (AC11 chunk 6):
 * a job is work while it runs.
 */
export function idleWork(own: number | null, subsEnded: number): number | null {
  const t = Math.max(own ?? -Infinity, subsEnded > 0 ? subsEnded : -Infinity);
  return Number.isFinite(t) ? t : null;
}

/**
 * ITS SUB-AGENTS ARE AT WORK: one wrote in the last DELEGATE_S, or a background job one started still runs (AC11 chunk 6):
 * a lead's sub-agent started a test shard, then sat in a poll loop waiting on it, a wait by the
 * LISTENER rule, and wrote nothing for 81 s; 60 s in, the lead went from delegating to working. A running job is work (spec 002),
 * a sub-agent's as much as its own. The contract's rule too (`build`'s `moving`).
 */
export const subsAtWork = (s: Session, now: number): boolean =>
  now - s.subLast < DELEGATE_S || Object.keys(s.subBg).some((id) => id in s.bg && now - s.bg[id] < BG_MAX_S);

/** A subcommand is a word (`parseCommand`'s): two to twenty letters or hyphens. */
const SUB_WORD = /^[a-z][a-z-]{1,19}$/;
/** The calls that start a sub-agent. */
const LAUNCH_TOOLS = new Set(["Agent", "Task"]);

/** A SESSION NOBODY NAMED (JJ, the standalone proof: a stranger never `/rename`s, and each showed as its
 * 36-character id): its project folder and the first four of its id. Both adapters call it, so both name it alike. */
export function unnamed(cwd: string, id: string): string {
  return `${cwd.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "session"}-${id.slice(0, 4)}`;
}

export function newSession(log: string): Session {
  return { id: basename(log, ".jsonl"), log, offset: 0, name: null, cwd: null, last: 0, tokens: 0, touches: {}, machines: {}, recent: [], lastWork: 0, subLast: 0, noteHold: null, brief: null, peers: [], prompts: [], bg: {}, bgIds: {}, pending: {}, waitOpen: {}, agentCalls: {},
           lastResult: 0, subPending: {}, lastCall: null, bgWhat: {}, bgWaits: {}, subBg: {}, bgLaunches: {}, calls: [], listenIds: {}, waitWork: 0, assistantT: 0, userSideT: 0, turnEndT: 0, subEnd: 0, jobEnd: 0, restartT: 0, stopped: {}, context: null,
           subAgents: {}, ownWork: 0, ownJobEnd: 0 };
}

/** One spelling per file: `a/b/../c` is `a/c`, or a repo's root ends in `..` and that's the floor's name. */
const canon = (path: string) => (isAbsolute(path) ? resolve(path) : path);

/** The harness's own notice, a record whose content IS the notification: a prompt quoting its words (a brief for
 * this fix) must not read as a restart. */
const RESTART_NOTICE = /"content"\s*:\s*"<task-notification>[^"]*<summary>[^<"]*before the previous session ended<\/summary>/;

/**
 * One raw line of a session's log, any record type: fleet.py's _ingest_line. A job's end and a call's result are read
 * off the text, so a log of big tool results isn't parsed for them; the rest goes to `ingest`.
 */
/** `sub`: a sub-agent's line, by its agentId when the caller knows it (its transcript's name), else `true`. */
export function readLine(s: Session, line: string, now: number, sub: boolean | string = false): void {
  // A SUB-AGENT STARTS AT ITS FIRST RECORD (a queued notice is none), as the contract's `agent_start`; an ended one's own
  // entries go after ACTIVE_S, so a long session doesn't keep every sub-agent it ever ran
  if (typeof sub === "string" && !s.subAgents[sub] && !/^\{\s*"type"\s*:\s*"queue-operation"/.test(line)) {
    const t = Date.parse(/"timestamp":\s*"([^"]+)"/.exec(line)?.[1] ?? "") / 1000;
    if (Number.isFinite(t)) {
      for (const [id, r] of Object.entries(s.subAgents)) if (r.ended !== null && now - r.ended > ACTIVE_S) delete s.subAgents[id];
      s.subAgents[sub] = { started: t, last: t, calls: [], ended: null };
    }
  }
  // A BACKGROUND JOB'S END: the harness names the tool call that started it, or only the job's own task id (an async
  // agent's notice names its agentId, sometimes beside another call's id; a `task_status` record names only `taskId`).
  // The task id comes from the launch receipt (`bgIds`), so any end that names either clears the job
  const end = (id: string | undefined) => { if (id) { delete s.bg[id]; delete s.bgWhat[id]; delete s.subBg[id]; delete s.bgWaits[id]; } };
  // A COUNTED JOB'S END IS ITS AGENT'S LAST WORK, for an idle since (AC11 chunk 6): a job is
  // work while it runs, so an agent idle after it is idle from its end. A launch's end is its sub-agent's (`subEnd`)
  const jobOver = (id: string | undefined, t: number) => {
    if (id && id in s.bg && !LAUNCH_TOOLS.has(s.bgWhat[id]?.tool ?? "") && Number.isFinite(t)) {
      s.jobEnd = Math.max(s.jobEnd, t);
      if (!s.subBg[id]) s.ownJobEnd = Math.max(s.ownJobEnd, t);
    }
  };
  // A RESTART OF THE HARNESS ENDS EVERY JOB IT HAD (JJ: "I see Vela working ... Is it really?"): an
  // agent's two jobs died when the machine shut down two minutes after they started, and nothing ever recorded their end. The
  // harness writes `cost-state` as its process exits; until the log moves again it is down, and every job started before
  // the resumed process's first record is dead. A harness killed outright writes no cost-state, but once resumed it
  // reports its own unfinished jobs as not finished "before the previous session ended"; a sub-agent's jobs get no such
  // notice, so that ends every job started before it too
  // A QUEUED NOTICE IS NO RESUMED PROCESS (lanes torn down: each exiting harness enqueued its
  // killed watch's notice after its `cost-state`, which read as the process back up). A resumed one writes records of its own
  const queued = /^\{\s*"type"\s*:\s*"queue-operation"/.test(line);
  if (!sub) {
    const stamp = () => Date.parse(/"timestamp":\s*"([^"]+)"/.exec(line)?.[1] ?? "") / 1000;
    if (s.restartT === Infinity && !queued) { const t = stamp(); if (Number.isFinite(t)) s.restartT = t; }
    // ITS HARNESS EXITED: every sub-agent it ran whose end never came ends with it (one interrupted or killed writes none),
    // at its own last record, as the contract ends the session there; a resumed session doesn't bring them back
    if (/^\{\s*"type"\s*:\s*"cost-state"/.test(line)) {
      s.restartT = Infinity;
      const at = Math.max(s.assistantT, s.userSideT, s.turnEndT);
      for (const r of Object.values(s.subAgents)) if (r.ended === null) r.ended = at;
    }
    else if (RESTART_NOTICE.test(line) && !/"type"\s*:\s*"assistant"/.test(line.slice(0, 600))) {
      const t = stamp(); if (Number.isFinite(t)) s.restartT = Math.max(s.restartT, t);
    }
    if (s.restartT) for (const [id, t] of Object.entries(s.bg)) if (t <= s.restartT) end(id);
    if (s.restartT) for (const [id, w] of Object.entries(s.bgWaits)) if (w.t <= s.restartT) end(id);
  }
  if (line.includes("task-notification")) {
    // (a sub-agent's notice is its end: `idleWork`. Its launch was an Agent call; a shell job's notice is no sub-agent's)
    const launches = [...line.matchAll(/<tool-use-id>(toolu_\w+)<\/tool-use-id>/g)].map((m) => m[1]).concat([...line.matchAll(/<task-id>(\w+)<\/task-id>/g)].map((m) => s.bgIds[m[1]]));
    if (!sub && launches.some((id) => id && LAUNCH_TOOLS.has(s.bgWhat[id]?.tool ?? ""))) {
      const t = Date.parse(/"timestamp":\s*"([^"]+)"/.exec(line)?.[1] ?? "") / 1000;
      if (Number.isFinite(t)) s.subEnd = Math.max(s.subEnd, t);
    }
    const t = Date.parse(/"timestamp":\s*"([^"]+)"/.exec(line)?.[1] ?? "") / 1000;
    for (const m of line.matchAll(/<tool-use-id>(toolu_\w+)<\/tool-use-id>/g)) { jobOver(m[1], t); end(m[1]); }
    for (const m of line.matchAll(/<task-id>(\w+)<\/task-id>/g)) {
      // AN END READ BEFORE ITS JOB: a notice for a task id no receipt has named yet (a background sub-agent that finished
      // inside the turn that launched it: its notices are written before that turn's launch). Kept, so the receipt read
      // next opens no job; dropped, the receipt opened one that stayed open until a later line, if any, ended it
      if (!s.bgIds[m[1]]) { if (Object.keys(s.stopped).length > 200) s.stopped = {}; if (Number.isFinite(t)) s.stopped[m[1]] = t; continue; }
      jobOver(s.bgIds[m[1]], t); end(s.bgIds[m[1]]);
    }
    // (a background sub-agent's notice names it by its agentId, its task id: its end, whether or not its transcript has been
    // read yet (`subOver`). Only one that finished: a running one's progress notice is no end)
    if (!/<status>(running|pending)<\/status>/.test(line)) for (const m of line.matchAll(/<task-id>(\w+)<\/task-id>/g)) if (s.subAgents[m[1]] || AGENT_ID.test(m[1])) subOver(s, m[1], t);
  }
  if (line.includes('"task_status"')) {
    const m = /"taskId"\s*:\s*"(\w+)"[^}]*?"status"\s*:\s*"(\w+)"/.exec(line);
    if (m && m[2] !== "running" && m[2] !== "pending") {
      jobOver(s.bgIds[m[1]], Date.parse(/"timestamp":\s*"([^"]+)"/.exec(line)?.[1] ?? "") / 1000);
      end(s.bgIds[m[1]]);
    }
  }
  // THE HARNESS'S OWN END OF TURN (a lead's turn closed with this record, and herdr went on saying
  // "working" for 30 minutes, its title already back to idle)
  if (!sub && line.includes('"turn_duration"') && /"subtype"\s*:\s*"turn_duration"/.test(line)) {
    const t = Date.parse(/"timestamp":\s*"([^"]+)"/.exec(line)?.[1] ?? "") / 1000;
    if (Number.isFinite(t) && now - t <= WINDOW_S) s.turnEndT = Math.max(s.turnEndT, t);
  }
  // ...AND ITS REPLY'S OWN STOP, where the harness writes no `turn_duration` (the desktop app seldom does, so a turn of
  // its sessions would never read as over): an assistant record that stops with `end_turn` ends its turn, as
  // the contract reads it (claude-code.ts). Parsed, since the words can also stand inside a result's text
  if (!sub && line.includes('"end_turn"')) {
    let o: any;
    try { o = JSON.parse(line); } catch { o = null; }
    const t = Date.parse(o?.timestamp) / 1000;
    if (o?.type === "assistant" && o.message?.stop_reason === "end_turn" && !o.isSidechain && Number.isFinite(t) && now - t <= WINDOW_S) s.turnEndT = Math.max(s.turnEndT, t);
  }
  // A COMPACTION LOWERS THE CONTEXT (spec 004 FR1): the harness's `compact_boundary` says what it kept (`postTokens`), until
  // the next assistant message says what the model saw. Its own, never a sub-agent's
  if (!sub && line.includes('"compact_boundary"')) {
    let o: any;
    try { o = JSON.parse(line); } catch { o = null; }
    const m = o?.type === "system" && o.subtype === "compact_boundary" ? o.compactMetadata : null, t = Date.parse(o?.timestamp) / 1000;
    if (m && Number.isFinite(t) && Number.isFinite(m.postTokens) && t >= (s.context?.t ?? -Infinity)) {
      const autoAt = m.trigger === "auto" && Number.isFinite(m.preTokens) ? Math.min(m.preTokens, s.context?.autoAt ?? Infinity) : s.context?.autoAt ?? null;
      s.context = { used: m.postTokens, t, model: s.context?.model ?? null, autoAt };
    }
  }
  const result = line.includes('"tool_result"');
  // a prompt, a result or a notification hands the turn back to the model: its own, never a sub-agent's. An interrupt or a
  // local slash command's output gets no answer, so it opens nothing
  const head = line.slice(0, 600);
  if (!sub && (result || line.includes("task-notification") || /"type"\s*:\s*"user"/.test(head)) && !/"isMeta"\s*:\s*true/.test(head)
      && !line.includes("Request interrupted by user") && !line.includes("<local-command") && !line.includes("<command-name>")) {
    const t = Date.parse(/"timestamp":\s*"([^"]+)"/.exec(line)?.[1] ?? "") / 1000;
    if (Number.isFinite(t) && now - t <= WINDOW_S) s.userSideT = Math.max(s.userSideT, t);
  }
  if (result) {
    // every result is work but a watch's (fleet.py's _track_work): the record's own time, never one quoted inside it
    let work = false, launch = false;
    for (const m of line.matchAll(/"tool_use_id":\s*"(toolu_\w+)"/g)) {
      work ||= !(m[1] in s.waitOpen);
      launch ||= !!s.agentCalls[m[1]];
      delete s.pending[m[1]]; delete s.subPending[m[1]]; delete s.waitOpen[m[1]]; delete s.listenIds[m[1]];
    }
    const t = work ? Date.parse(/"timestamp":\s*"([^"]+)"/.exec(line)?.[1] ?? "") / 1000 : NaN;
    if (Number.isFinite(t) && now - t <= WINDOW_S) { s.lastResult = Math.max(s.lastResult, t); if (!sub) s.ownWork = Math.max(s.ownWork, t); }
    // A FOREGROUND SUB-AGENT ENDS AT ITS LAUNCH'S RESULT, which carries its answer and its agentId (an async launch's receipt
    // names it too, at its start: not an end), whether or not its transcript has been read yet (`subOver`): the result of a
    // launch this log made, or of one it already knows
    const child = /agentId: (\w+)/.exec(line)?.[1];
    if (child && (s.subAgents[child] || launch) && !line.includes("Async agent launched")) subOver(s, child, Date.parse(/"timestamp":\s*"([^"]+)"/.exec(line)?.[1] ?? "") / 1000);
  }
  if (line.includes('"assistant"') || line.includes('"agent-name"') || line.includes('"custom-title"')
      || (line.includes('"user"') && (!result || line.includes("background with ID") || line.includes("Async agent launched")))) ingest(s, line, now, sub);
}

/** One log line into a session. Tolerant by design: the log format is not a contract. */
export function ingest(s: Session, raw: string, now: number, sub: boolean | string = false): void {
  let o: any;
  try { o = JSON.parse(raw); } catch { return; }
  if (o.type === "agent-name" && o.agentName && !sub) { s.name = o.agentName; s.madeUpName = false; return; }
  // (a name of its own replaces the one made up for it, never the agent-name it already has)
  if (o.type === "custom-title" && o.customTitle && !sub) { if (s.name === null || s.madeUpName) { s.name = o.customTitle; s.madeUpName = false; } return; }
  if (!sub && s.name === null && typeof o.cwd === "string" && o.cwd) { s.name = unnamed(o.cwd, s.id); s.madeUpName = true; }
  if (o.type === "user") {
    // (another session's message, as it arrived: its meeting is its sender's, found at the next look, `Reader.heard`)
    const peer = sub ? null : peerOf(o);
    if (peer) { s.peers.push(peer); if (s.peers.length > PEERS_KEPT) s.peers.shift(); }
    let spoke = !sub;
    for (const b of Array.isArray(o.message?.content) ? o.message.content : []) {
      if (b?.type !== "tool_result") continue;
      spoke = false;
      const text = JSON.stringify(b.content);
      // TaskStop gets no notification, so remember which job id each background call was given
      const id = /background with ID: (\w+)/.exec(text)?.[1] ?? (s.agentCalls[b.tool_use_id] ? /agentId: (\w+)/.exec(text)?.[1] : undefined);
      if (id) s.bgIds[id] = b.tool_use_id;
      // a sub-agent launched async ends like a background job; the harness's own receipt says so
      const started = Date.parse(o.timestamp) / 1000 || now;
      if (s.agentCalls[b.tool_use_id] && text.includes("Async agent launched") && started > s.restartT) {
        s.bg[b.tool_use_id] = started;
        s.bgWhat[b.tool_use_id] = { tool: "Agent", command: null, sub: null };
      }
      if (id && s.stopped[id]) {
        // (a notice read first ended a sub-agent: its end is the sub-agent's end, as it would have been read in order)
        const at = s.stopped[id];
        if (typeof at === "number" && LAUNCH_TOOLS.has(s.bgWhat[b.tool_use_id]?.tool ?? "") && !sub) s.subEnd = Math.max(s.subEnd, at);
        delete s.bg[b.tool_use_id]; delete s.bgWhat[b.tool_use_id]; delete s.subBg[b.tool_use_id]; delete s.bgWaits[b.tool_use_id]; delete s.stopped[id];
      }
      delete s.agentCalls[b.tool_use_id]; delete s.bgLaunches[b.tool_use_id];
    }
    if (spoke) notePrompt(s, o);
    return;
  }
  if (o.type !== "assistant") return;
  const t = Date.parse(o.timestamp) / 1000;
  if (!Number.isFinite(t) || now - t > WINDOW_S) return;
  if (!sub && o.cwd) s.cwd = canon(String(o.cwd));
  if (!sub) s.assistantT = Math.max(s.assistantT, t);
  s.last = Math.max(s.last, t);
  // (a sub-agent's own newest record: the builder's `last`, its calls and its replies)
  const subRec = typeof sub === "string" ? s.subAgents[sub] : undefined;
  if (subRec) subRec.last = Math.max(subRec.last, t);
  s.tokens += o.message?.usage?.output_tokens ?? 0;
  // WHAT THE MODEL SAW, its own newest message's (a `<synthetic>` notice carries no real usage)
  const u = o.message?.usage, model = o.message?.model;
  if (!sub && u && model !== "<synthetic>" && t >= (s.context?.t ?? -Infinity)) {
    const used = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
    s.context = { used, t, model: typeof model === "string" ? model : s.context?.model ?? null, autoAt: s.context?.autoAt ?? null };
  }
  const content = o.message?.content;
  if (!Array.isArray(content)) return;
  for (const b of content) {
    if (b?.type !== "tool_use") continue;
    const inp = b.input ?? {}, given = inp.file_path ?? inp.notebook_path, path = given && canon(String(given));
    const line = SHELLS.has(b.name) ? String(inp.command ?? "") : "";
    if (sub) s.subLast = Math.max(s.subLast, t);
    const c = SHELLS.has(b.name) ? parseCommand(line, s.cwd) : null;
    // (from this record's own folder: Claude Code's cd carries to the next call, and the session's newest folder can be another)
    const ran = ranFile(c?.ran, s.cwd);
    // A BACKGROUND CALL THAT ONLY WAITS PLACES NOTHING, the builder's rule too (`onlyWaitsAway`; AC11 chunk 1):
    // no `lastCall`, not in `calls`. Command Bridge's own watch or serve parks and stays (the listen loop reads it)
    // (parks: any of its programs is in PARK, by its runs; the builder's `onlyWaitsAway` reads the same list)
    // (A MONITOR ONLY WAITS: its watcher's lines come back as notices; it has no background flag, and is no work and no job
    // however long it runs, as the contract's table has it, channels.json; tests/reader.test.ts)
    const monitor = b.name === "Monitor";
    const away = monitor || (!!inp.run_in_background && (isWait(line) || listens(line)) && !parksBy(normalizeCommand(line)));
    // A READ OF ITS OWN BACKGROUND JOB'S OUTPUT IS THAT JOB'S (the stream's `output_of`, claude-code.ts; one pattern, kinds.ts
    // TASK_OUTPUT): the harness's output file of a job this session launched, known by its receipt (`bgIds`). No place of its
    // own: a lead reads its watch's output at every wake
    const jobOut = path ? taskOutputId(path) : undefined, output = FILE_TOOLS[b.name] === "read" && !!jobOut && jobOut in s.bgIds;
    if (!sub && !away && t >= (s.lastCall?.t ?? 0)) {
      s.lastCall = { tool: String(b.name), id: b.id ?? null, t, target: FILE_TOOLS[b.name] && path ? path.replaceAll("\\", "/") : null, command: c?.cmd ?? null, sub: c?.sub ?? null, op: FILE_TOOLS[b.name] ?? null, ...(ran ? { ran } : {}), ...(c?.eco ? { eco: c.eco } : {}), ...(output ? { output: true as const } : {}) };
    }
    if (!sub && !away) {
      s.calls.push({ tool: String(b.name), id: b.id ?? null, t, target: FILE_TOOLS[b.name] && path ? path.replaceAll("\\", "/") : null, command: c?.cmd ?? null, sub: c?.sub ?? null, op: FILE_TOOLS[b.name] ?? null, ...(ran ? { ran } : {}), ...(c?.eco ? { eco: c.eco } : {}), ...(output ? { output: true as const } : {}) });
      if (s.calls.length > RECENT_CALLS) s.calls.shift();
    }
    // (a sub-agent's own calls, kept apart for its copy, by the same rule as its parent's)
    const mine = subRec;
    // A SUB-AGENT RESUMED (the fold's rule): a SendMessage continues it after its end, its own log going on with no new start,
    // so a call of its own after its end is that life resumed, not ended
    if (mine && mine.ended !== null && t > mine.ended) mine.ended = null;
    if (mine && !away) {
      mine.calls.push({ tool: String(b.name), id: b.id ?? null, t, target: FILE_TOOLS[b.name] && path ? path.replaceAll("\\", "/") : null, command: c?.cmd ?? null, sub: c?.sub ?? null, op: FILE_TOOLS[b.name] ?? null, ...(ran ? { ran } : {}), ...(output ? { output: true as const } : {}) });
      if (mine.calls.length > RECENT_CALLS) mine.calls.shift();
    }
    // A BACKGROUND CALL THAT ONLY WAITS IS STILL OPEN UNTIL THE HARNESS ENDS IT (a watch, a follower, a server, a Monitor,
    // which needs no background flag): no job and no work, but the agent is listening, and a reader of the document sees
    // that only here. Its program and subcommand, never its line, as for a job
    if (b.id && t > s.restartT && (monitor || (inp.run_in_background && SHELLS.has(b.name) && (isWait(line) || listens(line))))) {
      if (Object.keys(s.bgWaits).length > 200) s.bgWaits = {};      // a dead session's strays
      s.bgWaits[b.id] = { tool: String(b.name), command: c?.cmd ?? null, sub: c?.sub ?? null, ...(ran ? { ran } : {}), t };
    }
    // WAITING ISN'T WORKING, BUT A LONG JOB IS (JJ: "I see vela idle" while it ran Codex): fleet.py's _track_work.
    // Every call is work but a wait, and a job left running counts until the harness reports it done
    if (monitor || isWait(line)) {
      if (b.id) s.waitOpen[b.id] = t;
      if (/\b(say|brief)\b/.test(line)) { s.waitWork = Math.max(s.waitWork, t); if (!sub) s.ownWork = Math.max(s.ownWork, t); }
    } else {
      if (b.id && !inp.run_in_background && follows(line)) s.listenIds[b.id] = true;
      s.lastWork = Math.max(s.lastWork, t);
      if (!sub) s.ownWork = Math.max(s.ownWork, t);
      if (b.id) {
        if (Object.keys(s.pending).length > 200) s.pending = {};      // a dead session's strays
        if (Object.keys(s.subPending).length > 200) s.subPending = {};
        if (!sub) s.pending[b.id] = t;
        else s.subPending[b.id] = t;
        // (AN ASYNC LAUNCH'S JOB STARTS AT ITS RECEIPT, as the contract's: `ingest`'s "Async agent launched" above. Until then
        // its open call is its work; from its call, a launch whose receipt never came, a failed one, ran 6 h)
        if (inp.run_in_background && !listens(line) && t > s.restartT && !LAUNCH_TOOLS.has(String(b.name))) {
          s.bg[b.id] = t; s.bgWhat[b.id] = { tool: String(b.name), command: c?.cmd ?? null, sub: c?.sub ?? null, ...(ran ? { ran } : {}) };
          if (sub) s.subBg[b.id] = true;
        }
        if (b.name === "Agent" || b.name === "Task") {
          s.agentCalls[b.id] = true;
          // (a background launch, open until its receipt: no sub-agent at work yet, `gather`'s "not launching")
          if (inp.run_in_background) s.bgLaunches[b.id] = true;
        }
      }
    }
    // (its own job's output is no file it worked on: no touch, no place, for /state as for the document)
    if (output) continue;
    if (FILE_TOOLS[b.name] && path) {
      const op = FILE_TOOLS[b.name], chars = String(inp.new_string ?? inp.content ?? "").length;
      const rec = (s.touches[path] ??= { n: 0, chars: 0, t: 0, op: "read" });
      rec.n++; rec.chars += chars;
      if (t >= rec.t) { rec.t = t; rec.op = op; }
      // A SUB-AGENT'S WORK FURNISHES THE FLOOR, BUT IT ISN'T WHAT ITS PARENT IS DOING (JJ, the audit: "Magnus reading a
      // TNI file" was no read of its own): below here is what the agent itself is shown doing
      if (sub) continue;
      const lt: LastTouch = { kind: "file", path, t, op, chars };
      remember(s, lt);
      // THE TOKENS SET HOW LONG IT STAYS (JJ): a note holds its agent past newer commands
      const until = t + Math.min(HOLD_MAX_S, HOLD_MIN_S + chars / CHARS_PER_TOKEN / TOKENS_PER_S);
      if (!s.noteHold || until > s.noteHold.until) s.noteHold = { ...lt, until };
    } else if (b.name === "SendMessage" && inp.to) {
      // (handing a message over is its own work; the meeting is drawn once the other session's log shows it, `Reader.heard`)
      if (!sub) { s.lastWork = Math.max(s.lastWork, t); s.ownWork = Math.max(s.ownWork, t); }
    } else if (b.name === "TaskStop") {
      // a sub-agent's TaskStop ends the job it started, which counts as its parent's (fleet.py merges a sub-agent's jobs)
      // ...and when the parent stops a sub-agent's job, the receipt naming its task id may not be read yet
      const id = String(inp.task_id ?? "");
      // (a stop naming a sub-agent, by its agentId, is its end, whether or not its transcript has been read yet)
      if (s.subAgents[id] || AGENT_ID.test(id)) subOver(s, id, t);
      if (s.bgIds[id]) { delete s.bg[s.bgIds[id]]; delete s.bgWhat[s.bgIds[id]]; delete s.subBg[s.bgIds[id]]; delete s.bgWaits[s.bgIds[id]]; }
      else if (id) { if (Object.keys(s.stopped).length > 200) s.stopped = {}; s.stopped[id] = true; }
    } else if (SHELLS.has(b.name)) {
      if (!c) continue;
      if (c.to) { if (!sub) noteBrief(s, c.to, t); continue; }   // a brief is a meeting, not a place
      const station = c.sub ?? c.cmd, key = `${c.cmd} ${station}`;
      const rec = (s.machines[key] ??= { n: 0, t: 0, cmd: c.cmd, sub: station, family: c.family });
      rec.n++; rec.t = Math.max(rec.t, t);
      if (sub) continue;
      remember(s, { kind: "machine", cmd: c.cmd, sub: station, family: c.family, t, op: "run", chars: 0, voice: c.sub === "watch" || c.sub === "say" });
    }
  }
}

/** Its own last touches, newest last: a file that is no place (a relative path) is skipped when it's shown, so a few are kept. */
const RECENT_KEPT = 40;
function remember(s: Session, lt: LastTouch): void {
  s.recent.push(lt);
  if (s.recent.length > RECENT_KEPT) s.recent.shift();
}

/** When the owner said something: the time only, never the words. Tool results and harness notices aren't speech. */
function notePrompt(s: Session, o: any): void {
  const c = o.message?.content, text = typeof c === "string" ? c : Array.isArray(c) ? c.find((b: any) => b?.type === "text")?.text : null;
  const t = Date.parse(o.timestamp) / 1000;
  if (o.isMeta || !text || text.trimStart().startsWith("<") || !Number.isFinite(t)) return;
  s.prompts.push(t);
  if (s.prompts.length > PROMPTS_KEPT) s.prompts.shift();
}

function noteBrief(s: Session, to: string, t: number): void {
  const b = s.brief;
  s.brief = b && b.to === to && t - b.t < MEET_S ? { ...b, t } : { to, t0: t, t };   // one meeting per pair, extended
  s.lastWork = Math.max(s.lastWork, t); s.ownWork = Math.max(s.ownWork, t);
}

export function parseHerdr(data: any): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of data?.result?.panes ?? []) if (p.agent && p.label && p.agent_status) out[p.label] ??= p.agent_status;
  return out;
}

/** {} when Herdr isn't here: watching still works from the logs alone. {} too, with no process started, where this one is
 *  not to ask it (herdr.ts herdrHere: a made-up home, other logs, TNI_HERDR=off). */
export async function herdrPanes(): Promise<Record<string, string>> {
  if (!herdrHere()) return {};
  try { return parseHerdr(JSON.parse((await run(installed("herdr"), ["pane", "list"], { timeout: 3000, windowsHide: true })).stdout)); } catch { return {}; }
}

/** The Claude Code config folders whose logs are read: TNI_CLAUDE_DIRS when set, else every `~/.claude*` with a projects/
 *  in it and the one Claude Code's own CLAUDE_CONFIG_DIR names, wherever it is, each once. */
export function defaultConfigDirs(env: NodeJS.ProcessEnv = process.env, home = homedir()): string[] {
  if (env.TNI_CLAUDE_DIRS) return env.TNI_CLAUDE_DIRS.split(delimiter);
  const dirs = readdirSync(home).filter((d) => d.startsWith(".claude")).map((d) => join(home, d));
  if (env.CLAUDE_CONFIG_DIR) dirs.push(resolve(env.CLAUDE_CONFIG_DIR));
  return [...new Set(dirs.map((d) => resolve(d)))].filter((d) => existsSync(join(d, "projects")));
}

const shareOf = (th: Thing, who: string, n: number) => { th.shares[who] = (th.shares[who] ?? 0) + n; };

export class Reader {
  sessions = new Map<string, Session>();
  private roots = new Map<string, string | null>();
  private herdr = { at: 0, panes: {} as Record<string, string> };
  private subOffsets = new Map<string, number>();
  private metaSeen = new Map<string, number>();

  private codexLogs = new Map<string, LogState>();
  private codexLabels = new Map<string, string>();
  constructor(private configDirs: string[] = defaultConfigDirs(), private panes: () => Promise<Record<string, string>> = herdrPanes, private codexDirs: string[] = [],
              private desktop?: Pick<DesktopIds, "logsOf">) {}

  /** ANOTHER SESSION'S MESSAGE IS A MEETING ONCE IT ARRIVED (peer.ts): each one a receiver's log shows, its sender found by
   * `senderOf`, starts or extends the sender's brief to the receiver at the time it arrived. One whose sender can't be told
   * waits for a later look (a log not read yet) until its meeting would be over. Run at the end of every scan. */
  heard(now: number): void {
    if (![...this.sessions.values()].some((s) => s.peers.length)) return;
    const byId = new Map([...this.sessions.values()].map((x) => [x.id, x]));
    const mains: Main[] = [...byId.values()].map((x) => ({ id: x.id, name: x.name, last: x.last }));
    const desk = this.desktop ?? desktopIds(systemHome);
    for (const s of this.sessions.values()) {
      if (!s.peers.length || !s.name) continue;
      s.peers = s.peers.filter((p) => {
        if (now - p.t >= MEET_S) return false;
        const from = senderOf(p, (l) => desk.logsOf(l), mains, s.id), by = from ? byId.get(from) : undefined;
        if (!by) return true;
        const b = by.brief;
        by.brief = b && b.to === s.name && p.t - b.t < MEET_S ? { ...b, t: Math.max(b.t, p.t) } : { to: s.name!, t0: p.t, t: p.t };
        return false;
      });
    }
  }
  /** Stats and folder lists through a watch, looked at again only when changed (the gatherer's, NFR2); without it, all
   * of them each scan, as TNI's own reader and the tests have it. */
  fsCache?: FsCache;
  private stat = (p: string) => (this.fsCache ? this.fsCache.stat(p) : statSync(p));
  private list = (d: string) => (this.fsCache ? this.fsCache.list(d) : readdirSync(d));

  private repoRoot(path: string): string | null {
    if (!isAbsolute(path)) return null;     // relative to nobody knows where: it would walk up to a floor named ".."
    // (a share is never read, so a file on one is on no repo's floor; declared.ts decides it without touching the path)
    if (isNetworkPath(path)) return null;
    // (a `..` worked out first, as logged-path.ts does: a root is a folder git is later run in)
    if (/(^|[\\/])\.\.([\\/]|$)/.test(path)) path = resolve(path);
    let d = extname(path) ? dirname(path) : path;
    const seen: string[] = [];
    let root: string | null = null;
    for (;;) {
      if (this.roots.has(d)) { root = this.roots.get(d) as string | null; break; }
      seen.push(d);
      if (loggedExists(join(d, ".git"))) { root = d; break; }
      const up = dirname(d);
      if (up === d) break;
      d = up;
    }
    for (const x of seen) this.roots.set(x, root);
    return root;
  }

  /** A file's facts for the agent-state document: its repository's name, its path inside it, and its note type when the
   * repository is an Obsidian vault and the file a note. Nulls outside every repository. */
  fileFacts(path: string): { repo: string | null; note: string | null; rel?: string } {
    const place = this.placeOf(path);
    if (!place.repo) return place;
    const root = this.repoRoot(path)!;
    return { ...place, note: loggedExists(join(root, ".obsidian")) && place.rel!.toLowerCase().endsWith(".md") ? noteKind(path, place.rel!) : null };
  }

  /** A file's place alone: its repository's name and its path inside it (nulls outside every repository), `note` always
   * null. What a station needs (counts.ts): no vault marker asked for and no note read, since in a first
   * start's replay of the week those were 1.2 s of the counter's lookups, for a note type no station uses. The roots and
   * names are cached by folder. */
  placeOf(path: string): { repo: string | null; note: null; rel?: string } {
    const root = this.repoRoot(path);
    if (!root) return { repo: null, note: null };
    this.met.set(root, ++this.metN);
    return { repo: this.repoName(root), note: null, rel: relative(root, path).replaceAll("\\", "/") };
  }

  /** Each repository seen so far, by its floor's name, with every worktree root of it met, the most recently met first, and
   * the floors in that order too (overlay 9's repo state: dirt is a worktree's own, so each is read). */
  metRoots(): Map<string, string[]> {
    const out = new Map<string, string[]>();
    for (const [root] of [...this.met].sort((a, b) => b[1] - a[1])) {
      if (isNetworkPath(root)) continue;     // (a drive letter local when met and mapped to a share since: never read)
      const name = this.repoName(root);
      out.set(name, [...(out.get(name) ?? []), root]);
    }
    return out;
  }
  // (when each root was last met, as an order: a counter, not a clock)
  private met = new Map<string, number>();
  private metN = 0;

  /** Each repository seen so far, by its floor's name, with one root to read it from (overlay 9's git chart: a worktree
   * reads the whole history with --all, so any one of them will do). */
  repoRoots(): Map<string, string> {
    const out = new Map<string, string>();
    for (const [root, name] of this.names) if (!out.has(name) && !isNetworkPath(root)) out.set(name, root);   // (as metRoots)
    return out;
  }

  // A WORKTREE IS ITS REPOSITORY (JJ: "I think work trees should be shown in the same repo floor"): its `.git` is a
  // file, `gitdir: <repository>/.git/worktrees/<name>`, however its own folder is named. A submodule's points elsewhere and
  // is its own. (shortcut: a bare repository's worktrees keep their folder's name; read `commondir` if one ever shows up)
  private names = new Map<string, string>();
  private repoName(root: string): string {
    let name = this.names.get(root);
    if (name) return name;
    name = basename(root);
    const dir = gitdirLine(root), main = dir && /^(.*)[\\/]\.git[\\/]worktrees[\\/][^\\/]+$/.exec(resolve(root, dir))?.[1];
    if (main) name = basename(main);
    this.names.set(root, name);
    return name;
  }

  // SCRATCH OUTSIDE EVERY REPO IS WORK, AND HAS A PLACE: THE SCRATCH FLOOR (kinds.ts SCRATCH_FLOOR, the project owner's
  // ruling; until then a temp file was on no floor, and its agent stood at its last real thing, looking busy there). What git
  // ignores inside a repo is a real file worked on (a notebook tool's output images), so it's an object by its name and
  // type like any other. A path relative to nobody knows where is still no place
  private scratch = (path: string) => !this.repoRoot(path) && isAbsolutePath(path);
  private noPlace = (path: string) => !this.repoRoot(path) && !isAbsolutePath(path);

  /** Bytes read. `max`: at most this much now (a first look's tail, read over several ticks); the rest at the next. */
  private readLog(log: string, size: number, now: number, max = Infinity): number {
    let s = this.sessions.get(log);
    if (!s) { s = newSession(log); this.sessions.set(log, s); }
    if (size <= s.offset) return 0;
    // a first look reads only the tail: the name is logged again and again, and logs reach gigabytes. It starts at the
    // tail's first whole line; what of the tail isn't read this tick waits for the next (`catchUp`)
    const first = s.offset === 0 && size > TAIL_BYTES, from = first ? size - TAIL_BYTES : s.offset;
    const fd = openSync(log, "r");
    let chunk: Buffer;
    try {
      chunk = Buffer.alloc(Math.min(size - from, max));
      readSync(fd, chunk, 0, chunk.length, from);
      // (a line longer than what's left of the budget is read whole: no tick stops inside one)
      if (chunk.lastIndexOf(10) < (first ? chunk.indexOf(10) + 1 : 0) && from + chunk.length < size) {
        chunk = Buffer.alloc(size - from);
        readSync(fd, chunk, 0, chunk.length, from);
      }
    } finally { closeSync(fd); }
    const adapter = this.codexLogs.get(log);
    if (adapter) {
      s.id = adapter.agent;
      if (first) primeRollout(adapter, log, size);
    }
    const start = first ? chunk.indexOf(10) + 1 : 0;
    const end = chunk.lastIndexOf(10) + 1;           // a half-written last line waits for the next pass
    s.offset = from + Math.max(end, start);
    s.catchUp = s.offset < size;
    for (const line of chunk.subarray(start, end).toString("utf8").split("\n")) {
      if (!adapter) { readLine(s, line, now); continue; }
      for (const e of codexLine(adapter, line)) {
        s.last = Math.max(s.last, e.t);
        if (e.kind === "usage") s.context = { used: e.used!, model: e.model ?? null, t: e.t, autoAt: null, window: e.window };
        if (e.kind === "spend") s.tokens += e.tokens!.output;
        if (e.channel === "prompt") {
          s.userSideT = e.t;
          s.prompts.push(e.t);
          if (s.prompts.length > PROMPTS_KEPT) s.prompts.shift();
        }
        if (e.kind === "agent_start") s.born = e.t;
        if (e.kind === "agent_end" && e.parent === s.id) {
          subOver(s, e.agent, e.t);
          s.subEnd = Math.max(s.subEnd, e.t);
        }
        if (e.channel === "reply" || e.channel === "return") s.turnEndT = s.assistantT = e.t;
        if (e.kind === "call" && e.call) {
          s.pending[e.call] = e.t;
          if (e.tool === "Agent") s.agentCalls[e.call] = true;
          if (e.waits) s.listenIds[e.call] = true;
          s.ownWork = s.lastWork = s.assistantT = e.t;
          s.lastCall = { id: e.call, tool: e.tool!, target: e.path ?? null, command: e.cmd ?? null, sub: e.sub ?? null, op: e.op === "read" ? "read" : e.op === "write" || e.op === "edit" ? "write" : null, t: e.t };
          s.calls.push(s.lastCall);
          if (s.calls.length > RECENT_CALLS) s.calls.shift();
        }
        if (e.kind === "result" && e.call) {
          delete s.pending[e.call];
          delete s.listenIds[e.call];
          delete s.agentCalls[e.call];
          s.ownWork = s.lastWork = s.lastResult = s.userSideT = e.t;
        }
      }
      if (adapter.parent) s.parent = adapter.parent;
      s.name = adapter.name;
      s.cwd = adapter.codex?.cwd ?? null;
    }
    return chunk.length;
  }

  // A SUB-AGENT'S WORK IS ITS PARENT'S: each writes <session>/subagents/agent-*.jsonl beside the parent's log
  private readSubAgents(s: Session, now: number): void {
    const dir = join(s.log.replace(/\.jsonl$/, ""), "subagents");
    let names: string[];
    try { names = this.list(dir); } catch { return; }
    for (const n of names) {
      // AN AGENT'S OWN RECORD SAYS WHEN IT'S DONE: `agent-*.meta.json` gains `"finished": true` and names the call that
      // launched it, whether or not its parent's log ever got the completion notice
      if (n.startsWith("agent-") && n.endsWith(".meta.json")) {
        const meta = join(dir, n), mt = this.stat(meta).mtimeMs;
        if (this.metaSeen.get(meta) === mt) continue;
        this.metaSeen.set(meta, mt);
        try {
          const m = JSON.parse(readFileSync(meta, "utf8"));
          if (m.finished && m.toolUseId) { delete s.bg[m.toolUseId]; delete s.bgWhat[m.toolUseId]; delete s.subBg[m.toolUseId]; delete s.bgWaits[m.toolUseId]; }
          // (and the sub-agent itself is over, its copy gone, at its record's last change)
          const id = n.slice("agent-".length, -".meta.json".length);
          // (kept even before its transcript is read, which may come later in this listing: never revived by it)
          if (m.finished && (s.subAgents[id] || now - mt / 1000 <= ACTIVE_S)) subOver(s, id, mt / 1000);
        } catch { /* half written */ }
        continue;
      }
      if (!n.startsWith("agent-") || !n.endsWith(".jsonl")) continue;
      const log = join(dir, n), st = this.stat(log);
      if (now - st.mtimeMs / 1000 > ACTIVE_S) continue;
      const size = st.size, off = this.subOffsets.get(log) ?? Math.max(0, size - SUB_TAIL_BYTES);
      // ITS START IS ITS TRANSCRIPT'S FIRST RECORD, not the first line a first look reads (only its tail, past SUB_TAIL_BYTES):
      // the contract's start is its first record
      const id = n.slice("agent-".length, -".jsonl".length);
      if (!this.subOffsets.has(log) && off > 0 && !s.subAgents[id]) {
        const t = firstStamp(log);
        if (t !== null) s.subAgents[id] = { started: t, last: t, calls: [], ended: null };
      }
      if (size <= off) continue;
      const fd = openSync(log, "r"), chunk = Buffer.alloc(size - off);
      readSync(fd, chunk, 0, chunk.length, off);
      closeSync(fd);
      const end = chunk.lastIndexOf(10) + 1;
      this.subOffsets.set(log, off + end);
      for (const line of chunk.subarray(0, end).toString("utf8").split("\n")) readLine(s, line, now, id);
    }
  }

  /**
   * Read what the logs have added since the last look. `firstLookBytes`: at most this much of logs not looked at before is
   * read this scan, the newest first; the rest at the next scans (a cold start read a week of logs' 8 MB tails in
   * one pass, and the gatherer's first document came 25 s after its start). Logs already looked at are read in full.
   */
  scan(now: number, firstLookBytes = Infinity): void {
    const fresh: { log: string; size: number; mtime: number }[] = [], catching: typeof fresh = [];
    const t0 = this.clock(), parts: ScanParts = { ms: 0, logs: 0, bytes: 0, readMs: 0, subMs: 0 };
    const read = (log: string, size: number, mtime: number, max = Infinity): number => {
      try {
        const tr = this.clock();
        const n = this.readLog(log, size, now, max);
        const ts = this.clock();
        parts.readMs += ts - tr; parts.bytes += n;
        if (!this.codexLogs.has(log) && now - mtime < ACTIVE_S) { this.readSubAgents(this.sessions.get(log) as Session, now); parts.subMs += this.clock() - ts; }
        return n;
      } catch { return 0; /* gone between the listing and the read */ }
    };
    try { this.scanLogs(now, firstLookBytes, fresh, catching, read, parts); this.heard(now); }
    finally { parts.ms = this.clock() - t0; this.lastScan = parts; }
  }
  /** What the last scan did and how long its parts took: the slow-scan line's (`slowScanLine`). */
  lastScan: ScanParts = { ms: 0, logs: 0, bytes: 0, readMs: 0, subMs: 0 };
  /** The scan's clock, ms (the tests set it). */
  clock: () => number = () => performance.now();

  private scanLogs(now: number, firstLookBytes: number, fresh: { log: string; size: number; mtime: number }[],
                   catching: { log: string; size: number; mtime: number }[],
                   read: (log: string, size: number, mtime: number, max?: number) => number, parts: ScanParts): void {
    this.fsCache?.begin();
    for (const cfg of this.configDirs) {
      const projects = join(cfg, "projects");
      let projs: string[];
      try { projs = this.list(projects); } catch { continue; }
      for (const proj of projs) {
        const dir = join(projects, proj);
        let names: string[];
        try { names = this.list(dir); } catch { continue; }
        for (const n of names) {
          if (!n.endsWith(".jsonl")) continue;
          const log = join(dir, n);
          let st;
          parts.logs++;
          try { st = this.stat(log); } catch { continue; }
          const mtime = st.mtimeMs / 1000;
          // (a session gone quiet past the window is dropped, its sub-agents' offsets with it: a reader started now would
          // never have read it, and kept it grew with every week of uptime)
          if (now - mtime > WINDOW_S) { if (this.sessions.has(log)) this.forget(log); continue; }
          const known = this.sessions.get(log);
          if (firstLookBytes === Infinity || (known && !known.catchUp)) read(log, st.size, mtime);
          else (known ? catching : fresh).push({ log, size: st.size, mtime });
        }
      }
    }
    for (const { path: log, id, label } of rolloutLogs(this.codexDirs, this.list, this.codexLabels)) {
      let st;
      try { st = this.stat(log); } catch { continue; }
      const mtime = st.mtimeMs / 1000;
      if (now - mtime > WINDOW_S) {
        this.sessions.delete(log);
        this.codexLogs.delete(log);
        continue;
      }
      let adapter = this.codexLogs.get(log);
      if (!adapter) {
        adapter = newLogState(id);
        adapter.codex = rolloutState(log);
        this.codexLogs.set(log, adapter);
      }
      const known = this.sessions.get(log);
      if (label) { adapter.name = label; if (known) known.name = label; }
      if (firstLookBytes === Infinity || (known && !known.catchUp)) read(log, st.size, mtime);
      else (known ? catching : fresh).push({ log, size: st.size, mtime });
    }
    // A TICK'S FIRST LOOKS STAY IN ITS BUDGET: a tail still being read first (a first look's rest), then new
    // first looks, newest first, each read only as far as what's left. An 8 MB tail read in one tick left agents.json
    // 4.1 s unwritten on a cold start
    let left = firstLookBytes;
    this.firstLookRead = 0;
    for (const f of [...catching, ...fresh.sort((a, b) => b.mtime - a.mtime)]) {
      if (left <= 0) break;
      const n = read(f.log, f.size, f.mtime, left);
      left -= n;
      this.firstLookRead += n;
    }
    const sessions = new Map<string, Session>();
    for (const path of this.codexLogs.keys()) {
      const s = this.sessions.get(path);
      if (s) sessions.set(s.id, s);
    }
    for (const child of sessions.values()) {
      if (!child.parent) continue;
      // Nested helpers appear as copies of the root lane too. A missing parent can arrive next tick.
      let owner = sessions.get(child.parent);
      const seen = new Set([child.id]);
      while (owner?.parent && !seen.has(owner.id)) {
        seen.add(owner.id);
        owner = sessions.get(owner.parent);
      }
      if (!owner || seen.has(owner.id)) continue;
      const ended = sessions.get(child.parent)?.subAgents[child.id]?.ended ?? null;
      owner.subAgents[child.id] = { started: child.born ?? child.last, last: child.last, calls: child.calls, ended };
      owner.subLast = Math.max(owner.subLast, child.ownWork);
      if (ended !== null) owner.subEnd = Math.max(owner.subEnd, ended);
    }
  }
  /** Bytes the last scan read in first looks (the gatherer's budget, and its test). */
  firstLookRead = 0;

  /** A session and what was kept of its sub-agents' logs, under its own folder. */
  private forget(log: string): void {
    this.sessions.delete(log);
    const under = log.slice(0, -".jsonl".length);
    for (const m of [this.subOffsets, this.metaSeen]) for (const k of m.keys()) if (k.startsWith(`${under}\\`) || k.startsWith(`${under}/`)) m.delete(k);
  }

  /** THE FIRST LOOK, IN SLICES THAT LET THE SERVER ANSWER (after a restart TNI listened 9.6-17.5 s after
   *  node was up). TNI warmed its reader with one unbudgeted scan, every log of the last week read in full, synchronously,
   *  before it bound its port, so a restart read as down. Now: `budget` bytes of first looks a scan, as the gatherer's
   *  ticks do, the event loop given back after each (`yieldNow`), until a scan reads nothing new. -> the number of scans. */
  async firstLook(budget = FIRST_LOOK_BYTES, yieldNow: () => Promise<void> = () => new Promise((ok) => setImmediate(ok))): Promise<number> {
    for (let scans = 1; ; scans++) {
      this.scan(Date.now() / 1000, budget);
      if (this.firstLookRead === 0) return scans;
      await yieldNow();
    }
  }

  /**
   * THE FILE SIDE WARMS UP (AC11 chunk 3; spec 005 "the file wrong" 1): a start with history on
   * disk read each log's tail at once and built its first document at now, dating every agent by first sight, where the
   * contract's follower walks the stream's last minutes second by second. So, as `follow.ts` does: each log written in the
   * last `warmS` (and its sub-agents' logs) is read as a first look reads it; its lines before the window go in first, as
   * history; then every log's lines in the window, in time order, with `onSecond(s)` at each whole second before the next
   * line (a document dated then, each the next's `prev`), and on to `now`. Logs quiet through the window are left to `scan`'s
   * budgeted first looks: an idle one's since is its own last work. A sub-agent's meta (its later `finished`) is left to the
   * next scan, which reads it as of now.
   */
  warm(now: number, warmS: number, onSecond: (s: number) => void, budgetMs = WARM_BUDGET_MS, clock: () => number = () => performance.now()): { cut: boolean } {
    const from = now - warmS, t0 = clock();
    // A BUDGET (~0.1 s a recently written log, a busy day 3-5 s before the first document): past it, no more logs
    // are read here (scan's first looks take them) and no more documents are made; what was read is all taken in
    let cut = false;
    const over = () => cut || (cut = clock() - t0 > budgetMs);
    const window: { t: number; s: Session; line: string; sub: boolean; i: number }[] = [];
    let n = 0;
    // a log's lines: those stamped before the window go in now, the window's wait for their turn; an unstamped line (a name)
    // goes with the line before it
    const take = (s: Session, text: string, sub: boolean) => {
      let last = -Infinity;
      for (const line of text.split("\n")) {
        if (!line) continue;
        const m = /"timestamp":\s*"([^"]+)"/.exec(line), stamped = m ? Date.parse(m[1]) / 1000 : NaN;
        if (Number.isFinite(stamped)) last = stamped;
        if (last >= from) window.push({ t: last, s, line, sub, i: n++ });
        else readLine(s, line, from, sub);
      }
    };
    const tail = (log: string, size: number, keep: number): { text: string; end: number } => {
      const at = Math.max(0, size - keep), fd = openSync(log, "r"), chunk = Buffer.alloc(size - at);
      try { readSync(fd, chunk, 0, chunk.length, at); } finally { closeSync(fd); }
      const start = at > 0 ? chunk.indexOf(10) + 1 : 0, end = chunk.lastIndexOf(10) + 1;
      return { text: chunk.subarray(start, Math.max(start, end)).toString("utf8"), end: at + Math.max(end, start) };
    };
    for (const cfg of this.configDirs) {
      const projects = join(cfg, "projects");
      let projs: string[];
      try { projs = this.list(projects); } catch { continue; }
      for (const proj of projs) {
        const dir = join(projects, proj);
        let names: string[];
        try { names = this.list(dir); } catch { continue; }
        for (const name of names) {
          if (!name.endsWith(".jsonl")) continue;
          const log = join(dir, name);
          let st;
          try { st = this.stat(log); } catch { continue; }
          if (now - st.mtimeMs / 1000 > warmS || this.sessions.has(log)) continue;
          if (over()) continue;
          const s = newSession(log);
          this.sessions.set(log, s);
          const { text, end } = tail(log, st.size, TAIL_BYTES);
          s.offset = end; s.catchUp = false;
          take(s, text, false);
          // its sub-agents' logs written in the window, from where `readSubAgents` would start; their metas wait for `scan`
          const subs = join(log.replace(/\.jsonl$/, ""), "subagents");
          let subNames: string[];
          try { subNames = this.list(subs); } catch { continue; }
          for (const sn of subNames) {
            if (!sn.startsWith("agent-") || !sn.endsWith(".jsonl")) continue;
            const sl = join(subs, sn);
            let ss;
            try { ss = this.stat(sl); } catch { continue; }
            if (now - ss.mtimeMs / 1000 > warmS) continue;
            const sub = tail(sl, ss.size, SUB_TAIL_BYTES);
            this.subOffsets.set(sl, sub.end);
            take(s, sub.text, true);
          }
        }
      }
    }
    window.sort((a, b) => a.t - b.t || a.i - b.i);
    // (from the window's first line's own second: nothing before it to see; as the follower's warm-up)
    let sec = window.length ? Math.floor(window[0].t) : Math.floor(now);
    for (const l of window) {
      for (; sec <= l.t && sec <= now && !over(); sec++) onSecond(sec);
      readLine(l.s, l.line, l.t, l.sub);
    }
    for (; sec <= now && !over(); sec++) onSecond(sec);
    return { cut };
  }

  async state(now = Date.now() / 1000, voice: Voice | null = null, fleet: Fleet | null = null): Promise<State> {
    this.scan(now);
    if (now - this.herdr.at >= HERDR_TTL_S) this.herdr = { at: now, panes: await this.panes() };
    const panes = this.herdr.panes;
    type F = { repo: string; t: number; objects: Map<string, Thing>; machines: Map<string, Thing> };
    const floors = new Map<string, F>();
    const floorOf = (root: string): F => {
      const repo = basename(root);
      let f = floors.get(repo);
      if (!f) { f = { repo, t: 0, objects: new Map(), machines: new Map() }; floors.set(repo, f); }
      return f;
    };
    const thing = (m: Map<string, Thing>, id: string, kind: string, top: string): Thing => {
      let th = m.get(id);
      if (!th) { th = { id, kind, top, t: 0, n: 0, lit: false, shares: {} }; m.set(id, th); }
      return th;
    };
    const objectOf = (path: string): [F, Thing] | null => {
      const root = this.repoRoot(path);
      // (outside every repository: a thing of the scratch floor, by `scratchId`, as the world has it, world.ts touchOf)
      if (!root) return this.scratch(path) ? [floorOf(SCRATCH_FLOOR), thing(floorOf(SCRATCH_FLOOR).objects, scratchId(path), fileKind(path), "")] : null;
      const f = floorOf(root), rel = relative(root, path), unix = rel.replaceAll("\\", "/");
      // JJ: "just the file names and the type of station should be driven by the file type"; a notes folder
      // too (JJ: "we shouldn't have any special handling for the notes repo")
      return [f, thing(f.objects, unix, fileKind(rel), "")];
    };

    const workers: Worker[] = [];
    for (const s of this.sessions.values()) {
      const who = s.name ?? s.id;
      for (const [path, rec] of Object.entries(s.touches)) {
        const hit = objectOf(path);
        if (!hit) continue;
        const [f, th] = hit;
        th.t = Math.max(th.t, rec.t); th.n += rec.n; f.t = Math.max(f.t, rec.t);
        shareOf(th, who, rec.n);
      }
      const root = s.cwd ? this.repoRoot(s.cwd) : null;
      if (root) floorOf(root).t = Math.max(floorOf(root).t, s.last);
      if (now - s.last <= ACTIVE_S || (s.name ?? "") in panes || s.name) workers.push(this.worker(s, now, panes, root, objectOf, voice, fleet));
    }
    // the newest log wins a shared name: a resumed session replaces its old one
    const best = new Map<string, Worker>();
    for (const w of workers) { const k = w.name ?? w.id, b = best.get(k); if (!b || w.last > b.last) best.set(k, w); }
    // where each up agent is drawn: what it's doing, or, working with nothing current, where it last really was
    const places = (w: Worker) => (!w.up ? [] : [w.at, ...(w.status !== "idle" ? [w.was] : [])].filter((a): a is At => !!a));
    const running = new Set([...best.values()].flatMap((w) => places(w).flatMap((a) => (a.machine ? [`${a.floor}|${a.machine}`] : []))));
    // A FLOOR PER COMMAND, ITS SUBCOMMANDS THE STATIONS (JJ), for a command that has them; see SHARED_MAX_SUBS
    const cmds = new Map<string, { n: number; t: number; subs: Map<string, Thing> }>();
    for (const s of this.sessions.values()) for (const rec of Object.values(s.machines)) {
      if (rec.t < now - ACTIVE_S * 8 && !running.has(`$ ${rec.cmd}|${rec.sub}`)) continue;
      const c = cmds.get(rec.cmd) ?? { n: 0, t: 0, subs: new Map() };
      cmds.set(rec.cmd, c);
      c.n += rec.n; c.t = Math.max(c.t, rec.t);
      const th = thing(c.subs, rec.sub, rec.family, "");
      th.t = Math.max(th.t, rec.t); th.n += rec.n;
      shareOf(th, s.name ?? s.id, rec.n);
    }
    // (earned by the subcommands it would show, never one seen hours ago: kinds.ts SHARED_MAX_SUBS)
    const showing = (cmd: string) => [...(cmds.get(cmd)?.subs.values() ?? [])]
      .filter((th) => th.id !== cmd && (th.t >= now - RETAIN_S || running.has(`$ ${cmd}|${th.id}`))).length;
    const ownFloor = (cmd: string) => showing(cmd) > SHARED_MAX_SUBS;
    // an agent at a command on the shared floor stands at that command's one station
    const toShared = (a: At | null | undefined) => {
      const cmd = a?.machine ? a.floor.slice(2) : null;
      return cmd && !ownFloor(cmd) ? { ...a!, floor: SHARED_FLOOR, machine: cmd } : a ?? null;
    };
    for (const w of best.values()) { w.at = toShared(w.at); w.was = toShared(w.was); }
    const at = [...best.values()].flatMap(places);
    const inUse = new Set(at.map((a) => `${a.floor}|${a.object ?? a.machine}`));
    // A COMMAND IN USE HAS ITS FLOOR, on top of the busiest few: its agent has nowhere else to stand (an agent on git's thirteenth)
    const inUseCmds = new Set(at.flatMap((a) => (a.machine ? [a.floor.slice(2)] : [])));
    const topCmds = [...cmds].filter(([cmd]) => ownFloor(cmd)).sort((a, b) => b[1].n - a[1].n).filter(([cmd], i) => i < CMD_BOXES || inUseCmds.has(cmd));
    const since = now - RETAIN_S;
    // WHAT'S EXPIRED IS GONE, NOT DIMMED (JJ), and a thing someone's standing at is never the one cut
    const stood = (f: string) => (th: Thing) => inUse.has(`${f}|${th.id}`);
    const alive = (f: string) => (th: Thing) => th.t >= since || stood(f)(th);
    const newest = (a: Thing, b: Thing) => b.t - a.t;
    const choose = (f: string, things: Thing[], most: number, by: (a: Thing, b: Thing) => number) => {
      const here = things.filter(stood(f)), rest = things.filter((th) => th.t >= since && !stood(f)(th)).sort(by);
      return [...here, ...rest.slice(0, Math.max(0, most - here.length))].sort(by).map((th) => ({ ...th, lit: true }));
    };
    const out: Floor[] = [...floors.values()].filter((f) => f.repo !== SCRATCH_FLOOR).sort((a, b) => b.t - a.t).map((f) => ({ repo: f.repo, t: f.t, objects: choose(f.repo, [...f.objects.values()], MAX_OBJECTS, newest), machines: [] })).filter((f) => f.objects.length);
    for (const [cmd, c] of topCmds) {
      // a run with no subcommand has no station of its own while real ones stand: a floor isn't named twice
      const repo = `$ ${cmd}`, all = [...c.subs.values()], real = all.filter((th) => th.id !== cmd && alive(repo)(th));
      const machines = choose(repo, real.length ? real : all, MAX_SUBS, (a, b) => b.n - a.n);
      if (machines.length) out.push({ repo, command: true, t: c.t, objects: [], machines });
    }
    // THE REST SHARE A FLOOR (JJ: "for these commands that only have one sub command, maybe we need to group them in a
    // floor"): one station each, however it was run
    const small = [...cmds].filter(([cmd]) => !ownFloor(cmd)).map(([cmd, c]): Thing => {
      const subs = [...c.subs.values()], shares: Thing["shares"] = {};
      for (const th of subs) for (const [who, n] of Object.entries(th.shares)) shares[who] = (shares[who] ?? 0) + n;
      return { id: cmd, kind: subs[0].kind, top: "", t: c.t, n: c.n, lit: false, shares };
    });
    const shared = choose(SHARED_FLOOR, small, MAX_SUBS, (a, b) => b.n - a.n);
    if (shared.length) out.push({ repo: SHARED_FLOOR, command: true, t: Math.max(...shared.map((th) => th.t)), objects: [], machines: shared });
    // THE SCRATCH FLOOR, by the world's own rule (kinds.ts `scratchThings`; world.ts `step`): a box for each scratch file
    // stood at, the rest on its pile, no wider than the widest other floor; an agent whose file is on the pile is at the pile
    const scratchAll = floors.get(SCRATCH_FLOOR);
    if (scratchAll) {
      const widest = Math.max(0, ...out.map((f) => f.objects.length + f.machines.length));
      const sc = scratchThings([...scratchAll.objects.values()], stood(SCRATCH_FLOOR), widest, since, newest);
      if (sc.things.length) out.push({ repo: SCRATCH_FLOOR, t: scratchAll.t, objects: sc.things, machines: [] });
      const toPile = (a: At | null | undefined) => (a?.floor === SCRATCH_FLOOR && a.object && sc.piled.has(a.object) ? { ...a, object: SCRATCH_PILE } : a ?? null);
      for (const w of best.values()) { w.at = toPile(w.at); w.was = toPile(w.was); }
    }
    const names = new Set(best.keys()), meets: Meet[] = [];
    for (const s of this.sessions.values()) {
      if (s.brief && s.name && now - s.brief.t < MEET_S && names.has(s.brief.to) && s.brief.to !== s.name) meets.push({ from: s.name, to: s.brief.to, t0: s.brief.t0 });
    }
    return { now, floors: out, workers: [...best.values()], meets: meets.sort((a, b) => b.t0 - a.t0), voice };
  }

  private worker(s: Session, now: number, panes: Record<string, string>, root: string | null, objectOf: (p: string) => [{ repo: string }, Thing] | null, voice: Voice | null, fleet: Fleet | null): Worker {
    const herdr = panes[s.name ?? ""];
    const open = (calls: Record<string, number>, max: number) => Object.values(calls).some((t) => now - t < max);
    const running = open(s.bg, BG_MAX_S), inWatch = open(s.waitOpen, CALL_MAX_S);
    // COMMAND BRIDGE'S WORD WHEN IT'S RUNNING (JJ: "I see Bellatrix in TNI working on a plan, but in
    // Command Bridge it's idle"): the two must read the same. Without it, its card rule, for watching on our own:
    // Herdr's word first, except a "working" that's only the agent blocked in its own foreground watch, and a turn
    // that's over with its own job still running; Herdr silent, the session log says
    const told = fleet?.[s.name ?? ""];
    const state = herdr === "blocked" ? "blocked" : told
      ?? (herdr === "idle" || herdr === "done" ? (running ? "working" : "idle")
        : herdr === "working" ? (inWatch ? "idle" : "working")
        : running || open(s.pending, CALL_MAX_S) || now - s.lastWork < WORK_RECENT_S ? "working" : "idle");
    // a closed lane is off however recent its log: Command Bridge's `off` is Herdr saying it has no pane
    const up = told !== "off" && ((s.name ?? "") in panes || now - s.last <= ACTIVE_S);
    // WITH COMMAND BRIDGE RUNNING, EVERY LANE TALKS BY RADIO wherever it is: a watch or say never takes it to those
    // stations, since its clip plays when Command Bridge says (`speakers`), held or not, and a say station's speak pose
    // stood 60 s after the call (JJ: "I see Vega speaking. But their turn played already a while ago")
    const mine = voice ? s.recent.filter((t) => !t.voice) : s.recent;
    // a file that is no place was its last touch (a relative path): it's at the last real thing it worked on, a file or a command
    const newest = mine.findLast((t) => t.kind === "machine" || !this.noPlace(t.path ?? "")) ?? null, itsLast = newest === mine.at(-1);
    const held = s.noteHold && !this.noPlace(s.noteHold.path ?? "") && now < s.noteHold.until ? s.noteHold : null;
    const lt = held ?? newest;
    const place = (t: LastTouch | null): At | null => {
      if (t?.kind === "file" && t.path) {
        const hit = objectOf(t.path);
        return hit ? { floor: hit[0].repo, object: hit[1].id, op: t.op, file: basename(t.path) } : null;
      }
      return t?.cmd ? { floor: `$ ${t.cmd}`, machine: t.sub, family: t.family, op: "run" } : null;
    };
    let at: At | null = null;
    // an open call of its own, not counting a sub-agent's, which shows at its own station
    const callOpen = Object.entries(s.pending).some(([id, t]) => !s.agentCalls[id] && now - t < CALL_MAX_S);
    const current = !!lt && (now - lt.t <= AT_MAX_S || (itsLast && callOpen));
    // (the coffee grace is our own guess at idle: what Command Bridge calls idle stands at no station)
    if (lt && up && current && !(state === "idle" && (told === "idle" || now - Math.max(s.lastWork, running ? now : 0) > IDLE_S))) at = place(lt);
    // (a background launch is not "launching": `gather`'s rule, spec 005; until its sub-agent writes, `subLast`)
    // ITS SUB-AGENTS AT WORK PLACE IT NOWHERE (the owner's ruling: they are drawn as copies of it, and it shows only its own
    // session): a fact for the scripts, no station, as the world has it
    const delegating = !at && up && (subsAtWork(s, now) || Object.keys(s.agentCalls).some((id) => !(id in s.bg) && !s.bgLaunches[id] && now - (s.pending[id] ?? 0) < CALL_MAX_S));
    // WORKING WITH NOTHING CURRENT, IT STANDS WHERE IT LAST REALLY WAS (an audit: an agent was drawn reading at
    // a station it never touched, its home floor's first): never a station it didn't touch
    const was = at ?? (up ? place(newest) : null);
    return { id: s.id, name: s.name, status: state, tokens: s.tokens, last: s.last, up, home: root ? basename(root) : null, at, was, delegating,
             thinking: up && state !== "idle" && !running && now - Math.max(lt?.t ?? 0, s.lastWork) > THINK_S };
  }
}

