// GIT RUNS ONLY IN A REPOSITORY WHOSE SETTINGS ARE KNOWN, AND NOWHERE ONE LEADS TO A SHARE (src/server/gitguard.ts).
// Judged by what git is asked to do, never by the network: each program started is noted, and only the reading of a config
// file, which follows nothing, may be. A repository of each ordinary kind is still read, so a guard that refused all fails.
import { describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => { process.env.GIT_CONFIG_GLOBAL = "/dev/null"; return { run: [] as { args: string[]; env: Record<string, string> }[] }; });
vi.mock("node:child_process", async (orig) => {
  const cp = await orig<typeof import("node:child_process")>();
  return { ...cp, execFile: (file: string, args: string[], opts: any, done: unknown) => { calls.run.push({ args, env: opts.env }); return (cp.execFile as any)(file, args, opts, done); } };
});
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";
import { gitLog } from "../src/server/gitchart";
import { readsEnvSettings } from "../src/server/gitguard";
import { gitStatus } from "../src/server/gitstate";

// (any time long past, never 0: git reads `--since=@` and fewer than nine digits as now, and lists only a commit of this second)
const LONG_AGO = 1_000_000_000;
const dir = mkdtempSync(join(tmpdir(), "tni-gitguard-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_") || k === "GIT_CONFIG_GLOBAL")) as NodeJS.ProcessEnv;
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...a], { cwd, env: ENV, encoding: "utf8" }).trim();
/** A repository of one commit, with one file changed since. */
function repo(): string {
  const root = mkdtempSync(join(dir, "r-"));
  git(root, "init", "-q", "-b", "main");
  writeFileSync(join(root, "a.ts"), "1\n");
  git(root, "add", "-A"); git(root, "commit", "-q", "-m", "one");
  writeFileSync(join(root, "a.ts"), "2\n");
  return root;
}
/** What the two reads give, and every git started for them but a config file's own reading. */
async function read(root: string, platform?: NodeJS.Platform) {
  calls.run.length = 0;
  const state = await gitStatus(root, platform), log = await gitLog(root, LONG_AGO);
  return { state, log, ran: calls.run.map((r) => r.args).filter((a) => !a.includes("--file")) };
}
const REFUSED = { state: null, log: "", ran: [] };
const set = (root: string, text: string, file = "config") => appendFileSync(join(root, ".git", file), text);
const SHARE = "//host/share";

describe("a repository whose own config leads to a share, or isn't known", () => {
  it.each([["include", `[include]\n\tpath = ${SHARE}/c\n`], ["include, of a file beside it, which could name another", "[include]\n\tpath = more\n"],
    ["includeIf", `[includeIf "gitdir:/x=y/"]\n\tpath = ${SHARE}/c\n`], ["core.worktree", `[core]\n\tworktree = ${SHARE}/w\n`], ["core.excludesFile", `[core]\n\texcludesFile = ${SHARE}/i\n`],
    ["core.attributesFile", `[core]\n\tattributesFile = ${SHARE}/a\n`], ["core.hooksPath", `[core]\n\thooksPath = ${SHARE}/h\n`], ["mailmap.file", `[mailmap]\n\tfile = ${SHARE}/m\n`],
    ["one marked optional", `[core]\n\texcludesFile = :(optional)${SHARE}/m\n`], ["core.worktree, of another folder here", "[core]\n\tworktree = ../..\n"],
    ["a setting nobody knows", "[zebra]\n\tstripes = 7\n"], ["a gpg setting", "[gpg]\n\tprogram = x\n"], ["a remote's uploadpack", '[remote "o"]\n\tuploadpack = x\n'],
    ["a Git LFS extension", '[lfs "extension.x"]\n\tclean = x\n'], ["a remote that lends what is missing", '[remote "o"]\n\tpromisor = true\n'], ["a kind of ref store that can name a place", `[extensions]\n\trefStorage = files:${SHARE}\n`],
    ["a submodule summary", "[status]\n\tsubmoduleSummary = true\n"], ["one written with backslashes", '[core]\n\texcludesFile = "\\\\\\\\host\\\\share\\\\i"\n']])("%s: no git is run in it", async (_, text) => {
    const root = repo();
    set(root, text);
    expect(await read(root)).toEqual(REFUSED);
  });
  it("a worktree's own config file is read too, and a file git can't read counts as one that leads there", async () => {
    const root = repo(), broken = repo();
    set(root, `[core]\n\texcludesFile = ${SHARE}/i\n`, "config.worktree");
    set(broken, "[core\n");
    expect([await read(root), await read(broken)]).toEqual([REFUSED, REFUSED]);
  });
  it("the config is read with no repository named, so git opens none and follows nothing around it", async () => {
    const root = repo();
    await read(root);
    const reads = calls.run.filter((r) => r.args.includes("--file"));
    expect(reads.length).toBeGreaterThan(0);
    for (const r of reads) { expect(r.env.GIT_DIR).toBe("/dev/null"); expect(r.args).toContain("--no-includes"); }
  });
});

