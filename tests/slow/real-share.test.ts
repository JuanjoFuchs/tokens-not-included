// A REAL SHARE, NOT A STAND-IN: on Windows, with a folder of this machine shared and a drive letter mapped to it
// (named in TNI_SHARE_DIR, TNI_SHARE_DRIVE and TNI_SHARE_UNC by whoever set them up), the paths a log can
// name through it are refused, though the files are there to be read, and the same files by their local path are read. The
// drive table is the system's own. Elsewhere there is no such share, and the file says so by skipping. Each run has a folder
// of its own in the share, so the same share serves a second run.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isNetworkPath } from "../../src/server/declared";
import { gitLog } from "../../src/server/gitchart";
import { gitStatus } from "../../src/server/gitstate";
import { fileAt, listens, ranFile, Reader } from "../../src/server/reader";

const { TNI_SHARE_DIR: local = "", TNI_SHARE_DRIVE: drive = "", TNI_SHARE_UNC: unc = "" } = process.env;
// (an hour back, never 0: git reads `--since=@0` as no commit at all, so an empty log would say nothing)
const SINCE = Date.now() / 1000 - 3600;
// (the first question about a drive reads the system's drive table, which took 9.5 s on a busy runner; the read gives up at 15)
const DRIVES_MS = 30_000;
const placeOf = (p: string) => new Reader([], async () => ({})).placeOf(p).repo;

describe.skipIf(!local || !drive || !unc)("a file that is really on a share", () => {
  const links = local ? mkdtempSync(join(tmpdir(), "tni-real-")) : "", link = join(links, "via");
  const here = local ? mkdtempSync(join(local, "run-")) : "", run = basename(here);
  beforeAll(() => {
    const repo = join(here, "shop");
    mkdirSync(repo, { recursive: true });
    writeFileSync(join(here, "loop.sh"), "while true; do date; sleep 5; done\n");
    writeFileSync(join(repo, "a.ts"), "");
    const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a]);
    git("init", "-q"); git("add", "."); git("commit", "-q", "-m", "one");
    symlinkSync(unc, link, "dir");
  });
  afterAll(() => { for (const d of [links, here]) rmSync(d, { recursive: true, force: true }); });

  it.each([["its network name", unc], ["a mapped drive", drive], ["a link on a local drive", link]])("by %s: it is there, and it is refused", async (_, root) => {
    const at = `${root}\\${run}`;
    expect(existsSync(`${at}\\loop.sh`)).toBe(true);
    expect(fileAt(`${at}\\loop.sh`)).toBeUndefined();
    expect(ranFile("loop.sh", `${at}\\`)).toBeUndefined();
    expect(listens(`bash ${at.replaceAll("\\", "/")}/loop.sh`)).toBe(false);
    expect(placeOf(`${at}\\shop\\a.ts`)).toBeNull();
    expect(await gitStatus(`${at}\\shop`)).toBeNull();
    expect(await gitLog(`${at}\\shop`, SINCE)).toBe("");
  }, DRIVES_MS);
  it("by its local path, all of it is read", async () => {
    expect([isNetworkPath(local), isNetworkPath(drive + "\\")]).toEqual([false, true]);
    expect(fileAt(join(here, "loop.sh"))).toBeDefined();
    expect(ranFile("loop.sh", here)).toBeDefined();
    expect(listens(`bash ${here.replaceAll("\\", "/")}/loop.sh`)).toBe(true);
    expect(placeOf(join(here, "shop", "a.ts"))).toBe("shop");
    expect(await gitStatus(join(here, "shop"))).not.toBeNull();
    expect(await gitLog(join(here, "shop"), SINCE)).not.toBe("");
  }, DRIVES_MS);
});
