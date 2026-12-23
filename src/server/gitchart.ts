// OVERLAY 9, THE GIT CHART: THE ENGINE'S GIT FACTS (tests/gitchart.test.ts; JJ's rulings on the mock:
// "a chart ... green going above that line and red going below ... bars ... they move with time" · thinner and
// slower, 5-minute bars, 8 h across). Each repo floor's commits in the last 8 h, in 5-minute bins of lines added, lines
// removed and commits, read from `git log --numstat` off the request path; the page only draws them (src/web/gitchart.ts).
// Merge commits carry no numstat in git's log, so they count as commits with no lines, and no line is counted twice.
import { gitRoot, runGit } from "./gitguard.js";

/** The chart's span and its bars, seconds. */
export const SPAN_S = 8 * 3600, BIN_S = 300;
/** The format the log is read in: one `@@<hash>\t<unix time>` line a commit, its numstat lines under it. */
export const LOG_FORMAT = "--format=@@%H%x09%ct";

export interface Commit { hash: string; t: number; added: number; removed: number }
/** One bin: its start (epoch s), lines added, lines removed, commits. */
export type Bin = [number, number, number, number];

/** `git log --numstat` in LOG_FORMAT, as commits; a binary file's "-" counts 0, a line it can't read is passed by. */
export function parseLog(text: string): Commit[] {
  const out: Commit[] = [];
  let c: Commit | null = null;
  for (const line of text.split(/\r?\n/)) {
    const head = /^@@([0-9a-f]{7,40})\t(\d+)$/.exec(line);
    if (head) { c = { hash: head[1], t: Number(head[2]), added: 0, removed: 0 }; out.push(c); continue; }
    const n = /^(\d+|-)\t(\d+|-)\t/.exec(line);
    if (n && c) { c.added += n[1] === "-" ? 0 : Number(n[1]); c.removed += n[2] === "-" ? 0 : Number(n[2]); }
  }
  return out;
}

/** Commits in (now - SPAN_S, now], each once by its hash (one seen on several branches is one commit), into BIN_S bins
 * aligned to the epoch, oldest first; only bins with a commit. With the 8 h totals. */
export function binsOf(commits: readonly Commit[], now: number): { bins: Bin[]; commits: number; added: number; removed: number } {
  const seen = new Set<string>(), by = new Map<number, Bin>();
  let n = 0, added = 0, removed = 0;
  for (const c of commits) {
    if (seen.has(c.hash) || c.t <= now - SPAN_S || c.t > now) continue;
    seen.add(c.hash);
    const t0 = Math.floor(c.t / BIN_S) * BIN_S, b = by.get(t0) ?? [t0, 0, 0, 0];
    b[1] += c.added; b[2] += c.removed; b[3] += 1; by.set(t0, b);
    n++; added += c.added; removed += c.removed;
  }
  return { bins: [...by.values()].sort((a, b) => a[0] - b[0]), commits: n, added, removed };
}

/** The one height scale every floor shares (the mock's BIG): the most lines, added or removed, in any one bin. */
export const scaleOf = (floors: readonly { bins: readonly Bin[] }[]) => Math.max(0, ...floors.flatMap((f) => f.bins.flatMap((b) => [b[1], b[2]])));

/** A world's repo floors: its floors' keys, never a command's (`$ ...`). */
export const repoFloors = (world: { floors: readonly { key: string }[] }) => world.floors.map((f) => f.key).filter((k) => !k.startsWith("$ "));

export type GitChart = { now: number; bin_s: number; span_s: number; big: number; floors: Record<string, ReturnType<typeof binsOf>> };

/** THE CHART, ONE RULE FOR LIVE AND FOR A FIXTURE: each of `floors` with commits known, its bins and totals at `now`, and the
 *  one shared height scale. Live reads the commits from git (GitFacts); a contract fixture carries its own (contract-fixture.ts). */
export function chartOf(commits: ReadonlyMap<string, readonly Commit[]>, floors: readonly string[], now: number): GitChart {
  const out: Record<string, ReturnType<typeof binsOf>> = {};
  for (const f of floors) { const cs = commits.get(f); if (cs) out[f] = binsOf(cs, now); }
  // (`now`: the moment the bins are as of, the page's right edge: a fixture's world plays on its own clock)
  return { now, bin_s: BIN_S, span_s: SPAN_S, big: scaleOf(Object.values(out)), floors: out };
}

/** THE WORLD /world SERVES, WITH ITS GIT CHART (main.ts): each repo floor's bins and totals, from what was last read; and a
 * read due is started, never waited for. */
export function charted<W extends { floors: readonly { key: string }[] }>(world: W, facts: Pick<GitFacts, "refresh" | "floors">, now: number): W & { git: GitChart } {
  void facts.refresh(now);
  return { ...world, git: facts.floors(repoFloors(world), now) };
}

/** How often a repo's log is read again, seconds. */
export const REFRESH_S = 60;

/** A repo's log since `since` (epoch s), every branch (--all, each commit once by hash, so work shows
 * when committed), in LOG_FORMAT; run with no GIT_* of a hook's in its env, so it reads its own repo. Empty, and git never
 * run, for a repo that is on a share, leads to one, or has a setting that isn't known (gitguard.ts). No signature is
 * checked and no mailmap is read. */
export async function gitLog(root: string, since: number): Promise<string> {
  const at = await gitRoot(root);
  if (at === null) return "";
  // (0: no time limit; a big repository's first log can take long, and one is read at a time)
  const log = await runGit(at, ["-C", at, "log", "--all", "--numstat", "--no-show-signature", "--no-mailmap", LOG_FORMAT, `--since=@${Math.floor(since)}`], {}, 0);
  return log.code === 0 ? log.out : "";
}

/**
 * EACH REPO FLOOR'S COMMITS, KEPT FRESH OFF THE REQUEST PATH: `refresh` reads every known repo's log once REFRESH_S has
 * passed, one at a time, and never while a read is still going; a /world answer only reads what was last read (`floors`).
 * `roots`: each repo floor's name and a root to read it from (any of its worktrees: --all reads the shared history).
 */
export class GitFacts {
  private commits = new Map<string, Commit[]>();
  private busy = false;
  private at = -Infinity;
  /** the repos the last read read, "name root" lines: a set that has changed since is read at once */
  private read = "";
  constructor(private roots: () => Map<string, string>, private log: (root: string, since: number) => Promise<string> = gitLog) {}

  /** Reads every repo's log again if REFRESH_S has passed, or the repos known have changed since the last read
   *  (after a restart the reader learns its repos ~27 s after the first /world, and that empty read held the chart
   *  empty a minute more), and no read is going; resolves when done (or at once if not due). */
  async refresh(now: number): Promise<void> {
    const roots = this.roots(), set = [...roots].map(([name, root]) => `${name} ${root}`).sort().join("\n");
    if (this.busy || (now - this.at < REFRESH_S && set === this.read)) return;
    this.busy = true; this.at = now; this.read = set;
    try {
      for (const [name, root] of roots) this.commits.set(name, parseLog(await this.log(root, now - SPAN_S - BIN_S)));
    } finally { this.busy = false; }
  }

  /** The chart for each of `floors` (repo floors' keys) at `now`: its bins and totals, and the one shared height scale. */
  floors(floors: readonly string[], now: number): GitChart {
    return chartOf(this.commits, floors, now);
  }
}
