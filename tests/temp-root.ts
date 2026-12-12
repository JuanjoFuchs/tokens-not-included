// EVERY RUN'S TEMP FOLDERS LIVE IN ONE FOLDER OF ITS OWN, REMOVED WHEN THE RUN ENDS: tests, and the programs they start
// (Python, the gatherer, a nested vitest), made their folders straight in the system temp and left them there, about
// 99,000 of them and 30 GB, until the disk filled. Every tier's globalSetup points TEMP, TMP and TMPDIR at a fresh
// `tni-run-<pid>-*` folder before any test file loads, so `tmpdir()` in a test and `tempfile` in a child both land inside
// it, and the whole folder goes at the end. A folder that can't be removed fails the run, so a leak is seen, not piled up.
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const RUN_PREFIX = "tni-run-";
const VARS = ["TEMP", "TMP", "TMPDIR"] as const;

/** Whether a process with this id still runs (EPERM: it does, owned by someone else). */
const alive = (pid: number) => {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
};

/**
 * Makes this run's temp folder under `base`, points the temp variables at it, and returns the teardown that puts them
 * back and removes it. A run killed before its teardown leaves its folder; the next run removes it once its owner is gone.
 */
export function makeRunRoot(base: string): () => void {
  for (const name of readdirSync(base)) {
    const pid = new RegExp(`^${RUN_PREFIX}(\\d+)-`).exec(name)?.[1];
    if (pid && !alive(Number(pid))) rmSync(join(base, name), { recursive: true, force: true, maxRetries: 3 });
  }
  const root = mkdtempSync(join(base, `${RUN_PREFIX}${process.pid}-`));
  const before = VARS.map((k) => process.env[k]);
  for (const k of VARS) process.env[k] = root;
  return () => {
    VARS.forEach((k, i) => { if (before[i] === undefined) delete process.env[k]; else process.env[k] = before[i]; });
    // a child that has only just exited can hold a file a moment longer on Windows
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    if (existsSync(root)) throw new Error(`this run's temp folder ${root} could not be removed: something still holds it`);
  };
}

/**
 * Clears every GIT_* variable from this process, before any test file loads, so no git a test starts inherits them, and
 * returns the teardown that puts them back. A commit hook sets GIT_DIR and GIT_INDEX_FILE for the tests it runs; a test's
 * `git init` and `git commit` in a temp folder then wrote to the real repository: two commits on its branch, its index
 * emptied, core.bare set in the main checkout. Cleared here, there is nothing for any test to remember.
 */
export function clearGitEnv(): () => void {
  const kept = Object.entries(process.env).filter(([k]) => k.startsWith("GIT_"));
  for (const [k] of kept) delete process.env[k];
  return () => { for (const [k, v] of kept) process.env[k] = v; };
}

export default function setup() {
  const putBack = clearGitEnv(), removeRoot = makeRunRoot(tmpdir());
  return () => { removeRoot(); putBack(); };
}
