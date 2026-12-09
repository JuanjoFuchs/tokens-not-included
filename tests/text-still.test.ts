// THE TEXT PLATE'S STILL IS SHOT ON A SCENE THE TOOL MAKES UP (scripts/text_still.py): a picture of the plate shows the
// text of a file, so the file must be one the tool wrote, in a log the tool wrote, and never one of the owner's. Held
// here without a server or a browser: what the log holds, what the written file's lines are, which stills a run takes,
// and what the tool refuses.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

const REPO = join(import.meta.dirname, "..");

const tool = (...args: string[]) => spawnSync(PYTHON, [join(REPO, "scripts", "text_still.py"), ...args], { encoding: "utf8" });
const plan = (...args: string[]) => { const r = tool("out", "--plan", ...args); expect(r.status, r.stderr).toBe(0); return JSON.parse(r.stdout); };

describe("the text plate's still, planned", () => {
  it("the log is an agent's name, a prompt and one Write left open, of 55 numbered made-up lines", () => {
    const p = plan();
    expect(p.kinds).toEqual(["agent-name", "user", "assistant"]);
    expect([p.agent, p.file, p.written_lines]).toEqual(["vega", "encoder_07.ts", 55]);
    expect(p.first).toMatch(/^\/\/ line 01 of 55: /);
    expect(p.last).toMatch(/^\/\/ line 55 of 55: /);
    expect(p.longest).toBeLessThan(100);
  });
  it("--wide makes every line long enough for the plate to cut, and --lines says how many", () => {
    const p = plan("--wide", "--lines", "12");
    expect(p.written_lines).toBe(12);
    expect(p.longest).toBeGreaterThan(140);
    expect(p.last).toMatch(/^\/\/ line 12 of 12: /);
  });
  it("one still for each size, each its own file, on the ports it was given", () => {
    const p = plan("--size", "390x844", "--size", "844x390", "--port", "8797", "--agents-port", "8798");
    expect(p.sizes).toEqual([[390, 844], [844, 390]]);
    expect(p.stills).toEqual(["text-plate-390x844.png", "text-plate-844x390.png"]);
    expect(p.ports).toEqual([8797, 8798]);
    expect(plan().stills).toEqual(["text-plate-1280x800.png"]);
  });
  it("refuses a size it cannot read, the same size twice, and no out folder", () => {
    for (const args of [["out", "--plan", "--size", "phone"], ["out", "--plan", "--size", "390x844", "--size", "390x844"], ["--plan"]]) {
      const r = tool(...args);
      expect(r.status, args.join(" ")).not.toBe(0);
      expect(r.stdout).toBe("");
    }
  });
});
