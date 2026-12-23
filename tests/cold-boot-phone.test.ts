// COLD BOOT ON A PHONE: on a local link bandwidth costs nothing, so sheet-ready's saving
// in bytes (7075 -> 5508 KB) can only show on a phone-like one. scripts/cold_boot.py --phone sets Lighthouse's mobile
// profile through CDP on each fresh context. Checked here: the flag is read, and the link is the profile's numbers.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

const SCRIPTS = join(__dirname, "..", "scripts");
function cold(...argv: string[]) {
  const code = `import sys, json; sys.argv = ["cold_boot.py", *json.loads(sys.argv[1])]; import cold_boot as c; `
    + `print(json.dumps({"phone": c.PHONE, "link": c.PHONE_LINK, "cpu": c.PHONE_CPU, "size": c.RUN_SIZE}))`;
  const r = spawnSync(PYTHON, ["-c", code, JSON.stringify(argv)], { cwd: SCRIPTS, encoding: "utf8", timeout: 30_000 });
  expect(r.stderr).toBe("");
  return JSON.parse(r.stdout);
}

describe("cold_boot.py --phone", () => {
  it("is off unless asked for, each run on a desktop-sized page", () => {
    expect(cold("--runs", "3")).toMatchObject({ phone: false, size: { width: 1920, height: 1080 } });
  });
  // (a phone run on a desktop-sized page asked for the full stills, never the phone's: a narrow frame's art)
  it("on, a phone-sized page with Lighthouse's mobile link and CPU: 390x844, 150 ms, 1.6 Mbit/s down, 750 kbit/s up, 4x", () => {
    expect(cold("--runs", "3", "--phone")).toEqual({ phone: true, cpu: 4, size: { width: 390, height: 844 },
      link: { offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 93_750 } });
  });
  it("every timed run's page is made at that size", () => {
    const src = readFileSync(join(SCRIPTS, "cold_boot.py"), "utf8");
    expect(src).toContain("ctx = b.new_context(viewport=RUN_SIZE)   # (a fresh context: nothing cached)");
    expect(src).not.toContain('ctx = b.new_context(viewport={"width": 1920, "height": 1080})   # (a fresh context');
  });
});
