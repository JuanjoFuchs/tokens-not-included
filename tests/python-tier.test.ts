// THE FAST TESTS THAT START PYTHON RUN IN THEIR OWN TIER, A FEW AT A TIME, AFTER THE REST (tests/python-tier.ts).
// Checked here: which files they are is what they do, the fast tier holds none of them, the Python tier
// holds them all at two workers, and `npm test` and the hook run it right after the fast tier.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import fast from "../vitest.config";
import python from "../vitest.python.config";
import { readdirSync } from "node:fs";
import { BARE_PYTHON, PYTHON_WORKERS, pythonFiles, STARTS_PYTHON } from "./python-tier";

const REPO = join(__dirname, "..");
const files = pythonFiles(REPO);

describe("the Python tier", () => {
  // (the examples are put together at run time: written whole, this file's own text would start Python by the pattern, and
  // the tier would take the guard itself out of the fast tier, as the first run of it did)
  const PY = "py" + "thon", CONST = "PY" + "THON";
  it("a file that starts Python, by what it does: spawn or spawnSync of python, not node or another program", () => {
    expect(STARTS_PYTHON.test(`spawnSync("${PY}", ["-c", code])`)).toBe(true);
    expect(STARTS_PYTHON.test(`const r = spawn('${PY}', [script])`)).toBe(true);
    expect(STARTS_PYTHON.test(`JSON.parse(execFileSync("${PY}", ["-c", py]))`)).toBe(true);
    expect(STARTS_PYTHON.test(`execFile('${PY}', [script], cb)`)).toBe(true);
    expect(STARTS_PYTHON.test(`execSync("${PY} scripts/x.py --once")`)).toBe(true);
    expect(STARTS_PYTHON.test(`exec(\`${PY} -c "print(1)"\`)`)).toBe(true);
    expect(STARTS_PYTHON.test(`spawnSync(process.execPath, [VITEST])`)).toBe(false);
    expect(STARTS_PYTHON.test(`spawnSync("node", ["x.js"])`)).toBe(false);
    expect(STARTS_PYTHON.test(`execSync("git log")`)).toBe(false);
    expect(STARTS_PYTHON.test(`spawnSync(${CONST}, ["-c", code])`)).toBe(true);
    expect(STARTS_PYTHON.test(`execFileSync(${CONST}, [script])`)).toBe(true);
  });
  // (macOS and most Linux have only python3: every test starts it as PYTHON, ./python.ts, which picks the name)
  it("no test starts Python by a name of its own, only as PYTHON", () => {
    expect(BARE_PYTHON.test(`spawnSync("${PY}", ["-c", code])`)).toBe(true);
    expect(BARE_PYTHON.test(`spawn('${PY}3', [script])`)).toBe(true);
    expect(BARE_PYTHON.test(`spawnSync(${CONST}, ["-c", code])`)).toBe(false);
    const tests = (dir: string): string[] => readdirSync(join(REPO, dir), { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? (e.name === "fixtures" ? [] : tests(`${dir}/${e.name}`)) : e.name.endsWith(".ts") ? [`${dir}/${e.name}`] : []);
    const bare = tests("tests").filter((f) => f !== "tests/python-tier.ts" && BARE_PYTHON.test(readFileSync(join(REPO, f), "utf8")));
    expect(bare).toEqual([]);
  });
  // (only files the public copy ships too: the others that timed out under the commit hooks are left out of it, spec 006)
  it("holds the ones that timed out under the commit hooks, the ones that start it by execFileSync, and every other", () => {
    for (const f of ["cold-boot-stages", "cold-boot-phone", "agents-check-jumps", "loop-body"])
      expect(files).toContain(`tests/${f}.test.ts`);
    expect(files).not.toContain("tests/python-tier.test.ts");
  });
  it("the fast tier holds none of them; the Python tier holds every one, two at a time, with the fast tier's setup and limit", () => {
    const t = (c: unknown) => (c as { test: Record<string, unknown> }).test;
    for (const f of files) expect(t(fast).exclude as string[], f).toContain(f);
    expect(t(python).include).toEqual(files);
    expect([t(python).maxWorkers, PYTHON_WORKERS]).toEqual([2, 2]);
    expect(t(python).setupFiles).toEqual(t(fast).setupFiles);
    expect(t(python).testTimeout).toBe(t(fast).testTimeout);
  });
  it("npm test, npm run check and npm run check:full run it right after the fast tier", () => {
    const s = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")).scripts;
    expect(s.test).toBe("vitest run && vitest run --config vitest.python.config.ts");
    expect(s.check).toMatch(/^vitest run && vitest run --config vitest\.python\.config\.ts && /);
    expect(s["check:full"]).toMatch(/^vitest run && vitest run --config vitest\.python\.config\.ts && vitest run --config vitest\.slow\.config\.ts/);
  });
  // (`check` is what any clone can run, on any system: the public hook runs it. `check:full` adds the tiers that start real
  // programs, time them and replay contracts, which assume Windows; it runs on the merged tree before main moves)
  it("check runs no tier that starts a real program, times one or replays a contract; check:full runs them all", () => {
    const s = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")).scripts;
    for (const tier of ["slow", "timing", "contract"]) {
      expect(s.check).not.toContain(`vitest.${tier}.config.ts`);
      expect(s["check:full"]).toContain(`vitest.${tier}.config.ts`);
    }
    for (const c of [s.check, s["check:full"]]) expect(c).toMatch(/&& tsc --noEmit$/);
  });
});
