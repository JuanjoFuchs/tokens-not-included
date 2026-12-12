// COLD BOOT'S COMMAND LINE: a run starts a server, a gatherer and a browser, so a flag the script doesn't know, --help
// included, is answered with its usage and nothing is run. The checkout given is an empty folder: a build that ignored the
// flag would stop there at "not built", so these runs can never boot anything, fixed or not.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { PYTHON } from "./python";

const SCRIPTS = join(__dirname, "..", "scripts");
const EMPTY = mkdtempSync(join(tmpdir(), "cold-flags-"));
afterAll(() => rmSync(EMPTY, { recursive: true, force: true }));

function run(...argv: string[]) {
  return spawnSync(PYTHON, ["cold_boot.py", "--checkout", EMPTY, ...argv], { cwd: SCRIPTS, encoding: "utf8", timeout: 30_000 });
}

function check(argv: string[]) {
  const code = `import sys, json; given = json.loads(sys.argv[1]); sys.argv = ["cold_boot.py"]; import cold_boot as c; print(json.dumps(c.flag_error(given)))`;
  const r = spawnSync(PYTHON, ["-c", code, JSON.stringify(argv)], { cwd: SCRIPTS, encoding: "utf8", timeout: 30_000 });
  expect(r.stderr).toBe("");
  return JSON.parse(r.stdout);
}

describe("cold_boot.py's command line", () => {
  it("--help prints the usage and runs nothing", () => {
    const r = run("--help");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("Usage: python scripts/cold_boot.py");
    expect(r.stderr).not.toContain("refused");
  });
  it("an unknown flag is refused by name, with the usage, before the build is looked at", () => {
    const r = run("--phnoe");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("unknown argument --phnoe");
    expect(r.stderr).toContain("Usage: python scripts/cold_boot.py");
    expect(r.stderr).not.toContain("not built");
  });
  it("a value flag with no value or one it can't read is refused with the usage, never a traceback", () => {
    for (const [argv, why] of [[["--runs"], "--runs needs a value"], [["--runs", "--phone"], "--runs needs a value"],
                                [["--runs", "abc"], "--runs needs a whole number, not abc"], [["--tail", "x"], "--tail needs a number, not x"]] as const) {
      const r = run(...argv);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain(`refused: ${why}`);
      expect(r.stderr).toContain("Usage: python scripts/cold_boot.py");
      expect(r.stderr).not.toContain("Traceback");
    }
  });
  it("every flag the usage names is taken, and a value flag with no value is refused", () => {
    expect(check(["--checkout", "x", "--runs", "3", "--port", "1", "--agents-port", "2", "--label", "l", "--phone", "--live",
      "--stills", "3", "--stills-dir", "d", "--idle", "--cpu-only", "--trace", "t", "--trace-tail", "2", "--tail", "1"])).toBeNull();
    expect(check(["--runs"])).toBe("--runs needs a value");
    expect(check(["--runs", "--phone"])).toBe("--runs needs a value");
    expect(check(["help"])).toBe("unknown argument help");
  });
});
