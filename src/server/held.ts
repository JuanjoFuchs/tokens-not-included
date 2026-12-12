// THE FILES AN AGENT HOLDS IN ITS CONTEXT NOW, from its own log: what it read, wrote or was handed since its session began,
// less what its compactions let go. Each file is held by the log rows that carry its text (a row's `uuid`): a read's result,
// the message that wrote or edited it, a file the harness attached. A compaction names the rows it kept
// (`compactMetadata.preservedMessages`), so a file with no row left is out.
// THE LOG IN LINE ORDER, NEVER BY ITS STAMPS: a file attached again at a compaction is written after the boundary's line but
// stamped before it.
// A COMPACTION THAT DOESN'T SAY WHAT IT KEPT leaves what is held unknown until the next session: null, never an empty list,
// which would say it holds nothing. So does a harness whose log this doesn't read.
// Paths only, as everything that leaves the gatherer: never a line of a file.
import { closeSync, openSync, readSync } from "node:fs";
import type { HeldFile, PastFile } from "./contract.js";
import { fileAt } from "./reader.js";
import { canonPath, shownFiles } from "./shell.js";

interface Row { t: number; part: boolean }
/** A call that brings a file in when it succeeds: the files, and the row that will carry them (null: its result's own). */
interface Pending { files: { path: string; part: boolean }[]; row: string | null }
/** What one log has put in its agent's context, line by line. `window`: how many compactions this log has had, the
 * current context window's number. `past`: each file a compaction let go, by the window it was last held in, and whether
 * only a part of it was; a file held again leaves it. */
export interface HeldState {
  files: Record<string, Record<string, Row>>;
  calls: Record<string, Pending>;
  unknown?: true;
  window: number;
  past: Record<string, { window: number; part: boolean }>;
}
export const newHeld = (): HeldState => ({ files: {}, calls: {}, window: 0, past: {} });
/** How many windows back a let-go file is still said: further back than this it is just not in the context. */
export const PAST_WINDOWS = 5;

/** Calls remembered until their result comes: one abandoned never does. */
const CALLS_KEPT = 500;
const READS = new Set(["Read"]), WRITES: Record<string, { key: string; part: boolean }> = {
  Write: { key: "file_path", part: false }, Edit: { key: "file_path", part: true }, MultiEdit: { key: "file_path", part: true },
  NotebookEdit: { key: "notebook_path", part: true },
};
const SHELLS = new Set(["Bash", "PowerShell"]);

/** Whether a file's record counts its lines, and whether it shows only some of them. */
const counted = (f: any): boolean => typeof f?.numLines === "number" && typeof f.totalLines === "number";
const cut = (f: any): boolean => counted(f) && f.numLines < f.totalLines;

function add(h: HeldState, path: string, row: unknown, t: number, part: boolean): void {
  if (typeof row === "string" && row) { (h.files[path] ??= {})[row] = { t, part }; delete h.past[path]; }
}

/** One record of the log, the next in line order. */
export function holdRecord(h: HeldState, o: any): void {
  if (!o || typeof o !== "object") return;
  if (o.type === "system" && o.subtype === "compact_boundary") { compacted(h, o.compactMetadata?.preservedMessages?.uuids); return; }
  const t = Date.parse(o.timestamp) / 1000;
  if (!Number.isFinite(t)) return;
  if (o.type === "attachment") {
    const a = o.attachment;
    // (the instruction files the harness loaded, at the session's start and again after a compaction)
    if (a?.type === "instructions" && Array.isArray(a.files)) {
      for (const f of a.files) if (typeof f?.path === "string") add(h, canonPath(f.path), o.uuid, t, false);
      return;
    }
    if (typeof a?.filename !== "string") return;
    // (a `compact_file_reference` is a name alone, its text not in the context)
    if (a.type === "file" && a.content) add(h, canonPath(a.filename), o.uuid, t, cut(a.content.file));
    else if (a.type === "edited_text_file") add(h, canonPath(a.filename), o.uuid, t, true);
    return;
  }
  const blocks = Array.isArray(o.message?.content) ? o.message.content : [];
  if (o.type === "assistant") {
    for (const b of blocks) if (b?.type === "tool_use" && typeof b.id === "string") {
      const p = brings(String(b.name), b.input && typeof b.input === "object" ? b.input : {}, o);
      if (p) h.calls[b.id] = p;
    }
    const ids = Object.keys(h.calls);
    for (const id of ids.slice(0, Math.max(0, ids.length - CALLS_KEPT))) delete h.calls[id];
  } else if (o.type === "user") {
    for (const b of blocks) {
      const p = b?.type === "tool_result" ? h.calls[b.tool_use_id] : undefined;
      if (!p) continue;
      delete h.calls[b.tool_use_id];
      // (a read answered "unchanged" carries no text: the rows that do are held already, or gone)
      // (nor one the harness moved to the background: its output goes to a file of its own, not here)
      const r = o.toolUseResult;
      if (b.is_error === true || r?.type === "file_unchanged" || r?.backgroundTaskId) continue;
      // (a result that counts its lines says whether that is all of them, whatever the call asked for; an output cut short
      // or kept in a file is a part)
      for (const f of p.files) add(h, f.path, p.row ?? o.uuid, t, counted(r?.file) ? cut(r.file) : f.part || !!r?.interrupted || !!r?.persistedOutputPath);
    }
  }
}

