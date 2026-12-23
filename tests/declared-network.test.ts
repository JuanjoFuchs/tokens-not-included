// A NETWORK PATH IS NEVER OPENED FOR A SCRIPT'S VERBS: a logged line can name `\\host\share\x.py`, a drive letter mapped to a
// share, or a folder linked into one, and a share is never read. declared.ts refuses such a path before any stat or read,
// and walks a local one from the root down, stopping at the first link; every call into the file system is counted here,
// in order.
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, parse, resolve, sep } from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// (the drive table the test configs give every file is removed here: this file answers the reader's query itself)
const calls = vi.hoisted(() => { delete process.env.TNI_DRIVE_TYPES; return { seen: [] as [string, string][], cim: "C:=3\r\nD:=3\r\nE:=3\r\n", asked: [] as string[] }; });
vi.mock("node:fs", async (orig) => {
  const fs = await orig<typeof import("node:fs")>();
  const spy = (op: string, f: any) => (p: string, ...a: unknown[]) => { calls.seen.push([op, String(p)]); return f(p, ...a); };
  return { ...fs, statSync: spy("stat", fs.statSync), lstatSync: spy("lstat", fs.lstatSync), openSync: spy("open", fs.openSync) };
});
// (a drive letter's type comes from Win32_LogicalDisk through one PowerShell call; here it is stood in for, so no real
// mapped drive is ever asked about. A localized fsutil answers too, in German, and must never be what decides)
vi.mock("node:child_process", async (orig) => {
  const cp = await orig<typeof import("node:child_process")>();
  return { ...cp, execFileSync: (file: string, args: string[], ...rest: unknown[]) => {
    calls.asked.push(String(file));
    if (/powershell/i.test(file)) {
      if (calls.cim === "FAILS") throw new Error("powershell failed");
      return calls.cim;
    }
    if (/fsutil/i.test(file)) return `${String(args?.[2] ?? "")} - Netzlaufwerk\r\n`;
    return (cp.execFileSync as any)(file, args, ...rest);
  } };
});
import { declaredVerbs, declaresIn, forgetDriveTypes, parseDriveTypes, throughLink } from "../src/server/declared";

const seen = (op?: string) => calls.seen.filter(([o]) => !op || o === op).map(([, p]) => p);
beforeEach(() => { calls.seen.length = 0; calls.asked.length = 0; calls.cim = "C:=3\r\nD:=3\r\nE:=3\r\n"; forgetDriveTypes(); });

