// The gatherer's generic output (spec 005 FR8): the event stream and the entities document. Neutral by design: it names
// no consumer, and no harness beyond the `harness` field. `schema/gatherer.schema.json` describes the same shapes for
// readers in any language; the contract tests hold the two together.

export const SCHEMA = 1;

export type Kind = "call" | "result" | "agent_start" | "agent_end" | "compact" | "state" | "message" | "usage" | "terminals" | "name" | "spend" | "held" | "open_sessions";
export type Op = "read" | "edit" | "write" | "run" | "search" | "fetch" | "launch" | null;
export type State = "working" | "waiting_person" | "waiting_agent" | "idle" | "ended";
export type Channel = "spawn" | "return" | "note" | "mail" | "speech" | "prompt" | "reply";
/** What an open call waits on, when it only waits: a person, an agent, or nothing anyone sent (a follower, a server). */
export type Waits = "person" | "agent" | "other";
/** How a call ended: done; failed (its tool said so); stopped by a person or a stop; or never finished, its session gone
 * before it could. */
export type Outcome = "ok" | "error" | "interrupted" | "abandoned";

/**
 * One line of the stream. Every event has the first eight fields (but `terminals` and `open_sessions`, below); the rest belong to its kind:
 * - `call`: tool, op, path (a file operation's, as fleet.py spells it), cmd and sub (the first program and subcommand a
 *   run starts), runs (every program and subcommand it starts), chars (written, or a command's length), call (its id),
 *   bg (started in the background), waits.
 * - `result`: call, chars (the result's length), job (`started`: its call went on in the background; `ended`: that
 *   background job, or async sub-agent, is over). A result that completes its call (every one but a `started` receipt)
 *   carries duration_s and outcome: each call has exactly one.
 * - `agent_start`: type and desc, as the launch states them (a sub-agent's).
 * - `state`: state. `message`: from, to, channel, chars.
 * - `usage` (a main session's): used (the tokens its model last saw: input, cache-read and cache-creation) and model, when
 *   either changes. `compact`: trigger (`auto` / `manual`), pre and post tokens.
 * - `terminals`: names, the agents' names on the terminal panes holding a running agent now (null when none could be read),
 *   when that set changes. AN EXCEPTION to the first eight fields: it is about no one agent, so it has no agent, name or
 *   parent, only seq, t, harness, schema, rules, kind and names. A reader keyed on `agent` passes it by.
 * - `open_sessions`: ids, the sessions of the stream the desktop app still holds open, when that set changes; null when the
 *   app's records aren't read, which is not none. The other exception, for the same reason. Ids only. Additive in schema 1.
 * - `spend`: an assistant message's cost, once, by its id (msg): its model and its tokens (input, output, cache_read,
 *   cache_write_5m, cache_write_1h), a sub-agent's too; each `call` names the message it was made in (msg). Counts and ids,
 *   never text; the price is the reader's judgement. Additive in schema 1 (the overlays' attribution, JJ).
 * - `name`: the agent's name, when its log names it or names it anew (its `name` field, no other): a session that names
 *   itself and then does nothing of its own for a while is known by its name at once (AC11 chunk 1). Additive.
 * - `held`: the files that entered the agent's context (`enter`, each replacing one of its path) and left it (`leave`), when
 *   its entity's `held` changes; `known` false, both empty: what it holds can't be told any more. Additive.
 * Consumers ignore kinds and fields they don't know (schema 1 grows additively).
 */
