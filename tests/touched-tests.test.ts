// WHICH TESTS A CHANGE CAN TURN RED (scripts/touched_tests.py), asked before the full pre-commit check: the full check
// refused two changes over tests their author had not thought of, a sweep of the whole repo and a source check in a file about
// something else.
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

const REPO = join(import.meta.dirname, "..");
function touched(changed: string[], tests: Record<string, string>, modules: Record<string, string> = {}): string[] {
  const r = spawnSync(PYTHON, ["-c", "import json, sys, touched_tests as t; print(json.dumps(t.touched(*json.load(sys.stdin.buffer))))"],
    { cwd: join(REPO, "scripts"), encoding: "utf8", input: JSON.stringify([changed, tests, modules]), timeout: 20_000 });
  expect(r.stderr).toBe("");
  return JSON.parse(r.stdout);
}

describe("the tests a change can turn red", () => {
  it("are those that import the changed file, name it, or are changed themselves; not one of a like name", () => {
    const tests = {
      "tests/a.test.ts": 'import { x } from "../src/web/pace";',
      "tests/b.test.ts": 'readFileSync(join(REPO, "src", "web", "pace.ts"))',
      "tests/c.test.ts": "nothing of it",
      "tests/d.test.ts": 'import { y } from "../src/server/pace"; read("space.ts"); read("pace.tsx")',
      "tests/e.test.ts": 'spawnSync(PYTHON, ["-c", "import json, colony_cost as c"])',
      "tests/f.test.ts": 'spawnSync(PYTHON, ["-c", "from colony_cost import drm_of"])',
    };
    expect(touched(["src/web/pace.ts", "tests/c.test.ts"], tests)).toEqual(["tests/a.test.ts", "tests/b.test.ts", "tests/c.test.ts"]);
    expect(touched(["scripts/colony_cost.py"], tests)).toEqual(["tests/e.test.ts", "tests/f.test.ts"]);
  });
  it("and those that reach it through other modules, however far, round a loop of them too", () => {
    const modules = {
      "src/web/clock.ts": 'import { w } from "./world"; import type { P } from "./preroll";',
      "src/web/preroll.ts": 'import { c } from "./clock";',
      "src/web/heat.ts": 'import { b } from "./bands";',
    };
    const tests = { "tests/a.test.ts": 'import { p } from "../src/web/preroll"', "tests/b.test.ts": 'import { h } from "../src/web/heat"' };
    expect(touched(["src/web/world.ts"], tests, modules)).toEqual(["tests/a.test.ts"]);
  });
  it("and every one that sweeps the repo, itself or by a helper of the tests, whatever changed; none when nothing did", () => {
    const tests = {
      "tests/a.test.ts": "for (const f of readdirSync(dir)) check(f)", "tests/b.test.ts": 'git(["ls-files", "-z"])',
      "tests/c.test.ts": 'import { all } from "./repo-files"', "tests/d.test.ts": 'import { logs } from "../src/server/peer"',
    };
    const modules = { "tests/repo-files.ts": 'git(["ls-files"])', "src/server/peer.ts": "readdirSync(d)" };
    expect(touched(["src/server/fold.ts"], tests, modules)).toEqual(["tests/a.test.ts", "tests/b.test.ts", "tests/c.test.ts"]);
    expect(touched([], tests, modules)).toEqual([]);
  });
  it("hold the ones that read a changed file as text, whatever they import", () => {
    const real = Object.fromEntries(readdirSync(join(REPO, "tests")).filter((n) => n.endsWith(".test.ts")).map((n) => [`tests/${n}`, readFileSync(join(REPO, "tests", n), "utf8")]));
    const of = (f: string) => touched([f], real);
    expect(of("src/server/declared.ts")).toEqual(expect.arrayContaining(["tests/comment-who-when.test.ts", "tests/disk-calls.test.ts", "tests/shell-outs.test.ts"]));
    expect(of("src/web/colony.ts")).toContain("tests/worm.test.ts");
  });
  it("are found for what is staged, a renamed file by its old name too; a run refuses while a change is not staged", () => {
    const repo = mkdtempSync(join(tmpdir(), "tni-touched-"));
    for (const d of ["src", "tests", "scripts"]) mkdirSync(join(repo, d));
    cpSync(join(REPO, "scripts", "touched_tests.py"), join(repo, "scripts", "touched_tests.py"));
    const git = (...a: string[]) => expect(spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=none", ...a], { cwd: repo, encoding: "utf8" }).status, a.join(" ")).toBe(0);
    const ask = (...a: string[]) => { const r = spawnSync(PYTHON, [join(repo, "scripts", "touched_tests.py"), ...a], { cwd: repo, encoding: "utf8", timeout: 20_000 }); return { status: r.status, out: r.stdout.trim().split(/\r?\n/), err: r.stderr }; };
    writeFileSync(join(repo, "src", "old.ts"), "export const a = 1;\nexport const b = 2;\n");
    writeFileSync(join(repo, "tests", "x.test.ts"), 'import { a } from "../src/old";');
    git("init", "-q"); git("add", "."); git("commit", "-q", "-m", "one");
    expect(ask().status).toBe(2);
    renameSync(join(repo, "src", "old.ts"), join(repo, "src", "new.ts")); git("add", "-A");
    expect(ask()).toMatchObject({ status: 0, out: ["1 of 1 test files, for 2 staged files", "tests/x.test.ts"] });
    writeFileSync(join(repo, "src", "new.ts"), "export const a = 3;\n");
    expect(ask("--run")).toMatchObject({ status: 2, err: expect.stringContaining("src/new.ts") });
  });
});
