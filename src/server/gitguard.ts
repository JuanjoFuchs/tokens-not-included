// ASKED BEFORE EVERY GIT RUN IN A REPOSITORY A LOG NAMED (gitstate.ts, gitchart.ts): git runs only in a repository whose own
// settings are all on the list here, of the ones known to be harmless to these two reads. One that isn't on it means no git: an
// empty chart and no marks, never an error. The user's own config is theirs and is not judged.
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { isWsl } from "./declared.js";
import { gitDirOf, leadsTo, linksOut, loggedExists, loggedText } from "./logged-path.js";
import { programAt } from "./program.js";

/** The settings known to be harmless to `git log` and `git status` as they are run here, and written by git itself or by
 *  ordinary tools. A key as git prints it: its section and name in small letters, what is between them as written. */
const KNOWN = [
  /^core\.(repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks|autocrlf|eol|safecrlf|quotepath|abbrev|compression|longpaths|fscache|preloadindex|sparsecheckout|sparsecheckoutcone|whitespace|commentchar|editor)$/,
  /^core\.(fsmonitor|untrackedcache)$/,          // (each turned off by the call itself)
  /^filter\./,                                    // (turned off for status, gitstate.ts filtersOff; a log runs none)
  /^extensions\.(objectformat|worktreeconfig|relativeworktrees|preciousobjects|noop)$/,
  /^remote\..+\.(url|pushurl|fetch|push|tagopt|prune|prunetags|mirror|skipfetchall|skipdefaultupdate|gh-resolved)$/s,
  /^remote\.pushdefault$/,
  /^(branch|user|push|pull|fetch|rebase|gc|maintenance|gui|advice|color|rerere|gitflow|submodule)\./,
  // (Git LFS: only what it writes in a repository itself)
  /^lfs\.(repositoryformatversion|.+\.(access|locksverify))$/s,
  /^(init\.defaultbranch|commit\.gpgsign|tag\.gpgsign|gpg\.format|merge\.(ff|conflictstyle)|diff\.(renames|renamelimit|algorithm|colormoved|mnemonicprefix)|index\.version|feature\.manyfiles)$/,
];
/** The ones whose value is a path git may open: known only when it leads to no share. */
const PATHS = new Set(["core.excludesfile", "core.attributesfile", "core.hookspath"]);

/** EVERY GIT THE SERVER RUNS IS RUN HERE, with what must hold for each: no lock taken and nothing written, no hook, no
 *  fsmonitor, and only a folder with a `.git` of its own is a repository. Its exit code, or why it didn't end, and what it
 *  printed. */
export async function runGit(root: string, args: readonly string[], more: Record<string, string> = {}, timeout = 15_000): Promise<{ code: unknown; out: string }> {
  const git = programAt("git");
  if (git === null) return { code: "ENOENT", out: "" };
  const { execFile } = await import("node:child_process");
  const all = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", "-c", "core.hooksPath=/dev/null", "-c", "safe.bareRepository=explicit", ...args];
  // (the ceiling: git never looks for a repository above this folder)
  return new Promise((ok) => execFile(git, all, { env: { ...gitEnv(), GIT_CEILING_DIRECTORIES: dirname(root), ...more }, maxBuffer: 64 * 1024 * 1024, timeout, windowsHide: true },
    (err, out) => ok({ code: err ? err.code ?? "stopped" : 0, out })));
}

let version: string | null = null;
/** What `git --version` says, read once and kept; "" when it can't be read, and then asked again. */
export async function gitVersion(root: string): Promise<string> {
  if (version !== null) return version;
  const said = await runGit(root, ["--version"]);
  return said.code === 0 ? (version = said.out) : "";
}

/** Whether this git reads settings from GIT_CONFIG_COUNT and its keys, which came with 2.31. A version that can't be
 *  read is not known to. */
export function readsEnvSettings(said: string): boolean {
  const v = /^git version (\d+)\.(\d+)/.exec(said);
  return v !== null && (Number(v[1]) > 2 || (Number(v[1]) === 2 && Number(v[2]) >= 31));
}

