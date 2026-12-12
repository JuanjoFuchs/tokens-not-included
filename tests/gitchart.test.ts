// OVERLAY 9'S GIT FACTS (src/server/gitchart.ts): git's numstat log read into commits, each commit once by its hash, in
// 5-minute bins over the last 8 h, with the totals a floor's hover shows and the one height scale every floor shares.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { BIN_S, binsOf, charted, GitFacts, gitLog, parseLog, REFRESH_S, scaleOf, SPAN_S } from "../src/server/gitchart";
import { Reader } from "../src/server/reader";

const NOW = 1584774000;   // (a multiple of 300)
const LOG = [
  `@@aaaaaaa1\t${NOW - 100}`, "", "10\t2\tsrc/a.ts", "-\t-\tweb/art/x.webp", "3\t0\tREADME.md",
  `@@bbbbbbb2\t${NOW - 200}`, "", "1\t1\tsrc/b.ts",
  `@@ccccccc3\t${NOW - 400}`,                                  // (a merge: no numstat)
  `@@ddddddd4\t${NOW - SPAN_S - 1}`, "", "99\t99\told.ts",     // (past the 8 h)
  "a line git never writes",
].join("\r\n");

describe("the git chart's facts", () => {
  it("reads each commit's time and its lines; a binary file and a merge add no lines", () => {
    expect(parseLog(LOG)).toEqual([
      { hash: "aaaaaaa1", t: NOW - 100, added: 13, removed: 2 },
      { hash: "bbbbbbb2", t: NOW - 200, added: 1, removed: 1 },
      { hash: "ccccccc3", t: NOW - 400, added: 0, removed: 0 },
      { hash: "ddddddd4", t: NOW - SPAN_S - 1, added: 99, removed: 99 },
    ]);
  });

  it("bins the last 8 h in 5 minutes, each commit once though two branches show it, with the totals", () => {
    const cs = parseLog(LOG);
    const f = binsOf([...cs, cs[0]], NOW);
    expect(f.bins).toEqual([[NOW - 2 * BIN_S, 0, 0, 1], [NOW - BIN_S, 14, 3, 2]]);
    expect([f.commits, f.added, f.removed]).toEqual([3, 14, 3]);
    // (150 s earlier: the newest commit not made yet, and the oldest, 8 h and 1 s before NOW, still inside)
    const oldest = Math.floor((NOW - SPAN_S - 1) / BIN_S) * BIN_S;
    expect(binsOf(cs, NOW - 150).bins).toEqual([[oldest, 99, 99, 1], [NOW - 2 * BIN_S, 0, 0, 1], [NOW - BIN_S, 1, 1, 1]]);
  });

  it("reads each repo's log off the request path: once a minute, one read at a time, a floor only what was last read", async () => {
    const reads: [string, number][] = [];
    let release: () => void = () => {};
    const log = (root: string, since: number) => { reads.push([root, since]); return new Promise<string>((ok) => { release = () => ok(LOG); }); };
    const g = new GitFacts(() => new Map([["shop", "D:/w/shop"]]), log);
    const first = g.refresh(NOW);
    void g.refresh(NOW + 1);                                  // (a read is going: no second)
    expect(g.floors(["shop"], NOW).floors).toEqual({});        // (nothing read yet: no chart, never a wait)
    release(); await first;
    expect(reads).toEqual([["D:/w/shop", NOW - SPAN_S - BIN_S]]);
    expect(g.floors(["shop", "$ git"], NOW)).toMatchObject({ now: NOW, bin_s: BIN_S, span_s: SPAN_S, big: 14, floors: { shop: { commits: 3, added: 14, removed: 3 } } });
    await g.refresh(NOW + 30);                                // (not a minute yet)
    expect(reads).toHaveLength(1);
    const again = g.refresh(NOW + REFRESH_S); release(); await again;
    expect(reads).toHaveLength(2);
  });

  // A REPO THE READER LEARNS OF IS READ AT ONCE (live after a restart: git empty a minute
  // and more, though both repo floors had commits). TNI's first /world came before its reader's first look knew any repo
  // (since listen-first, that look runs after the bind, 27 s here), and that empty read still started the minute's wait
  it("reads again at once when the set of repos changed since its last read, not a minute later", async () => {
    const reads: string[] = [];
    let roots = new Map<string, string>();
    const g = new GitFacts(() => roots, async (root) => { reads.push(root); return LOG; });
    await g.refresh(NOW);                                     // (no repo known yet: nothing read)
    expect(reads).toEqual([]);
    roots = new Map([["shop", "D:/w/shop"]]);
    await g.refresh(NOW + 5);                                 // (a repo has come: read now)
    expect(reads).toEqual(["D:/w/shop"]);
    expect(g.floors(["shop"], NOW + 5).floors.shop?.commits).toBe(3);
    await g.refresh(NOW + 10);                                // (the same repos, under a minute: no read)
    expect(reads).toHaveLength(1);
    roots = new Map([["shop", "D:/w/shop"], ["mill", "D:/w/mill"]]);
    await g.refresh(NOW + 12);                                // (another repo: read again)
    expect(reads).toEqual(["D:/w/shop", "D:/w/shop", "D:/w/mill"]);
  });

  it("/world carries each repo floor's chart, never a command floor's, and starts a read due without waiting for it", () => {
    let asked = 0;
    const facts = { refresh: async () => { asked++; }, floors: (fs: readonly string[]) => ({ now: NOW, bin_s: BIN_S, span_s: SPAN_S, big: 0, floors: Object.fromEntries(fs.map((f) => [f, { bins: [], commits: 0, added: 0, removed: 0 }])) }) };
    const w = charted({ t: 1, floors: [{ key: "shop" }, { key: "$ git" }, { key: "$ commands" }] }, facts, NOW);
    expect(Object.keys(w.git.floors)).toEqual(["shop"]);
    expect([asked, w.t]).toEqual([1, 1]);
  });

  it("the reader names each repo it has met with a root to read it from; a worktree is its repo's", () => {
    const base = mkdtempSync(join(tmpdir(), "tni-roots-")), shop = join(base, "shop"), wt = join(base, "shop-wt");
    mkdirSync(join(shop, ".git", "worktrees", "w1"), { recursive: true }); mkdirSync(wt);
    writeFileSync(join(wt, ".git"), `gitdir: ${join(shop, ".git", "worktrees", "w1")}\n`);
    writeFileSync(join(shop, "a.ts"), ""); writeFileSync(join(wt, "b.ts"), "");
    const r = new Reader();
    expect(r.repoRoots().size).toBe(0);
    r.placeOf(join(wt, "b.ts")); r.placeOf(join(shop, "a.ts"));
    expect([...r.repoRoots().keys()]).toEqual(["shop"]);
  });

  it("main.ts serves /world with the chart and reads by the reader's roots", () => {
    const src = readFileSync(join(__dirname, "..", "src", "server", "main.ts"), "utf8");
    expect(src).toMatch(/const gitFacts = new GitFacts\(\(\) => reader\.repoRoots\(\)\);/);
    // (as of the world's own moment, so two clients asking at once get one world: AC7)
    expect(src).toMatch(/\.\.\.ran\(charted\(heated\(powered\(world, spend, world\.t, .*?\), spend, world\.t\), gitFacts, world\.t\), callRuns, world\.t\)/);
  });

  // ("--all ... so work shows when committed": a worktree's branch counts before it merges)
  it("reads a real repo's every branch, a side branch's commit included, whatever a hook's GIT_* says", async () => {
    const repo = mkdtempSync(join(tmpdir(), "tni-gitlog-"));
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))), GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
    const git = (...a: string[]) => { const r = spawnSync("git", ["-C", repo, ...a], { encoding: "utf8", env }); expect(r.status, r.stderr).toBe(0); };
    git("init", "-q", "-b", "main");
    writeFileSync(join(repo, "a.ts"), "1\n2\n"); git("add", "a.ts"); git("commit", "-q", "-m", "on main");
    git("checkout", "-q", "-b", "side");
    writeFileSync(join(repo, "b.ts"), "1\n2\n3\n"); git("add", "b.ts"); git("commit", "-q", "-m", "on side");
    git("checkout", "-q", "main");
    // (a decoy index, as a commit hook would set: the read must not follow it)
    const was = process.env.GIT_INDEX_FILE;
    process.env.GIT_INDEX_FILE = join(repo, "decoy.index");
    try {
      const cs = parseLog(await gitLog(repo, Date.now() / 1000 - 3600));
      expect(cs.map((c) => c.added).sort()).toEqual([2, 3]);
    } finally { if (was === undefined) delete process.env.GIT_INDEX_FILE; else process.env.GIT_INDEX_FILE = was; }
  });

  it("one height scale for every floor: the most lines in any bin, added or removed", () => {
    expect(scaleOf([{ bins: [[0, 5, 9, 1]] }, { bins: [[300, 12, 1, 2]] }])).toBe(12);
    expect(scaleOf([])).toBe(0);
  });
});
