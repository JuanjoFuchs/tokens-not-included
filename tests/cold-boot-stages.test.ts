// A COLD BOOT'S STAGES (the app.js card): the page marks each stage once on its own
// clock (src/web/marks.ts), and scripts/cold_boot.py splits a run by them, so the browser run on the slot only measures.
// Checked here: a stage keeps its first mark, the two lists are one list, the page calls each mark once where its stage
// happens, and a run splits in the order its marks came. That each mark fires in a real page is the browser run's:
// cold_boot.py names each one it never saw (`missing`).
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";
import { mark, SHEET_PARTS, sheetSpan, STAGES } from "../src/web/marks";

const SCRIPTS = join(__dirname, "..", "scripts");
function py(expr: string) {
  const code = `import sys, json; sys.argv = ["cold_boot.py"]; import cold_boot as c; print(json.dumps(${expr}))`;
  const r = spawnSync(PYTHON, ["-c", code], { cwd: SCRIPTS, encoding: "utf8", timeout: 30_000 });
  expect(r.stderr).toBe("");
  return JSON.parse(r.stdout);
}

function fakePerf() {
  const made: { name: string; t: number }[] = [];
  let now = 0;
  return {
    made, tick: () => { now += 10; },
    mark: (name: string) => { made.push({ name, t: now }); return undefined as never; },
    getEntriesByName: (name: string) => made.filter((m) => m.name === name) as never,
  };
}