describe("a repository whose files lead to a share", () => {
  it.each([["straight", `${SHARE}/objects`], ["after a comment", `# mine\n${SHARE}/objects`], ["in quotes, which git takes off", `"${SHARE}/objects"`]])("objects borrowed from one, %s", async (_, text) => {
    const root = repo();
    writeFileSync(join(root, ".git", "objects", "info", "alternates"), `${text}\n`);
    expect(await read(root)).toEqual(REFUSED);
  });
  it("objects borrowed from a local repository that borrows from one", async () => {
    const root = repo(), near = repo();
    writeFileSync(join(root, ".git", "objects", "info", "alternates"), `${join(near, ".git", "objects").replaceAll("\\", "/")}\n`);
    expect((await read(root)).ran).not.toEqual([]);
    writeFileSync(join(near, ".git", "objects", "info", "alternates"), `${SHARE}/objects\n`);
    expect(await read(root)).toEqual(REFUSED);
  });
  it("a worktree's folder whose commondir is on one", async () => {
    const root = mkdtempSync(join(dir, "w-")), own = mkdtempSync(join(dir, "g-"));
    writeFileSync(join(root, ".git"), `gitdir: ${own}\n`);
    writeFileSync(join(own, "HEAD"), "ref: refs/heads/main\n"); writeFileSync(join(own, "commondir"), `${SHARE}/repo/.git\n`);
    expect(await read(root)).toEqual(REFUSED);
  });
  const canLink = ((): boolean => { try { symlinkSync(dir, join(dir, "try"), "dir"); return true; } catch { return !!process.env.CI; } })();
  it.skipIf(!canLink).each(["config", "objects", "info/exclude", "refs", "objects/pack", "packed-refs", "shallow", "index"])("a link in the git folder, %s", async (name) => {
    const root = repo(), at = join(root, ".git", name);
    rmSync(at, { recursive: true, force: true });
    symlinkSync(`${SHARE}/x`, at, /^(objects.*|refs)$/.test(name) ? "dir" : "file");
    expect(await read(root)).toEqual(REFUSED);
  });
  it.skipIf(!canLink)("a setting that names a local path which is a link into one", async () => {
    const root = repo(), via = join(mkdtempSync(join(dir, "l-")), "via");
    symlinkSync(SHARE, via, "dir");
    set(root, `[core]\n\texcludesFile = ${via.replaceAll("\\", "/")}/i\n`);
    expect(await read(root)).toEqual(REFUSED);
  });
});

