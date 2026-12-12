// THE HELD HEAT CARD'S STILL IS SHOT ON A SCENE THE TOOL MAKES UP (scripts/spike_still.py): a picture of an opened spike
// names files and commands, so each must be one the tool wrote, in a log the tool wrote, and never one of the owner's.
// Held here without a server or a browser: what the log holds, when its spike stands, which stills a run takes, and what
// the tool refuses.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

const REPO = join(import.meta.dirname, "..");

const tool = (...args: string[]) => spawnSync(PYTHON, [join(REPO, "scripts", "spike_still.py"), ...args], { encoding: "utf8" });
const plan = (...args: string[]) => { const r = tool("out", "--plan", ...args); expect(r.status, r.stderr).toBe(0); return JSON.parse(r.stdout); };

describe("the held heat card's still, planned", () => {
  it("the log is one agent's: an hour of small turns, then one turn that reads one log nine times and runs one test six", () => {
    const p = plan();
    expect([p.agent, p.prompts, p.reads_of_the_log, p.runs_of_the_test]).toEqual(["vega", 11, 9, 6]);
    // (nine reads at 9,000 tokens, six runs at 3,000, and the call left open at 500)
    expect(p.spike_tokens).toBe(99_500);
  });
  it("the spike is all inside one five minutes, settled over a minute before the page asks, after an hour to be usual against", () => {
    const p = plan(), s = (iso: string) => Date.parse(iso) / 1000, now = s("2020-03-21T12:00:00.000Z");
    expect(now - s(p.spike_from)).toBeLessThanOrEqual(180);
    expect(now - s(p.spike_to)).toBeGreaterThanOrEqual(100);
    expect(now - s(p.first)).toBe(3300);
  });
  it("one still for each size, each its own file, on the ports it was given", () => {
    const p = plan("--size", "1280x800", "--size", "390x844", "--port", "8797", "--agents-port", "8798");
    expect(p.sizes).toEqual([[1280, 800], [390, 844]]);
    expect(p.stills).toEqual(["heat-spike-1280x800.png", "heat-spike-390x844.png"]);
    expect(p.ports).toEqual([8797, 8798]);
    expect(plan().stills).toEqual(["heat-spike-1280x800.png"]);
  });
  it("refuses a size it cannot read, the same size twice, and no out folder", () => {
    for (const args of [["out", "--plan", "--size", "phone"], ["out", "--plan", "--size", "390x844", "--size", "390x844"], ["--plan"]]) {
      const r = tool(...args);
      expect(r.status, args.join(" ")).not.toBe(0);
      expect(r.stdout).toBe("");
    }
  });
});
