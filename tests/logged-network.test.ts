// A PATH A LOG NAMES IS NEVER LOOKED AT ON A SHARE (src/server/logged-path.ts): not the file a shell line runs, not one it
// reads, not a script asked whether it only waits, not a repository whose `.git` file points to one, and git is never run
// on such a repository. Every file-system call and every program started is counted here; the local twin of each case is
// looked at, so a guard that refused everything would fail too.
import { describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => { delete process.env.TNI_DRIVE_TYPES; return { fs: [] as string[], run: [] as string[], shut: "", cim: "C:=3\r\nD:=3\r\nE:=3\r\n" }; });
vi.mock("node:fs", async (orig) => {
  const fs = await orig<typeof import("node:fs")>();
  const spy = (f: any) => (p: unknown, ...a: unknown[]) => { calls.fs.push(String(p)); return f(p, ...a); };
  return { ...fs, existsSync: spy(fs.existsSync), statSync: spy(fs.statSync), lstatSync: spy(fs.lstatSync), readlinkSync: spy((p: string) => { if (p === calls.shut) throw Object.assign(new Error("EACCES"), { syscall: "readlink" }); return fs.readlinkSync(p); }), readFileSync: spy(fs.readFileSync), openSync: spy(fs.openSync), readdirSync: spy(fs.readdirSync) };
});
vi.mock("node:child_process", async (orig) => {
  const cp = await orig<typeof import("node:child_process")>();
  return { ...cp,
    execFile: (file: string, args: string[], ...rest: unknown[]) => { calls.run.push([file, ...(args ?? [])].join(" ")); return (cp.execFile as any)(file, args, ...rest); },
    // (the drive table, stood in for: no real mapped drive is ever asked about)
    execFileSync: (file: string, args: string[], ...rest: unknown[]) => (/powershell/i.test(file) ? calls.cim : (cp.execFileSync as any)(file, args, ...rest)) };
});
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach } from "vitest";
import { forgetDriveTypes, isNetworkPath } from "../src/server/declared";
import { gitLog } from "../src/server/gitchart";
import { gitStatus, opOf } from "../src/server/gitstate";
import { fileAt, listens, ranFile, ransOf, Reader } from "../src/server/reader";
// (any time long past, never 0: git reads `--since=@` and fewer than nine digits as now, and lists only a commit of this second)
const LONG_AGO = 1_000_000_000;

const dir = mkdtempSync(join(tmpdir(), "tni-logged-")), slashed = dir.replaceAll("\\", "/");
writeFileSync(join(dir, "loop.sh"), "while true; do date; sleep 5; done\n");
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeEach(() => { calls.fs.length = 0; calls.run.length = 0; });
/** The parts a git folder must have before git is run by it (gitguard.ts). */
const gitFolder = (at: string) => { for (const d of ["objects", "refs"]) mkdirSync(join(at, d), { recursive: true }); writeFileSync(join(at, "HEAD"), "ref: refs/heads/main\n"); };
/** What was asked of the share, by a file-system call or by a program started. */
const touched = () => [...calls.fs, ...calls.run].filter((p) => /host[\\/]+share/.test(p));
const SHARES = ["\\\\host\\share", "//host/share", "\\\\?\\UNC\\host\\share"];

describe("a file a logged line names on a share is never looked at", () => {
  it.each(SHARES)("%s: as a full path, and as the folder a plain name was typed in", (share) => {
    expect(fileAt(`${share}/a.md`)).toBeUndefined();
    expect(ranFile(`${share}/x.py`, null)).toBeUndefined();
    expect(ranFile(`${share}/x.py`, dir)).toBeUndefined();
    expect(ranFile("x.py", share)).toBeUndefined();
    expect(ranFile("../x.py", `${share}/deep`)).toBeUndefined();
    expect(ransOf("python x.py && python y.py", [["x.py", null], ["y.py", null]], share)).toEqual([null, null]);
    expect(touched()).toEqual([]);
  });
  it("a script on a share, asked whether it only waits, is not opened", () => {
    expect(listens("bash //host/share/loop.sh")).toBe(false);
    expect(touched()).toEqual([]);
  });
  it("the same on this machine is looked at, and found", () => {
    expect(fileAt(join(dir, "loop.sh"))).toBe(`${slashed}/loop.sh`);
    expect(ranFile("loop.sh", dir)).toBe(`${slashed}/loop.sh`);
    expect(ranFile(join(dir, "loop.sh"), "//host/share")).toBe(`${slashed}/loop.sh`);   // (a full path needs no folder)
    expect(listens(`bash ${slashed}/loop.sh`)).toBe(true);
    expect(fileAt(dir)).toBeUndefined();
    expect(touched()).toEqual([]);
  });
});

