// OVERLAY 8'S SHARE OF A PINCH'S FRAMES (the phone measure decides whether the in-place path
// ships): scripts/power_frames.py plays a generated world whose every second reaches overlay 8 with the same pieces and new
// numbers, the case the in-place path is for. Checked here without a browser: its world is that, and its percentile reads
// as it says.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

const SCRIPTS = join(__dirname, "..", "scripts");
function py(expr: string) {
  const code = `import sys, json; sys.argv = ["power_frames.py"]; import power_frames as p; print(json.dumps(${expr}))`;
  const r = spawnSync(PYTHON, ["-c", code], { cwd: SCRIPTS, encoding: "utf8", timeout: 30_000 });
  expect(r.stderr).toBe("");
  return JSON.parse(r.stdout);
}

describe("power_frames.py", () => {
  it("its world: DOCS documents a second apart, every station drawing in each, the spend moving between them", () => {
    const docs = py("json.loads(p.world())") as { t: number; power: { stations: Record<string, { usd: number }> } }[];
    const n = py("p.DOCS") as number;
    expect(docs).toHaveLength(n);
    expect(docs.slice(1).every((d, i) => d.t - docs[i].t === 1)).toBe(true);
    const keys = Object.keys(docs[0].power.stations);
    expect(keys.length).toBeGreaterThan(10);
    expect(docs.every((d) => Object.keys(d.power.stations).join() === keys.join() && keys.every((k) => d.power.stations[k].usd > 0))).toBe(true);
    expect(docs[1].power.stations[keys[0]].usd).not.toBe(docs[0].power.stations[keys[0]].usd);
  });
  it("needs a server's URL, and never runs on the live server (8790): it exits 2 before any browser starts", () => {
    expect(py(`[p.refused(None) is not None, p.refused("http://127.0.0.1:8790/") is not None, p.refused("http://127.0.0.1:8790") is not None, p.refused("http://127.0.0.1:8786/")]`))
      .toEqual([true, true, true, null]);
    const r = spawnSync(PYTHON, ["power_frames.py"], { cwd: SCRIPTS, encoding: "utf8", timeout: 30_000 });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/URL is required/);
  });
  // (its frame record was window.__frames, the name colony.ts keeps its frame counter under for shot.py,
  // and the counter's 0 overwrote it as the colony mounted: the first sweep read a number and stopped)
  it("the names it sets on the page are its own, never one the page sets", () => {
    const read = (f: string) => readFileSync(join(__dirname, "..", f), "utf8");
    // (an assignment, never a comparison: `window.__ready === true` is a read)
    const page = new Set([...`${read("src/web/colony.ts")}\n${read("src/web/main.ts")}`.matchAll(/(?:\bw_|window|\(window as any\))\.(__\w+)\s*(?:=(?!=)|\+\+)/g)].map((m) => m[1]));
    const own = [...read("scripts/power_frames.py").matchAll(/window\.(__\w+)\s*=(?!=)/g)].map((m) => m[1]);
    expect(page.has("__frames"), "the page's own frame counter").toBe(true);
    expect(own.length).toBeGreaterThan(0);
    expect(own.filter((n) => page.has(n))).toEqual([]);
  });
  it("a percentile is the value at that share of the sorted frames, none for no frames", () => {
    expect(py("[p.pct([10, 40, 20, 30], 0.5), p.pct([1] * 19 + [100], 0.95), p.pct([], 0.95)]")).toEqual([30, 100, null]);
  });
});
