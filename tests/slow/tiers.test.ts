// A NAMED FILE THAT A TIER DOESN'T HOLD FAILS, NEVER PASSES WITH NOTHING RUN: vitest.slow.config.ts excludes
// tests/slow/contract.test.ts (it runs alone in its own tier) and had `passWithNoTests`, so `vitest run --config
// vitest.slow.config.ts tests/slow/contract.test.ts` printed "No test files found" and exited 0: a check that ran nothing
// read as green (hit twice). Each tier, asked for a file it doesn't hold, must exit non-zero.
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const VITEST = join(REPO, "node_modules", "vitest", "vitest.mjs");
const CONFIGS = ["vitest.config.ts", "vitest.python.config.ts", "vitest.slow.config.ts", "vitest.contract.config.ts", "vitest.timing.config.ts"];

/** `vitest run --config <config> <file>` from the repo: its exit code and what it printed. */
function run(config: string, file: string) {
  const r = spawnSync(process.execPath, [VITEST, "run", "--config", config, file], { cwd: REPO, encoding: "utf8", timeout: 60_000 });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

describe("a tier asked for a file it doesn't hold fails", () => {
  it("the slow tier, asked for the contract tier's file", () => {
    const r = run("vitest.slow.config.ts", "tests/slow/contract.test.ts");
    expect(r.out).toContain("No test files found");
    expect(r.code, r.out).toBeGreaterThan(0);
  }, 90_000);
  // (ITS OWN EXIT, AND ITS OWN WORD: a run this test's timeout killed has no exit code at all, which is "not 0" too, and
  // passed for a tier that had refused; the code is a number above 0, and vitest says it found no file)
  for (const config of CONFIGS) {
    it(`${config}, asked for a file that doesn't exist`, () => {
      const r = run(config, "tests/no-such-file-anywhere.test.ts");
      expect(r.out).toContain("No test files found");
      expect(r.code, r.out).toBeGreaterThan(0);
    }, 90_000);
  }
});

// EVERY TIER KEEPS ITS TEMP FOLDERS IN ONE FOLDER IT REMOVES (tests/temp-root.ts): a tier without it leaves its tests'
// folders, and the programs they start, in the system temp, which is how about 99,000 of them filled the disk
describe("every tier runs with the run's own temp folder", () => {
  for (const config of CONFIGS) {
    it(config, async () => {
      const c = (await import(pathToFileURL(join(REPO, config)).href)).default as { test?: { globalSetup?: string | string[] } };
      expect([c.test?.globalSetup ?? []].flat()).toContain("tests/temp-root.ts");
    });
  }
});
