// A RUN LEAVES NOTHING IN THE SYSTEM TEMP (tests/temp-root.ts): every temp folder a test or its children make lands in the
// run's own folder, the run removes that folder at its end, and a folder left by a run that was killed goes at the next run.
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeRunRoot, RUN_PREFIX } from "./temp-root";

/** A process id nothing runs under. */
const DEAD_PID = 2_147_483_646;

describe("a test run keeps its temp folders in a folder of its own", () => {
  it("a temp folder a test makes is inside the run's folder, not the system temp", () => {
    const made = mkdtempSync(join(tmpdir(), "tni-probe-"));
    expect(basename(dirname(made))).toMatch(new RegExp(`^${RUN_PREFIX}\\d+-`));
  });

  it("the programs a test starts are pointed at the run's folder too", () => {
    for (const k of ["TEMP", "TMP", "TMPDIR"]) expect(process.env[k], k).toBe(tmpdir());
  });

  it("the run's folder, and whatever is in it, is gone when the run ends", () => {
    const base = mkdtempSync(join(tmpdir(), "base-")), outer = process.env.TEMP;
    const teardown = makeRunRoot(base);
    const root = process.env.TEMP!;
    mkdirSync(join(root, "tni-left", "deep"), { recursive: true });
    writeFileSync(join(root, "tni-left", "deep", "f.json"), "{}");
    teardown();
    expect(existsSync(root)).toBe(false);
    expect(process.env.TEMP).toBe(outer);
  });

  it("a folder left by a run that was killed goes at the next run; a live run's stays", () => {
    const base = mkdtempSync(join(tmpdir(), "base-"));
    const dead = join(base, `${RUN_PREFIX}${DEAD_PID}-abc`), live = join(base, `${RUN_PREFIX}${process.pid}-abc`);
    mkdirSync(join(dead, "tni-x"), { recursive: true });
    mkdirSync(live);
    makeRunRoot(base)();
    expect(existsSync(dead)).toBe(false);
    expect(existsSync(live)).toBe(true);
  });
});
