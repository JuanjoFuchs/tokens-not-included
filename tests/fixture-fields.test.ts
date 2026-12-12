// A TEST'S LOG KEEPS ONLY WHAT A READER READS: every record in tests/fixtures' logs keeps its keys where the harness
// wrote them, but only the keys the readers look at keep their values. Every other value (the harness's version, its
// settings, cost totals, per-request details) is one fixed value whatever it was: "x" for a string, 0 for a number, null
// for a true or false. No test needs those values, not even their size: a mask as long as the value (17 `x`s for a
// 17-letter mode) still names it. A fixture cut or regenerated with one left in,
// or masked to its own length, fails here.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");
const FIX = join(__dirname, "fixtures");
// (what the readers read, src/server/claude-code.ts and reader.ts, with the record's own ids, already stand-ins)
const RECORD = new Set(["type", "sessionId", "agentId", "timestamp", "cwd", "message", "isMeta", "isCompactSummary", "permissionDecision",
  "toolUseResult", "attachment", "subtype", "content", "compactMetadata", "operation", "agentName", "customTitle",
  "parentUuid", "uuid", "isSidechain", "promptId", "requestId", "sourceToolAssistantUUID", "logicalParentUuid", "id"]);
const MESSAGE = new Set(["id", "type", "role", "model", "content", "stop_reason", "usage"]);
const USAGE = new Set(["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"]);

function logs(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? logs(p) : n.endsWith(".jsonl") && p.includes("-logs") && !p.includes("contract") ? [p] : [];
  });
}

// INSIDE THE KEPT CONTAINERS, ONLY WHAT A READER READS (a release review: the containers a reader opens were kept whole,
// and inside them a setting masked to its own length, the lengths of the installed tools' names, compaction timings and a
// prompt snapshot's tool list all survived): each container's nested fields a reader reads, from the readers' own code
// (claude-code.ts, reader.ts). Every other nested field is gone; a read field masked to a run of x's is one "x"
const NESTED: Record<string, Set<string>> = {
  attachment: new Set(["type", "prompt", "content"]),
  compactMetadata: new Set(["trigger", "preTokens", "postTokens"]),
  toolUseResult: new Set(["interrupted"]),
  permissionDecision: new Set(["source"]),
};
// (an attachment of a kind no reader reads is no record a fixture keeps)
const ATTACHMENT_TYPES = new Set(["queued_command"]);

/** Whether a value says nothing: "x", 0, null, an empty list or object. Nothing of its size or shape is left. */
export function isNeutral(v: unknown): boolean {
  if (v === null || v === "x" || v === 0) return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === "object") return Object.keys(v as object).length === 0;
  return false;
}

/** The keys of a record outside what a reader reads that still hold a value, named by where they sit: at the top, in its
 *  message and usage, and inside each container a reader opens. */
export function telling(o: unknown): string[] {
  if (!o || typeof o !== "object") return [];
  const r = o as Record<string, unknown>, m = r.message, u = m && typeof m === "object" ? (m as Record<string, unknown>).usage : undefined;
  const of = (x: unknown, keep: Set<string>, at: string) => (x && typeof x === "object" && !Array.isArray(x)
    ? Object.entries(x as Record<string, unknown>).filter(([k, v]) => !keep.has(k) && !isNeutral(v)).map(([k]) => at + k) : []);
  const inside = Object.entries(NESTED).flatMap(([c, keep]) => {
    const x = r[c];
    if (!x || typeof x !== "object" || Array.isArray(x)) return [];
    const nested = Object.keys(x as object).filter((k) => !keep.has(k)).map((k) => `${c}.${k}`);
    // (a read field masked to its own length: a run of two x's or more, outside the scrubbed text a reader measures)
    const masked = Object.entries(x as Record<string, unknown>)
      .filter(([k, v]) => keep.has(k) && k !== "prompt" && k !== "content" && typeof v === "string" && /^x{2,}$/.test(v)).map(([k]) => `${c}.${k} (a length-keeping mask)`);
    return [...nested, ...masked];
  });
  const kind = r.type === "attachment" && r.attachment && typeof r.attachment === "object" ? (r.attachment as Record<string, unknown>).type : undefined;
  const unread = kind !== undefined && !ATTACHMENT_TYPES.has(String(kind)) ? [`attachment of type ${String(kind)} (no reader reads it)`] : [];
  const counts = u && typeof u === "object" ? Object.entries(u as Record<string, unknown>).filter(([, v]) => !rounded(v)).map(([k]) => `message.usage.${k} (an exact count)`) : [];
  return [...of(r, RECORD, ""), ...of(m, MESSAGE, "message."), ...of(u, USAGE, "message.usage."), ...inside, ...unread, ...counts, ...wrapped(o), ...inputs(m)];
}

