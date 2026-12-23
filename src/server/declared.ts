// A SCRIPT'S SUBCOMMAND IS A VERB IT DECLARES, NEVER A WORD BY ITS PLACE: the word after `python tools/notes.py` is notes.py's
// subcommand (JJ: "we want to have full detail of what things of within Python are being run" · "two, three levels deep") only
// when the script's own text declares it, and only tool names, file paths and command names leave the reader. A verb is code, read from the script itself: argparse's
// `add_parser("verb")`, a click or typer `command("verb")` or a bare `@x.command()` over `def verb`, or a comparison of its
// first argument with the verb (`sys.argv[1] == "verb"`, `case "verb"`, PowerShell's `'verb' {` in a switch). A script that
// isn't on disk here declares nothing, so it gets no subcommand.
import { execFileSync } from "node:child_process";
import { closeSync, lstatSync, openSync, readSync, statSync } from "node:fs";
import { isAbsolute, parse, resolve, sep } from "node:path";
import { powershell } from "./program.js";

const HEAD_BYTES = 64 * 1024;
const VERB = "([a-z][a-z0-9-]*)";
const DECLARES = [
  new RegExp(`\\badd_parser\\(\\s*["']${VERB}["']`, "g"),
  new RegExp(`\\.command\\(\\s*(?:name\\s*=\\s*)?["']${VERB}["']`, "g"),
  new RegExp(`\\bargv\\[[0-2]\\]\\s*===?\\s*["']${VERB}["']`, "g"),
  new RegExp(`["']${VERB}["']\\s*===?\\s*(?:sys\\.)?(?:process\\.)?argv\\[[012]\\]`, "g"),
  new RegExp(`\\bcase\\s+["']${VERB}["']`, "g"),
  new RegExp(`^\\s*["']${VERB}["']\\s*\\{`, "gm"),
];
// (a bare `@app.command()` names its command after the function under it, underscores as hyphens)
const BARE_COMMAND = /\.command\(\s*\)\s*\n(?:\s*@[^\n]*\n)*\s*(?:async\s+)?def\s+([a-z][a-z0-9_]*)/g;

const cache = new Map<string, { mtime: number; verbs: Set<string> }>();

/** The verbs a script file declares, from its first 64 KB; empty when it isn't a file here. */
export function declaredVerbs(path: string): Set<string> {
  if (isNetworkPath(path) || throughLink(path)) return new Set();
  let mtime: number;
  try {
    const st = statSync(path);
    if (!st.isFile()) return new Set();
    mtime = st.mtimeMs;
  } catch { return new Set(); }
  const hit = cache.get(path);
  if (hit && hit.mtime === mtime) return hit.verbs;
  let text = "";
  try {
    const fd = openSync(path, "r"), b = Buffer.alloc(HEAD_BYTES), n = readSync(fd, b, 0, b.length, 0);
    closeSync(fd);
    text = b.toString("utf8", 0, n);
  } catch { return new Set(); }
  const verbs = new Set<string>();
  for (const re of DECLARES) for (const m of text.matchAll(re)) verbs.add(m[1]);
  for (const m of text.matchAll(BARE_COMMAND)) verbs.add(m[1].replaceAll("_", "-"));
  if (cache.size > 500) cache.clear();
  cache.set(path, { mtime, verbs });
  return verbs;
}

/** A network path: UNC (`\\host\share`, `//host/share`), a device path (`\\?\`, `\\.\`, which can name UNC too), or on
 * Windows a drive letter mapped to a share. A logged line can name one, and a share is never read. Decided without touching
 * the path. WSL's files are this machine's own, under the one host name Windows keeps for them: that exact name is let
 * through, with a distribution after it, and nothing that only starts or ends with it. */
const WSL = /^[\\/]{2}wsl\.localhost[\\/]+(?!\.)[^\\/]+/i;
export const isWsl = (p: string): boolean => WSL.test(p);
export const isNetworkPath = (p: string): boolean => {
  if (/^[\\/]{2}/.test(p)) return !WSL.test(p);
  const m = process.platform === "win32" ? /^([A-Za-z]):/.exec(p) : null;
  return !!m && isRemoteDrive(m[1]);
};

