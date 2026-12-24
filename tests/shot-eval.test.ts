// shot.py --eval (the eval option, added properly with a test): one JavaScript expression read in
// the page at the screenshot's moment, its value written as JSON to --eval-out; both or neither. The parser is pure and
// importable (the run sits under a main guard), so this starts Python but never a browser.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { textAsk } from "../src/web/layout";
import { PYTHON } from "./python";

const SCRIPTS = join(__dirname, "..", "scripts");
const evals = (argv: string[]) => {
  const code = `import json, sys; sys.path.insert(0, ${JSON.stringify(SCRIPTS)}); import shot
try:
    print(json.dumps({"ok": shot.evals(${JSON.stringify(argv)})}))
except SystemExit as e:
    print(json.dumps({"error": str(e)}))`;
  return JSON.parse(execFileSync(PYTHON, ["-c", code], { encoding: "utf8" }));
};

describe("shot.py --eval", () => {
  it("an expression and its file, read as a pair, wherever they sit among the other flags", () => {
    expect(evals(["shot.py", "o.png", "http://x/?shot=1", "--eval", "window.__tni.wormsDebug('sirius')", "--size", "390x844", "--eval-out", "s.json"]))
      .toEqual({ ok: ["window.__tni.wormsDebug('sirius')", "s.json"] });
  });

  it("neither is none: a plain shot is unchanged", () => {
    expect(evals(["shot.py", "o.png", "http://x/"])).toEqual({ ok: null });
  });

  it("one without the other is refused, never a value written nowhere or a file left empty", () => {
    expect(evals(["shot.py", "o.png", "--eval", "1"]).error).toMatch(/go together/);
    expect(evals(["shot.py", "o.png", "--eval-out", "x.json"]).error).toMatch(/go together/);
  });

  it("importing it runs nothing: the browser starts only from the command line", () => {
    const code = `import sys; sys.path.insert(0, ${JSON.stringify(SCRIPTS)}); import shot; print("imported")`;
    expect(execFileSync(PYTHON, ["-c", code], { encoding: "utf8" }).trim()).toBe("imported");
  });
});