/** What a call brings into the context once it succeeds, null for nothing. */
function brings(tool: string, inp: any, o: any): Pending | null {
  if (READS.has(tool)) return typeof inp.file_path !== "string" ? null
    : { files: [{ path: canonPath(inp.file_path), part: inp.offset != null || inp.limit != null || inp.pages != null }], row: null };
  const w = WRITES[tool];
  // (what it wrote is in the call itself)
  if (w) return typeof inp[w.key] !== "string" || typeof o.uuid !== "string" ? null : { files: [{ path: canonPath(inp[w.key]), part: w.part }], row: o.uuid };
  // (a background command's output goes to a file of its own)
  if (!SHELLS.has(tool) || inp.run_in_background === true || inp.run_in_background === "true") return null;
  const files = shownFiles(String(inp.command ?? ""), typeof o.cwd === "string" ? o.cwd : null)
    .flatMap((s) => { const f = fileAt(drive(s.path)); return f ? [{ path: canonPath(f), part: s.part }] : []; });
  return files.length ? { files, row: null } : null;
}

/** A path as Git's shell on Windows writes it (`/d/work/a.md`), by its drive. */
const drive = (p: string): string => (process.platform === "win32" ? p.replace(/^\/([A-Za-z])(?=\/)/, "$1:") : p);

/** A compaction kept these rows: each file keeps those of its rows among them, and one with none left is out, remembered
 * as last held in the window this compaction closes. A compaction that doesn't say what it kept can't say what went
 * either: what was before it is not told. */
function compacted(h: HeldState, kept: unknown): void {
  const closing = h.window++;
  if (!Array.isArray(kept)) { h.unknown = true; h.files = {}; h.calls = {}; h.past = {}; return; }
  const keep = new Set(kept);
  for (const [path, rows] of Object.entries(h.files)) {
    const part = Object.values(rows).every((r) => r.part);
    for (const row of Object.keys(rows)) if (!keep.has(row)) delete rows[row];
    if (!Object.keys(rows).length) { delete h.files[path]; h.past[path] = { window: closing, part }; }
  }
  for (const [path, p] of Object.entries(h.past)) if (h.window - p.window > PAST_WINDOWS) delete h.past[path];
  for (const [id, p] of Object.entries(h.calls)) if (p.row !== null && !keep.has(p.row)) delete h.calls[id];
}

/** The files held now, by path, each since its oldest row still held and `part` when no row has it whole; null: unknown. */
export function heldFiles(h: HeldState | undefined): HeldFile[] | null {
  if (!h || h.unknown) return null;
  return Object.keys(h.files).sort().map((path) => {
    const rows = Object.values(h.files[path]);
    return { path, since: rows.reduce((m, r) => Math.min(m, r.t), Infinity), part: rows.every((r) => r.part) };
  });
}

/** The files a compaction let go and nothing brought back, each with how many windows ago it was last held (1: the window
 * before this one) and whether only a part was; null: unknown, as `heldFiles`. */
export function pastFiles(h: HeldState | undefined): PastFile[] | null {
  if (!h || h.unknown) return null;
  return Object.keys(h.past).sort().map((path) => ({ path, ago: h.window - h.past[path].window, part: h.past[path].part }));
}

/** The records that can change what is held, told from a line's text without reading it as JSON. */
const MATTERS = /"tool_use"|"tool_result"|"compact_boundary"|"edited_text_file"|"instructions"|"type":\s*"file"/;
/** One line of the log, the next in line order. A line that reads as nothing known changes nothing: never an error, which
 * would stop every log's reading. */
export function holdLine(h: HeldState, line: string): void {
  if (!MATTERS.test(line)) return;
  try { holdRecord(h, JSON.parse(line)); } catch { /* as above */ }
}
/** What a log's first `bytes` left held: a log met part-way (a start reads only the window of it). Null when it can't be
 * opened now: asked again later. */
export function heldIn(path: string, bytes: number): HeldState | null {
  const h = newHeld();
  if (bytes <= 0) return h;
  const buf = Buffer.alloc(bytes);
  let n = 0;
  try {
    const fd = openSync(path, "r");
    try { for (let k; n < bytes && (k = readSync(fd, buf, n, bytes - n, n)) > 0;) n += k; } finally { closeSync(fd); }
  } catch { return null; }
  for (let i = 0; i < n;) {
    let end = buf.indexOf(10, i);
    if (end < 0 || end > n) end = n;
    holdLine(h, buf.toString("utf8", i, end));
    i = end + 1;
  }
  return h;
}
