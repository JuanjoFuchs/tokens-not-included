// WHERE A PROGRAM IS, ON WINDOWS (src/server/program.ts): the full path of the first of PATH's folders that holds it, the folder
// TNI was started in never one of them, and every program the server starts by name is looked for so.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { installed, powershell, programAt } from "../src/server/program";

// (a path on a drive, made from its letter: made up, never a real path)
const drive = (letter: string) => (rest: string) => `${letter}:\\${rest}`, c = drive("C"), d = drive("D");
const on = (path: string, files: string[], exts?: string[], cwd = d("work\\shop")) => {
  const asked: string[] = [];
  return { at: programAt("git", exts, "win32", path, cwd, (p) => { asked.push(p); return files.includes(p); }), asked };
};
const GIT = c("Git\\cmd\\git.exe");

describe("a program on Windows", () => {
  it("is the first in PATH's folders, in their order, a quoted one too", () => {
    expect(on([c("none"), c("Git\\cmd"), c("later")].join(";"), [GIT, c("later\\git.exe")]).at).toBe(GIT);
    expect(on(`"${c("Git\\cmd")}"`, [GIT]).at).toBe(GIT);
  });
  it("is never looked for in the folder TNI was started in, however PATH names it", () => {
    for (const path of ["", ";", ".", "shop", "..\\shop", "\\work\\shop", "D:shop", d("work\\shop"), d("WORK\\shop\\").replace("D", "d").replaceAll("\\", "/"), d("work\\x\\..\\shop")])
      expect(on(path, []).asked, path).toEqual([]);
  });
  it("is null when no folder has it: not installed", () => { expect(on(c("none"), []).at).toBeNull(); });
  it("has only the endings asked for", () => {
    expect(on(c("a"), [c("a\\git.cmd")]).at).toBeNull();
    expect(on(c("a"), [c("a\\git.cmd")], [".cmd"]).at).toBe(c("a\\git.cmd"));
  });
});

it("elsewhere the name itself is started, and nothing is looked for", () => {
  expect(programAt("git", [".exe"], "linux", "/usr/bin", "/work", () => { throw new Error("looked"); })).toBe("git");
});
it.runIf(process.platform === "win32")("one that must be there fails as a missing program does", () => {
  expect(() => installed("tni-no-such-program")).toThrow(expect.objectContaining({ code: "ENOENT" }));
});
it("PowerShell is Windows' own", () => { expect(powershell()).toMatch(/\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/); });
it("no source starts a program by a bare name", () => {
  const src = join(__dirname, "..", "src", "server");
  for (const f of readdirSync(src).filter((n) => n.endsWith(".ts")))
    expect(readFileSync(join(src, f), "utf8"), f).not.toMatch(/\b(run|spawn|execFile|execFileSync)\(\s*["'`]/);
});