describe("the settings judged are the ones git would use", () => {
  it("a `.git` that is no repository is refused, and the one above it is not read in its place", async () => {
    const above = repo(), root = join(above, "in");
    mkdirSync(join(root, ".git"), { recursive: true });
    set(above, "[zebra]\n\tstripes = 7\n");
    expect(await read(root)).toEqual(REFUSED);
    // (and one with all its parts whose HEAD git can't read, which only git itself can tell: the ceiling stops it there)
    for (const d of ["objects", "refs"]) mkdirSync(join(root, ".git", d));
    writeFileSync(join(root, ".git", "HEAD"), "nothing\n");
    expect(await read(root)).toMatchObject({ state: null, log: "" });
  });
  it("a worktree laid out as a repository itself is refused", async () => {
    const root = mkdtempSync(join(dir, "b-"));
    git(root, "init", "-q", "--bare", "."); mkdirSync(join(root, ".git"));
    writeFileSync(join(root, ".git", "HEAD"), "nothing\n"); for (const d of ["objects", "refs"]) mkdirSync(join(root, ".git", d));
    expect(await read(root)).toEqual(REFUSED);
  });
  it("every git run has the same words before its own, and the folder above the repository as its ceiling", async () => {
    const root = repo();
    await read(root);
    expect(calls.run.length).toBeGreaterThan(4);
    for (const { args, env } of calls.run) {
      expect(args.slice(0, 9)).toEqual(["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", "-c", "core.hooksPath=/dev/null", "-c", "safe.bareRepository=explicit"]);
      expect(env).toMatchObject({ GIT_CEILING_DIRECTORIES: dir, GIT_ALLOW_PROTOCOL: "none", GIT_NO_LAZY_FETCH: "1" });
    }
  });
  it("a key is compared without regard to case in its section and name, and what is between is taken as written", async () => {
    const plain = repo(), odd = repo();
    set(plain, '[CORE]\n\tFileMode = true\n[Remote "O.P"]\n\tURL = x\n');
    set(odd, '[Include]\n\tPATH = more\n');
    expect((await read(plain)).state).not.toBeNull();
    expect(await read(odd)).toEqual(REFUSED);
  });
});

describe("a folder inside the worktree with a git folder of its own", () => {
  const gitlink = (root: string, path: string) => git(root, "update-index", "--add", "--cacheinfo", `160000,${git(root, "rev-parse", "HEAD")},${path}`);
  const status = () => calls.run.map((r) => r.args).find((a) => a.includes("status"))!;
  it.each(["mod", "mo d*", ":(top)x", "é"])("a submodule whose `.git` file points to a share is left out by its own name, and the rest is read: %s", async (name) => {
    if (process.platform === "win32" && /[*:]/.test(name)) return;   // (no such name there)
    const root = repo(), at = join(root, name);
    gitlink(root, name); mkdirSync(at); writeFileSync(join(at, ".git"), `gitdir: ${SHARE}/repo/.git\n`);
    const { state } = await read(root);
    expect(status().slice(status().indexOf("--"))).toEqual(["--", ".", `:(exclude,literal)${name}`]);
    expect(state!.modified).toEqual(["a.ts"]);
  });
  it("so is one whose own settings aren't known; one that is known, or was never fetched, stays in", async () => {
    const root = repo();
    for (const name of ["known", "odd", "absent"]) { gitlink(root, name); if (name !== "absent") renameSync(repo(), join(root, name)); }
    appendFileSync(join(root, "odd", ".git", "config"), "[zebra]\n\tstripes = 7\n");
    const { state } = await read(root);
    expect(status().slice(status().indexOf("--"))).toEqual(["--", ".", ":(exclude,literal)odd"]);
    expect(state!.modified).toContain("known");       // (it stands on another commit than the one written down)
    expect(state!.modified).not.toContain("odd");
  });
  it("on Windows new files are not asked for; elsewhere they are", async () => {
    const root = repo();
    writeFileSync(join(root, "new.ts"), "");
    expect((await read(root, "win32")).state).toMatchObject({ modified: ["a.ts"], untracked: [] });
    expect(status()).toContain("--untracked-files=no");
    expect((await read(root, "linux")).state).toMatchObject({ modified: ["a.ts"], untracked: ["new.ts"] });
  });
});