// A TOOL CALL'S INPUT HOLDS ONLY WHAT A READER READS (a release review: an unread offset, a limit and a setting masked to its
// length stood in the inputs): the fields claude-code.ts and shell.ts read, the text a file tool wrote, and `x`, the one
// filler field that keeps a measured input's length (the private fixture scrubber writes it)
const INPUT_READ = new Set(["command", "file_path", "path", "notebook_path", "run_in_background", "subagent_type", "task_id", "to"]);
const INPUT_WROTE: Record<string, string> = { Write: "content", Edit: "new_string", MultiEdit: "edits" };
export function inputs(m: unknown): string[] {
  const c = m && typeof m === "object" ? (m as Record<string, unknown>).content : undefined;
  if (!Array.isArray(c)) return [];
  return c.flatMap((b: any) => {
    if (!b || b.type !== "tool_use" || !b.input || typeof b.input !== "object") return [];
    return Object.entries(b.input as Record<string, unknown>)
      .filter(([k, v]) => !(INPUT_READ.has(k) || k === INPUT_WROTE[b.name] || (k === "x" && typeof v === "string" && /^x*$/.test(v))))
      .map(([k]) => `${b.name} input.${k}`);
  });
}

/** A token count is two significant figures at most: no recording's exact count. */
export function rounded(v: unknown): boolean {
  return typeof v !== "number" || v < 100 || String(v).replace(/0+$/, "").length <= 2;
}

// A STRING CAN'T HIDE A RECORD (a release review: JSON inside a result's text kept its keys, its lists' sizes and its
// masks' lengths, where no check looked): every string at every depth that parses as an object or a list is named, but
// the least a reader's `when` matches, padded with spaces
const MATCH_COUNT = /^\{"count": 1\} *$/;
export function wrapped(o: unknown, at = ""): string[] {
  if (typeof o === "string") {
    const s = o.trimStart();
    if ((s[0] !== "{" && s[0] !== "[") || MATCH_COUNT.test(o)) return [];
    try { const v = JSON.parse(o); return v && typeof v === "object" ? [`${at || "(record)"} (a JSON ${Array.isArray(v) ? "list" : "object"} in a string)`] : []; } catch { return []; }
  }
  if (Array.isArray(o)) return o.flatMap((x) => wrapped(x, at));
  if (o && typeof o === "object") return Object.entries(o).flatMap(([k, x]) => wrapped(x, at ? `${at}.${k}` : k));
  return [];
}

