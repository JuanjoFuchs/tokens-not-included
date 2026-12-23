// The git overlay's repo state (src/server/gitstate.ts): each met worktree's `git status`, folded into a floor's counts and
// the marks on stations the world already draws. Counts and paths only: a branch's name, its upstream's, never leave.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GitState, gitStatus, opOf, parseStatus, stateOf, type WorktreeState } from "../src/server/gitstate";
import { Reader } from "../src/server/reader";

const NUL = "\0";
const z = (...entries: string[]) => entries.join(NUL) + NUL;
const ord = (xy: string, path: string) => `1 ${xy} N... 100644 100644 100644 aaaa bbbb ${path}`;

describe("one worktree's status, as git prints it with --porcelain=v2 --branch -z", () => {
  it("modified, staged, untracked, conflicted and renamed paths; ahead and behind its upstream", () => {
    const s = parseStatus(z(
      "# branch.oid 1234", "# branch.head zebra-typed-branch", "# branch.upstream origin/zebra-typed-branch", "# branch.ab +3 -2",
      ord(".M", "src/a.ts"), ord("M.", "src/b b.ts"), ord("A.", "new.ts"),
      "2 R. N... 100644 100644 100644 aaaa bbbb R100 src/renamed.ts", "src/old.ts",
      "u UU N... 100644 100644 100644 100644 aaaa bbbb cccc src/both.ts",
      "? notes/scratch.md", "? build/"));
    expect(s.modified).toEqual(["src/a.ts", "src/b b.ts", "new.ts", "src/renamed.ts"]);
    expect(s.conflicted).toEqual(["src/both.ts"]);
    expect(s.untracked).toEqual(["notes/scratch.md", "build/"]);
    expect(s).toMatchObject({ ahead: 3, behind: 2, upstream: true });
  });

  it("a rename's old name is passed by, even one that reads like an entry of its own", () => {
    const s = parseStatus(z("2 R. N... 100644 100644 100644 aaaa bbbb R100 notes/new.md", "? zebra old.md", ord(".M", "a.ts")));
    expect(s.modified).toEqual(["notes/new.md", "a.ts"]);
    expect(s.untracked).toEqual([]);
  });

  it("a branch with no upstream adds nothing ahead or behind, and a detached head is no branch at all", () => {
    expect(parseStatus(z("# branch.oid 1234", "# branch.head zebra-local-only", ord(".M", "a.ts")))).toMatchObject({ ahead: 0, behind: 0, upstream: false });
    expect(parseStatus(z("# branch.oid 1234", "# branch.head (detached)"))).toMatchObject({ ahead: 0, behind: 0, upstream: false });
  });

  it("never keeps a branch's name, its upstream's, or anything but paths and counts", () => {
    const s = parseStatus(z("# branch.oid 1234", "# branch.head zebra-typed-branch", "# branch.upstream origin/zebra-typed-up", "# branch.ab +1 -0", ord(".M", "a.ts")));
    expect(JSON.stringify(s)).not.toMatch(/zebra|origin|1234/);
  });
});

const wt = (over: Partial<WorktreeState> = {}): WorktreeState => ({ modified: [], untracked: [], conflicted: [], ahead: 0, behind: 0, upstream: false, op: null, ...over });
const world = (floors: Record<string, string[]>) => ({ floors: Object.entries(floors).map(([key, rels]) => ({ key, stations: rels.map((r) => ({ key: `${key}|o|${r}` })) })) });

