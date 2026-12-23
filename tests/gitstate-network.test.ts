// THE REPO STATE NEVER READS A SHARE, though a logged line can name `\\host\share\repo\x.ts`: the reader never walks such a
// path for its `.git`, metRoots never names one, and gitStatus never runs git on one. Every file-system call and every program started
// is counted here.
import { describe, expect, it, vi } from "vitest";

// (the drive table the test configs give every file is removed here: this file answers the reader's query itself)
const calls = vi.hoisted(() => { delete process.env.TNI_DRIVE_TYPES; return { fs: [] as string[], run: [] as string[], cim: "" }; });
vi.mock("node:fs", async (orig) => {
  const fs = await orig<typeof import("node:fs")>();
  const spy = (f: any) => (p: unknown, ...a: unknown[]) => { calls.fs.push(String(p)); return f(p, ...a); };
  return { ...fs, existsSync: spy(fs.existsSync), statSync: spy(fs.statSync), readFileSync: spy(fs.readFileSync), lstatSync: spy(fs.lstatSync) };
});
vi.mock("node:child_process", async (orig) => {
  const cp = await orig<typeof import("node:child_process")>();
  return { ...cp,
    execFile: (file: string, args: string[], ...rest: unknown[]) => { calls.run.push([file, ...(args ?? [])].join(" ")); return (cp.execFile as any)(file, args, ...rest); },
    // (the drive table, Win32_LogicalDisk through PowerShell, stood in for: no real mapped drive is ever asked about)
    execFileSync: (file: string, args: string[], ...rest: unknown[]) => (/powershell/i.test(file) ? calls.cim : (cp.execFileSync as any)(file, args, ...rest)) };
});
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { forgetDriveTypes } from "../src/server/declared";
import { gitStatus } from "../src/server/gitstate";
import { Reader } from "../src/server/reader";

const SHARES = ["\\\\host\\share\\repo\\src\\a.ts", "//host/share/repo/src/a.ts"];
const touched = () => calls.fs.filter((p) => /host[\\/]share/.test(p)).concat(calls.run.filter((c) => /host[\\/]share/.test(c)));

describe("a share is never walked or git-statused", () => {
  it("the reader gives a file on a share no repository, never stat'ing it, and metRoots names none", () => {
    const r = new Reader([], async () => ({}));
    for (const p of SHARES) {
      calls.fs.length = 0; calls.run.length = 0;
      expect(r.placeOf(p).repo).toBeNull();
      expect(touched()).toEqual([]);
    }
    expect([...r.metRoots()]).toEqual([]);
  });

  // (a drive letter is a Windows thing: elsewhere no letter is ever a share)
  it.runIf(process.platform === "win32")("a worktree met on a local drive, whose letter is a share since, is no longer named", () => {
    const dir = mkdtempSync(join(tmpdir(), "tni-metshare-")), repo = join(dir, "shop");
    mkdirSync(join(repo, ".git"), { recursive: true });
    const letter = repo[0].toUpperCase(), others = "CDEFG".split("").filter((l) => l !== letter);
    try {
      calls.cim = [`${letter}:=3`, ...others.map((l) => `${l}:=3`)].join("\r\n"); forgetDriveTypes();
      const r = new Reader([], async () => ({}));
      expect(r.placeOf(join(repo, "a.ts")).repo).toBe("shop");
      expect([...r.metRoots()]).toEqual([["shop", [repo]]]);
      calls.cim = [`${letter}:=4`, ...others.map((l) => `${l}:=3`)].join("\r\n"); forgetDriveTypes();
      expect([...r.metRoots()]).toEqual([]);
    } finally {
      forgetDriveTypes();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("gitStatus on a share runs no git and reads nothing: no state, never a clean one", async () => {
    for (const p of ["\\\\host\\share\\repo", "//host/share/repo"]) {
      calls.fs.length = 0; calls.run.length = 0;
      expect(await gitStatus(p)).toBeNull();
      expect(calls.run).toEqual([]);
      expect(touched()).toEqual([]);
    }
  });
});