// (WSL's files are this machine's own, under a host name Windows keeps for them: codex.ts names a WSL session's files so)
describe("WSL's own host is this machine, and only by that exact name", () => {
  it.each(["//wsl.localhost/Ubuntu/srv/x.py", "\\\\WSL.LocalHost\\Ubuntu\\srv\\x.py"])("%s is looked at", (p) => {
    expect(isNetworkPath(p)).toBe(false);
  });
  it("but git is never run there, which every minute would keep WSL awake", async () => {
    expect([await gitStatus("//wsl.localhost/Ubuntu/srv/shop"), await gitLog("//wsl.localhost/Ubuntu/srv/shop", LONG_AGO)]).toEqual([null, ""]);
    expect([calls.fs, calls.run]).toEqual([[], []]);
  });
  it.each(["//wsl.localhost.example/Ubuntu/x.py", "//wsl.localhostx/Ubuntu/x.py", "//wsl.localhost./Ubuntu/x.py", "//wsl.localhost@80/Ubuntu/x.py", "//a.wsl.localhost/Ubuntu/x.py",
    "//wsl-localhost/Ubuntu/x.py", "//wsl.localhost", "//wsl.localhost/", "//wsl.localhost/../host/share/x.py", "//wsl$/Ubuntu/x.py", "\\\\?\\UNC\\wsl.localhost\\Ubuntu\\x.py"])("%s is not", (p) => {
    expect(isNetworkPath(p)).toBe(true);
    expect(fileAt(p)).toBeUndefined();
    expect(calls.fs).toEqual([]);
  });
});

// (Windows lets only some accounts make a link: there these run where one can be made, and in CI always, so a run that can't
// make one is red and not skipped. Its kind is given, or Node would ask the target what it is)
const canLink = ((): boolean => { try { symlinkSync(dir, join(dir, "try"), "dir"); return true; } catch { return !!process.env.CI; } })();
const slash = (p: string | undefined) => p?.replaceAll("\\", "/");
describe.skipIf(!canLink)("a local path that goes through a link", () => {
  const made = (name: string, to: string, kind: "dir" | "file" | "junction" = "dir") => { const at = join(mkdtempSync(join(dir, "l-")), name); symlinkSync(to, at, kind); return at; };
  const below = (at: string) => calls.fs.filter((p) => slash(p)!.startsWith(slash(at) + "/"));
  it("into a share, straight, through a second link, or as the file itself: nothing past the link is touched", async () => {
    const via = made("via", "//host/share"), second = made("second", via), file = made("x.md", "//host/share/x.md", "file");
    calls.fs.length = 0;
    for (const at of [via, second]) {
      expect(fileAt(join(at, "a.md"))).toBeUndefined();
      expect(ranFile("a.py", at)).toBeUndefined();
      expect(listens(`bash ${slash(at)}/loop.sh`)).toBe(false);
      expect(new Reader([], async () => ({})).placeOf(join(at, "src", "a.ts")).repo).toBeNull();
      expect(await gitStatus(at)).toBeNull();
      expect(await gitLog(at, LONG_AGO)).toBe("");
      expect(below(at)).toEqual([]);
    }
    expect(fileAt(file)).toBeUndefined();
    expect(calls.fs.filter((p) => p === file)).toHaveLength(2);   // (its lstat and its readlink: never a stat of the target)
    expect([calls.run, touched()]).toEqual([[], []]);
  });
  it("a worktree whose `.git` file points into such a link has no state, and git is not run", async () => {
    const via = made("via", "//host/share"), root = mkdtempSync(join(dir, "w-"));
    writeFileSync(join(root, ".git"), `gitdir: ${via}/repo/.git/worktrees/w\n`);
    calls.fs.length = 0;
    expect([opOf(root), await gitStatus(root), await gitLog(root, LONG_AGO)]).toEqual([null, null, ""]);
    expect([calls.run, below(via)]).toEqual([[], []]);
  });
  it("into a share, with a `..` after it: the file opened is the one judged, never one reached through the link", async () => {
    const via = made("via", "//host/share"), beside = join(via, "..", "loop.sh"), typed = `${via}/../loop.sh`;
    writeFileSync(beside, "while true; do date; sleep 5; done\n");
    gitFolder(join(via, "..", ".git"));
    calls.fs.length = 0;
    expect([fileAt(typed), ranFile(typed, null), listens(`bash ${slash(typed)}`)].map((p) => (typeof p === "string" ? slash(p) : p))).toEqual([slash(beside), slash(beside), true]);
    const root = `${via}/..`, r = new Reader([], async () => ({}));
    r.placeOf(typed);
    expect([...r.metRoots().values()].flat()).toEqual([join(via, "..")]);
    await gitStatus(root); await gitLog(root, LONG_AGO);
    expect(calls.run.length).toBeGreaterThan(1);
    expect([...calls.fs, ...calls.run].filter((p) => slash(p)!.includes("via/"))).toEqual([]);
  });
  it("that can't be read counts as leading to a share", () => {
    const at = made("shut", dir);
    calls.shut = at;
    try { expect(fileAt(join(at, "loop.sh"))).toBeUndefined(); } finally { calls.shut = ""; }
    expect(fileAt(join(at, "loop.sh"))).toBeDefined();
  });
  it("put in a plain folder's place is seen once a minute has passed", () => {
    const at = join(mkdtempSync(join(dir, "s-")), "work"), clock = vi.spyOn(Date, "now");
    mkdirSync(at); writeFileSync(join(at, "a.md"), "");
    try {
      clock.mockReturnValue(1_000_000);
      expect(fileAt(join(at, "a.md"))).toBeDefined();
      rmSync(at, { recursive: true }); symlinkSync("//host/share", at, "dir");
      calls.fs.length = 0;
      clock.mockReturnValue(1_000_000 + 60_001);
      expect(fileAt(join(at, "a.md"))).toBeUndefined();
      expect(below(at)).toEqual([]);
    } finally { clock.mockRestore(); }
  });
  it("to another folder of this machine is followed, a relative link too, and a loop of links ends", () => {
    expect(fileAt(join(made("here", dir), "loop.sh"))).toMatch(/\/here\/loop\.sh$/);   // (named as the line named it)
    expect(fileAt(join(made("up", ".."), "loop.sh"))).toMatch(/\/up\/loop\.sh$/);
    expect(fileAt(join(made("joined", dir, "junction"), "loop.sh"))).toMatch(/\/joined\/loop\.sh$/);   // (elsewhere the kind is ignored)
    const loop = join(dir, "round");
    symlinkSync(loop, loop, "dir");
    expect(fileAt(join(loop, "a.md"))).toBeUndefined();
  });
});

