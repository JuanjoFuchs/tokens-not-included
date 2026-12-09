// The watch's cache (NFR2): each reader looks again only at what changed, and at everything every SWEEP_S. Profiled
// at steady state on the live logs, the stat of every log each second was 60% of the gatherer's 80% of a core.
// WAITING ON THE CACHE, NOT THE CLOCK (one of these failed in two full fast-tier runs in a row and passed alone).
// A notice can come late when the whole tier runs at once, and a setup's own writes can be reported after the first look.
// So a test waits for the cache to have the notice (`noticed`), as long as it takes, and starts only once the setup's
// notices have stopped coming. The rules for a notice that never comes (the sweep, a lost notice) use a cache that
// watches nothing, so no notice can come at all.
import { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { FsCache, RECENT_S, SWEEP_S } from "../src/server/fscache";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
mkdirSync(join(REPO, ".vitest", "tmp"), { recursive: true });
const SCRATCH = mkdtempSync(join(REPO, ".vitest", "tmp", "fscache-"));
const caches: FsCache[] = [];
afterAll(() => { for (const c of caches) c.close(); rmSync(SCRATCH, { recursive: true, force: true, maxRetries: 5 }); });
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
/** Until `cond`, polled; a minute at most (a loaded machine delivers notices late, but delivers them). */
async function until(cond: () => boolean, ms = 60_000): Promise<void> {
  for (const end = Date.now() + ms; !cond(); await sleep(20)) if (Date.now() > end) throw new Error("timed out");
}

/** A folder of three logs, idle for an hour, and a cache; `watching` false: a cache with no watch (no notice can come).
 * (its clock starts at the real time: a file's age is its real mtime against it) */
async function home(watching = true) {
  const root = mkdtempSync(join(SCRATCH, "home-")), projects = join(root, "projects"), proj = join(projects, "p");
  mkdirSync(proj, { recursive: true });
  let now = Math.floor(Date.now() / 1000);
  for (const n of ["a", "b", "c"]) { writeFileSync(join(proj, `${n}.jsonl`), "x\n"); utimesSync(join(proj, `${n}.jsonl`), now - 3600, now - 3600); }
  const cache = new FsCache(watching ? [projects] : [], () => now);
  caches.push(cache);
  // (the setup's own writes can still be reported: until 300 ms pass with no notice)
  for (let seen = -1; seen !== cache.notices; await sleep(300)) seen = cache.notices;
  cache.begin();                                             // the first look: a full one
  return { proj, projects, cache, later: (s: number) => { now += s; } };
}

describe("the watch's cache", () => {
  it("an unchanged file is not looked at again; a changed one is, once its notice comes", async () => {
    const h = await home(), b = join(h.proj, "b.jsonl");
    const first = ["a", "b", "c"].map((n) => h.cache.stat(join(h.proj, `${n}.jsonl`)));
    h.later(1);
    h.cache.begin();
    // the same stat objects: no look at the disk
    expect(["a", "b", "c"].every((n, i) => h.cache.stat(join(h.proj, `${n}.jsonl`)) === first[i])).toBe(true);
    appendFileSync(b, "more\n");
    await until(() => h.cache.noticed(b));
    h.cache.begin();
    expect(h.cache.stat(b).size).toBe(7);
    expect(h.cache.stat(join(h.proj, "a.jsonl"))).toBe(first[0]);
  }, 90_000);

  it("a file added is in its folder's list once its notice comes", async () => {
    const h = await home();
    expect(h.cache.list(h.proj).sort()).toEqual(["a.jsonl", "b.jsonl", "c.jsonl"]);
    writeFileSync(join(h.proj, "d.jsonl"), "x\n");
    await until(() => h.cache.noticed(h.proj));
    h.cache.begin();
    expect(h.cache.list(h.proj).sort()).toEqual(["a.jsonl", "b.jsonl", "c.jsonl", "d.jsonl"]);
  }, 90_000);

  it("a file renamed in a folder: the folder is listed again", async () => {
    const h = await home();
    expect(h.cache.list(h.proj).sort()).toEqual(["a.jsonl", "b.jsonl", "c.jsonl"]);
    renameSync(join(h.proj, "c.jsonl"), join(h.proj, "z.jsonl"));
    await until(() => h.cache.noticed(h.proj));
    h.cache.begin();
    expect(h.cache.list(h.proj).sort()).toEqual(["a.jsonl", "b.jsonl", "z.jsonl"]);
  }, 90_000);

  it("a change with no notice is found by the full look every SWEEP_S, and only then", async () => {
    // (no watch: as when the system drops a notice, or a write through a handle kept open, which Windows doesn't report)
    const h = await home(false), a = join(h.proj, "a.jsonl"), before = h.cache.stat(a).size;
    appendFileSync(a, "no notice of this\n");
    h.later(SWEEP_S - 1);
    h.cache.begin();
    expect(h.cache.stat(a).size).toBe(before);              // no notice, so the last look stands
    h.later(1);
    h.cache.begin();
    expect(h.cache.stat(a).size).toBeGreaterThan(before);    // the full look finds it
    h.later(1);
    h.cache.begin();
    expect(h.cache.unnoticed).toEqual([{ path: a, by: "sweep" }]);   // and, no notice by the next scan, says so
  });

  it("a log being written is looked at again at every scan though its notice never came, and said so (the AC4b card)", async () => {
    // (no watch: the system dropped the notice. On main this log waited for the sweep, up to SWEEP_S, and the gatherer's
    // reconnect case sat its 15 s with nothing on the stream)
    const h = await home(false), a = join(h.proj, "a.jsonl");
    appendFileSync(a, "the agent writes\n");               // written now: its notice came, and the cache looked
    h.cache.notice(h.projects, "change", "p/a.jsonl");
    h.later(1);
    h.cache.begin();
    const seen = h.cache.stat(a).size;
    appendFileSync(a, "and writes again, its notice dropped\n");
    h.later(1);
    h.cache.begin();
    expect(h.cache.unnoticed).toEqual([]);                   // (a notice asked for the last look)
    const now = h.cache.stat(a).size;
    expect(now).toBeGreaterThan(seen);                       // found at the next scan, not the sweep
    h.later(1);
    h.cache.begin();
    expect(h.cache.unnoticed).toEqual([{ path: a, by: "scan" }]);    // its notice never came: said, and by which look
    h.cache.stat(a);
    // a notice only late, after the look found the change, is no drop
    appendFileSync(a, "a third write, its notice late\n");
    h.later(1);
    h.cache.begin();
    expect(h.cache.stat(a).size).toBeGreaterThan(now);
    h.cache.notice(h.projects, "change", "p/a.jsonl");
    h.later(1);
    h.cache.begin();
    expect(h.cache.unnoticed).toEqual([]);
  });

  it("a log last written more than RECENT_S ago is idle again: cached until a notice or the sweep", async () => {
    const h = await home(false), a = join(h.proj, "a.jsonl"), t = Math.floor(Date.now() / 1000);
    utimesSync(a, t, t);
    h.cache.notice(h.projects, "change", "p/a.jsonl");
    h.later(1);
    h.cache.begin();
    h.cache.stat(a);
    // (a minute with no write, so a sweep on the way, which looks at everything; the scan after it is an ordinary one)
    h.later(RECENT_S);
    h.cache.begin();
    const seen = h.cache.stat(a);
    h.later(1);
    h.cache.begin();
    expect(h.cache.stat(a)).toBe(seen);                      // the same stat object: no look at the disk
  });

  it("a notice the system lost (one without a name) means a full look at the next scan, before SWEEP_S", async () => {
    const h = await home(false), a = join(h.proj, "a.jsonl"), before = h.cache.stat(a).size;
    appendFileSync(a, "and this one's notice was lost\n");
    h.later(1);
    h.cache.begin();
    expect(h.cache.stat(a).size).toBe(before);
    h.cache.notice(h.projects, "change", null);
    h.later(1);
    h.cache.begin();
    expect(h.cache.stat(a).size).toBeGreaterThan(before);
  });

  it("with no watch possible (a folder that isn't there), every look is a real one", () => {
    const missing = join(SCRATCH, "none", "projects"), cache = new FsCache([missing]);
    caches.push(cache);
    expect(cache.blind).toBe(true);
  });
});
