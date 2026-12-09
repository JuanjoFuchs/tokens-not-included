// THE SCRIPTS RUN AS A STRANGER'S MACHINE RUNS THEM: Python with no UTF-8 mode and a code page of its own, and a PATH
// with the system's folders alone (clone_check.plain_path). A clone made on a plain PATH failed its own tests on both,
// while a machine with PYTHONUTF8 set and PowerShell on its PATH never would. Each case here takes those away.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

const SCRIPTS = join(__dirname, "..", "scripts");
// (no UTF-8 mode, and stdin read as Latin-1 unless the script says otherwise: the same on every system, a Windows code
// page's mistake made everywhere)
const STRANGER = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_") && k !== "PYTHONUTF8" && k !== "PYTHONIOENCODING"));
const NO_UTF8 = { ...STRANGER, PYTHONUTF8: "0", PYTHONIOENCODING: "latin-1" } as NodeJS.ProcessEnv;

function py(code: string, input: unknown): unknown {
  const r = spawnSync(PYTHON, ["-c", `import json, sys; sys.path.insert(0, ${JSON.stringify(SCRIPTS)})\n${code}`],
    { input: JSON.stringify(input), encoding: "utf8", env: NO_UTF8, timeout: 30_000 });
  if (r.status !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout);
}

describe("without Python's UTF-8 mode", () => {
  it("utf8_stdio: the date stripper reads a quote's '·' piped in as the character it is", () => {
    const code = `import strip_quote_dates as s
s.utf8_stdio()
t = json.loads(sys.stdin.read()); print(json.dumps(s.fix_text(t, "c", "Ana")))`;
    // (a made-up owner's name: the stripper reads whichever name it is given)
    expect(py(code, '// Ana: "first." · 07:12:30-48 via aide: "second"')).toEqual(['// Ana: "first." · "second"', []]);
  });
  it("utf8_stdio: the public scan finds a note named with its emoji, piped in", () => {
    const code = `import public_scan as s
s.utf8_stdio()
a = json.loads(sys.stdin.read()); print(json.dumps(s.file_hits("f.md", a.encode())))`;
    expect(py(code, "one line\n\u{1F4E6} Some Project\n")).toEqual([[2, "vault"]]);
  });
  it("each script's main sets it first, before it reads or writes anything", () => {
    const code = `import inspect, strip_quote_dates as a, public_scan as b
print(json.dumps([inspect.getsource(m.main).splitlines()[1].strip() for m in (a, b)]))`;
    expect(py(code, null)).toEqual(["utf8_stdio()", "utf8_stdio()"]);
  });
});

describe("on the plain PATH", () => {
  it.skipIf(process.platform !== "win32")("clone_check reads the process table with PowerShell off the PATH", () => {
    // (the child's own PATH is the plain one: the system's folders, which don't hold WindowsPowerShell\v1.0)
    const code = `import os, clone_check as c
os.environ["PATH"] = os.pathsep.join(c.system_dirs())
print(json.dumps(len(c.process_table())))`;
    expect(py(code, null)).toBeGreaterThan(0);
  });
});