/** A path on a drive, from its letter: made up, never a real path. */
const on = (letter: string, rest = "tools\\notes.py") => `${letter}:\\${rest}`;
const dir = mkdtempSync(join(tmpdir(), "tni-declared-"));
mkdirSync(join(dir, "repo", "tools"), { recursive: true });
writeFileSync(join(dir, "repo", "tools", "notes.py"), 'sub.add_parser("search")\n');
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("a network path declares nothing and is never stat'ed or read", () => {
  it.each(["\\\\host\\share\\x.py", "//host/share/x.py", "\\\\?\\UNC\\host\\share\\x.py", "\\\\.\\pipe\\x.py"])("as the script: %s", (p) => {
    expect(declaresIn(null)(p, "search")).toBe(false);
    expect(declaredVerbs(p).size).toBe(0);
    expect(calls.seen).toEqual([]);
  });
  it("as the folder a relative script is found from", () => {
    expect(declaresIn("\\\\host\\share")("tools/x.py", "search")).toBe(false);
    expect(calls.seen).toEqual([]);
  });
  it.runIf(process.platform === "win32")("a drive letter mapped to a share, as the script or as the folder", () => {
    calls.cim = "C:=3\r\nE:=3\r\nQ:=4\r\n";
    expect(declaresIn(null)(on("Q"), "search")).toBe(false);
    expect(declaresIn(on("q", "work").replaceAll("\\", "/"))("tools/notes.py", "search")).toBe(false);
    expect(declaredVerbs(on("Q").replaceAll("\\", "/")).size).toBe(0);
    expect(calls.seen).toEqual([]);
  });
  it.runIf(process.platform === "win32")("drive types that can't be read make every letter remote", () => {
    calls.cim = "FAILS";
    expect(declaresIn(null)(on("R"), "search")).toBe(false);
    expect(declaresIn(join(dir, "repo"))("tools/notes.py", "search")).toBe(false);
    expect(calls.seen).toEqual([]);
  });
  it.runIf(process.platform === "win32")("a localized Windows changes nothing: the type is a number, fsutil's words are never read", () => {
    expect(declaresIn(join(dir, "repo"))("tools/notes.py", "search")).toBe(true);
    expect(calls.asked.filter((f) => /fsutil/i.test(f))).toEqual([]);
    expect(calls.asked.filter((f) => /powershell/i.test(f)).length).toBe(1);
    declaresIn(join(dir, "repo"))("tools/notes.py", "search");
    expect(calls.asked.filter((f) => /powershell/i.test(f)).length).toBe(1);   // (asked once, then kept)
  });
  it.runIf(process.platform === "win32")("only a network drive is remote: a removable drive, a CD and a RAM disk are local", () => {
    calls.cim = "C:=3\r\nE:=3\r\nF:=2\r\nG:=5\r\nH:=6\r\nQ:=4\r\n";
    for (const d of ["F", "G", "H"]) {
      calls.seen.length = 0;
      declaresIn(null)(`${d}:\\tools\\notes.py`, "search");
      expect(seen("lstat")[0], d).toBe(`${d}:\\tools`);   // (looked at: its walk starts, where a network drive's never does)
    }
  });
  it.runIf(process.platform === "win32")("a drive mapped after the table was read is refused until a re-read, at most once a minute, shows it local", () => {
    let now = 1_000_000;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      calls.cim = "C:=3\r\nE:=3\r\n";
      expect(declaresIn(join(dir, "repo"))("tools/notes.py", "search")).toBe(true);   // (the table read, without Z)
      const reads = () => calls.asked.filter((f) => /powershell/i.test(f)).length;
      expect(reads()).toBe(1);
      calls.cim = "C:=3\r\nE:=3\r\nZ:=3\r\n";   // (Z mapped since, a local drive)
      now += 30_000;
      calls.seen.length = 0;
      expect(declaresIn(null)(on("Z"), "search")).toBe(false);
      expect(calls.seen).toEqual([]);   // (not in the table: remote, never touched)
      expect(reads()).toBe(1);          // (and the table is not asked again within the minute)
      now += 31_000;
      calls.seen.length = 0;
      declaresIn(null)(on("Z"), "search");
      expect(reads()).toBe(2);
      expect(seen("lstat")[0]).toBe(on("Z", "tools"));   // (the new table says local: it is looked at)
    } finally { clock.mockRestore(); }
  });
  it.runIf(process.platform === "win32")("a local drive mapped to a share since is refused once the table is five minutes old, never before it is asked again", () => {
    let now = 5_000_000;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      calls.cim = "C:=3\r\nE:=3\r\nK:=3\r\n";
      calls.seen.length = 0;
      declaresIn(null)(on("K"), "search");
      expect(seen("lstat")[0]).toBe(on("K", "tools"));   // (local: looked at)
      const reads = () => calls.asked.filter((f) => /powershell/i.test(f)).length;
      calls.cim = "C:=3\r\nE:=3\r\nK:=4\r\n";       // (K remapped to a share)
      now += 4 * 60_000;
      calls.seen.length = 0;
      declaresIn(null)(on("K"), "search");
      expect(reads()).toBe(1);                     // (a known letter, a young table: not asked again)
      now += 61_000;
      calls.seen.length = 0;
      expect(declaresIn(null)(on("K"), "search")).toBe(false);
      expect(reads()).toBe(2);
      expect(calls.seen).toEqual([]);              // (the new table says network: never touched)
    } finally { clock.mockRestore(); }
  });
  it.runIf(process.platform === "win32")("a known letter, looked at every minute, never asks the table again before it is five minutes old", () => {
    let now = 9_000_000;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      calls.cim = "C:=3\r\nE:=3\r\n";
      const reads = () => calls.asked.filter((f) => /powershell/i.test(f)).length;
      for (let minute = 0; minute < 5; minute++) {
        declaresIn(join(dir, "repo"))("tools/notes.py", "search");
        now += 59_000;
      }
      expect(reads()).toBe(1);   // (five looks over four minutes and fifty-five seconds: one read)
      now += 6_000;              // (past five minutes since that read)
      declaresIn(join(dir, "repo"))("tools/notes.py", "search");
      expect(reads()).toBe(2);
    } finally { clock.mockRestore(); }
  });
  it.runIf(process.platform === "win32")("a letter the table doesn't hold is remote", () => {
    calls.cim = "C:=3\r\nE:=3\r\n";
    expect(declaresIn(null)(on("Y"), "search")).toBe(false);
    expect(calls.seen).toEqual([]);
  });
  it("the drive types read as numbers, a line it can't read skipped", () => {
    expect([...parseDriveTypes("C:=3\r\nq:=4\r\nnoise\r\nZ:=x\r\n")]).toEqual([["C", 3], ["Q", 4]]);
  });
  it("a local path is still looked at", () => {
    expect(declaresIn(join(dir, "repo"))("tools/notes.py", "search")).toBe(true);
    expect(seen("stat")).toEqual([resolve(dir, "repo", "tools", "notes.py")]);   // (stat'ed every time; opened once, then cached by mtime)
  });
});

describe("a local path is walked from the root down, and a link stops the walk", () => {
  it("one folder at a time from the root, with nothing stat'ed or opened before the walk is done", () => {
    const target = resolve(dir, "repo", "tools", "notes.py");
    expect(declaredVerbs(target).has("search")).toBe(true);
    const walked = seen("lstat");
    expect(walked.at(-1)).toBe(target);
    expect(walked.length).toBe(target.slice(parse(target).root.length).split(sep).filter(Boolean).length);
    for (let i = 1; i < walked.length; i++) expect(walked[i].startsWith(walked[i - 1] + (walked[i - 1].endsWith(sep) ? "" : sep))).toBe(true);
    const firstOther = calls.seen.findIndex(([op]) => op !== "lstat");
    expect(firstOther).toBe(walked.length);
  });
  it("nothing below a junction is ever touched, and the junction is the last thing read", () => {
    const via = join(dir, "via");
    symlinkSync(join(dir, "repo"), via, "junction");
    calls.seen.length = 0;
    expect(declaresIn(null)(join(via, "tools", "notes.py"), "search")).toBe(false);
    const j = resolve(via);
    expect(seen().filter((p) => p.startsWith(j + sep))).toEqual([]);
    expect(calls.seen.at(-1)).toEqual(["lstat", j]);
    expect(throughLink(join(dir, "repo", "tools", "notes.py"))).toBe(false);
  });
  it("a missing folder stops the walk there", () => {
    expect(declaresIn(null)(join(dir, "gone", "deeper", "x.py"), "search")).toBe(false);
    expect(seen().at(-1)).toBe(resolve(dir, "gone"));
  });
});
