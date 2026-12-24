// A USER'S OWN TOOLS STAY OUT OF THE REPO (spec 006, the public release): the tables in this repo know only public tools.
// `TNI_TOOLS` (default `~/.tni-tools.json`) names a JSON file outside it that adds your own: commands with subcommands, the family a command draws as, a
// script's short name, a watch that parks, message and commit rows for the gatherer, and how a notes vault's notes are typed.
// Read once at start, like `TNI_ROSTER`: a change takes a restart. A file that isn't there or doesn't parse adds nothing, and
// says so on stderr, so a typo never stops the colony.
//
//   { "codexDirs": ["/path/.codex"],             the Codex homes the gatherer reads, when TNI_CODEX_DIRS doesn't name them:
//                                                here rather than in one launcher's environment, so every start reads the same
//     "subcommands": ["mytool"],                 a tool whose stations are its subcommands: the word right after it
//     "families": { "mytool": "search" },        the machine a command draws as (kinds.ts familyOf's names)
//     "aliases": { "mytool.py": "mytool" },      a script run by name that is the same tool
//     "park": { "mytool": "^watch$" },           a subcommand that waits on people: idle, its hand down
//     "channels": [ ...channels.json rows ],     more message and wait rows for the gatherer
//     "marks": [ ...channels.json marks ],       more lines that make a commit
//     "notes": { "tags": { "guide": "guide" }, "daily": "inbox", "otherwise": "reference" } }
//                                                a vault note's type: by its first known tag, a YYYY-MM-DD.md as `daily`,
//                                                else `otherwise`; without `notes`, every note is "note"
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path, { join } from "node:path";
import type { ChannelRow, MarkRow } from "./claude-code.js";
import { addFamilies } from "./kinds.js";
import { addTools } from "./shell.js";

export interface NoteTyping { tags?: Record<string, string>; daily?: string; otherwise?: string }
export interface Tools {
  subcommands: string[]; families: Record<string, string>; aliases: Record<string, string>; park: Record<string, string>;
  channels: ChannelRow[]; marks: MarkRow[]; notes: NoteTyping | null; codexDirs: string[];
}
export const NO_TOOLS: Tools = { subcommands: [], families: {}, aliases: {}, park: {}, channels: [], marks: [], notes: null, codexDirs: [] };

const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string");
const record = (v: unknown): v is Record<string, string> =>
  !!v && typeof v === "object" && !Array.isArray(v) && Object.values(v).every((s) => typeof s === "string");
const objects = (v: unknown): v is object[] => Array.isArray(v) && v.every((o) => !!o && typeof o === "object");

export type PathRules = "win32" | "posix";
const HERE: PathRules = process.platform === "win32" ? "win32" : "posix";
const warnLine = (line: string) => { process.stderr.write(`${line}\n`); };

/** A Codex home is named whole: a relative one would be read against whatever folder the launcher started in, so two
 *  starts would read different homes, and is refused. A home whole only by the OTHER system's rules (a drive or a UNC
 *  path read on Linux) would be read the same way, so that entry alone is skipped, with a line saying so: one tools file
 *  then serves a Windows machine and a Linux one, each watching the homes it can reach. */
const absolute = (dirs: string[], rules: PathRules, warn: (line: string) => void): string[] => {
  const other: PathRules = rules === "win32" ? "posix" : "win32";
  const rel = dirs.find((d) => !path[rules].isAbsolute(d) && !path[other].isAbsolute(d));
  if (rel !== undefined) throw new Error(`TNI_TOOLS: "codexDirs" holds a relative path (${rel}); name each home in full`);
  return dirs.filter((d) => {
    if (path[rules].isAbsolute(d)) return true;
    warn(`TNI_TOOLS: "codexDirs" skips ${d}: a whole path only on ${other === "win32" ? "Windows" : "Linux and macOS"}, not on this system`);
    return false;
  });
};

/** The tools a file's text adds; throws on a field of the wrong shape, naming it. Paths are judged by `rules`, this
 *  system's own unless a test names the other. */
export function parseTools(text: string, rules: PathRules = HERE, warn: (line: string) => void = warnLine): Tools {
  const j = JSON.parse(text) as Record<string, unknown>;
  const field = <T>(name: string, ok: (v: unknown) => v is T, none: T): T => {
    if (j[name] === undefined) return none;
    if (!ok(j[name])) throw new Error(`TNI_TOOLS: "${name}" has the wrong shape`);
    return j[name] as T;
  };
  const park = field("park", record, {});
  for (const [cmd, re] of Object.entries(park)) {
    try { new RegExp(re); } catch { throw new Error(`TNI_TOOLS: park "${cmd}" is not a pattern`); }
  }
  const notes = j.notes === undefined ? null : j.notes;
  if (notes !== null && (typeof notes !== "object" || Array.isArray(notes))) throw new Error('TNI_TOOLS: "notes" has the wrong shape');
  const n = notes as NoteTyping | null;
  if (n && ((n.tags !== undefined && !record(n.tags)) || (n.daily !== undefined && typeof n.daily !== "string")
    || (n.otherwise !== undefined && typeof n.otherwise !== "string"))) throw new Error('TNI_TOOLS: "notes" has the wrong shape');
  return {
    subcommands: field("subcommands", strings, []), families: field("families", record, {}), aliases: field("aliases", record, {}),
    park, channels: field("channels", objects, []) as ChannelRow[], marks: field("marks", objects, []) as MarkRow[], notes: n,
    codexDirs: absolute(field("codexDirs", strings, []), rules, warn),
  };
}

/** The tools `file` adds, none when it's unset; a file that can't be read or parsed adds none and says why on stderr. */
export function loadTools(file: string | undefined): Tools {
  if (!file) return NO_TOOLS;
  try {
    return parseTools(readFileSync(file, "utf8"));
  } catch (e) {
    process.stderr.write(`TNI_TOOLS ignored (${file}): ${(e as Error).message}\n`);
    return NO_TOOLS;
  }
}

/** Which file: `TNI_TOOLS`, `none` for none (the test tiers set it, so a run never depends on the machine's own file), else
 * `~/.tni-tools.json` when it's there: a user's own setup needs no setting, a stranger's has none. */
export function toolsFile(env: string | undefined, home: string): string | undefined {
  if (env === "none") return undefined;
  if (env) return env;
  const own = join(home, ".tni-tools.json");
  return existsSync(own) ? own : undefined;
}
export const TOOLS = loadTools(toolsFile(process.env.TNI_TOOLS, homedir()));
// (the pure modules hold their own tables; they get the user's rows here, once, before any line is read)
addFamilies(TOOLS.families);
addTools(TOOLS.subcommands, TOOLS.aliases);