describe("a repository of an ordinary kind is still read", () => {
  const changed = async (root: string, file = "a.ts") => {
    const { state, log } = await read(root);
    expect(state?.modified).toEqual([file]);
    expect(log).toMatch(/^@@[0-9a-f]{40}\t\d+/);
  };
  it("one with local paths in its config, a remote on a share that neither read asks, and no alternates", async () => {
    const root = repo();
    writeFileSync(join(root, ".git", "ignored"), "x\n");
    set(root, `[core]\n\texcludesFile = .git/ignored\n\tattributesFile = ~/none\n\thooksPath = .githooks\n[remote "o"]\n\turl = ${SHARE}/repo\n\tfetch = +refs/heads/*:refs/remotes/o/*\n\tgh-resolved = base\n[branch "a.b"]\n\tremote = o\n\tvscode-merge-base = o/main\n[push]\n\tfollowTags = true\n[lfs]\n\trepositoryformatversion = 0\n[filter "x"]\n\tclean = x\n`);
    await changed(root);
  });
  it("a linked worktree", async () => {
    const root = repo(), wt = join(mkdtempSync(join(dir, "t-")), "wt");
    git(root, "worktree", "add", "-q", "-b", "side", wt);
    writeFileSync(join(wt, "a.ts"), "3\n");
    await changed(wt);
  });
  it("a submodule, whose git folder is its parent's and whose core.worktree is relative", async () => {
    const root = repo(), sub = join(root, "sub"), kept = join(root, ".git", "modules", "sub");
    renameSync(repo(), sub);
    mkdirSync(join(root, ".git", "modules"));
    renameSync(join(sub, ".git"), kept);
    writeFileSync(join(sub, ".git"), "gitdir: ../.git/modules/sub\n");
    appendFileSync(join(kept, "config"), "[core]\n\tworktree = ../../../sub\n");
    await changed(sub);
  });
});

it("the log is told to check no signature and to open no mailmap", async () => {
  await read(repo());
  expect(calls.run.map((r) => r.args).find((x) => x.includes("log"))).toEqual(expect.arrayContaining(["--no-show-signature", "--no-mailmap"]));
});

it("Git LFS's own settings, as it writes them in a repository, are known", async () => {
  const root = repo();
  set(root, '[lfs]\n\trepositoryformatversion = 0\n[lfs "https://example.com/a.git/info/lfs"]\n\taccess = basic\n\tlocksverify = true\n');
  expect((await read(root)).state).toMatchObject({ modified: ["a.ts"] });
});

it("status is given every filter of the repository's own config emptied, its required lifted, and enters no submodule", async () => {
  const root = repo();
  set(root, '[filter "ze=bra"]\n\tclean = x\n\trequired = true\n');
  expect((await read(root)).state).toMatchObject({ modified: ["a.ts"] });
  const { args, env } = calls.run.find((r) => r.args.includes("status"))!;
  expect(args).toContain("--ignore-submodules=dirty");
  const given = Object.fromEntries(Array.from({ length: Number(env.GIT_CONFIG_COUNT) }, (_, i) => [env[`GIT_CONFIG_KEY_${i}`], env[`GIT_CONFIG_VALUE_${i}`]]));
  expect(given).toEqual({ "filter.ze=bra.clean": "", "filter.ze=bra.process": "", "filter.ze=bra.required": "false" });
});

it.each([["git version 2.30.9", false], ["git version 1.9.5", false], ["", false], ["not a version", false], ["git version 2.31.0", true], ["git version 2.53.0.windows.1", true], ["git version 3.0.0", true]])(
  "a repository with a filter of its own is read only by a git that takes settings from its environment: %j, %s", async (said, reads) => {
    expect(readsEnvSettings(said)).toBe(reads);
    const own = repo(), plain = repo();
    set(own, '[filter "x"]\n\tclean = x\n');
    expect((await gitStatus(own, process.platform, async () => said)) !== null).toBe(reads);
    // (one with none is read by any)
    expect(await gitStatus(plain, process.platform, async () => said)).not.toBeNull();
  });
