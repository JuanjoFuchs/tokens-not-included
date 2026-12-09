// A RIG NEVER REACHES THE LIVE GATHERER. A server started from a rebuilt checkout asks a gatherer of its own file to leave
// (src/server/replace.ts), so a rig server beside the live gatherer's port would stop it. Every script that starts a server
// or a gatherer gives it an agents port and a home or state of its own; the browser checks that drive "a server from this
// checkout" take a rig's URL and refuse the live one (scripts/rig_url.py), before a browser is even loaded.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPTS = join(__dirname, "..", "scripts");
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : /\.(py|ps1|mjs|ts)$/.test(n) ? [p] : [];
});
/** A line that starts the server or the gatherer: a launcher's call naming dist's main.js or agents.js on it. */
const LAUNCH = /(Popen|spawn|spawnSync|execFile|Invoke-CimMethod|Start-Process)\b.*\b(main|agents)\.js|\b(main|agents)\.js\b.*\b(Popen|spawn|Invoke-CimMethod)\b/;

describe("every script that starts a server or a gatherer gives it ports and a state of its own", () => {
  const starters = files(SCRIPTS).filter((p) => readFileSync(p, "utf8").split(/\r?\n/).some((l) => LAUNCH.test(l)));
  // (the ones every copy of the repo has, so the check holds something wherever it runs)
  it("finds the ones that do (so this holds something)", () => {
    expect(starters.map((p) => relative(SCRIPTS, p).replace(/\\/g, "/")).sort()).toEqual(expect.arrayContaining(["cold_boot.py", "e2e.py"]));
  });
  it("each sets TNI_AGENTS_PORT and a home or an agent-state file of its own", () => {
    for (const p of starters) {
      const src = readFileSync(p, "utf8");
      expect(src, relative(SCRIPTS, p)).toMatch(/TNI_AGENTS_PORT/);
      expect(src, relative(SCRIPTS, p)).toMatch(/\b(HOME|USERPROFILE|TNI_AGENT_STATE)\b/);
    }
  });
});

describe("the browser checks take a rig's URL and refuse the live one", () => {
  for (const name of ["parity.py", "fixture_render.py", "agents_check.py"]) {
    it(`${name}: its URL through rig_url, before the browser is loaded, with no live default`, () => {
      const src = readFileSync(join(SCRIPTS, name), "utf8");
      const guard = src.indexOf("URL = rig_url("), browser = src.indexOf("from playwright");
      expect([guard > 0, guard < browser]).toEqual([true, true]);
      expect(src).not.toMatch(/"http:\/\/127\.0\.0\.1:8790\/?"/);
    });
  }
});
