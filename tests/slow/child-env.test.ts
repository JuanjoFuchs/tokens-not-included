// THE STAND-IN COMMANDS THE SLOW TESTS PUT ON A CHILD'S PATH (../child-env.ts), run for real on the system this runs on,
// so in the slow tier with the tests that use them (each case starts a process, and the fast tier is pure logic):
// found by name through the PATH the helper builds, as the gatherer finds `command-bridge`, and answering what the test
// asked of them. A stand-in written for one system only (a `.cmd` file, a PATH of `C:\Windows\System32`) was never found
// on another, and the tests using it failed there without the code under test being wrong.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { bridgeStandIn, childEnv, childPath, standIn } from "../child-env";

const WIN = process.platform === "win32";
const root = mkdtempSync(join(tmpdir(), "tni-child-env-"));
afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
/** `name` run as a child with only the helper's environment: by the shell on Windows, as the server runs a `.cmd`. */
const run = (name: string, dir: string) => spawnSync(name, ["status"], { env: childEnv(root, dir), shell: WIN, encoding: "utf8", windowsHide: true, timeout: 20_000 });

describe("a test child's environment", () => {
  it("its PATH is the test's folders first, then the system's own, which are there on this system", () => {
    const dirs = childPath("first", "second").split(delimiter);
    expect(dirs.slice(0, 2)).toEqual(["first", "second"]);
    expect(dirs.length).toBeGreaterThan(2);
    for (const d of dirs.slice(2)) expect(existsSync(d), d).toBe(true);
    expect(childEnv(root, "first")).toMatchObject({ PATH: childPath("first"), HOME: root, USERPROFILE: root });
  });

  it("a stand-in command is found by its name on that PATH and runs its script, which gets the arguments", () => {
    const dir = join(root, "plain"), script = join(root, "args.cjs");
    writeFileSync(script, `console.log("ran " + process.argv.slice(2).join(","));\n`);
    standIn(dir, "some-tool", script);
    const r = run("some-tool", dir);
    expect([r.status, r.stdout.trim()], r.stderr).toEqual([0, "ran status"]);
  });
  it("its exit code is its script's", () => {
    const dir = join(root, "fails"), script = join(root, "fails.cjs");
    writeFileSync(script, `process.exit(3);\n`);
    standIn(dir, "some-tool", script);
    expect(run("some-tool", dir).status).toBe(3);
  });

  // (THE DELAY, BY THE STAND-IN'S OWN CLOCK FROM ITS OWN START: a process's start on a busy machine is longer than a short
  // delay, so a bound from the test's clock stayed green with the delay taken out, and one against a twin started beside it
  // went red when the twin's start ran slow)
  it("the Command Bridge stand-in says where it is, in the one line the search reads, after the delay it was given", async () => {
    const dir = bridgeStandIn(join(root, "bridge"), "http://127.0.0.1:4321/?token=x", 1.5);
    const out = await new Promise<string>((ok, no) => {
      const p = spawn("command-bridge", ["status"], { env: childEnv(root, dir), shell: WIN, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
      let s = "";
      p.stdout!.on("data", (b) => { s += String(b); });
      p.once("error", no).once("close", () => ok(s));
    });
    expect(JSON.parse(out)).toEqual({ url: "http://127.0.0.1:4321/?token=x" });
    // (a timer's due time is a whole millisecond, so it may fire up to 1 ms before the fractional clock says it was given)
    expect(Number(readFileSync(join(dir, "waited-ms"), "utf8"))).toBeGreaterThanOrEqual(1499);
  }, 60_000);
});
