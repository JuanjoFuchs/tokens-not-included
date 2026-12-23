// A PATH THAT CAME FROM A LOG, LOOKED AT ONLY THROUGH HERE: a line in a session's log can name a path on a network share, and
// a share is never read. Each of these decides that before the file system is asked for the path, from its own text
// (declared.ts isNetworkPath) and from where the links on it lead, and answers as for a file that isn't there.
// tests/disk-calls.test.ts holds every other call that touches the disk or starts a program to a reviewed list, so a new one
// on a logged path is sent here.
import { closeSync, existsSync, lstatSync, openSync, readdirSync, readFileSync, readlinkSync, readSync, statSync, type Stats } from "node:fs";
import { dirname, isAbsolute, join, parse, resolve, sep } from "node:path";
import { isNetworkPath } from "./declared.js";

/** How long a folder found to lead to no share is taken as such, ms: a week of logs asks the same few folders again and
 *  again. And how many links one path may go through: past it, a loop. */
const PLAIN_MS = 60_000, MAX_LINKS = 40;
const plain = new Map<string, number>();

/** The path to open for `path`, every link and `..` on it worked out, or null when it is on a share or leads to one. ONLY WHAT
 *  THIS RETURNS IS OPENED, never the path as given: `link/../x` read as text is a file beside the link, while the system
 *  goes through the link first. Walked from the root down, one component at a time by lstat, which crosses only folders
 *  already read as plain; a link's text says where it goes (readlink), and its target is never
 *  opened to find out. A link to another folder of this machine is walked on through, so a project behind one keeps its
 *  station. A link that can't be read counts as leading to a share. */
function judged(path: string): string | null {
  if (isNetworkPath(path)) return null;
  let left = MAX_LINKS, abs = resolve(path);
  again: for (;;) {
    if (isNetworkPath(abs)) return null;
    const up = dirname(abs), known = (plain.get(up) ?? -Infinity) > Date.now() - PLAIN_MS;
    let cur = known ? up : parse(abs).root;
    const parts = abs.slice(cur.length).split(/[\\/]+/).filter(Boolean);
    for (const [i, part] of parts.entries()) {
      const at = cur.endsWith(sep) ? cur + part : cur + sep + part;
      try {
        if (lstatSync(at).isSymbolicLink()) {      // (Node reads a junction as a symbolic link)
          const to = readlinkSync(at);
          if (isNetworkPath(to) || left-- <= 0) return null;
          abs = resolve(cur, to, ...parts.slice(i + 1));
          continue again;
        }
      } catch (e) { return (e as NodeJS.ErrnoException).syscall === "readlink" ? null : abs; }   // (not there: nothing further is touched)
      cur = at;
    }
    if (plain.size > 5000) plain.clear();
    if (parts.length > 1) plain.set(up, Date.now());
    return abs;
  }
}

/** Whether it is there: a file or a folder. */
export function loggedExists(path: string): boolean {
  const at = judged(path);
  return at !== null && existsSync(at);
}

/** What it is, or null when it isn't there. */
export function loggedStat(path: string): Stats | null {
  const at = judged(path);
  if (at === null) return null;
  try { return statSync(at); } catch { return null; }
}

/** Its first `bytes`, as text, or null when it can't be read. */
export function loggedHead(path: string, bytes: number): string | null {
  const at = judged(path);
  if (at === null) return null;
  try {
    const fd = openSync(at, "r");
    try { const b = Buffer.alloc(bytes); return b.toString("utf8", 0, readSync(fd, b, 0, bytes, 0)); } finally { closeSync(fd); }
  } catch { return null; }
}

/** A path as typed, from the folder it was typed in when it is relative: null when either names a share, or there is no
 *  telling. The folder is asked before the two are joined, since a join can drop what marks a share (`//host` on Linux). */
export function loggedPath(typed: string, cwd: string | null): string | null {
  if (isNetworkPath(typed)) return null;
  if (isAbsolute(typed)) return typed;
  if (!cwd || isNetworkPath(cwd)) return null;
  const path = join(cwd, typed);
  return isNetworkPath(path) ? null : path;
}

/** Its whole text, or null when it can't be read. */
export function loggedText(path: string): string | null {
  const at = judged(path);
  if (at === null) return null;
  try { return readFileSync(at, "utf8"); } catch { return null; }
}

/** Where a path that a file names leads, from the folder `from` when it is relative, every link worked out; null when it is on a
 *  share or leads to one. Its own text is asked first, before it is joined to anything. */
export const leadsTo = (path: string, from: string): string | null => (isNetworkPath(path) ? null : judged(resolve(from, path)));

/** Whether a folder, or anything directly in it, is on a share or a link that leads to one. False for one that isn't there. */
export function linksOut(dir: string): boolean {
  const at = judged(dir);
  if (at === null) return true;
  try { return readdirSync(at, { withFileTypes: true }).some((e) => e.isSymbolicLink() && judged(join(at, e.name)) === null); } catch { return loggedExists(at); }
}

/** What a worktree's `.git` file points to, as written there: null for a repository itself, whose `.git` is a folder. */
export function gitdirLine(root: string): string | null {
  const text = isNetworkPath(root) ? null : loggedText(join(root, ".git"));
  return text === null ? null : /^gitdir:\s*(.+?)\s*$/m.exec(text)?.[1] ?? null;
}

/** The worktree's own git folder: `.git` itself, or the folder a worktree's `.git` file points to. Null when there is none,
 *  and when the worktree or that folder is on a share. */
export function gitDirOf(root: string): string | null {
  if (isNetworkPath(root)) return null;
  const dot = join(root, ".git"), st = loggedStat(dot);
  if (!st) return null;
  if (st.isDirectory()) return dot;
  const to = gitdirLine(root);
  if (!to || isNetworkPath(to)) return null;
  return judged(resolve(root, to));
}
