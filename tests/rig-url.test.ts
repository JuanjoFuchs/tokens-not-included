// THE BROWSER CHECKS REFUSE THE LIVE SERVER, AS PROGRAMS (scripts/rig_url.py; the source order is tests/rig-ports.test.ts):
// run against 8790, or with no URL, each exits 2 and says to start a rig, before it loads a browser, so this needs none.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

const SCRIPTS = join(__dirname, "..", "scripts");
const run = (script: string, args: string[], env: Record<string, string> = {}) =>
  spawnSync(PYTHON, [join(SCRIPTS, script), ...args], { encoding: "utf8", env: { ...process.env, ...env }, timeout: 30_000 });

describe("a browser check run against the live server, or none", () => {
  const cases: [string, string[], Record<string, string>][] = [
    ["parity.py", [], { TNI_URL: "http://127.0.0.1:8790/" }],
    ["parity.py", [], { TNI_URL: "" }],
    ["fixture_render.py", ["http://127.0.0.1:8790"], {}],
    ["fixture_render.py", [], {}],
    ["agents_check.py", ["http://127.0.0.1:8790/"], {}],
  ];
  for (const [script, args, env] of cases) {
    it(`${script} ${args.join(" ") || "(no url)"} ${env.TNI_URL !== undefined ? `TNI_URL=${env.TNI_URL || "(empty)"}` : ""}: exits 2, saying to start a rig`, () => {
      const r = run(script, args, env);
      expect([r.status, r.stderr]).toEqual([2, expect.stringMatching(/a rig server's URL is required, never the live server \(8790\)/)]);
    });
  }
});
