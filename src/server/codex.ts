import { nextNewline } from "./log-line.js";
// Codex records each turn at several layers. Lifecycle events own its boundaries, response items own
// its calls, and per-response usage owns spend. Project only metadata into the gatherer's stream.
import { closeSync, existsSync, openSync, readSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { delimiter, join, posix, resolve, win32 } from "node:path";
import { adaptRecord, type ChannelTable, type LogState } from "./claude-code.js";
import type { Draft, SpendTokens } from "./contract.js";
import { cpLen } from "./shell.js";
import { unnamed } from "./reader.js";

/** The Codex homes to read: `TNI_CODEX_DIRS`, else the tools file's `codexDirs` (`named`), else the home's own `.codex`
 *  folders and `CODEX_HOME`. A run that names its Claude logs reads only the Codex homes the environment names. */
export function codexHomes(env = process.env, home = homedir(), named: readonly string[] = []): string[] {
  if (env.TNI_CODEX_DIRS !== undefined) return [...new Set(env.TNI_CODEX_DIRS.split(delimiter).filter(Boolean).map(p => resolve(p)))];
  if (env.TNI_CLAUDE_DIRS) return []; // isolated replay with only the logs it supplied
  if (named.length) return [...new Set(named.map(p => resolve(p)))];
  const homes = readdirSync(home).filter(n => /^\.codex(?:-|$)/.test(n)).map(n => join(home, n));
  if (env.CODEX_HOME) homes.push(resolve(env.CODEX_HOME));
  return [...new Set(homes)].filter(p => existsSync(join(p, "sessions")));
}

/** A rollout can be resumed long after the date in its path. Walk the dated folders, and let the
 * caller's watched directory cache and mtime policy decide what actually needs reading. */
export function* rolloutLogs(homes: string[], list: (p: string) => string[], labels = new Map<string, string>()) {
  const seen = new Set<string>();
  const children = (dir: string) => {
    try { return list(dir); } catch { return []; }
  };
  for (const home of homes) {
    const registry = join(home, "tni-lanes");
    const registered = new Set(children(registry));
    const root = join(home, "sessions");
    let folders = [root];
    for (const part of [/^\d{4}$/, /^\d{2}$/, /^\d{2}$/]) {
      folders = folders.flatMap(dir => children(dir).filter(n => part.test(n)).map(n => join(dir, n)));
    }
    for (const dir of folders) {
      for (const n of children(dir)) {
        const id = /^rollout-.*-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/i.exec(n)?.[1];
        if (!id || seen.has(id)) continue;
        seen.add(id);
        if (!labels.has(id) && registered.has(id)) {
          try {
            const name = readFileSync(join(registry, id), "utf8").trim();
            if (name) labels.set(id, name);
          } catch { /* registration being written */ }
        }
        yield { path: join(dir, n), id, label: labels.get(id) ?? null };
      }
    }
  }
}

export interface CodexState {
  wslRoot?: string;
  historyStart?: number;
  children?: Record<string, string>;
  model?: string;
  cwd?: string;
  window?: number;
  turn?: string;
  finished?: string;
  responses?: boolean;
  total?: number;
  counters?: SpendTokens;
}

const count = (v: unknown): number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : 0;

function splitUsage(usage: Record<string, unknown>): SpendTokens {
  const used = count(usage.input_tokens);
  const cached = Math.min(used, count(usage.cached_input_tokens));
  const write = Math.min(used - cached, count(usage.cache_write_input_tokens));
  return { input: used - cached - write, output: count(usage.output_tokens), cache_read: cached, cache_write_5m: write, cache_write_1h: 0 };
}

/** The distributor share of a rollout read through Windows' WSL filesystem. */
export function rolloutState(path: string): CodexState {
  const root = /^(\/\/(?:wsl\.localhost|wsl\$)\/[^/]+)\//i.exec(path.replaceAll("\\", "/"))?.[1];
  return root ? { wslRoot: root } : {};
}

/** Resolve a reported file against the execution's working directory, which may be a file URI from another OS. */
function executionPath(cwd: unknown, file: string, wslRoot?: string): string | null {
  if (typeof cwd !== "string") {
    if (!posix.isAbsolute(file) && !win32.isAbsolute(file)) return null;
    cwd = posix.isAbsolute(file) ? "/" : win32.parse(file).root;
  }
  let dir = String(cwd);
  if (dir.startsWith("file:")) {
    try {
      const url = new URL(dir);
      dir = fileURLToPath(url, { windows: !!url.hostname || /^\/[a-z]:\//i.test(url.pathname) });
    } catch { return null; }
  }
  const paths = dir.startsWith("/") ? posix : win32;
  if (!paths.isAbsolute(dir)) return null;
  const path = paths.resolve(dir, file).replaceAll("\\", "/");
  // A Windows gatherer looks up repositories on the same mounted drive as its WSL reader.
  if (process.platform !== "win32") return path;
  if (wslRoot && /^\/(?!\/|mnt\/[a-z]\/)/i.test(path)) return wslRoot + path;
  return path.replace(/^\/mnt\/([a-z])\//i, (_, d: string) => d.toUpperCase() + ":/");
}

/** A fork can start inside the tail or replay window. Its first record identifies its owner
 * and the ordinal where its own history begins; the inherited records belong only to the parent. */
export function primeRollout(st: LogState, path: string, size: number): void {
  const fd = openSync(path, "r");
  try {
    const header = Buffer.alloc(nextNewline(fd, 0, size));
    const n = readSync(fd, header, 0, header.length, 0);
    let r;
    try { r = JSON.parse(header.toString("utf8", 0, n)); } catch { return; }
    if (r?.type === "session_meta" && r.payload?.id === st.agent) sessionMeta(st, r.payload);
  } finally { closeSync(fd); }
}

function sessionMeta(st: LogState, p: {cwd?: string; parent_thread_id?: string; subagent_history_start_ordinal?: number}): void {
  if (typeof p.cwd === "string") st.codex!.cwd = p.cwd;
  if (typeof p.parent_thread_id === "string") {
    st.parent = p.parent_thread_id;
    st.sub = true;
    st.name = null;
    st.codex!.historyStart = count(p.subagent_history_start_ordinal);
  }
}

export function codexLine(st: LogState, line: string, table?: ChannelTable): Draft[] {
  let record;
  try { record = JSON.parse(line); } catch { return []; }
  const t = Date.parse(record?.timestamp) / 1000, p = record?.payload;
  if (!Number.isFinite(t) || !p || typeof p !== "object") return [];
  const c = st.codex!;
  if (record.type === "session_meta" && p.id === st.agent) sessionMeta(st, p);
  else if (c.historyStart && record.ordinal < c.historyStart) return [];
  if (["turn_context", "session_meta"].includes(record.type) && typeof p.cwd === "string") c.cwd = p.cwd;
  const capacity = p.model_context_window ?? p.info?.model_context_window ?? p.context_window;
  if (Number.isSafeInteger(capacity) && capacity > 0) c.window = capacity;
  if (!st.sub && typeof p.cwd === "string" && !st.name) {
    // Time-ordered thread IDs share their leading digits. Distinguish simultaneous sessions.
    st.name = unnamed(p.cwd, st.agent.slice(-4));
    st.madeUpName = true;
  }
  if (record.type === "turn_context" && typeof p.model === "string") c.model = p.model;
  const base = { t, agent: st.agent, name: st.name, parent: st.parent, harness: "codex" };
  const out: Draft[] = [];
  if (!st.started) {
    st.started = true;
    out.push({ ...base, kind: "agent_start", type: null, desc: null });
    if (st.parent) out.push({ ...base, kind: "message", channel: "spawn", from: st.parent, to: [st.agent], chars: null });
  }
  st.lastT = t;
  if (record.type === "event_msg" && typeof p.turn_id === "string") {
    if (p.type === "task_started" && c.turn !== p.turn_id) {
      c.turn = p.turn_id;
      if (!st.sub) out.push({ ...base, kind: "message", channel: "prompt", from: "person", to: [st.agent], chars: null });
    }
    if (["task_complete", "turn_aborted"].includes(p.type) && c.finished !== p.turn_id) {
      c.finished = p.turn_id;
      if (p.type === "turn_aborted") {
        for (const [call, started] of Object.entries(st.calls)) {
          if (st.closed?.[call] !== undefined) continue;
          (st.closed ??= {})[call] = t;
          out.push({ ...base, kind: "result", call, duration_s: Math.max(0, t - started.t), chars: null, outcome: "interrupted" });
        }
        st.calls = {};
      }
      out.push({ ...base, kind: "message", channel: st.sub ? "return" : "reply", from: st.agent, to: [st.parent ?? "person"], chars: typeof p.last_agent_message === "string" ? cpLen(p.last_agent_message) : null });
    }
  }
  const project = (type: "assistant" | "user", at: number, block: object, cwd?: string) => {
    for (const e of adaptRecord(st, { type, timestamp: new Date(at * 1000).toISOString(), cwd,
      message: { content: [block] } }, table)) out.push({ ...e, harness: "codex" });
  };
  const call = (id: string, tool: string, input: object, at: number, cwd?: string) =>
    project("assistant", at, { type: "tool_use", id, name: tool, input }, cwd);
  const result = (id: string, content: string, failed = false) =>
    project("user", t, { type: "tool_result", tool_use_id: id, content, is_error: failed });

  const item = p.type === "item_completed" ? p.item
    : p.type === "patch_apply_end" ? { ...p, id: p.call_id, type: "FileChange" }
    : p.type === "exec_command_end" ? { ...p, id: p.call_id, type: "CommandExecution" }
    : p.type === "web_search_end" ? { ...p, id: p.call_id, type: "WebSearch" } : null;
  if (record.type === "event_msg" && typeof item?.id === "string") {
    const start = Number.isFinite(p.started_at_ms) ? Math.min(t, p.started_at_ms / 1000)
      : t - (count(item.duration?.secs) + count(item.duration?.nanos) / 1e9);
    if (item.type === "CommandExecution" && st.closed?.[item.id] === undefined) {
      const parts = Array.isArray(item.parsed_cmd) ? item.parsed_cmd.filter((v: {cmd?: unknown} | null) => typeof v?.cmd === "string") : [];
      const read = parts.length === 1 && parts[0].type === "read" && typeof parts[0].path === "string"
        ? executionPath(item.cwd ?? c.cwd, parts[0].path, c.wslRoot) : null;
      const cwd = executionPath(item.cwd ?? c.cwd, ".", c.wslRoot) ?? undefined;
      // The actual shell line preserves pipes and directory changes that parsed subcommands split apart.
      const argv = Array.isArray(item.command) ? item.command : [];
      const shell = /(?:powershell|pwsh)(?:\.exe)?$/i.test(argv[0] ?? "") ? "PowerShell" : "Bash";
      const command = argv.length === 3 && /^-(?:lc|c|command)$/i.test(argv[1]) && typeof argv[2] === "string"
        ? argv[2] : parts.map((part: {cmd: string}) => part.cmd).join("; ");
      if (read || command || st.calls[item.id]) {
        if (!st.calls[item.id]) call(item.id, read ? "Read" : shell, read ? { file_path: read } : { command }, start, cwd);
        result(item.id, typeof item.aggregated_output === "string" ? item.aggregated_output : "", item.status === "failed" || !!item.exit_code);
      }
    }
    if ((item.type === "WebSearch" || (item.type === "Extension" && item.kind === "web.search")) && st.closed?.[item.id] === undefined) {
      if (!st.calls[item.id]) call(item.id, "WebSearch", {}, start);
      result(item.id, "");
    }
    if (item.type === "ImageView" && typeof item.path === "string" && st.closed?.[item.id] === undefined) {
      const path = executionPath(c.cwd, item.path, c.wslRoot);
      if (path) {
        call(item.id, "Read", { file_path: path }, start);
        result(item.id, "");
      }
    }
    if (item.type === "FileChange" && item.changes && typeof item.changes === "object") {
      type Change = { type?: string; content?: string; move_path?: string };
      const changes = Object.entries(item.changes) as [string, Change][];
      let index = 0;
      for (const [file, change] of changes) {
        if (!change || !["add", "update", "delete"].includes(change.type ?? "")) continue;
        const files = typeof change.move_path === "string" ? [file, change.move_path] : [file];
        for (const target of files) {
          const path = executionPath(c.cwd, target, c.wslRoot);
          const id = changes.length === 1 && files.length === 1 ? item.id : item.id + "/" + index++;
          if (!path || st.closed?.[id] !== undefined) continue;
          const added = change.type === "add";
          call(id, added ? "Write" : "Edit", added ? { file_path: path, content: change.content } : { file_path: path }, start);
          const e = out.at(-1);
          if (e?.kind === "call" && (!added || typeof change.content !== "string")) e.chars = null;
          result(id, "", item.status === "failed" || item.success === false);
        }
      }
    }
    if (item.type === "SubAgentActivity" && typeof item.agent_thread_id === "string") {
      if (item.kind === "started") (c.children ??= {})[item.agent_thread_id] = item.id;
      if (item.kind === "completed" || item.kind === "failed") {
        const id = c.children?.[item.agent_thread_id];
        if (id && st.calls[id]) result(id, "", item.kind === "failed");
        if (c.children) delete c.children[item.agent_thread_id];
        out.push({ ...base, agent: item.agent_thread_id, name: null, parent: st.agent, kind: "agent_end" });
      }
    }
  }
  if (record.type === "response_item" && typeof p.call_id === "string") {
    const id = p.call_id;
    if ((p.type === "function_call" || p.type === "custom_tool_call") && typeof p.name === "string" && !st.calls[id] && st.closed?.[id] === undefined) {
      let args;
      try { args = JSON.parse(p.arguments); } catch { /* free-form tool input */ }
      if (p.name === "spawn_agent") call(id, "Agent", { subagent_type: args?.agent_type }, t);
      else if (p.name === "send_message" || p.name === "send_input") {
        const to = args?.target ?? args?.id, input = typeof to === "string" ? { to } : {};
        call(id, "SendMessage", input, t);
        // (a note to a Codex agent of its own: Codex writes no record of it arriving, so it is a note at the call. Claude
        // Code's are drawn from the receiver's log, peer.ts)
        if (typeof to === "string") out.push({ ...base, kind: "message", from: st.agent, to: [{ kind: "address", value: to }], channel: "note", chars: cpLen(JSON.stringify(input)), harness: "codex" });
      } else if (p.name === "request_user_input") call(id, "AskUserQuestion", {}, t);
      else if (p.name === "exec_command" || p.name === "functions.exec_command") {
        if (typeof args?.cmd === "string") call(id, "Bash", { command: args.cmd }, t, executionPath(args.workdir ?? c.cwd, ".", c.wslRoot) ?? undefined);
      } else if (!["exec", "wait", "wait_agent", "apply_patch"].includes(p.name)) {
        call(id, p.name, {}, t);
      }
    } else if (p.type === "function_call_output" || p.type === "custom_tool_call_output") {
      if (st.calls[id] && !Object.values(c.children ?? {}).includes(id)) result(id, typeof p.output === "string" ? p.output : "", p.status === "failed");
    }
  }
  if (record.type === "compacted") out.push({ ...base, kind: "compact", trigger: null, pre: null, post: null });
  let tokens: SpendTokens | undefined;
  let usage, msg: string | undefined;
  if (record.type === "token_usage_record" && typeof p.response_id === "string" && p.usage) {
    c.responses = true;
    msg = p.response_id;
    usage = p.usage;
  } else if (!c.responses && record.type === "event_msg" && p.type === "token_count") {
    const total = p.info?.total_token_usage?.total_tokens;
    if (typeof total === "number" && total !== c.total && p.info?.last_token_usage) {
      const cumulative = splitUsage(p.info.total_token_usage);
      if (c.counters && total > (c.total ?? 0)) {
        tokens = { ...cumulative };
        for (const key of Object.keys(tokens) as (keyof SpendTokens)[]) {
          tokens[key] = Math.max(0, cumulative[key] - c.counters[key]);
        }
      }
      c.counters = cumulative;
      c.total = total;
      msg = st.agent + "/" + total;
      usage = p.info.last_token_usage;
    }
  }
  if (msg && usage && !(st.spent ?? []).includes(msg)) {
    (st.spent ??= []).push(msg);
    if (st.spent.length > 512) st.spent.shift();
    const used = count(usage.input_tokens);
    tokens ??= splitUsage(usage);
    const model = c.model ?? null;
    if (used !== st.usage?.used || model !== st.usage?.model) {
      st.usage = { used, model };
      if (!st.sub) out.push({ ...base, kind: "usage", ...st.usage, ...(c.window ? { window: c.window } : {}) });
    }
    out.push({ ...base, kind: "spend", msg, model, tokens });
  }
  return out;
}
