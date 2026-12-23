// THE PLANT RUNNER (scripts/plant.py): a check counts only once it has gone red on the fault it guards, against a green
// base, with the source restored byte for byte (CRLF included) after each plant.
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PLANT = join(__dirname, "..", "scripts", "plant.py");

function setup(plan: object[]) {
  const dir = mkdtempSync(join(tmpdir(), "tni-plant-"));
  writeFileSync(join(dir, "src.txt"), Buffer.from("keep\r\nguarded line\r\n"));
  writeFileSync(join(dir, "plan.json"), JSON.stringify(plan));
  // (the check: green while the guarded line is there)
  const check = [PYTHON, "-c", "import sys; sys.exit(0 if b'guarded line' in open('src.txt','rb').read() else 1)"];
  const r = spawnSync(PYTHON, [PLANT, "plan.json", "--", ...check], { cwd: dir, encoding: "utf8", timeout: 30_000 });
  return { r, out: JSON.parse(r.stdout.trim().split("\n").pop()!), src: readFileSync(join(dir, "src.txt")) };
}

describe("plant.py", () => {
  it("a plant the check catches: red, exit 0, the source restored as bytes", () => {
    const { r, out, src } = setup([{ name: "cut", file: "src.txt", find: "guarded line", replace: "gone" }]);
    expect(out).toEqual({ base: "green", plants: [{ name: "cut", red: true }], restored: true });
    expect(r.status).toBe(0);
    expect(src.equals(Buffer.from("keep\r\nguarded line\r\n"))).toBe(true);
  });
  // (two rules that back each other: either alone keeps the check green, so only a plant that takes both out proves the pair)
  it("a plant with edits carried along (and): all go in together, the check goes red, every file comes back as bytes", () => {
    const dir = mkdtempSync(join(tmpdir(), "tni-plant-and-"));
    writeFileSync(join(dir, "src.txt"), Buffer.from("keep\r\nguarded line\r\nsecond guard\r\n"));
    writeFileSync(join(dir, "b.txt"), Buffer.from("backup line\n"));
    writeFileSync(join(dir, "plan.json"), JSON.stringify([
      { name: "one alone", file: "src.txt", find: "guarded line", replace: "gone" },
      { name: "both", file: "src.txt", find: "guarded line", replace: "gone", and: [{ file: "b.txt", find: "backup line", replace: "gone" }] },
      { name: "two in one file", file: "src.txt", find: "guarded line", replace: "gone", and: [{ file: "src.txt", find: "second guard", replace: "gone" }, { file: "b.txt", find: "backup line", replace: "gone" }] },
    ]));
    const check = [PYTHON, "-c", "import sys; sys.exit(0 if b'guarded line' in open('src.txt','rb').read() or b'backup line' in open('b.txt','rb').read() else 1)"];
    const r = spawnSync(PYTHON, [PLANT, "plan.json", "--", ...check], { cwd: dir, encoding: "utf8", timeout: 30_000 });
    expect(JSON.parse(r.stdout.trim().split("\n").pop()!)).toEqual({ base: "green", restored: true,
      plants: [{ name: "one alone", red: false }, { name: "both", red: true }, { name: "two in one file", red: true }] });
    expect(readFileSync(join(dir, "src.txt")).equals(Buffer.from("keep\r\nguarded line\r\nsecond guard\r\n"))).toBe(true);
    expect(readFileSync(join(dir, "b.txt")).equals(Buffer.from("backup line\n"))).toBe(true);
  });
  it("an edit carried along whose find isn't there once: nothing run, exit 1", () => {
    const { r, out } = setup([{ name: "both", file: "src.txt", find: "guarded line", replace: "gone", and: [{ file: "src.txt", find: "nowhere", replace: "x" }] }]);
    expect([r.status, out.error]).toEqual([1, "both: find occurs 0 times in src.txt"]);
  });
  it("a plant the check misses: green, exit 1", () => {
    const { r, out } = setup([{ name: "miss", file: "src.txt", find: "keep", replace: "kept" }]);
    expect(out.plants).toEqual([{ name: "miss", red: false }]);
    expect(r.status).toBe(1);
  });
  // (found: a base red for a reason outside the code, a port another program held, printed only "base": "red", and the
  // command had to be run again, beside another's measurement, to read why)
  it("a red base: no plant run, exit 1, and what the command said is on stderr, whole", () => {
    const dir = mkdtempSync(join(tmpdir(), "tni-plant-"));
    writeFileSync(join(dir, "src.txt"), "guarded line\n");
    writeFileSync(join(dir, "plan.json"), JSON.stringify([{ name: "cut", file: "src.txt", find: "guarded line", replace: "gone" }]));
    const r = spawnSync(PYTHON, [PLANT, "plan.json", "--", PYTHON, "-c", "import sys; print('the port is taken'); print('second line', file=sys.stderr); sys.exit(1)"], { cwd: dir, encoding: "utf8", timeout: 30_000 });
    expect(JSON.parse(r.stdout.trim().split("\n").pop()!)).toEqual({ base: "red", plants: [], restored: true });
    expect(r.stderr).toContain("the port is taken");
    expect(r.stderr).toContain("second line");
    expect(r.status).toBe(1);
    expect(readFileSync(join(dir, "src.txt"), "utf8")).toBe("guarded line\n");
  });
  it("a find across lines, written with \\n, matches the CRLF file and plants with its endings", () => {
    const { r, out, src } = setup([{ name: "two lines", file: "src.txt", find: "keep\nguarded line", replace: "keep\ngone" }]);
    expect(out).toEqual({ base: "green", plants: [{ name: "two lines", red: true }], restored: true });
    expect(r.status).toBe(0);
    expect(src.equals(Buffer.from("keep\r\nguarded line\r\n"))).toBe(true);
  });
  // (B6 failed the run only through vitest's own report, every test green; a plant that names its
  // red tests counts only when each one shows as failed)
  // (`TEST`: the named test file as it stands, CRLF so its restore is seen as bytes. `runsFile`: whether the check reads
  // that file, as a runner would, and so fails once it is broken; `testFile`: what is there under its name, null for none)
  const TEST = Buffer.from("it guards the line\r\n");
  function named(redNames: string[], printed: string, { runsFile = true, testFile = TEST as Buffer | null } = {}) {
    const dir = mkdtempSync(join(tmpdir(), "tni-plant-"));
    writeFileSync(join(dir, "src.txt"), "guarded line\n");
    mkdirSync(join(dir, "tests"));
    if (testFile) writeFileSync(join(dir, "tests", "a.test.ts"), testFile);
    const reads = runsFile ? " and open('tests/a.test.ts','rb').read() == open('whole.bin','rb').read()" : "";
    writeFileSync(join(dir, "whole.bin"), TEST);
    writeFileSync(join(dir, "plan.json"), JSON.stringify([{ name: "cut", file: "src.txt", find: "guarded line", replace: "gone", red: redNames }]));
    // (what the failing check prints comes from a file: plant.py runs the command through cmd.exe on Windows, where a
    // ">" in the command line would be read as a redirect)
    writeFileSync(join(dir, "out.txt"), printed);
    const py = `import sys; ok = b'guarded line' in open('src.txt','rb').read()${reads}; ok or print(open('out.txt').read()); sys.exit(0 if ok else 1)`;
    const r = spawnSync(PYTHON, [PLANT, "plan.json", "--", PYTHON, "-c", py], { cwd: dir, encoding: "utf8", timeout: 30_000 });
    const left = testFile ? readFileSync(join(dir, "tests", "a.test.ts")) : null;
    return { r, out: JSON.parse(r.stdout.trim().split("\n").pop()!), left };
  }
  it("a plant that names its red test: red only when that test shows on a failure line", () => {
    const { r, out } = named(["tests/a.test.ts > guards the line"], " FAIL  tests/a.test.ts > guards the line");
    expect(out.plants).toEqual([{ name: "cut", red: true }]);
    expect(r.status).toBe(0);
  });
  it("a failing run whose named test never failed: not red, the test listed as missing, exit 1", () => {
    const { r, out } = named(["tests/a.test.ts > guards the line"], "Unhandled Rejection ... all tests passed");
    expect(out.plants).toEqual([{ name: "cut", red: false, missing: ["tests/a.test.ts > guards the line"] }]);
    expect(r.status).toBe(1);
  });
  // (found: a substring match let the file alone, or the front of another test's name, pass)
  it("only the whole name counts: the front of another failing test's name, or a name cut at its file, is missing", () => {
    const line = " FAIL  tests/a.test.ts > the line > guards the line";
    const front = named(["tests/a.test.ts > the line > guards"], line);
    expect(front.out.plants).toEqual([{ name: "cut", red: false, missing: ["tests/a.test.ts > the line > guards"] }]);
    expect(front.r.status).toBe(1);
    // (cut at its file, a name's first part is no file here: refused before anything runs)
    const cut = named(["a.test.ts > the line > guards the line"], line);
    expect(cut.out.error).toMatch(/red test file 'a\.test\.ts' is not a file here/);
    expect([cut.out.base, cut.r.status]).toEqual([null, 1]);
    expect(named(["tests/a.test.ts > the line > guards the line"], line).out.plants).toEqual([{ name: "cut", red: true }]);
  });
  // (a name is whole from its file on: one that starts inside a longer name's describe, after a space, ended the line
  // too, so the tail of another test's name counted as this one)
  it("a name starts at its file: the tail of a longer failing name, from a word inside its describe, never counts", () => {
    // (a tail whose first part is no file is refused before anything runs)
    const tail = named(["the line > guards"], " FAIL  tests/a.test.ts > holds the line > guards");
    expect(tail.out.error).toMatch(/red test file 'the line' is not a file here/);
    expect([tail.out.base, tail.r.status]).toEqual([null, 1]);
    // (and one that does start at a real file, inside another file's longer name, is missing: nothing before a name on
    // its FAIL line may hold a ">")
    const line = " FAIL  tests/b.test.ts > reads tests/a.test.ts > guards";
    const inside = named(["tests/a.test.ts > guards"], line);
    expect(inside.out.plants).toEqual([{ name: "cut", red: false, missing: ["tests/a.test.ts > guards"] }]);
    expect(inside.r.status).toBe(1);
    expect(named(["tests/a.test.ts > guards"], " FAIL  tests/a.test.ts > guards").out.plants).toEqual([{ name: "cut", red: true }]);
  });
  it("a named red that isn't a whole test name (no >) is refused before anything runs", () => {
    const { r, out } = named(["tests/a.test.ts"], " FAIL  tests/a.test.ts > guards the line");
    expect(out.error).toMatch(/red test 'tests\/a\.test\.ts' is not a whole name/);
    expect([out.base, r.status]).toEqual([null, 1]);
  });
  // (found: plants run under a config that leaves the named file out all stayed green, and read as all surviving)
  it("a named test file the command never runs: broken, the command stays green, so the run stops before any plant, exit 1", () => {
    const { r, out, left } = named(["tests/a.test.ts > guards the line"], " FAIL  tests/a.test.ts > guards the line", { runsFile: false });
    expect(out).toEqual({ base: "green", plants: [], restored: true, error: "tests/a.test.ts: the command stays green with this file broken, so it runs none of its tests" });
    expect(r.status).toBe(1);
    expect(left!.equals(TEST)).toBe(true);
  });
  it("a named test file the command runs is broken once and put back as bytes, then the plants run", () => {
    const { r, out, left } = named(["tests/a.test.ts > guards the line"], " FAIL  tests/a.test.ts > guards the line");
    expect(out).toEqual({ base: "green", plants: [{ name: "cut", red: true }], restored: true });
    expect(r.status).toBe(0);
    expect(left!.equals(TEST)).toBe(true);
  });
  it("a named test file that isn't there, or that holds a killed run's canary line, is refused before anything runs", () => {
    const gone = named(["tests/a.test.ts > guards the line"], "", { testFile: null });
    expect(gone.out.error).toMatch(/red test file 'tests\/a\.test\.ts' is not a file here/);
    expect([gone.out.base, gone.r.status]).toEqual([null, 1]);
    // (the mark is written in two pieces: whole in this file, plant.py would refuse to plant its own tests)
    const held = Buffer.concat([TEST, Buffer.from("\n)}] plant.py " + "canary: does the command run this file? [{(\n")]);
    const kept = named(["tests/a.test.ts > guards the line"], "", { testFile: held });
    expect(kept.out.error).toMatch(/red test file 'tests\/a\.test\.ts' still holds a killed run's canary line/);
    expect([kept.out.base, kept.r.status]).toEqual([null, 1]);
    expect(kept.left!.equals(held)).toBe(true);
  });
  // (a plan written on one base goes stale as the base moves: `--check` reads it against the tree and runs nothing)
  function checked(plant: object, test = "describe('the line', () => { it('guards the line', () => {}) })\n") {
    const dir = mkdtempSync(join(tmpdir(), "tni-plant-"));
    writeFileSync(join(dir, "src.txt"), "guarded line\n");
    mkdirSync(join(dir, "tests"));
    writeFileSync(join(dir, "tests", "a.test.ts"), test);
    writeFileSync(join(dir, "plan.json"), JSON.stringify([{ name: "cut", file: "src.txt", find: "guarded line", replace: "gone", red: ["tests/a.test.ts > the line > guards the line"], ...plant }]));
    const r = spawnSync(PYTHON, [PLANT, "--check", "plan.json"], { cwd: dir, encoding: "utf8", timeout: 30_000 });
    return { r, out: JSON.parse(r.stdout.trim().split("\n").pop()!), src: readFileSync(join(dir, "src.txt"), "utf8") };
  }
  it("--check, a plan that fits the tree: its plants counted, exit 0, with no command given and nothing written", () => {
    const { r, out, src } = checked({});
    expect(out).toEqual({ plants: 1 });
    expect(r.status).toBe(0);
    expect(src).toBe("guarded line\n");
  });
  it("--check, a find that is gone, a file that isn't there, or a name that isn't whole: the same refusal a run gives, exit 1", () => {
    for (const [plant, error] of [[{ find: "moved line" }, /cut: find occurs 0 times in src\.txt/], [{ file: "gone.txt" }, /cut: gone\.txt is not a file here/],
      [{ red: ["tests/a.test.ts"] }, /is not a whole name/], [{ red: ["tests/b.test.ts > the line > guards the line"] }, /red test file 'tests\/b\.test\.ts' is not a file here/]] as const) {
      const { r, out } = checked(plant);
      expect(out.error, JSON.stringify(plant)).toMatch(error);
      expect([out.plants, r.status]).toEqual([1, 1]);
    }
  });
  it("--check, a named red whose test or describe is no longer written in its file: listed as unseen, exit 1", () => {
    for (const test of ["describe('the line', () => { it('holds the line', () => {}) })\n", "describe('a line', () => { it('guards the line', () => {}) })\n"]) {
      const { r, out } = checked({}, test);
      expect(out, test).toEqual({ plants: 1, unseen: ["tests/a.test.ts > the line > guards the line"] });
      expect(r.status).toBe(1);
    }
  });
  it("a find that isn't there exactly once: nothing run, exit 1", () => {
    const { r, out } = setup([{ name: "absent", file: "src.txt", find: "nowhere", replace: "x" }]);
    expect(out.error).toMatch(/absent: find occurs 0 times/);
    expect(out.base).toBeNull();
    expect(r.status).toBe(1);
  });
});
