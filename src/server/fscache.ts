// LOOK AGAIN ONLY AT WHAT CHANGED (NFR2): looking at every log of the last week once a second, and listing every project
// folder, would be most of the gatherer's work. A recursive
// watch on each `projects` folder says which files and folders changed; only those are looked at again, and a full look
// every SWEEP_S is the backstop for a notice the system dropped. A log that grows is reported (Claude Code opens, appends
// and closes). A write through a handle kept open is not reported on
// Windows; the sweep finds it, within SWEEP_S.
// A LOG BEING WRITTEN IS LOOKED AT AGAIN EVERY SCAN, NOTICE OR NOT (the AC4b card: the gatherer's reconnect case
// sat 15 s with nothing on the stream under a commit hook's load, then passed alone). A notice the system drops or delivers
// late left a live log unread until the next sweep, up to SWEEP_S, against AC5's 2 s. So a file the cache last saw written
// within RECENT_S is stat'ed at every scan: the handful being written now, a few stats a second, while the idle week stays
// cached. What such a look finds changed, with no notice for it by the next scan, is counted (`unnoticed`), so a dropped
// notice shows in the gatherer's log.
import { readdirSync, statSync, watch, type FSWatcher, type Stats } from "node:fs";
import { dirname, join } from "node:path";

export const SWEEP_S = 30;
/** A file last seen written this recently (s) is looked at again at every scan, whether or not a notice came. */
export const RECENT_S = 60;
/** A change found with no notice for it: by which look, the next scan's of a recent file or the sweep's. */
export interface Unnoticed { path: string; by: "scan" | "sweep" }

export class FsCache {
  private stats = new Map<string, Stats>();
  private lists = new Map<string, string[]>();
  private dirty = new Set<string>();
  // BLIND BY ROOT, NOT FOR THE WHOLE CACHE: a Codex home that can't be watched would make every scan look at every
  // log. Only a root whose watch couldn't be set, or failed, goes without notices: its files are looked at
  // again when recent or on the sweep (the rule for any file whose notice never comes), and its folders are listed at every
  // scan, so a new log there is seen within a scan. The watched roots keep looking only at what changed.
  private roots: string[];
  private blindRoots = new Set<string>();
  /** Every root's watch failed (or couldn't be set): every look is a real one, as before. */
  get blind(): boolean { return this.roots.length > 0 && this.blindRoots.size === this.roots.length; }
  /** The roots no watch covers. */
  get unwatched(): string[] { return [...this.blindRoots]; }
  private sweptAt = -Infinity;
  private sweeping = true;
  private lost = false;

  /** `roots`: the folders to watch, recursively (each config folder's `projects`). */
  constructor(roots: string[], private clock: () => number = () => Date.now() / 1000) {
    this.roots = roots;
    for (const root of roots) this.watchRoot(root);
  }

  // ...AND TRIED AGAIN AT EACH SWEEP (a share that comes back, or a Codex home made later, can be watched again): `begin`
  // asks each unwatched root for a watch once a sweep, and one that takes leaves the unwatched set, its notices counted from then.
  // (one watcher a root at most: one that fails is closed and let go, so a root that is watched, fails and is watched again
  // at every sweep holds one watcher, never one more a cycle)
  private byRoot = new Map<string, FSWatcher>();
  /** How many watchers the cache holds open: one per watched root. */
  get watching(): number { return this.byRoot.size; }
  /** Watches `root`, recursively; true if the watch was set. A failed one, now or later, makes the root unwatched. */
  private watchRoot(root: string): boolean {
    this.byRoot.get(root)?.close();
    this.byRoot.delete(root);
    try {
      const w = watch(root, { recursive: true }, (ev, name) => this.notice(root, ev, name));
      w.on("error", () => {
        this.blindRoots.add(root);
        w.close();
        if (this.byRoot.get(root) === w) this.byRoot.delete(root);
      });
      this.byRoot.set(root, w);
      this.blindRoots.delete(root);
      return true;
    } catch {
      this.blindRoots.add(root);
      return false;
    }
  }