describe("a floor's state and its stations' marks, from every met worktree of it", () => {
  it("a station is marked only if the world draws it: a dirty file no agent touched is a count, never a name", () => {
    const s = stateOf(world({ tni: ["src/a.ts"] }), new Map([["tni", [wt({ modified: ["src/a.ts", "zebra-untouched.ts"], untracked: ["zebra-new.md"] })]]]));
    expect(s.stations).toEqual({ "tni|o|src/a.ts": "modified" });
    expect(s.floors.tni).toMatchObject({ modified: 2, untracked: 1 });
    expect(JSON.stringify(s)).not.toMatch(/zebra/);
  });

  it("a station is dirty if any worktree has it dirty; a conflict beats a change, a change beats untracked", () => {
    const s = stateOf(world({ tni: ["a.ts", "b.ts", "c.ts"] }), new Map([["tni", [
      wt({ modified: ["a.ts"], untracked: ["c.ts"] }), wt(), wt({ conflicted: ["a.ts"], modified: ["b.ts"] })]]]));
    expect(s.stations).toEqual({ "tni|o|a.ts": "conflict", "tni|o|b.ts": "modified", "tni|o|c.ts": "untracked" });
    expect(s.floors.tni).toMatchObject({ modified: 2, untracked: 1, conflicts: 1 });
  });

  it("a file inside an untracked folder is untracked", () => {
    const s = stateOf(world({ tni: ["build/out.js", "buildx.js"] }), new Map([["tni", [wt({ untracked: ["build/"] })]]]));
    expect(s.stations).toEqual({ "tni|o|build/out.js": "untracked" });
  });

  it("ahead and behind are summed over the met worktrees' branches, and one with no upstream adds nothing", () => {
    const s = stateOf(world({ tni: [] }), new Map([["tni", [
      wt({ upstream: true, ahead: 2, behind: 1 }), wt({ upstream: true, ahead: 1 }), wt({ upstream: false, ahead: 9, behind: 9 })]]]));
    expect(s.floors.tni).toMatchObject({ ahead: 3, behind: 1 });
  });

  it("a merge or a rebase under way in any worktree is the floor's", () => {
    const s = stateOf(world({ tni: [] }), new Map([["tni", [wt(), wt({ op: "rebase" })]]]));
    expect(s.floors.tni.op).toBe("rebase");
  });

  it("a floor the world doesn't draw has no state; a drawn floor with nothing read has none either", () => {
    const s = stateOf(world({ tni: [] }), new Map([["other", [wt({ modified: ["a.ts"] })]]]));
    expect(s.floors).toEqual({});
  });
});

describe("reading the worktrees: once a minute, one at a time, the most recently met first, at most MAX_WORKTREES", () => {
  it("reads each met worktree once, never two at once, and not again within the minute", async () => {
    let running = 0, most = 0;
    const read: string[] = [];
    const st = new GitState(() => new Map([["tni", ["E:/trees/a", "E:/trees/b"]], ["cb", ["D:/work"]]]), async (root) => {
      running++; most = Math.max(most, running); read.push(root);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return wt({ modified: [root] });
    });
    await st.refresh(1000);
    await st.refresh(1030);
    expect(read).toEqual(["E:/trees/a", "E:/trees/b", "D:/work"]);
    expect(most).toBe(1);
    expect(st.read().get("tni")).toHaveLength(2);
    await st.refresh(1061);
    expect(read).toHaveLength(6);
  });

  it("a worktree met since the last read is read at once, not a minute on", async () => {
    const met = new Map([["tni", ["E:/trees/a"]]]), read: string[] = [];
    const st = new GitState(() => met, async (root) => { read.push(root); return wt(); });
    await st.refresh(1000);
    await st.refresh(1010);
    met.set("tni", ["E:/trees/b", "E:/trees/a"]);
    await st.refresh(1020);
    expect(read).toEqual(["E:/trees/a", "E:/trees/b", "E:/trees/a"]);
  });

  it("a read still going past the minute is never joined by a second", async () => {
    let release: () => void = () => {};
    const read: string[] = [];
    const st = new GitState(() => new Map([["tni", ["E:/trees/slow"]]]), async (root) => {
      read.push(root);
      await new Promise<void>((r) => { release = r; });
      return wt();
    });
    const first = st.refresh(1000);
    await st.refresh(1100);
    expect(read).toEqual(["E:/trees/slow"]);
    release(); await first;
  });

  it("reads at most MAX_WORKTREES, the most recently met first", async () => {
    const roots = Array.from({ length: 50 }, (_, i) => `E:/trees/${i}`), read: string[] = [];
    const st = new GitState(() => new Map([["tni", roots]]), async (root) => { read.push(root); return wt(); });
    await st.refresh(1000);
    expect(read).toEqual(roots.slice(0, 40));
  });

  it("a worktree whose status can't be read is left out, never counted clean", async () => {
    const st = new GitState(() => new Map([["tni", ["E:/trees/gone", "E:/trees/ok"]]]), async (root) => (root.endsWith("gone") ? null : wt({ modified: ["a.ts"] })));
    await st.refresh(1000);
    expect(st.read().get("tni")).toEqual([wt({ modified: ["a.ts"] })]);
  });
});

