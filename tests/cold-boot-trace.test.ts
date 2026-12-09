// A COLD BOOT'S TRACE (scripts/cold_boot.py --trace, --trace-tail): the first run's Chromium
// trace with what scripts/trace_readbacks.py needs to name a readback (the page's own marks, the timeline, the JS sampling
// profile, the GPU's events), kept a while past the last agent so the picture record's first image is in it.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

const SCRIPTS = join(__dirname, "..", "scripts");
function py(argv: string[], expr: string) {
  const code = `import sys, json; sys.argv = ${JSON.stringify(["cold_boot.py", ...argv])}; import cold_boot as c; print(json.dumps(${expr}))`;
  const r = spawnSync(PYTHON, ["-c", code], { cwd: SCRIPTS, encoding: "utf8", timeout: 30_000 });
  expect(r.stderr).toBe("");
  return JSON.parse(r.stdout);
}

describe("cold_boot.py's probe counts the record's pictures", () => {
  // (the live proof that the picture record waits for the first agent; the probe runs in a VM with a stand-in
  // clock, frames and view, and the record's own call goes through the view, as frames.ts makes it)
  it("wraps the view's capture() once it exists: each call is a picture at that moment, and still hands back the canvas", () => {
    let now = 0;
    const frames: (() => void)[] = [];
    const ctx: Record<string, any> = { performance: { now: () => now }, requestAnimationFrame: (f: () => void) => { frames.push(f); } };
    ctx.window = ctx;
    runInNewContext(py([], "c.PROBE"), ctx);
    const step = () => frames.splice(0).forEach((f) => f());
    step();                                                                   // (no view yet)
    const canvas = { width: 1 }, view = { snapshot: () => ({ workers: [] as unknown[] }), capture: () => canvas };
    ctx.__tni = view;
    now = 100; step();                                                        // (the view exists)
    now = 1100; expect(view.capture()).toBe(canvas);                         // (the record's call, through the view)
    now = 6100; view.capture();
    expect(ctx.__cold.pictures).toEqual([1100, 6100]);
    expect(ctx.__cold.boot).toBe(100);
  });
  it("each run's row says when they were taken, and --tail waits for them", () => {
    expect(py(["--tail", "8"], "c.TAIL_S")).toBe(8);
    const src = readFileSync(join(SCRIPTS, "cold_boot.py"), "utf8");
    expect(src).toContain('"pictures_ms": [round(x) for x in m.get("pictures") or []],');
    expect(src.replace(/\r\n/g, "\n")).toMatch(/\n\s+elif TAIL_S > 0:\n\s+page\.wait_for_timeout\(TAIL_S \* 1000\)\n\s+m = page\.evaluate\("window\.__cold"\)/);
  });
});

describe("cold_boot.py --trace", () => {
  it("off by default; on, the file and the tail as given", () => {
    expect(py([], "[c.TRACE, c.TRACE_TAIL_S]")).toEqual([null, 0]);
    expect(py(["--trace", "t.json", "--trace-tail", "6"], "[c.TRACE, c.TRACE_TAIL_S]")).toEqual(["t.json", 6]);
  });
  it("records what trace_readbacks.py reads: the page's marks, the sampling profile, the timeline, the GPU", () => {
    expect(py([], "c.TRACE_CATEGORIES")).toEqual(expect.arrayContaining(["blink.user_timing", "disabled-by-default-v8.cpu_profiler", "devtools.timeline", "gpu"]));
  });
  it("traces the first run only, from before the page loads to the tail after its last agent", () => {
    const src = readFileSync(join(SCRIPTS, "cold_boot.py"), "utf8").replace(/\r\n/g, "\n");
    expect(src).toContain("if TRACE and i == 0:\n                    b.start_tracing(page=page, path=TRACE, categories=TRACE_CATEGORIES)\n                page.goto(url)");
    expect(src).toMatch(/window\.__cold\.all !== null[^\n]*\n\s+if TRACE and i == 0:\n\s+if TRACE_TAIL_S > 0:\n\s+page\.wait_for_timeout\(TRACE_TAIL_S \* 1000\)\n\s+b\.stop_tracing\(\)/);
  });
});