/** The environment git runs in here: no GIT_* of a hook's, so it reads its own repository; and nothing is ever fetched.
 *  Both settings are given, since an older git knows only the second. */
export const gitEnv = (): NodeJS.ProcessEnv =>
  ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))), GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "none" });

const same = (a: string | null, b: string | null): boolean =>
  a !== null && b !== null && (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

/** Whether every setting of a config file is known, as `git config -z --list` prints them. */
export function allKnown(z: string, root: string, gitDir: string): boolean {
  return z.split("\0").filter(Boolean).every((entry) => {
    const cut = entry.indexOf("\n"), key = cut < 0 ? entry : entry.slice(0, cut), value = cut < 0 ? "" : entry.slice(cut + 1);
    // (a submodule's names its own folder, and only that is known)
    if (key === "core.worktree") return same(leadsTo(value, gitDir), leadsTo(root, root));
    if (PATHS.has(key)) return leadsTo(value.replace(/^:\(optional\)/, "").replace(/^~(?=[\\/])/, () => homedir()), root) !== null;
    return KNOWN.some((k) => k.test(key));
  });
}

/** Whether an object folder borrows from others only on this machine, none of which borrows in its turn. A quoted line, which
 *  git would unquote, is not known. */
function borrowsHere(objects: string): boolean {
  const lines = (loggedText(join(objects, "info", "alternates")) ?? "").split(/\r?\n/).filter((l) => l && !l.startsWith("#"));
  return lines.every((l) => {
    const to = l.startsWith('"') ? null : leadsTo(l, objects);
    return to !== null && !linksOut(to) && !linksOut(join(to, "info")) && !loggedExists(join(to, "info", "alternates"));
  });
}

/** The folder to run git in for the worktree at `root`, or null when git isn't to be run there: it is on a share or in WSL,
 *  which a run every minute would keep awake; its git folder leads to one; or a setting of its own isn't known. */
export async function gitRoot(root: string): Promise<string | null> {
  const dir = isWsl(root) ? null : gitDirOf(root);
  if (dir === null) return null;
  root = resolve(root);   // (the folder judged is the folder git is run in, a `..` after a link worked out the same way)
  if (leadsTo("commondir", dir) === null) return null;
  // (a linked worktree's folder names the one it shares with the rest, where the config, the refs and the objects are)
  const shared = loggedText(join(dir, "commondir"))?.trim(), common = shared ? leadsTo(shared, dir) : dir;
  if (common === null) return null;
  // (the git folder must be a whole one, and the worktree itself must not look like one)
  const whole = (d: string, c: string) => loggedExists(join(d, "HEAD")) && loggedExists(join(c, "objects")) && loggedExists(join(c, "refs"));
  if (!whole(dir, common) || whole(root, root) || dirname(root).includes(delimiter)) return null;
  const folders = [dir, common].flatMap((d) => [d, join(d, "info"), join(d, "objects"), join(d, "objects", "info")]);
  if ([...new Set(folders)].some(linksOut) || !borrowsHere(join(common, "objects"))) return null;
  for (const file of new Set([join(common, "config"), join(dir, "config.worktree"), join(common, "config.worktree")])) {
    if (!loggedExists(file)) continue;
    // (GIT_DIR names no repository, so this file is read and nothing around it)
    const listed = await runGit(root, ["config", "--file", file, "--no-includes", "-z", "--list"], { GIT_DIR: "/dev/null" });
    if (listed.code !== 0 || !allKnown(listed.out, root, dir)) return null;
  }
  return root;
}

/** The submodules status must leave out, from `git ls-files -s -z`: one whose folder git isn't to be run in is
 *  not looked at. One that was never fetched has none, and stays. */
export async function closedSubmodules(z: string, root: string): Promise<string[]> {
  const out: string[] = [];
  for (const path of new Set(z.split("\0").filter((l) => l.startsWith("160000 ")).map((l) => l.slice(l.indexOf("\t") + 1)))) {
    const at = join(root, path), dot = leadsTo(".git", at);
    if (dot === null || (loggedExists(dot) && (await gitRoot(at)) === null)) out.push(path);
  }
  return out;
}