describe("the page's stage marks", () => {
  it("a stage is marked the first time only: a later call keeps the first", () => {
    const p = fakePerf();
    mark("world", p); p.tick(); mark("world", p); mark("agent", p);
    expect(p.made).toEqual([{ name: "tni:world", t: 0 }, { name: "tni:agent", t: 10 }]);
  });
  it("cold_boot.py reads the same stages the page marks", () => {
    expect(py("c.STAGES")).toEqual([...STAGES]);
  });
  // (the wiring, planted: a mark dropped from the page would only show as `missing` in a browser run on the slot)
  it("the page makes each mark once, at its stage", () => {
    const main = readFileSync(join(__dirname, "..", "src", "web", "main.ts"), "utf8");
    const colony = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
    const calls = [...(main + colony).matchAll(/\bmark\("(\w+)"\)/g)].map((m) => m[1]);
    // (the first sheet is marked on each of its two paths, the worker's and the bitmap's; whichever lands first keeps it;
    // and the first still sheet on each of its two: a character's own, and a generic look's through the book)
    expect([...calls].sort()).toEqual([...STAGES, "sheet", "still"].sort());
    expect(main).toMatch(/^mark\("run"\);$/m);                                        // (the script's first statement after its imports)
    expect(main).toMatch(/const roster = mountRoster\([^\n]*\r?\nmark\("bar"\);/);
    expect(main).toMatch(/world = next;\r?\n\s*mark\("world"\);/);
    // (boot-parallel: mount no longer waits behind the first world, so the first poll is awaited after it, before the mark)
    expect(main).toMatch(/view = await mount\([^\n]*\r?\nawait firstPoll;\r?\n[^\n]*\r?\nmark\("mounted"\);/);
    expect(main).toContain('void view.ready.then(() => { mark("floors"); })');
    expect(colony).toContain('.then((bm) => { sheetSpan("decode", url, t1, performance.now()); mark("sheet"); return landed(bm); });');
    expect(colony).toContain('.then((cv) => { sheetSpan("clean", url, t1, performance.now()); mark("sheet"); return landed(cv); })');
    // (the first agent whose art is ready: every agent is placed for its seat, `all`, and only those drawable are `placed`)
    expect(colony).toMatch(/const placed = all\.filter\(\(\[w\]\) => book\.drawable\(w\)\);\r?\n\s*if \(placed\.length\) mark\("agent"\);/);
    // (rest: when every floor sheet is in, on the same promise the first agent's placing waits behind)
    expect(colony).toMatch(/const restLoaded = [^\n]*\r?\n\s*\.then\(\(\) => Promise\.all\(Object\.entries\(want\)[^\n]*\r?\n\s*\.then\(\(\) => \{ mark\("rest"\); \}\);/);
    // (still: a character's own still sheet landing, and a generic look's still atlas landing through the book's load)
    expect(colony).toMatch(/T\[k\] = t;\r?\n\s*if \(t && k\.startsWith\("c-"\)\) mark\("still"\);/);
    expect(colony).toMatch(/new LookBook\([^;]*orNullAfter\(load\(n\), REST_LOAD_MS\)\.then\(\(t\) => \{ if \(t && n\.startsWith\("workers-"\)\) mark\("still"\); return t; \}\)/);
    // (applied: the last statement of the update that places agents, so the mark is its return)
    expect(colony).toMatch(/seen\.add\(w\.lane\);\r?\n\s*\}\r?\n\s*if \(placed\.length\) mark\("applied"\);[^\n]*\r?\n  \}\r?\n/);
    // (painted: right after the frame is drawn, once an agent is placed)
    expect(colony).toMatch(/renderer\.render\(scene, camera\);\r?\n\s*if \(anyoneDrawn\) mark\("painted"\);/);
  });
});

describe("cold_boot.py splits a run by its marks", () => {
  it("in the order they came, app.js first, each gap after the one before; the missing named", () => {
    // (the floors drawn before the first sheet is in: the page's order isn't the list's)
    const r = py(`c.split({"run": 1300.4, "world": 2600, "bar": 1900, "floors": 5000, "agent": 9000, "sheet": 8000, "rest": 8700, "still": 8200, "painted": 9250, "applied": 9100}, 1210.2)`);
    expect(r).toEqual({
      stages: { app: 1210, run: 1300, bar: 1900, world: 2600, floors: 5000, sheet: 8000, still: 8200, rest: 8700, agent: 9000, applied: 9100, painted: 9250 },
      gaps: { app: 1210, run: 90, bar: 600, world: 700, floors: 2400, sheet: 3000, still: 200, rest: 500, agent: 300, applied: 100, painted: 150 },
      missing: ["mounted"],
    });
    expect(Object.keys(r.stages)).toEqual(["app", "run", "bar", "world", "floors", "sheet", "still", "rest", "agent", "applied", "painted"]);
  });
  it("an old build with no marks: only app.js, every stage missing", () => {
    expect(py(`c.split({}, 6710)`)).toEqual({ stages: { app: 6710 }, gaps: { app: 6710 }, missing: [...STAGES] });
  });
  it("no app.js entry: the first mark's gap runs from navigation start", () => {
    expect(py(`c.split({"run": 50, "bar": 80}, None)["gaps"]`)).toEqual({ run: 50, bar: 30 });
  });
});

// EACH SHEET'S OWN TIME (marks.ts sheetSpan): a download, then a clean or a decode, one measure each, named by part and
// file; cold_boot.py says per part how many, the median and longest, and what was done before the first agent.
describe("a sheet's parts, measured", () => {
  it("one measure per part, named by its part and the sheet's file, from its start to its end", () => {
    const made: [string, { start: number; end: number }][] = [];
    const perf = { measure: (name: string, o: { start: number; end: number }) => { made.push([name, o]); return undefined as never; } };
    sheetSpan("fetch", "./cast/char-vega.webp", 100, 180, perf);
    sheetSpan("clean", "./art/workers-a.webp", 180, 420, perf);
    expect(made).toEqual([["tni:fetch:char-vega.webp", { start: 100, end: 180 }], ["tni:clean:workers-a.webp", { start: 180, end: 420 }]]);
    expect([...SHEET_PARTS]).toEqual(py("c.SHEET_PARTS"));
  });
  it("cold_boot.py sums them per part, and what the first agent waited for", () => {
    const spans = [["fetch", "a.webp", 100, 80], ["fetch", "b.webp", 100, 300], ["clean", "a.webp", 180, 240],
                   ["clean", "b.webp", 400, 900], ["decode", "c.webp", 120, 30]];
    expect(py(`c.sheets(${JSON.stringify(spans)}, 1000)`)).toEqual({
      fetch: { n: 2, median_ms: 190, max_ms: 300, max_file: "b.webp", before_agent: 2, last_end_before_agent: 400 },
      clean: { n: 2, median_ms: 570, max_ms: 900, max_file: "b.webp", before_agent: 1, last_end_before_agent: 420 },
      decode: { n: 1, median_ms: 30, max_ms: 30, max_file: "c.webp", before_agent: 1, last_end_before_agent: 150 },
    });
    expect(py(`c.sheets([], 1000)`)).toEqual({});
  });
});