describe("a test's log keeps only what a reader reads", () => {
  it("names a setting, a version and a usage detail with a value; lets a neutral one and a reader's keys be", () => {
    expect(telling({ type: "user", version: "1.0.0", sandboxed: false, permissionMode: "default", message: { role: "user", content: "x" } }))
      .toEqual(["version", "sandboxed", "permissionMode"]);
    expect(telling({ type: "assistant", message: { id: "m", usage: { input_tokens: 1, service_tier: "standard" }, container: { a: 7 } } }))
      .toEqual(["message.container", "message.usage.service_tier"]);
    expect(telling({ type: "x", version: "x", sandboxed: null, totalCostUSD: 0, modelUsage: {}, message: { usage: { speed: "x" } } }))
      .toEqual([]);
    // (a list or an object no reader reads is empty: its length or its keys would say what it held)
    expect(telling({ type: "x", tools: ["x", "x"], modelUsage: { m: 0 } })).toEqual(["tools", "modelUsage"]);
    // (a mask its value's own length or digit count is no mask: it says how long the value was)
    expect(telling({ type: "x", permissionMode: "x".repeat(17), totalCostUSD: 100, version: "" })).toEqual(["permissionMode", "totalCostUSD", "version"]);
  });
  it("inside the containers a reader opens, only the fields it reads, none masked to its length; no attachment a reader skips", () => {
    expect(telling({ type: "attachment", attachment: { type: "queued_command", prompt: "xxxx", commandMode: "x".repeat(17), origin: {} } }))
      .toEqual(["attachment.commandMode", "attachment.origin"]);
    expect(telling({ type: "system", compactMetadata: { trigger: "auto", preTokens: 5, postTokens: 2, durationMs: 0, preCompactDiscoveredTools: [] } }))
      .toEqual(["compactMetadata.durationMs", "compactMetadata.preCompactDiscoveredTools"]);
    expect(telling({ type: "user", permissionDecision: { source: "xxxxxx", decision: "x" } }))
      .toEqual(["permissionDecision.decision", "permissionDecision.source (a length-keeping mask)"]);
    expect(telling({ type: "attachment", attachment: { type: "prompt_snapshot" } })).toEqual(["attachment of type prompt_snapshot (no reader reads it)"]);
    expect(telling({ type: "attachment", attachment: { type: "queued_command", prompt: "xxxx" }, permissionDecision: { source: "x" },
      toolUseResult: { interrupted: false }, compactMetadata: { trigger: "manual", preTokens: 9, postTokens: 3 } })).toEqual([]);
  });
  it("names JSON wrapped in a string at any depth, and a token count more exact than two figures", () => {
    const result = (content: unknown) => ({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content }] } });
    expect(telling(result('{"turns": [{"id": 1}]}'))).toEqual(["message.content.content (a JSON object in a string)"]);
    expect(telling(result([{ type: "text", text: "[1, 2]" }]))).toEqual(["message.content.content.text (a JSON list in a string)"]);
    expect(telling(result('{"count": 1}' + " ".repeat(30)))).toEqual([]);
    expect(telling(result("x".repeat(40)))).toEqual([]);
    expect(telling(result("{not json"))).toEqual([]);
    expect(telling({ type: "assistant", message: { usage: { input_tokens: 2, cache_read_input_tokens: 700000, output_tokens: 238 } } }))
      .toEqual(["message.usage.output_tokens (an exact count)"]);
  });
  it("names a tool input's field no reader reads; lets the read ones, what a file tool wrote and the length's filler be", () => {
    const call = (name: string, input: object) => ({ type: "assistant", message: { content: [{ type: "tool_use", id: "t", name, input }] } });
    expect(telling(call("WebFetch", { url: "https://example.com/p1", offset: 39362, prompt: "x".repeat(20) }))).toEqual(["WebFetch input.url", "WebFetch input.offset", "WebFetch input.prompt"]);
    expect(telling(call("Grep", { pattern: "xx", path: "D:/x", output_mode: "x".repeat(18) }))).toEqual(["Grep input.pattern", "Grep input.output_mode"]);
    expect(telling(call("Edit", { file_path: "D:/x/a.md", new_string: "xxx", old_string: "xx" }))).toEqual(["Edit input.old_string"]);
    expect(telling(call("Grep", { path: "D:/x", x: "x".repeat(40) }))).toEqual([]);
    expect(telling(call("Bash", { command: "git status", run_in_background: true }))).toEqual([]);
  });
  it("no contract slice's spend holds a token count more exact than two figures", () => {
    const exact: string[] = [];
    for (const s of ["agent-logs", "min-play-logs"]) {
      const lines = readFileSync(join(FIX, "contract", s, "events.jsonl"), "utf8").split("\n").filter((l) => l.trim());
      expect(lines.length).toBeGreaterThan(100);
      for (const l of lines) {
        const e = JSON.parse(l);
        if (e.kind === "spend") for (const [k, v] of Object.entries(e.tokens)) if (!rounded(v)) exact.push(`${s} seq ${e.seq} ${k}`);
      }
    }
    expect(exact.slice(0, 5)).toEqual([]);
  });
  it("no record in tests/fixtures' logs holds a value outside them", () => {
    const all = logs(FIX);
    expect(all.length).toBeGreaterThan(30);   // (a scan of nothing finds nothing)
    const found = new Map<string, string>();
    for (const f of all) for (const line of readFileSync(f, "utf8").split("\n")) {
      if (!line.trim()) continue;
      for (const k of telling(JSON.parse(line))) if (!found.has(k)) found.set(k, relative(ROOT, f));
    }
    expect([...found].map(([k, f]) => `${k} (${f})`)).toEqual([]);
  });
});

// A SUB-AGENT'S SIDECAR TOO (`agent-*.meta.json`): only the fields the readers read (gatherer.ts scanSubAgents, reader.ts
// readSubAgents), its description "task <n>"
const SIDECAR = new Set(["agentType", "description", "toolUseId", "parentAgentId", "finished"]);
export function sidecar(m: Record<string, unknown>): string[] {
  const unread = Object.keys(m).filter((k) => !SIDECAR.has(k));
  return "description" in m && !/^task \d+$/.test(String(m.description)) ? [...unread, "description (not a scrubbed one)"] : unread;
}
function under(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? under(join(dir, n)) : [join(dir, n)]));
}

describe("a test log's sidecars keep only what a reader reads", () => {
  it("names a setting no reader reads, and a description left as it was written; lets a reader's fields be", () => {
    expect(sidecar({ agentType: "general-purpose", description: "task 4", toolUseId: "t", parentAgentId: "a", finished: true })).toEqual([]);
    expect(sidecar({ toolUseId: "t", pickedEffortModel: "m", requestNonInteractive: true })).toEqual(["pickedEffortModel", "requestNonInteractive"]);
    expect(sidecar({ description: "Check the parser" })).toEqual(["description (not a scrubbed one)"]);
  });
  it("no sidecar in tests/fixtures holds a field outside them", () => {
    const all = under(FIX).filter((p) => p.endsWith(".meta.json"));
    expect(all.length).toBeGreaterThan(5);   // (a scan of nothing finds nothing)
    expect(all.flatMap((p) => sidecar(JSON.parse(readFileSync(p, "utf8"))).map((k) => `${k} (${relative(ROOT, p)})`))).toEqual([]);
  });
  it("every file beside the logs is of a kind a check here reads: a log, a sidecar or what was counted from them", () => {
    const odd = under(FIX).filter((p) => /-logs[\\/]/.test(p) && !/(\.jsonl|[\\/]agent-\w+\.meta\.json|[\\/]fleet-totals(-window)?\.json|[\\/]entities\.json)$/.test(p));
    expect(odd.map((p) => relative(ROOT, p))).toEqual([]);
  });
});
