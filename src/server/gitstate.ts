// OVERLAY 9'S REPO STATE, BESIDE THE CHART (tests/gitstate.test.ts; JJ: "in the stations that represent files [there]
// should have somehow a way to ... understand if they are uncommitted" · "in the repo floors I'd like to understand how many
// files in total are dirty? ... How many commits are unpushed? Maybe if there are upstream commits that haven't come, if
// there are conflicts" · "Those stats should live in the git overlay"). Each worktree an agent has worked in is read with
// one `git status`, off the request path, once a minute, one at a time; /world serves the last read.
// - Local git only and read-only: `--no-optional-locks` keeps status from writing the index, so it never takes
//   index.lock while an agent commits; nothing is ever fetched, so "behind" is as of the last fetch.
// - Counts and paths only. A branch's name, its upstream's, a commit's subject are words someone typed, so the parser keeps
//   none of them; and a station is marked only if the world already draws it, so a dirty file no agent touched is a count,
//   never a name.
// - The product calls: a station is dirty if any met worktree has it dirty; ahead and behind are summed over the met
//   worktrees' branches, and a branch with no upstream adds nothing; untracked counts as dirty, apart from modified.
import { join } from "node:path";
import { closedSubmodules, gitRoot, gitVersion, readsEnvSettings, runGit } from "./gitguard.js";
import { gitDirOf, loggedExists } from "./logged-path.js";

/** One worktree's state: its changed (staged or not), untracked and conflicted paths, inside the repository; how far its
 *  branch is ahead of and behind its upstream (0 and 0 with none); a merge or rebase under way. */
export interface WorktreeState {
  modified: string[]; untracked: string[]; conflicted: string[];
  ahead: number; behind: number; upstream: boolean; op: "merge" | "rebase" | null;
}
/** A repo floor's state: its dirty files, counted over its met worktrees; its branches' commits not pushed and not pulled. */
export interface FloorState { modified: number; untracked: number; conflicts: number; ahead: number; behind: number; op: "merge" | "rebase" | null }
export type StationMark = "conflict" | "modified" | "untracked";
/** What /world sends as `git.state`: each drawn repo floor's state, and the mark of each drawn file station that has one. */
export interface RepoState { floors: Record<string, FloorState>; stations: Record<string, StationMark> }

/** How often the worktrees are read again, seconds; and the most read in one go, the most recently met first. */
export const REFRESH_S = 60, MAX_WORKTREES = 40;

/** `git status --porcelain=v2 --branch -z`, as paths and counts. Its header's branch and upstream names are never kept: only
 *  whether there is an upstream, and the two numbers of `branch.ab`. A rename's second path (its old name) is passed by. */
export function parseStatus(z: string): Omit<WorktreeState, "op"> {
  const out: Omit<WorktreeState, "op"> = { modified: [], untracked: [], conflicted: [], ahead: 0, behind: 0, upstream: false };
  const parts = z.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.startsWith("# branch.upstream ")) out.upstream = true;
    else if (p.startsWith("# branch.ab ")) {
      const m = /^# branch\.ab \+(\d+) -(\d+)$/.exec(p);
      if (m) { out.ahead = Number(m[1]); out.behind = Number(m[2]); }
    } else if (p.startsWith("1 ")) out.modified.push(p.split(" ").slice(8).join(" "));
    else if (p.startsWith("2 ")) { out.modified.push(p.split(" ").slice(9).join(" ")); i++; }
    else if (p.startsWith("u ")) out.conflicted.push(p.split(" ").slice(10).join(" "));
    else if (p.startsWith("? ")) out.untracked.push(p.slice(2));
  }
  if (!out.upstream) { out.ahead = 0; out.behind = 0; }
  return out;
}

/** A merge or a rebase under way in the worktree at `root`, from its own git folder; null for neither. */
export function opOf(root: string): "merge" | "rebase" | null {
  const dir = gitDirOf(root);
  if (!dir) return null;
  if (loggedExists(join(dir, "rebase-merge")) || loggedExists(join(dir, "rebase-apply"))) return "rebase";
  return loggedExists(join(dir, "MERGE_HEAD")) ? "merge" : null;
}

/** One worktree's state, or null when git can't read it (a removed worktree, a folder no longer a repository). Run with no
 *  GIT_* of a hook's in its env, so it reads its own repository; untracked folders are one entry each (`normal`).
 *  ON WINDOWS NEW FILES ARE NOT READ, so that no folder's link to a network share is followed. */
export async function gitStatus(root: string, platform: NodeJS.Platform = process.platform, version: (root: string) => Promise<string> = gitVersion): Promise<WorktreeState | null> {
  // (no git unless the repository's own settings are all known and nothing of it leads to a share: gitguard.ts)
  const at = await gitRoot(root);
  if (at === null) return null;
  root = at;
  // (no filter of its own config is used, `filtersOff`; and no submodule is entered, `dirty`: one moved to another commit still
  // counts, one only changed inside does not)
  const args = ["-C", root, "status", "--porcelain=v2", "--branch", "-z", `--untracked-files=${platform === "win32" ? "no" : "normal"}`, "--ignore-submodules=dirty"];
  const named = await runGit(root, ["-C", root, "config", "--show-scope", "-z", "--name-only", "--get-regexp", "^filter\\."]);
  // (1: no filter is set anywhere; any other failure leaves the filters unknown, so status is not run)
  if (named.code !== 0 && named.code !== 1) return null;
  // (a git too old to be told of the filters this way isn't asked)
  const off = filtersOff(named.out);
  if (off.GIT_CONFIG_COUNT !== "0" && !readsEnvSettings(await version(root))) return null;
  // (a submodule git isn't to be run in is left out, by its name as it stands)
  const index = await runGit(root, ["-C", root, "ls-files", "-s", "-z"]);
  if (index.code !== 0) return null;
  const closed = await closedSubmodules(index.out, root);
  const read = await runGit(root, [...args, ...(closed.length ? ["--", ".", ...closed.map((p) => `:(exclude,literal)${p}`)] : [])], off);
  return read.code !== 0 ? null : { ...parseStatus(read.out), op: opOf(root) };
}