describe("a repository whose `.git` file points to a share", () => {
  it.each(["//host/share/repo/.git/worktrees/w", "\\\\host\\share\\repo\\.git\\worktrees\\w"])("%s: no state, no operation, no log, and git is never run", async (to) => {
    const root = mkdtempSync(join(dir, "w-"));
    writeFileSync(join(root, ".git"), `gitdir: ${to}\n`);
    calls.fs.length = 0;
    expect(opOf(root)).toBeNull();
    expect(await gitStatus(root)).toBeNull();
    expect(await gitLog(root, LONG_AGO)).toBe("");
    expect(calls.run).toEqual([]);
    expect(touched()).toEqual([]);
  });
  it("one that is on a share itself has no log read", async () => {
    expect(await gitLog("//host/share/repo", 0)).toBe("");
    expect([calls.run, touched()]).toEqual([[], []]);
  });
  it("a worktree of a local repository is still read: git is run on it", async () => {
    const main = mkdtempSync(join(dir, "m-")), root = mkdtempSync(join(dir, "w-"));
    mkdirSync(join(main, ".git", "worktrees", "w"), { recursive: true });
    gitFolder(join(main, ".git"));
    for (const [f, text] of [["MERGE_HEAD", ""], ["HEAD", "ref: refs/heads/w\n"], ["commondir", "../..\n"]]) writeFileSync(join(main, ".git", "worktrees", "w", f), text);
    writeFileSync(join(root, ".git"), `gitdir: ${join(main, ".git", "worktrees", "w")}\n`);
    expect(opOf(root)).toBe("merge");
    await gitLog(root, LONG_AGO);
    expect(calls.run).toHaveLength(1);
  });
});

// (a drive letter is a Windows thing: elsewhere no letter is ever a share)
describe.runIf(process.platform === "win32")("a drive letter mapped to a share", () => {
  it("is refused as a share is, and a repository met before it was mapped is no longer named for the chart", () => {
    const repo = join(dir, "shop"), letter = repo[0].toUpperCase();
    mkdirSync(join(repo, ".git"), { recursive: true });
    const table = (type: number) => { calls.cim = [..."CDEFG"].map((l) => `${l}:=${l === letter ? type : 3}`).join("\r\n"); forgetDriveTypes(); };
    try {
      table(3);
      const r = new Reader([], async () => ({}));
      expect(r.placeOf(join(repo, "a.ts")).repo).toBe("shop");
      expect([...r.repoRoots()]).toEqual([["shop", repo]]);
      table(4);
      calls.fs.length = 0;
      expect([...r.repoRoots()]).toEqual([]);
      expect([fileAt(join(dir, "loop.sh")), ranFile("loop.sh", dir)]).toEqual([undefined, undefined]);
      expect(calls.fs).toEqual([]);
    } finally { table(3); }
  });
});
