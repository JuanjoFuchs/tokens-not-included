// WHAT READ PIXELS BACK, AND WHEN (scripts/trace_readbacks.py; the readback change): the tool that
// reads a cold_boot --trace file for GPU readbacks on the page's thread, held to a small trace made here. Two readbacks on the
// page's thread, one before tni:agent with samples of canvasTex inside it and one after held by a timer, plus a worker's
// samples at the same moment and a readback on another thread, which must not be counted.
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

const SCRIPT = join(__dirname, "..", "scripts", "trace_readbacks.py");
const MAIN = { pid: 1, tid: 10 }, WORKER = { pid: 1, tid: 20 };
const X = (name: string, ts: number, dur: number, at = MAIN) => ({ ...at, ph: "X", name, ts, dur });
const RB = "RasterImplementation::ReadbackImagePixels";
const trace = {
  traceEvents: [
    { ...MAIN, ph: "M", name: "thread_name", args: { name: "CrRendererMain" } },
    { ...WORKER, ph: "M", name: "thread_name", args: { name: "DedicatedWorker thread" } },
    { ...MAIN, ph: "R", name: "tni:run", ts: 1_000_000 },
    { ...MAIN, ph: "R", name: "tni:agent", ts: 1_500_000 },
    X("RunTask", 1_100_000, 330_000), X(RB, 1_100_000, 325_000),
    X("RunTask", 2_000_000, 250_000), X("TimerFire", 2_000_000, 250_000), X(RB, 2_000_000, 245_000),
    X(RB, 1_050_000, 2_000),                       // (too short to count)
    X(RB, 1_100_000, 300_000, WORKER),             // (another thread's: not the page's)
    { ...MAIN, name: "Profile", id: "0x1", ph: "P", ts: 0, args: { data: { startTime: 1_000_000 } } },
    { ...MAIN, name: "ProfileChunk", id: "0x1", ph: "P", ts: 0, args: { data: {
      cpuProfile: { nodes: [{ id: 1, callFrame: { functionName: "(root)" } }, { id: 2, parent: 1, callFrame: { functionName: "apply" } },
                            { id: 3, parent: 2, callFrame: { functionName: "canvasTex" } }, { id: 4, parent: 1, callFrame: { functionName: "record" } }],
                    samples: [3, 3, 4] },
      timeDeltas: [150_000, 10_000, 990_000] } } },   // (canvasTex at 1.15 s and 1.16 s, record at 2.15 s)
    { ...WORKER, name: "Profile", id: "0x2", ph: "P", ts: 0, args: { data: { startTime: 1_000_000 } } },
    { ...WORKER, name: "ProfileChunk", id: "0x2", ph: "P", ts: 0, args: { data: {
      cpuProfile: { nodes: [{ id: 1, callFrame: { functionName: "(root)" } }, { id: 2, parent: 1, callFrame: { functionName: "cleanPixels" } }], samples: [2] },
      timeDeltas: [150_000] } } },
  ],
};

describe("trace_readbacks.py", () => {
  it("names each readback on the page's thread: when, how long, before the first agent or not, what held it, the JS inside", () => {
    const dir = mkdtempSync(join(tmpdir(), "tni-trace-")), file = join(dir, "t.json");
    writeFileSync(file, JSON.stringify(trace));
    const r = spawnSync(PYTHON, [SCRIPT, file], { encoding: "utf8", timeout: 30_000 });
    expect(r.stderr).toBe("");
    const out = JSON.parse(r.stdout);
    expect(out.marks).toEqual({ run: 0, agent: 500 });
    expect(out.readbacks).toEqual([
      { at_ms: 100, ms: 325, before_agent: true, held_by: ["RunTask"], js: [{ stack: "canvasTex < apply", samples: 2 }] },
      { at_ms: 1000, ms: 245, before_agent: false, held_by: ["RunTask", "TimerFire"], js: [{ stack: "record", samples: 1 }] },
    ]);
    expect(out.before_agent).toEqual({ count: 1, ms: 325 });
  });
  it("a trace without the page's marks is refused, not read as no readbacks", () => {
    const dir = mkdtempSync(join(tmpdir(), "tni-trace-")), file = join(dir, "t.json");
    writeFileSync(file, JSON.stringify({ traceEvents: trace.traceEvents.filter((e) => !String(e.name).startsWith("tni:")) }));
    const r = spawnSync(PYTHON, [SCRIPT, file], { encoding: "utf8", timeout: 30_000 });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("no tni:run mark");
  });
});
