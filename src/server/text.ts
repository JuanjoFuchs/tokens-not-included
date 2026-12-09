// WHAT AN AGENT IS WRITING OR READING, ASKED FOR AND NEVER STORED (JJ: "If I zoom in to an agent working at a station. I
// would like to see what is being written. or read."). The reader lets nothing of a call's text into any document, event
// or world, and that stands: this is the one other place a session log's text is read, from the log's tail at the moment
// a page asks for one agent, for the answer to that ask alone. Nothing here is kept, written or sent anywhere else.
// Only a FILE call's text: what a Write, an Edit or a notebook edit puts in, or what a Read got back. Never a prompt, a
// reply, a command line or a command's output.

import { open } from "node:fs/promises";

/** How many lines of a call's text are given: its last ones. */
export const TEXT_LINES = 40;
/** How much of a log's end is read for it, at most: a call and its result are the log's last records while the agent is
 *  at the station, and a file written whole is one long line, so this is generous; a call older than it gives none. */
export const TAIL_BYTES = 2 << 20;
/** The first look at a log's end, bytes: where the newest file call nearly always is. */
export const FIRST_TAIL_BYTES = 64 << 10;

/** THE TAILS TRIED, SHORTEST FIRST: the log's last `first` bytes, then eight times as much each time, up to `max` or the
 *  whole log. The gatherer answers /text on the thread that serves its documents, about once a second while someone is
 *  looked at; read whole, 2 MB of log and a parse of every line of it held that thread each time, for a call that is in
 *  the last few KB. A call found in a shorter tail is the newest all the same: a tail is the log's END, and the one line
 *  it can cut is its oldest. */
export function tailSizes(size: number, max = TAIL_BYTES, first = FIRST_TAIL_BYTES): number[] {
  const most = Math.min(size, max), out: number[] = [];
  for (let n = Math.min(first, most); n > 0; n = Math.min(n * 8, most)) { out.push(n); if (n === most) break; }
  return out;
}

/** Each tail of the log at `path` in turn, shortest first, given to `look` until it answers (anything but undefined);
 *  `none` for a log that never does, or is not there. Never blocks its thread on the disk: each tail is read
 *  asynchronously, and a longer one only when the shorter did not answer. */
async function fromTail<T>(path: string, tailBytes: number, none: T, look: (tail: string, last: boolean) => T | undefined): Promise<T> {
  let fh;
  try { fh = await open(path, "r"); } catch { return none; }
  try {
    const { size } = await fh.stat(), sizes = tailSizes(size, tailBytes);
    for (const [i, n] of sizes.entries()) {
      const buf = Buffer.alloc(n);
      await fh.read(buf, 0, n, size - n);
      const got = look(buf.toString("utf8"), i === sizes.length - 1);
      if (got !== undefined) return got;
    }
    return none;
  } catch { return none; } finally { await fh.close(); }
}

/** The text of a file call in the log at `path`, read now from its tail: the call `call` names, or the newest with none
 *  named; null with no such call there, or no such log. Read, used for the answer, and gone. */
export function textOf(path: string, call?: string, tailBytes = TAIL_BYTES): Promise<CallText | null> {
  return fromTail<CallText | null>(path, tailBytes, null, (tail) => callText(tail, TEXT_LINES, call) ?? undefined);
}

/** How many of a lane's last file calls are named, and how far back they are looked for, seconds: an agent is shown at a
 *  call's station for as long as the world takes to play the calls before it, and a call nobody has played for a minute is
 *  let go there (queue.ts CALL_AGE_S), so one older than twice that is at no station any more. */
export const FILE_CALLS = 8, CALLS_AGE_S = 120;

/** A file call by its names alone: which call, its tool, whether it writes or reads, and the file. No text. */
export interface CallName { call: string; tool: string; op: "write" | "read"; path: string }

/** THE LAST FILE CALLS OF THE LOG AT `path`, NEWEST FIRST, BY NAME ONLY (the names a document already carries: a tool and a
 *  path), so the one whose station an agent stands at can be picked before any text is read (text-station.ts). At most
 *  FILE_CALLS of them, from as much of the log's end as holds that many or reaches CALLS_AGE_S back. */
export function namesOf(path: string, tailBytes = TAIL_BYTES): Promise<CallName[]> {
  return fromTail<CallName[]>(path, tailBytes, [], (tail, last) => {
    const calls = fileCalls(tail);
    return last || calls.length >= FILE_CALLS || reaches(tail, CALLS_AGE_S) ? calls : undefined;
  });
}