// (each drive letter's type as a number, Win32_LogicalDisk's DriveType, 4 a network drive: read from the mapping, never
// the share, and the same in every language, where a tool's own words are not. Asked once, for every letter, for the
// reader's life. A letter the table doesn't hold counts as remote: a share mapped after the reader started (a net use, a
// VPN drive at login) isn't in it yet, and a table that couldn't be read holds none. Such a letter asks the table again, at
// most once a minute, and reads local only once the new table says so. And the whole table is read again once it is five
// minutes old, so a letter that was local and is mapped to a share since isn't taken as local for longer than that)
export const NETWORK_DRIVE = 4, DRIVE_REREAD_MS = 60_000, DRIVE_MAX_AGE_MS = 5 * 60_000;
let driveTypes: Map<string, number> | undefined, driveTypesAt = 0;
export function parseDriveTypes(out: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const line of out.split(/\r?\n/)) {
    const hit = /^\s*([A-Za-z]):=(\d+)\s*$/.exec(line);
    if (hit) m.set(hit[1].toUpperCase(), Number(hit[2]));
  }
  return m;
}
/** The drive types asked again on the next look (a test's stand-in answer changing). */
export const forgetDriveTypes = (): void => { driveTypes = undefined; driveTypesAt = 0; };
function readDriveTypes(): void {
  driveTypesAt = Date.now();
  // (a table given in place of the system's, `C:=3` entries split by `;`: the fast tests', since the live query can near its 15 s
  // limit on a busy machine, and past it every drive reads remote and a script's verbs vanish from tests that
  // never meant to ask the system anything)
  const given = process.env.TNI_DRIVE_TYPES;
  if (given) { driveTypes = parseDriveTypes(given.replace(/;/g, "\n")); return; }
  if (process.platform !== "win32") { driveTypes = new Map(); return; }   // (no drive letters to read)
  try {
    const out = execFileSync(powershell(),
      ["-NoProfile", "-NonInteractive", "-Command", "Get-CimInstance Win32_LogicalDisk | ForEach-Object { $_.DeviceID + '=' + $_.DriveType }"],
      { encoding: "utf8", timeout: 15000, windowsHide: true });
    driveTypes = parseDriveTypes(out);
  } catch { driveTypes = new Map(); }
}
export const isRemoteDrive = (letter: string): boolean => {
  if (process.platform !== "win32") return false;   // (a drive letter is Windows' alone)
  const d = letter.toUpperCase();
  const age = Date.now() - driveTypesAt;
  if (driveTypes === undefined || age >= DRIVE_MAX_AGE_MS || (!driveTypes.has(d) && age >= DRIVE_REREAD_MS)) readDriveTypes();
  const t = driveTypes!.get(d);
  return t === undefined || t === NETWORK_DRIVE;
};

/** Whether any folder on the path, or the file, is a symlink or a junction, or is missing: then the script declares
 * nothing. Walked FROM THE ROOT DOWN, one component at a time with lstat, stopping at the first link: an lstat of a
 * deeper path makes the system pass through every folder above it, so a junction into a share higher up would be
 * followed before a check of the full path could refuse it. Each lstat crosses only folders already read as plain.
 * Resolving the link instead (realpath) opens its target, the very network touch this refuses. */
export function throughLink(path: string): boolean {
  const abs = resolve(path), root = parse(abs).root;   // (string operations: nothing is touched)
  let cur = root;
  for (const part of abs.slice(root.length).split(/[\\/]+/).filter(Boolean)) {
    cur = cur.endsWith(sep) ? cur + part : cur + sep + part;
    try {
      if (lstatSync(cur).isSymbolicLink()) return true;   // (Node reads a junction as a symbolic link)
    } catch { return true; }                               // not there: nothing further is touched
  }
  return false;
}

/** A check for `normalizeStages` and the file reader: whether `word` is a verb the script `script` (as typed) declares,
 * the script found from `cwd` when it is relative. A network path, as typed or as the folder, declares nothing and is
 * never stat'ed or read. */
export const declaresIn = (cwd: string | null) => (script: string, word: string): boolean => {
  if (isNetworkPath(script) || (cwd !== null && isNetworkPath(cwd))) return false;
  const path = isAbsolute(script) ? script : cwd ? resolve(cwd, script) : null;
  return !!path && !isNetworkPath(path) && declaredVerbs(path).has(word);
};
