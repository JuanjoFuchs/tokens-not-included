// EVERY BROWSER RUN STAYS BELOW NORMAL, ITS GPU PROCESS INCLUDED, so a test run never takes the machine from its user:
// headless Chrome raises its own GPU process to AboveNormal, so starting the run below normal does not hold for it, and the
// GPU process is lowered by pid right after launch. scripts/browser_low.py is run on a fake process
// tree: only this run's browser processes are lowered, the GPU process among them, and a launch waits for the GPU process before
// lowering, since Chrome starts it after launch() returns. Every script that drives a browser launches through it.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

const SCRIPTS = join(import.meta.dirname, "..", "scripts");

const FAKES = `
import json, sys, psutil, browser_low as bl
class P:
    def __init__(s, pid, name, cmd="", gone=False): s.pid, s._n, s._c, s._gone, s.set = pid, name, cmd, gone, None
    def name(s): return s._n
    def cmdline(s): return s._c.split()
    def nice(s, v=None):
        if s._gone: raise psutil.NoSuchProcess(s.pid)
        if v is None: return s.set
        s.set = v
class Tree:
    def __init__(s, kids): s.kids = kids
    def children(s, recursive=False): return list(s.kids)
class PS:
    def __init__(s, kids): s.tree = Tree(kids)
    def Process(s, pid): return s.tree
def report(kids): print(json.dumps({"low": bl.LOW, "set": {str(k.pid): k.set for k in kids}}))
`;

function run(body: string): { low: number; set: Record<string, number | null> } {
  const r = spawnSync(PYTHON, ["-c", FAKES + body], { cwd: SCRIPTS, encoding: "utf8", timeout: 20_000 });
  expect(r.stderr).toBe("");
  return JSON.parse(r.stdout);
}