/** THE FILTERS A REPOSITORY'S OWN CONFIG NAMES, TURNED OFF. From `git config --show-scope -z --name-only`, the environment
 *  that empties each one set in the repository or its worktree, and lifts its `required`, which would fail the read once it is empty. A filter only
 *  the user's own config sets is left on: it is a program they installed (Git LFS), and without it every file it stores in
 *  another form reads changed. Given as GIT_CONFIG_*, which takes any filter name. */
export function filtersOff(z: string): Record<string, string> {
  const parts = z.split("\0"), names = new Set<string>();
  for (let i = 0; i + 1 < parts.length; i += 2) {
    if (parts[i] === "local" || parts[i] === "worktree") names.add(parts[i + 1].slice("filter.".length, parts[i + 1].lastIndexOf(".")));
  }
  const set = [...names].flatMap((n) => [[`filter.${n}.clean`, ""], [`filter.${n}.process`, ""], [`filter.${n}.required`, "false"]]);
  return Object.fromEntries([["GIT_CONFIG_COUNT", String(set.length)], ...set.flatMap(([k, v], i) => [[`GIT_CONFIG_KEY_${i}`, k], [`GIT_CONFIG_VALUE_${i}`, v]])]);
}

const RANK: Record<StationMark, number> = { untracked: 1, modified: 2, conflict: 3 };

/** THE STATE /world SERVES: each repo floor the world draws that has a worktree read, its counts summed over them; and each
 *  file station the world draws, marked by the worst any worktree says of its path (a conflict, then a change, then
 *  untracked, a file inside an untracked folder included). Nothing else: no path the world doesn't already show. */
export function stateOf(world: { floors: readonly { key: string; stations: readonly { key: string }[] }[] }, read: ReadonlyMap<string, readonly WorktreeState[]>): RepoState {
  const out: RepoState = { floors: {}, stations: {} };
  for (const floor of world.floors) {
    const wts = read.get(floor.key);
    if (!wts || !wts.length) continue;
    const f: FloorState = { modified: 0, untracked: 0, conflicts: 0, ahead: 0, behind: 0, op: null };
    const marks = new Map<string, StationMark>(), dirs: string[] = [];
    const mark = (rel: string, m: StationMark) => { const was = marks.get(rel); if (!was || RANK[m] > RANK[was]) marks.set(rel, m); };
    for (const w of wts) {
      f.modified += w.modified.length; f.untracked += w.untracked.length; f.conflicts += w.conflicted.length;
      if (w.upstream) { f.ahead += w.ahead; f.behind += w.behind; }
      f.op ??= w.op;
      for (const r of w.untracked) if (r.endsWith("/")) dirs.push(r); else mark(r, "untracked");
      for (const r of w.modified) mark(r, "modified");
      for (const r of w.conflicted) mark(r, "conflict");
    }
    out.floors[floor.key] = f;
    const prefix = `${floor.key}|o|`;
    for (const s of floor.stations) {
      if (!s.key.startsWith(prefix)) continue;
      const rel = s.key.slice(prefix.length);
      const m = marks.get(rel) ?? (dirs.some((d) => rel.startsWith(d)) ? "untracked" : undefined);
      if (m) out.stations[s.key] = m;
    }
  }
  return out;
}

/**
 * EACH MET WORKTREE'S STATE, KEPT FRESH OFF THE REQUEST PATH: `refresh` reads them once REFRESH_S has passed, one at a time,
 * never while a read is still going, at most MAX_WORKTREES, the most recently met first (`roots`: each repo floor's
 * name and its met worktrees' roots in that order); `read` is what was last read, by floor.
 */
export class GitState {
  private last = new Map<string, WorktreeState[]>();
  private busy = false;
  private at = -Infinity;
  /** the worktrees the last read read: a set that has changed since is read at once (the reader learns its repos some
   *  seconds after the first /world, and that empty read would hold the state empty a minute more, as GitFacts found) */
  private set = "";
  constructor(private roots: () => Map<string, string[]>, private status: (root: string) => Promise<WorktreeState | null> = gitStatus) {}

  async refresh(now: number): Promise<void> {
    const roots = this.roots(), set = [...roots].flatMap(([name, rs]) => rs.map((r) => `${name} ${r}`)).sort().join("\n");
    if (this.busy || (now - this.at < REFRESH_S && set === this.set)) return;
    this.busy = true; this.at = now; this.set = set;
    try {
      const next = new Map<string, WorktreeState[]>();
      let n = 0;
      for (const [name, rs] of roots) {
        for (const root of rs) {
          if (n >= MAX_WORKTREES) break;
          n++;
          const s = await this.status(root);
          if (s) next.set(name, [...(next.get(name) ?? []), s]);
        }
      }
      this.last = next;
    } finally { this.busy = false; }
  }

  read(): ReadonlyMap<string, readonly WorktreeState[]> {
    return this.last;
  }
}