/** Whether a tail goes back `ageS` or more before its own newest stamped record: by the stamps as written, no line parsed. */
export function reaches(tail: string, ageS: number): boolean {
  const stamps = [...tail.matchAll(/"timestamp":"([^"]+)"/g)].map((m) => Date.parse(m[1])).filter(Number.isFinite);
  return stamps.length > 1 && (Math.max(...stamps) - Math.min(...stamps)) / 1000 >= ageS;
}

/** A call's text: the call, its tool, whether it writes or reads, the file, the last TEXT_LINES lines, and how many lines
 *  came before them. A Read's lines are empty until its result is in the log. */
export interface CallText { call: string; tool: string; op: "write" | "read"; path: string; lines: string[]; more: number }

/** What each file tool writes, by the name of its input's field; a Read's text is its result's. */
const WRITES: Record<string, string> = { Write: "content", Edit: "new_string", MultiEdit: "edits", NotebookEdit: "new_source" };

const pathOf = (input: any): string | null => {
  const p = input?.file_path ?? input?.notebook_path ?? input?.path;
  return typeof p === "string" && p ? p : null;
};
const written = (tool: string, input: any): string => {
  const v = input?.[WRITES[tool]];
  if (typeof v === "string") return v;
  // (a MultiEdit's edits, each one's new text, in order)
  return Array.isArray(v) ? v.map((e) => (typeof e?.new_string === "string" ? e.new_string : "")).join("\n") : "";
};
const resultText = (content: unknown): string =>
  typeof content === "string" ? content
    : Array.isArray(content) ? content.map((b) => (b?.type === "text" && typeof b.text === "string" ? b.text : "")).filter(Boolean).join("\n") : "";
const record = (line: string): any => {
  if (!line.startsWith("{")) return null;
  try { return JSON.parse(line); } catch { return null; }   // (a line cut by the tail's start, or no record)
};

/** EACH FILE CALL IN A LOG'S TAIL, NEWEST FIRST, until `each` says stop (true): its names, its block as logged, and the
 *  line it is on. `tail`: the log's last bytes as text, which may begin inside a line.
 *  FROM THE END, AND ONLY THE LINES THAT CAN MATTER ARE PARSED: a line with no tool call in it is passed over as text. */
function eachFileCall(lines: string[], each: (name: CallName, block: any, line: number) => boolean): void {
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes(`"tool_use"`)) continue;
    const rec = record(lines[i]);
    const blocks = rec?.type === "assistant" && Array.isArray(rec.message?.content) ? rec.message.content : [];
    for (let k = blocks.length - 1; k >= 0; k--) {
      const b = blocks[k];
      if (b?.type !== "tool_use" || typeof b.id !== "string" || !(b.name in WRITES || b.name === "Read")) continue;
      const path = pathOf(b.input);
      if (!path) continue;
      if (each({ call: b.id, tool: b.name, op: b.name === "Read" ? "read" : "write", path }, b, i)) return;
    }
  }
}

/** The file calls in a log's tail, newest first, by name only, at most `max`. */
export function fileCalls(tail: string, max = FILE_CALLS): CallName[] {
  const out: CallName[] = [];
  eachFileCall(tail.split("\n"), (name) => out.push(name) >= max);
  return out;
}

/** A file call in a log's tail, with its text: the one `call` names, or the newest with none named; null when the tail
 *  holds no such call. A Read's result is looked for only in the lines after it that name its call. */
export function callText(tail: string, maxLines = TEXT_LINES, call?: string): CallText | null {
  const lines = tail.split("\n");
  let found: CallText | null = null;
  eachFileCall(lines, (name, b, i) => {
    if (call !== undefined && name.call !== call) return false;
    let text = name.op === "write" ? written(name.tool, b.input) : "";
    if (name.op === "read") for (let j = i + 1; j < lines.length; j++) {
      if (!lines[j].includes(name.call)) continue;
      const r = record(lines[j]);
      const got = r?.type === "user" && Array.isArray(r.message?.content) ? r.message.content.find((c: any) => c?.type === "tool_result" && c.tool_use_id === name.call) : null;
      if (got) { text = resultText(got.content); break; }
    }
    const all = text.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n").filter((_, n, a) => a.length > 1 || a[0] !== "");
    found = { ...name, lines: all.slice(-maxLines), more: Math.max(0, all.length - maxLines) };
    return true;
  });
  return found;
}