// ONLY A PICTURE'S FILE OPENS A BROWSER: `shot.py --help` took the flag for the file and opened one on the live page. The
// package that would open it is replaced by one that fails when it is imported, so a line that gets that far says so
describe("shot.py with no picture to take", () => {
  const run = (...args: string[]) => {
    const code = `import sys; sys.path.insert(0, ${JSON.stringify(SCRIPTS)}); sys.modules["playwright"] = None; import shot; shot.run(shot.main, ["shot.py", *sys.argv[1:]])`;
    const r = spawnSync(PYTHON, ["-c", code, ...args], { encoding: "utf8" });
    return { code: r.status, out: r.stdout, err: r.stderr };
  };

  it.each([["--help"], ["-h"], ["o.png", "--help"]])("%s %s: its help, no browser", (...args) => {
    const r = run(...args.filter(Boolean));
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(r.out).toMatch(/Usage: python scripts\/shot\.py <out\.png>/);
  });

  it.each([[[]], [["http://127.0.0.1:1/"]], [["--size", "390x844"]]])("%j: refused, no browser", (args) => {
    const r = run(...args);
    expect([r.code, r.out]).toEqual([1, ""]);
    expect(r.err).toMatch(/takes the picture's file first/);
  });

  it("a picture's file goes on to the browser: the premise", () => {
    expect(run("o.png", "http://127.0.0.1:1/").err).toMatch(/playwright/);
  });
});

// shot.py --scale: the device pixel ratio, so a phone's picture is taken at the pixels a phone draws (2 or 3), not 1
describe("shot.py --scale", () => {
  const scaleOf = (argv: string[]) => {
    const code = `import json, sys; sys.path.insert(0, ${JSON.stringify(SCRIPTS)}); import shot
try:
    print(json.dumps({"ok": shot.scale_of(${JSON.stringify(argv)})}))
except SystemExit as e:
    print(json.dumps({"error": str(e)}))`;
    return JSON.parse(execFileSync(PYTHON, ["-c", code], { encoding: "utf8" }));
  };
  it("the ratio from the flag, 1 without it, and a value that isn't a positive number refused; the page made with it", () => {
    expect(scaleOf(["shot.py", "o.png", "--size", "390x844", "--scale", "2"])).toEqual({ ok: 2 });
    expect(scaleOf(["shot.py", "o.png"])).toEqual({ ok: 1 });
    expect(scaleOf(["shot.py", "o.png", "--scale", "retina"]).error).toMatch(/pixel ratio/);
    expect(scaleOf(["shot.py", "o.png", "--scale", "0"]).error).toMatch(/positive/);
    expect(readFileSync(join(SCRIPTS, "shot.py"), "utf8")).toContain('b.new_page(viewport={"width": w, "height": h}, device_scale_factor=scale, is_mobile="--touch" in argv, has_touch="--touch" in argv)');
  });
});

// shot.py --timeout: a shot bounds itself, so a series run unattended ends on a stall rather than holding the machine. The
// bound is a timer thread that ends the process, since a browser call blocked in the driver never returns to raise.
describe("shot.py --timeout", () => {
  const timeoutOf = (argv: string[]) => {
    const code = `import json, sys; sys.path.insert(0, ${JSON.stringify(SCRIPTS)}); import shot
try:
    print(json.dumps({"ok": shot.timeout_of(${JSON.stringify(argv)})}))
except SystemExit as e:
    print(json.dumps({"error": str(e)}))`;
    return JSON.parse(execFileSync(PYTHON, ["-c", code], { encoding: "utf8" }));
  };

  it("seconds from the flag, 300 without it, and a value that isn't a positive number refused", () => {
    expect(timeoutOf(["shot.py", "o.png", "http://x/?shot=1", "--timeout", "45", "--size", "1920x1080"])).toEqual({ ok: 45 });
    expect(timeoutOf(["shot.py", "o.png"])).toEqual({ ok: 300 });
    expect(timeoutOf(["shot.py", "o.png", "--timeout", "soon"]).error).toMatch(/takes seconds/);
    expect(timeoutOf(["shot.py", "o.png", "--timeout", "0"]).error).toMatch(/positive/);
  });

  it("past the deadline the process ends with exit 3 and says so, while its main thread is still blocked", () => {
    const code = `import sys, time; sys.path.insert(0, ${JSON.stringify(SCRIPTS)}); import shot
shot.arm_deadline(0.5)
time.sleep(30)
print("never stopped")`;
    const r = spawnSync(PYTHON, ["-c", code], { encoding: "utf8", timeout: 20_000 });
    expect(r.stdout).not.toContain("never stopped");
    expect(r.status).toBe(3);
    expect(r.stderr).toContain("stopped after 0.5 s (--timeout)");
  });

  it("past the deadline every process the run started is gone too, grandchildren included", () => {
    // the run starts a child that starts a grandchild (as Playwright's driver starts the browser), both left sleeping
    const code = `import json, subprocess, sys, time; sys.path.insert(0, ${JSON.stringify(SCRIPTS)}); import psutil, shot
inner = "import subprocess, sys, time; subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)']); time.sleep(60)"
subprocess.Popen([sys.executable, "-c", inner])
t0 = time.time()
while len(psutil.Process().children(recursive=True)) < 2 and time.time() - t0 < 15: time.sleep(0.1)
print(json.dumps([k.pid for k in psutil.Process().children(recursive=True)]), flush=True)
shot.arm_deadline(0.5)
time.sleep(30)`;
    const r = spawnSync(PYTHON, ["-c", code], { encoding: "utf8", timeout: 40_000 });
    expect(r.status).toBe(3);
    const pids: number[] = JSON.parse(r.stdout.trim().split("\n")[0]);
    expect(pids.length).toBeGreaterThanOrEqual(2);
    const alive = execFileSync(PYTHON, ["-c", `import json, psutil; print(json.dumps([p for p in ${JSON.stringify(pids)} if psutil.pid_exists(p) and psutil.Process(p).status() != psutil.STATUS_ZOMBIE]))`], { encoding: "utf8" });
    expect(JSON.parse(alive)).toEqual([]);
  });

  // (the blocked browser call raises the moment the tree kill takes its driver, while the timer thread is still finishing;
  // which thread ends the process first is a race, so the two halves are held apart, each without one)
  it("once the deadline has fired, a run whose call fails waits for the timer's exit rather than ending with the error", () => {
    const code = `import os, sys, threading; sys.path.insert(0, ${JSON.stringify(SCRIPTS)}); import shot
shot.FIRED.set()
t = threading.Timer(1, lambda: os._exit(3)); t.daemon = True; t.start()   # (a daemon, as the deadline's is)
def failed(argv): raise RuntimeError("Connection closed while reading from the driver")
shot.run(failed, [])`;
    const r = spawnSync(PYTHON, ["-c", code], { encoding: "utf8", timeout: 40_000 });
    expect(r.status).toBe(3);
  });

  it("the timer marks that it fired before it kills the tree, so the failure that kill causes is waited out", () => {
    const code = `import sys, time; sys.path.insert(0, ${JSON.stringify(SCRIPTS)}); import shot
shot.kill_tree = lambda: print("fired" if shot.FIRED.is_set() else "not fired", flush=True) or []
shot.arm_deadline(0.2)
time.sleep(30)`;
    const r = spawnSync(PYTHON, ["-c", code], { encoding: "utf8", timeout: 40_000 });
    expect(r.status).toBe(3);
    expect(r.stdout.trim()).toBe("fired");
  });

  it("the staged wait has no bound of its own to race the deadline, and the command line runs through run()", () => {
    const src = readFileSync(join(SCRIPTS, "shot.py"), "utf8");
    expect(src).toContain(`page.wait_for_function("window.__ready === true || !!window.__fatal", timeout=0)`);
    expect(src).toMatch(/^if __name__ == "__main__":\r?\n    run\(main, sys\.argv\)/m);
  });

  it("every run arms it, before the browser starts", () => {
    const src = readFileSync(join(SCRIPTS, "shot.py"), "utf8");
    expect(src.indexOf("arm_deadline(limit)")).toBeGreaterThan(-1);
    expect(src.indexOf("arm_deadline(limit)")).toBeLessThan(src.indexOf("with sync_playwright() as p:"));
  });
});

// NO AGENT'S FILE TEXT IN A PICTURE OTHERS MAY SEE (scripts/browser_low.py no_text): a shot, a recording and a story's
// scene open their page with `text=0`, which stops the page asking for the text of the file a followed agent is writing
// (src/web/layout.ts textAsk), on a live page too. The page asks for none in a browser a program drives anyway; with
// that alone, the guard was the browser's word and none of the tools'.
describe("the picture tools open their page with text=0", () => {
  const noText = (urls: string[]): string[] => {
    const code = `import json, sys; sys.path.insert(0, ${JSON.stringify(SCRIPTS)}); import browser_low
print(json.dumps([browser_low.no_text(u) for u in ${JSON.stringify(urls)}]))`;
    return JSON.parse(execFileSync(PYTHON, ["-c", code], { encoding: "utf8" }));
  };
  it("added to any address, with or without a query, before a fragment; one that says text= itself is left as it is", () => {
    expect(noText(["http://127.0.0.1:8790/", "http://x/?state=meetings&shot=12", "http://x/?a=1#top", "http://x/?text=1", "http://x/?a=1&text=0", "http://x/?context=1"]))
      .toEqual(["http://127.0.0.1:8790/?text=0", "http://x/?state=meetings&shot=12&text=0", "http://x/?a=1&text=0#top", "http://x/?text=1", "http://x/?a=1&text=0", "http://x/?context=1&text=0"]);
  });
  it("the page reads what it adds as an order to ask nothing", () => {
    expect(textAsk({ followed: "vega", at: "shop|o|a.ts", agentPx: 140, staged: false, automated: false, search: new URL(noText(["http://x/?follow=vega"])[0]).search })).toBeNull();
  });
  it("shot.py and record.py go to the address it gives", () => {
    const src = (...p: string[]) => readFileSync(join(SCRIPTS, ...p), "utf8");
    expect(src("shot.py")).toContain(`url = no_text(next((a for a in argv[2:] if a.startswith("http")), "http://127.0.0.1:8790/"))`);
    expect(src("shot.py").match(/page\.goto\(/g)).toHaveLength(1);
    expect(src("shot.py")).toContain("page.goto(url)");
    expect(src("record.py")).toContain(`url = no_text(f"{a.url}{'&' if '?' in a.url else '?'}shot={a.end}&rec=1")`);
    expect(src("record.py").match(/page\.goto\(/g)).toHaveLength(1);
  });
  // (the owner's recording tools carry it too; they stay out of the public copy, and their case goes with them)
});