export interface GenericEvent {
  seq: number; t: number; harness: string; schema: number; agent: string; name: string | null; parent: string | null; kind: Kind;
  /** Which classification rules made it (a hash of the adapter's rules and its table): an event before a rule change keeps
   * the old classification, and says so. Absent on events from before it was added. */
  rules?: string;
  tool?: string; op?: Op; path?: string | null; cmd?: string | null; sub?: string | null; runs?: [string, string | null][];
  chars?: number | null; call?: string | null; bg?: boolean; waits?: Waits;
  /** On a `run` call that records work (a version-control commit), by the shipped table's patterns. Additive in schema 1:
   * its `op` stays `run`, so a consumer counting runs counts it as before. */
  commit?: true;
  /** With `commit`: the directory each commit in the line ran in, one per commit, in order (a `git -C` one's, else where the
   * line stood), raw as the line and its directory give it; null where none is known. Additive in schema 1. */
  commit_dirs?: (string | null)[];
  /** On a shell call with a pipe: the indexes into `runs` of a pipe's later stages, each a program after a `|` that follows
   * one of its own pipe's runs. Present only then; additive in schema 1. A consumer reads each run that isn't a tail as a
   * pipe's start and places the call at each pipe's first stage that does the work (JJ). */
  tails?: number[];
  /** On a shell call that runs a Python or Node tool: each run's tool and its ecosystem (shell.ts `ecoTool`), by the same
   * index as `runs`, null for a run of neither. Present only when one has one; additive in schema 1. For where it is drawn
   * only: the totals read `runs`. */
  ecos?: ({ eco: "python" | "node"; tool: string } | null)[];
  /** On a shell call that searches: each search a stage runs (rg, grep, find, findstr, select-string), fleet.py's
   * `shell_searches`. Present only then; additive in schema 1. */
  searches?: string[];
  /** On a shell call whose looking commands (cat, head, grep, Get-Content and the rest) name files that were there: each such
   * file's whole path, once, whatever else the line runs. Present only then; additive in schema 1. Where the call is placed
   * stays `path`. Whether a file was there is asked when the gatherer reads the line, so a log read again later may name
   * fewer (a file since removed) or more. */
  reads?: string[];
  /** On a sub-agent launch (Agent, Task): the type it asks for, as its input names it. Present only then; additive. */
  subagent_type?: string;
  /** On a shell call that runs a file (a script, or a program named by its path) there when it was read: its whole path.
   * Additive in schema 1. A consumer puts it on that file's repository's floor. */
  ran?: string;
  /** On a shell call with more than one run, one of which runs a file there when it was read: per run (aligned with `runs`)
   * that file's whole path, null where the run runs none. Additive in schema 1. A consumer stands a chain's each stage at its
   * own file (each stage takes its own target). */
  rans?: (string | null)[];
  /** `handed`: the harness handed the job's end to the agent (its turn back); it ends nothing, carries no duration. */
  job?: "started" | "ended" | "handed";
  /** On a result that completes its call (spec 005, JJ "Duration is important"): seconds from the call's record
   * to its end's record (a background job's real end, not its receipt), null when the call itself wasn't read; and how it
   * ended. Until the result is in the log: a message's foreground shell calls run one after another, so a quick one issued
   * beside a long one includes its wait for its turn. */
  duration_s?: number | null; outcome?: Outcome;
  /** On a result that completes its call: a person decided its permission (the harness asked the user, who answered), so
   * some or all of its duration was a wait on them, not a run (./permission.ts splitWait). Absent when a rule or the
   * mode allowed it. Additive in schema 1. */
  permission?: "person";
  window?: number; used?: number; model?: string | null;
  /** On a `spend`, and on a `call`: the assistant message's id (the call's: the message it was made in). */
  msg?: string;
  /** call: it reads a background job's output, the job this call id launched; it is placed where that call was. */
  output_of?: string;
  /** On a `spend`: the message's tokens, as its log's usage gives them; a cache write the log doesn't split is all 5 min. */
  tokens?: SpendTokens;
  trigger?: "auto" | "manual" | null; pre?: number | null; post?: number | null;
  /** On a `compact` from a log whose holdings are followed: the files its agent holds right after it, from the rows it kept;
   * null when it doesn't say what it kept. Additive in schema 1. */
  held?: HeldFile[] | null;
  names?: string[] | null;
  /** `open_sessions`: the sessions the desktop app holds open, null when its records aren't read. */
  ids?: string[] | null;
  type?: string | null; desc?: string | null;
  state?: State;
  from?: Party; to?: Party[]; channel?: Channel;
  /** On a `held`. `past`, when what was let go changed: the whole list, replacing the last one said. */
  known?: boolean; enter?: HeldFile[]; leave?: string[]; past?: PastFile[];
}
/** An assistant message's tokens (a `spend`'s): counts only. */
export interface SpendTokens { input: number; output: number; cache_read: number; cache_write_5m: number; cache_write_1h: number }
/** Whom a message reaches: an agent's id, `person`, or, when the sender named something no agent in the stream is known
 * by (a name not seen yet, a mailbox address), that name as an address. */
export type Party = string | Address;
/** `name` and `session`: only between the adapter and the gatherer, the agent name inside `value` by the channel table's
 * `toName` (or the name a peer message's sender goes by), and a peer sender's desktop session id (peer.ts); the gatherer
 * resolves them and never writes them to the stream. */
export interface Address { kind: "address"; value: string; name?: string; session?: string }
/** An event as an adapter makes it, before the stream numbers it. */
export type Draft = Omit<GenericEvent, "seq" | "harness" | "schema" | "rules"> & { harness?: string };