describe("local git only, read-only", () => {
  it("status runs without optional locks, so it never writes the index while an agent commits; nothing is fetched or pushed", () => {
    const source = (f: string) => readFileSync(join(__dirname, "..", "src", "server", f), "utf8"), src = source("gitstate.ts");
    expect(src).toMatch(/const args = \["-C", root, "status", "--porcelain=v2", "--branch", "-z", .*"--ignore-submodules=dirty"\];/);
    // (every git is started in one place, which adds what must hold for each: gitguard.ts runGit)
    expect(source("gitguard.ts")).toMatch(/const all = \["--no-optional-locks", "-c", "core\.fsmonitor=false", "-c", "core\.untrackedCache=false", "-c", "core\.hooksPath=\/dev\/null", "-c", "safe\.bareRepository=explicit", \.\.\.args\];/);
    for (const f of ["gitstate.ts", "gitchart.ts"]) expect(source(f)).not.toMatch(/child_process/);
    expect(src).not.toMatch(/"(fetch|pull|push|remote)"/);
  });
});

describe("the worktrees met, as the reader keeps them", () => {
  it("every worktree root of a repository under its one floor, the most recently met first, and the floors in that order", () => {
    const root = mkdtempSync(join(tmpdir(), "tni-met-")), shop = join(root, "shop"), wt1 = join(root, "wt", "shop-a"), notes = join(root, "notes");
    for (const d of [join(shop, ".git", "worktrees", "shop-a"), wt1, join(notes, ".git")]) mkdirSync(d, { recursive: true });
    writeFileSync(join(wt1, ".git"), `gitdir: ${join(shop, ".git", "worktrees", "shop-a")}\n`);
    try {
      const r = new Reader([root], async () => ({}));
      r.placeOf(join(shop, "a.ts")); r.placeOf(join(notes, "n.md")); r.placeOf(join(wt1, "b.ts"));
      expect([...r.metRoots()]).toEqual([["shop", [wt1, shop]], ["notes", [notes]]]);
      r.placeOf(join(notes, "m.md"));
      expect([...r.metRoots()].map(([k]) => k)).toEqual(["notes", "shop"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("against a real repository", () => {
  // (with no GIT_* of a hook's in its env, so it is this repository git reads, as gitStatus itself does)
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
  function repo(): { dir: string; git: (...a: string[]) => void } {
    const dir = mkdtempSync(join(tmpdir(), "tni-gitstate-"));
    const git = (...a: string[]) => { execFileSync("git", ["-C", dir, ...a], { env: clean, stdio: "pipe" }); };
    git("init", "-q", "-b", "zebra-typed-branch");
    git("config", "user.email", "t@example.com"); git("config", "user.name", "t");
    writeFileSync(join(dir, "a.txt"), "1\n"); git("add", "a.txt"); git("commit", "-qm", "one");
    return { dir, git };
  }

  it("git's own status gives paths and counts and no branch name", async () => {
    const { dir } = repo();
    try {
      writeFileSync(join(dir, "a.txt"), "2\n"); writeFileSync(join(dir, "new.txt"), "n\n");
      // (the system is named, so both rules are held on every one: on Windows new files are not read)
      for (const [system, untracked] of [["linux", ["new.txt"]], ["win32", []]] as const) {
        const s = await gitStatus(dir, system);
        expect(s, system).toMatchObject({ modified: ["a.txt"], untracked, conflicted: [], upstream: false, op: null });
        expect(JSON.stringify(s)).not.toMatch(/zebra/);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a submodule moved to another commit is a change, and one only changed inside is not", async () => {
    const { dir, git } = repo(), sub = repo(), lib = join(dir, "lib");
    try {
      git("-c", "protocol.file.allow=always", "submodule", "--quiet", "add", sub.dir, "lib"); git("commit", "-qm", "lib");
      writeFileSync(join(lib, "a.txt"), "2\n");
      expect(await gitStatus(dir)).toMatchObject({ modified: [], untracked: [] });
      git("-C", lib, "-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-qam", "two");
      expect(await gitStatus(dir)).toMatchObject({ modified: ["lib"] });
    } finally {
      rmSync(dir, { recursive: true, force: true }); rmSync(sub.dir, { recursive: true, force: true });
    }
  });

  it("a filter section with no name, or an empty one, is no reason to lose the read", async () => {
    const { dir, git } = repo();
    try {
      git("config", "filter.clean", "cat"); git("config", "filter..clean", "cat");
      writeFileSync(join(dir, "a.txt"), "2\n");
      expect(await gitStatus(dir)).toMatchObject({ modified: ["a.txt"] });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // (Git LFS is one: with it off, every file of a fresh clone would read changed, since what is stored is not what is on disk)
  it("a filter the user's own config installs still runs, so a file it stores in another form is not taken for changed", async () => {
    const { dir, git } = repo(), home = mkdtempSync(join(tmpdir(), "tni-githome-")), was = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
    try {
      writeFileSync(join(home, ".gitconfig"), "[filter \"zebra\"]\n\tclean = sed s/^long/ptr/\n\tsmudge = sed s/^ptr/long/\n\trequired = true\n");
      process.env.HOME = home; process.env.USERPROFILE = home; delete process.env.XDG_CONFIG_HOME;
      const own = { ...clean, HOME: home, USERPROFILE: home }; delete (own as Record<string, string | undefined>).XDG_CONFIG_HOME;
      writeFileSync(join(dir, ".gitattributes"), "big.bin filter=zebra\n"); writeFileSync(join(dir, "big.bin"), "long 1\n");
      execFileSync("git", ["-C", dir, "add", "-A"], { env: own, stdio: "pipe" }); git("commit", "-qm", "big");
      expect(execFileSync("git", ["-C", dir, "cat-file", "-p", "HEAD:big.bin"], { env: own, encoding: "utf8" })).toBe("ptr 1\n");
      utimesSync(join(dir, "big.bin"), 1_000_000_000, 1_000_000_000);   // (touched, its text the same: git has to compare it)
      expect(await gitStatus(dir)).toMatchObject({ modified: [], untracked: [] });
    } finally {
      for (const [k, v] of Object.entries(was)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
      rmSync(home, { recursive: true, force: true }); rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a merge or a rebase under way is read from the worktree's own git folder, a worktree's too", () => {
    const { dir, git } = repo();
    const other = mkdtempSync(join(tmpdir(), "tni-gitwt-"));
    try {
      expect(opOf(dir)).toBeNull();
      writeFileSync(join(dir, ".git", "MERGE_HEAD"), "0000\n");
      expect(opOf(dir)).toBe("merge");
      rmSync(join(dir, ".git", "MERGE_HEAD"));
      mkdirSync(join(dir, ".git", "rebase-merge"));
      expect(opOf(dir)).toBe("rebase");
      rmSync(join(dir, ".git", "rebase-merge"), { recursive: true });
      rmSync(other, { recursive: true, force: true });
      git("worktree", "add", "-q", "-b", "zebra-wt", other);
      const wtDir = join(dir, ".git", "worktrees", other.split(/[\\/]/).pop()!);
      expect(opOf(other)).toBeNull();
      writeFileSync(join(wtDir, "MERGE_HEAD"), "0000\n");
      expect(opOf(other)).toBe("merge");
      expect(opOf(dir)).toBeNull();
    } finally {
      rmSync(other, { recursive: true, force: true });
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