  /** Whether `path` is under a root no watch covers. */
  private underBlind(path: string): boolean {
    if (!this.blindRoots.size) return false;
    const p = path.toLowerCase().replace(/\//g, "\\");
    for (const r of this.blindRoots) {
      const root = r.toLowerCase().replace(/\//g, "\\").replace(/\\$/, "");
      if (p === root || p.startsWith(root + "\\")) return true;
    }
    return false;
  }

  /** A notice from the system, as the watch gives it (and the tests, a nameless one, which the system can't be made to send). */
  notice(root: string, ev: string, name: string | Buffer | null): void {
    this.notices++;
    // a notice without a name: the system lost track (its buffer overflowed, as a start's burst of reading can make it):
    // look at everything at the next scan, and go on watching
    if (!name) { this.lost = true; return; }
    const path = join(root, name.toString());
    this.dirty.add(path);
    if (ev === "rename") this.dirty.add(dirname(path));      // a file added or gone: its folder's list changed
  }
  /** Notices so far; and whether one has come for `path` since it was last looked at (what the tests wait on). */
  notices = 0;
  noticed(path: string): boolean { return this.dirty.has(path); }

  /** Files a look no notice asked for (a recent file's, or a sweep's) found changed, whose notice still hadn't come by the
   * next scan: the notices the system dropped, as of the last `begin`. (A notice only late, after the look, isn't one.) */
  unnoticed: Unnoticed[] = [];
  private pending = new Map<string, Unnoticed["by"]>();
  private now = 0;
  /** The last sweep's stats, to tell what it found changed. */
  private before = new Map<string, Stats>();

  /** At the start of each scan: is this one a full look (the first, a sweep every SWEEP_S, or blind)? */
  begin(): void {
    const now = this.now = this.clock();
    this.unnoticed = [...this.pending].filter(([p]) => !this.dirty.has(p)).map(([path, by]) => ({ path, by }));
    this.pending.clear();
    this.sweeping = this.blind || this.lost || now - this.sweptAt >= SWEEP_S;
    if (this.sweeping) {
      const first = this.sweptAt === -Infinity;
      // (each unwatched root asked again for a watch, once a sweep; this sweep still looks at it the old way)
      if (!first) for (const root of [...this.blindRoots]) this.watchRoot(root);
      this.sweptAt = now; this.lost = false;
      this.before = first ? new Map() : new Map([...this.stats].filter(([p]) => !this.dirty.has(p)));
      this.stats.clear(); this.lists.clear(); this.dirty.clear();
    } else this.before = new Map();
  }

  /** A file's stat: looked at again if a notice came, on a sweep, or if it was written within RECENT_S; else the last one.
   * Throws as statSync does. */
  stat(path: string): Stats {
    const known = this.stats.get(path), noticed = this.dirty.has(path);
    const recent = known !== undefined && this.now - known.mtimeMs / 1000 < RECENT_S;
    if (known && !this.sweeping && !noticed && !recent) return known;
    this.dirty.delete(path);
    try {
      const s = statSync(path);
      this.stats.set(path, s);
      const last = noticed ? undefined : known ?? this.before.get(path);
      if (last && (last.size !== s.size || last.mtimeMs !== s.mtimeMs)) this.pending.set(path, this.sweeping ? "sweep" : "scan");
      return s;
    } catch (e) { this.stats.delete(path); throw e; }
  }

  /** A folder's names: listed again if anything in it changed since, on a sweep, or at every scan under a root no watch
   * covers. Throws as readdirSync does. */
  list(dir: string): string[] {
    const known = this.lists.get(dir);
    if (known && !this.sweeping && !this.dirty.has(dir) && !this.underBlind(dir)) return known;
    this.dirty.delete(dir);
    try {
      const names = readdirSync(dir);
      this.lists.set(dir, names);
      return names;
    } catch (e) { this.lists.delete(dir); throw e; }
  }

  close(): void { for (const w of this.byRoot.values()) w.close(); this.byRoot.clear(); }
}