/** Per file, fleet.py's record: reads, edits and writes, characters written and read, the newest touch and what it was. */
export interface FileTotal { read: number; edit: number; write: number; t: number; chars: number; last_op: "read" | "edit" | "write" | null }
/** Per program and subcommand, fleet.py's record: runs, characters in and out, and the newest run and result. */
export interface CommandTotal {
  cmd: string; sub: string | null; n: number; t: number; in_chars: number; out_chars: number;
  last_in_t?: number; last_in_chars?: number; last_out_t?: number; last_out_chars?: number;
}
export interface LastCall { tool: string; op: Op; path: string | null; cmd: string | null; sub: string | null; call: string | null; t: number }
/** An agent or sub-agent. `files` and `commands` include every sub-agent under it, at any depth (FR2). */
export interface Entity {
  id: string; harness: string; name: string | null; parent: string | null; type: string | null; desc: string | null;
  started: number; ended: number | null; state: State; since: number; open: boolean; last: LastCall | null;
  files: Record<string, FileTotal>; commands: Record<string, CommandTotal>;
  /** Its `commit` calls in the window, its sub-agents' included; `last_commit`, its own newest (not a sub-agent's: fleet.py's
   * `last_commit_epoch`), null when none in the window. */
  commits: number; last_commit: number | null;
  /** Where those commits landed: per directory a commit ran in, raw (a worktree is not
   * folded into its repository: a reader resolves that), how many in the window and the newest's time; its sub-agents'
   * included (n added, t the newest), as fleet.py's `commit_dirs`. A commit with no known directory counts in `commits` only. */
  commit_dirs: Record<string, CommitDir>;
  /** Its own calls running now, oldest first: begun, their end not yet in its log (a background job's included). */
  open_calls: OpenCallInfo[];
  /** The tokens its model last saw, from its newest `usage` or a newer compaction's `post`; null when none. */
  context: { window?: number; used: number; model: string | null; t: number } | null;
  /** The files in its context now (held.ts): its own, not its sub-agents'; none once it has ended; null when that can't be
   * told (another harness, a compaction that doesn't say what it kept), which is not "none". */
  held: HeldFile[] | null;
  /** The files its compactions let go and nothing brought back, each with how many context windows ago it was last held;
   * absent until said, null when what it holds can't be told. */
  past?: PastFile[] | null;
}
/** A file in an agent's context: its path, since when (the oldest record still holding it), and whether only in part. */
export interface HeldFile { path: string; since: number; part: boolean }
/** A file a compaction let go: its path, how many context windows ago it was last held (1: the one before this one, up to
 * held.ts's PAST_WINDOWS), and whether only a part of it was. */
export interface PastFile { path: string; ago: number; part: boolean }
export interface CommitDir { n: number; t: number }
/** The snapshot with no totals (`GET /entities?totals=0`): every agent's own record without `files`, `commands`, `commits`,
 * `last_commit` and `commit_dirs`, answered from a start's first step, while the totals are still being rebuilt. */
export type EntityNoTotals = Omit<Entity, "files" | "commands" | "commits" | "last_commit" | "commit_dirs">;
export interface EntitiesNoTotalsDoc { schema: number; t: number; seq: number; oldest: number | null; totals: false; terminals: string[] | null; open_sessions?: string[] | null; held_rev: string; agents: EntityNoTotals[] }
/** A call still running: its id, tool, first program and subcommand, when it began, whether in the background, and what
 * it waits on if it only waits. */
export interface OpenCallInfo { call: string; tool: string; cmd: string | null; sub: string | null; t: number; bg: boolean; waits?: Waits }
/** The snapshot: every agent and sub-agent with an event in the kept stream, and the stream's `seq` it reflects. */
/** `window_s`: every entity's `files` and `commands` count calls from the last this many seconds before `t` (the stream
 * itself keeps 7 days, apart from it). */
/** `terminals`: the names on the terminal panes holding a running agent now, null when none could be read. */
/** `open_sessions`: the ids of the sessions the desktop app holds open, null when its records aren't read; absent, nothing said. */
/** `held_rev`: a mark of every entity's `held` together, the same while none changes: a reader of those alone stops there. */
export interface EntitiesDoc { schema: number; t: number; seq: number; oldest: number | null; window_s: number; terminals: string[] | null; open_sessions?: string[] | null; held_rev: string; agents: Entity[] }
/** In the snapshot's place while a start rebuilds the totals (`entities.json`, and `/entities` with a 503): no totals at
 * all, so a reader never takes partial or old ones for current. `progress`: the share of the window's logs read, 0 to 1;
 * `since`: when the rebuild began (epoch s). */
export interface Rebuilding { schema: number; t: number; status: "rebuilding"; progress: number; since: number }
