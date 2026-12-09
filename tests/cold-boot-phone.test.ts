// COLD BOOT ON A PHONE: on a local link bandwidth costs nothing, so sheet-ready's saving
// in bytes (7075 -> 5508 KB) can only show on a phone-like one. scripts/cold_boot.py --phone sets Lighthouse's mobile
// profile through CDP on each fresh context. Checked here: the flag is read, and the link is the profile's numbers.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

const SCRIPTS = join(__dirname, "..", "scripts");
function cold(...argv: string[]) {
  const code = `import sys, json; sys.argv = ["cold_boot.py", *json.loads(sys.argv[1])]; import cold_boot as c; `
    + `print(json.dumps({"phone": c.PHONE, "link": c.PHONE_LINK, "cpu": c.PHONE_CPU}))`;
  const r = spawnSync(PYTHON, ["-c", code, JSON.stringify(argv)], { cwd: SCRIPTS, encoding: "utf8", timeout: 30_000 });
  expect(r.stderr).toBe("");
  return JSON.parse(r.stdout);
}

describe("cold_boot.py --phone", () => {
  it("is off unless asked for", () => {
    expect(cold("--runs", "3").phone).toBe(false);
  });
  it("on, with Lighthouse's mobile link and CPU: 150 ms, 1.6 Mbit/s down, 750 kbit/s up, 4x", () => {
    expect(cold("--runs", "3", "--phone")).toEqual({ phone: true, cpu: 4,
      link: { offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 93_750 } });
  });
});
