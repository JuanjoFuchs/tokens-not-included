// THE RULES' NAME (spec 005 rebuild): every event carries a name for the rules that classified it, so an event made before a
// rule change can be told from one made after. It is derived from the rules themselves, never a hand-bumped label (one
// forgotten bump and two rule sets share a name): the table's pattern rows, and the classifier's code.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ChannelTable } from "./claude-code.js";

/** The code that classifies a log line: the adapter, the command splitter, and the reader (its `listens()` decides a call's
 * `waits`). A change here can change what an event says. */
export const CLASSIFIER_SOURCES = ["claude-code.ts", "codex.ts", "shell.ts", "reader.ts"];

/** The classifier's code, hashed: each source file with its line endings normalised (a checkout's CRLF is no rule change). */
export function classifierHash(dir: string): string {
  const h = createHash("sha256");
  for (const f of CLASSIFIER_SOURCES) h.update(`${f}\0${readFileSync(join(dir, f), "utf8").replace(/\r\n/g, "\n")}\0`);
  return h.digest("hex");
}

// A BUNDLE CARRIES THE HASH OF THE SOURCES IT WAS BUILT FROM (scripts/build.mjs defines it), since the sources aren't shipped;
// run from the sources (the tests), it is computed from them
declare const __CLASSIFIER_HASH__: string | undefined;
let code: string | undefined;
export function codeHash(): string {
  return code ??= typeof __CLASSIFIER_HASH__ === "string" ? __CLASSIFIER_HASH__ : classifierHash(dirname(fileURLToPath(import.meta.url)));
}

/** JSON with every object's keys sorted: the same rows written in another key order are the same rules. */
function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}

/** The rules' name: 12 hex characters over the table's rule data only (its `rows` and `marks`, never its prose, `about`)
 * and the classifier's code. */
export function rulesHash(table: ChannelTable, code = codeHash()): string {
  return createHash("sha256").update(`${code}\n${canon({ rows: table.rows, marks: table.marks ?? [] })}`).digest("hex").slice(0, 12);
}
