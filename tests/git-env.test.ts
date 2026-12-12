// A TEST RUN STARTED INSIDE A GIT HOOK NEVER WRITES TO THE REPOSITORY THAT RAN THE HOOK (tests/temp-root.ts, every tier's
// globalSetup). A commit hook sets GIT_DIR and GIT_INDEX_FILE for whatever it runs, and every git a test starts inherits
// them, so a test's `git init` and `git commit` in a temp folder would act on the repository being committed to. The setup clears every GIT_* before any test file loads, so
// there is nothing for a test to remember. Here: a nested run, started with a decoy repository's GIT_DIR and GIT_INDEX_FILE
// set as a hook sets them, whose one test runs git init, add and commit in a temp folder; the decoy must come out untouched.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8", env: clean }).trim();

describe("a test run inside a git hook leaves the hook's repository alone", () => {
  it("every tier's config runs tests/temp-root.ts as its globalSetup", () => {
    const configs = readdirSync(ROOT).filter((n) => /^vitest(\.\w+)?\.config\.ts$/.test(n));
    expect(configs.length).toBeGreaterThanOrEqual(5);
    for (const c of configs) expect(readFileSync(join(ROOT, c), "utf8"), c).toMatch(/globalSetup: \["tests\/temp-root\.ts"\]/);
  });

  it("this run itself carries no GIT_* variable", () => {
    expect(Object.keys(process.env).filter((k) => k.startsWith("GIT_"))).toEqual([]);
  });

  it("a nested run with a hook's GIT_DIR and GIT_INDEX_FILE set commits in its own temp repo, never the decoy's", () => {
    // (the decoy: a repository with one commit, standing in for the one whose hook runs the tests)
    const decoy = mkdtempSync(join(tmpdir(), "decoy-"));
    git(decoy, "init", "-q", "-b", "main");
    writeFileSync(join(decoy, "kept.txt"), "kept\n");
    git(decoy, "add", "-A");
    git(decoy, "commit", "-q", "-m", "decoy");
    const before = { head: git(decoy, "rev-parse", "HEAD"), index: git(decoy, "ls-files"), bare: git(decoy, "config", "core.bare") };
    // (the nested run: its own root and config, the real globalSetup, and one test doing what the clone-check test did)
    const nest = mkdtempSync(join(tmpdir(), "nest-"));
    writeFileSync(join(nest, "vitest.config.mjs"), `export default { test: { include: ["t.test.mjs"], globalSetup: [${JSON.stringify(join(ROOT, "tests", "temp-root.ts").replace(/\\/g, "/"))}] } };\n`);
    writeFileSync(join(nest, "t.test.mjs"), String.raw`
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
it("git in a temp folder", () => {
  const d = mkdtempSync(join(tmpdir(), "own-"));
  const g = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { cwd: d, encoding: "utf8" });
  g("init", "-q", "-b", "main"); writeFileSync(join(d, "a.txt"), "a"); g("add", "-A"); g("commit", "-q", "-m", "own");
  expect(g("rev-list", "--count", "HEAD").trim()).toBe("1");
});
`);
    const r = spawnSync(process.execPath, [join(ROOT, "node_modules", "vitest", "vitest.mjs"), "run", "--root", nest, "--config", join(nest, "vitest.config.mjs")],
      { cwd: nest, encoding: "utf8", timeout: 120_000, env: { ...clean, GIT_DIR: join(decoy, ".git"), GIT_INDEX_FILE: join(decoy, ".git", "index") } });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect({ head: git(decoy, "rev-parse", "HEAD"), index: git(decoy, "ls-files"), bare: git(decoy, "config", "core.bare") }).toEqual(before);
  }, 180_000);
});