describe("browser runs stay below normal", () => {
  it("lowers this run's browser processes, the GPU process among them, and nothing else", () => {
    const { low, set } = run(`
kids = [P(1, "chrome.exe", "chrome --type=renderer"), P(2, "chrome.exe", "chrome --type=gpu-process"),
        P(3, "chrome-headless-shell.exe", "x --type=gpu-process"), P(4, "headless_shell.exe"), P(5, "node.exe"),
        P(6, "python.exe", "python scripts/e2e.py"), P(7, "chrome.exe", gone=True)]
assert bl.lower_browser(ps=PS(kids)) == [1, 2, 3, 4]
report(kids)`);
    expect(set).toEqual({ "1": low, "2": low, "3": low, "4": low, "5": null, "6": null, "7": null });
  });

  // (the real check: the GPU process appears at our priority and Chrome raises it to above normal about half a second
  // later; lowered as it appeared, it was above normal again by the first page)
  it("keeps the GPU process low through Chrome's own raise of it, after it appears", () => {
    const { low, set } = run(`
ABOVE = bl.raised()
kids = [P(1, "chrome.exe", "chrome")]
kids[0].set = 32
gpu = P(2, "chrome.exe", "chrome --type=gpu-process")
gpu.set = bl.LOW                                  # (appears at ours, inherited)
naps = []
def sleep(s):
    naps.append(s)
    if len(naps) == 3: kids.append(gpu)
    if len(naps) == 6: gpu.set = ABOVE            # (Chrome's raise)
class PW:
    class chromium:
        @staticmethod
        def launch(args): assert args == bl.ARGS; return "browser"
bg = []
assert bl.launch_browser(PW, ps=PS(kids), sleep=sleep, wait_s=10, background=bg.append) == "browser"
assert len(bg) == 1, bg                           # (and the keeper started, for the browser's life)
assert len(naps) == 6, naps                       # (the watch ends once the raise is caught, not at wait_s)
report(kids)`);
    expect(set).toEqual({ "1": low, "2": low });
  });
  it("real_gpu: a headed window with no SwiftShader, its processes kept low the same way (a frame-rate measure)", () => {
    const { low, set } = run(`
kids = [P(1, "chrome.exe", "chrome"), P(2, "chrome.exe", "chrome --type=gpu-process")]
kids[0].set, kids[1].set = 32, 32
seen = []
class PW:
    class chromium:
        @staticmethod
        def launch(**kw): seen.append(kw); return "browser"
assert bl.launch_browser(PW, ps=PS(kids), sleep=lambda s: None, wait_s=0.2, background=lambda f: None, real_gpu=True) == "browser"
assert seen == [{"headless": False}], seen
report(kids)`);
    expect(set).toEqual({ "1": low, "2": low });
  });
  it("a GPU process never raised: kept low, and the watch ends at wait_s", () => {
    const { low, set } = run(`
kids = [P(1, "chrome.exe", "chrome"), P(2, "chrome.exe", "chrome --type=gpu-process")]
kids[0].set, kids[1].set = 32, 32
class PW:
    class chromium:
        @staticmethod
        def launch(args): return "browser"
bl.launch_browser(PW, ps=PS(kids), sleep=lambda s: None, wait_s=0.2, background=lambda f: None)
report(kids)`);
    expect(set).toEqual({ "1": low, "2": low });
  });
  // (a review's read: "a raise later than 2 s (likely under load) or a restarted GPU process stays high. Make the
  // watch a background thread that re-lowers every second for the browser life (stops when the browser closes)")
  it("for the browser's life: a late raise and a restarted GPU process lowered at the next look; it ends when the browser closes", () => {
    const { low, set } = run(`
ABOVE = bl.raised()
browser, gpu = P(1, "chrome.exe", "chrome"), P(2, "chrome.exe", "chrome --type=gpu-process")
browser.set = gpu.set = bl.LOW
gpu2 = P(3, "chrome.exe", "chrome --type=gpu-process")
kids = [browser, gpu]
looks = []
def sleep(s):
    looks.append(s)
    if len(looks) == 2: gpu.set = ABOVE                      # (a raise 2 s and more after launch, under load)
    if len(looks) == 4: kids.remove(gpu); gpu2.set = ABOVE; kids.append(gpu2)   # (Chrome restarts its GPU process)
    if len(looks) == 6: kids.clear()                         # (the browser closed)
n = bl.keep_low(ps=PS(kids), sleep=sleep)
assert looks == [bl.KEEP_S] * 6, looks
assert n == 2, n
report([browser, gpu, gpu2])`);
    expect(set).toEqual({ "1": low, "2": low, "3": low });
  });

  // ON EVERY SYSTEM, WHATEVER SYSTEM RUNS THE TEST: Windows has priority classes and every other system a nice value, and
  // psutil has the class names on Windows alone, so a rule that named one failed on Linux before it did anything. The
  // module keeps both systems' numbers itself and each rule takes the system's name, so both are run here, on either.
  it("the same rules by a nice value off Windows: a late raise and a restarted GPU process lowered, whichever system runs this", () => {
    for (const system of ["nt", "posix"]) {
      const { set } = run(`
SYS = "${system}"
LOW, ABOVE = bl.low(SYS), bl.raised(SYS)
assert bl.is_raised(ABOVE, SYS) and not bl.is_raised(LOW, SYS), (LOW, ABOVE)
browser, gpu = P(1, "chrome", "chrome"), P(2, "chrome", "chrome --type=gpu-process")
browser.set = gpu.set = LOW
kids, naps = [browser], []
def sleep(s):
    naps.append(s)
    if len(naps) == 2: kids.append(gpu)
    if len(naps) == 4: gpu.set = ABOVE
class PW:
    class chromium:
        @staticmethod
        def launch(args): return "browser"
bl.launch_browser(PW, ps=PS(kids), sleep=sleep, wait_s=10, background=lambda f: None, system=SYS)
assert len(naps) == 4, naps                       # (the raise was known for one, by this system's rule)
gpu.set = ABOVE
looks = []
def look(s):
    looks.append(s)
    if len(looks) == 2: kids.clear()
assert bl.keep_low(ps=PS(kids), sleep=look, system=SYS) == 1
print(json.dumps({"low": LOW, "set": {"1": browser.set, "2": gpu.set}}))`);
      expect(set, system).toEqual(system === "nt" ? { "1": 0x4000, "2": 0x4000 } : { "1": 10, "2": 10 });
    }
  });
  it("its Windows numbers are Windows' own, and it names no psutil priority class, which only Windows has", () => {
    const src = readFileSync(join(SCRIPTS, "browser_low.py"), "utf8");
    expect(src).not.toMatch(/psutil\.\w+_PRIORITY_CLASS/);
    expect(readFileSync(join(import.meta.dirname, "browser-low.test.ts"), "utf8").split("its Windows numbers")[0]).not.toMatch(/psutil\.\w+_PRIORITY_CLASS/);
    const r = spawnSync(PYTHON, ["-c", `import json, psutil, browser_low as bl
names = ["BELOW_NORMAL", "ABOVE_NORMAL", "HIGH", "REALTIME"]
print(json.dumps({"ours": [bl.WIN_LOW, bl.WIN_ABOVE, bl.WIN_HIGH, bl.WIN_REALTIME], "psutil": [getattr(psutil, n + "_PRIORITY_CLASS", None) for n in names]}))`],
      { cwd: SCRIPTS, encoding: "utf8", timeout: 20_000 });
    expect(r.stderr).toBe("");
    const { ours, psutil } = JSON.parse(r.stdout);
    expect(ours).toEqual([0x4000, 0x8000, 0x80, 0x100]);
    // (held to psutil's where psutil has them, on Windows; anywhere else it has none to hold to)
    if (psutil.some((v: number | null) => v !== null)) expect(psutil).toEqual(ours);
  });

  it("the real check reports each browser process's type and priority, the main one as browser", () => {
    const r = spawnSync(PYTHON, ["-c", FAKES + `
kids = [P(1, "chrome.exe", "chrome"), P(2, "chrome.exe", "chrome --type=gpu-process"), P(3, "node.exe"),
        P(4, "chrome.exe", gone=True)]
kids[0].set, kids[1].set = 16384, 32768
print(json.dumps(bl.priorities(ps=PS(kids))))`], { cwd: SCRIPTS, encoding: "utf8", timeout: 20_000 });
    expect(r.stderr).toBe("");
    expect(JSON.parse(r.stdout)).toEqual([{ pid: 1, type: "browser", nice: 16384 }, { pid: 2, type: "gpu-process", nice: 32768 }]);
  });

  it("every script that drives a browser launches it through launch_browser", () => {
    const own = readdirSync(SCRIPTS).filter((f) => f.endsWith(".py") && f !== "browser_low.py");
    const raw = own.filter((f) => /chromium\.launch\(/.test(readFileSync(join(SCRIPTS, f), "utf8")));
    expect(raw).toEqual([]);
    const through = own.filter((f) => /launch_browser\(/.test(readFileSync(join(SCRIPTS, f), "utf8")));
    expect(through.length).toBeGreaterThanOrEqual(15);
  });
});
