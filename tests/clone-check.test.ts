// scripts/clone_check.py, the open-source card's one-command clone run (JJ). The run itself installs,
// builds and serves, a heavy job for a slot, so it isn't here; what is: it never serves on a default port (Command Bridge's
// 8765, TNI's page on 8790, its gatherer's 8792) or one already held, refuses before it clones anything, and its stop
// takes down the whole process tree it started.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { createServer } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

const SCRIPT = join(__dirname, "..", "scripts", "clone_check.py");
/** Whether this host has IPv6 at all: any interface, loopback's ::1 included, with an IPv6 address. */
const HAS_IPV6 = Object.values(networkInterfaces()).some((list) => (list ?? []).some((a) => a.family === "IPv6" || (a.family as unknown) === 6));
const clones = () => readdirSync(tmpdir()).filter((n) => n.startsWith("tni-clone-")).length;

describe("the clone check", () => {
  // (every refusal case runs with --dry-run: a refusal a plant breaks then exits 0 at once, never cloning, installing and
  // serving until the timeout orphans the tree; the refusal still comes first, so a true refusal is unchanged)
  it("--dry-run on a free port checks it and stops: exit 0, no folder, nothing started", () => {
    const before = clones();
    const r = spawnSync(PYTHON, [SCRIPT, "--port", "0", "--dry-run"], { encoding: "utf8", timeout: 30_000 });
    expect([r.status, JSON.parse(r.stdout).dry_run, clones()]).toEqual([0, true, before]);
  }, 60_000);
  it.each([8765, 8790, 8792])("refuses the default port %i before it clones anything", (port) => {
    const before = clones();
    const r = spawnSync(PYTHON, [SCRIPT, "--port", String(port), "--dry-run"], { encoding: "utf8", timeout: 30_000 });
    expect([r.status, r.stderr.trim(), clones()]).toEqual([1, `--port ${port} is a default port of TNI or Command Bridge; pick another`, before]);
  }, 60_000);
  // (found: another server on the port would answer /world and fake a pass; on the fix: a bind to
  // 127.0.0.1 succeeds on Windows beside a listener on :: or at node's default listen(port), which still answer
  // 127.0.0.1)
  const refusesHeld = async (host: string | undefined) => {
    const held = createServer(), before = clones();
    // (a listen that fails rejects at once: on a host with no IPv6 a listen on :: errors, and an unheard error was a
    // test that waited out its timeout)
    await new Promise<void>((ok, fail) => { held.once("error", fail); host ? held.listen(0, host, ok) : held.listen(0, ok); });
    const port = (held.address() as { port: number }).port;
    try {
      const r = spawnSync(PYTHON, [SCRIPT, "--port", String(port), "--dry-run"], { encoding: "utf8", timeout: 30_000 });
      expect([r.status, r.stderr.trim(), clones()]).toEqual([1, `--port ${port} is in use; pick a free one`, before]);
    } finally { held.close(); }
  };
  it.each([["node's default", undefined], ["127.0.0.1", "127.0.0.1"]])(
    "refuses a port held at %s, before it clones anything", async (_, host) => refusesHeld(host), 60_000);
  // (only where the host has IPv6: a host with none can't hold a port at ::, so it has no such listener to miss)
  it.skipIf(!HAS_IPV6)("refuses a port held at :: (skipped on a host with no IPv6), before it clones anything",
    async () => refusesHeld("::"), 60_000);
  // (found: `npm start` may run node with a relative path, so a stop by the clone's folder on the command line can
  // miss the server; the stop takes the whole tree it started, the server's detached gatherer included)
  it("stops the whole tree it started, deepest first, and nothing else", () => {
    // npm's shell 100 -> node server 101 -> its gatherer 102 (detached, still its child) and its worker 103; 200 is
    // someone else's, and 0 is its own parent, as the system's idle process is
    const table = { 100: 1, 101: 100, 102: 101, 103: 102, 200: 1, 0: 0 };
    const py = `import json,sys; sys.path.insert(0, sys.argv[1]); from clone_check import descendants; print(json.dumps(descendants({int(k): v for k, v in json.loads(sys.argv[2]).items()}, 100)))`;
    const out = spawnSync(PYTHON, ["-c", py, join(__dirname, "..", "scripts"), JSON.stringify(table)], { encoding: "utf8", timeout: 30_000 });
    expect(out.stderr).toBe("");
    expect(JSON.parse(out.stdout)).toEqual([103, 102, 101, 100]);
  }, 60_000);
  // (found, in a clean worktree: `which git` gave Git\mingw64\bin, whose git crashes a clone alone, and
  // `which node` an fnm shell with no npm beside it, so npm install failed; the PATH is every tool's own folder)
  // (and through run() itself, no shell, found: the shell test above was a different path from run(), and on
  // Windows a bare name is found on this process's PATH, not the child's env, so mingw64's git still ran)
  it("run() runs the README's tools from the plain PATH: a real git clone and npm --version, through run() itself", () => {
    const py = String.raw`
import json, os, subprocess, sys, tempfile
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from clone_check import plain_path, run
base = Path(tempfile.mkdtemp(prefix="tni-plainpath-"))
src = base / "src"
subprocess.run(["git", "init", "-q", str(src)], check=True)
subprocess.run(["git", "-C", str(src), "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "x"], check=True)
env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
env["PATH"] = plain_path()
log = []
run("clone", ["git", "clone", "-q", str(src), str(base / "dst")], base, env, log)
run("npm", ["npm", "--version"], base, env, log)
print(json.dumps({"steps": [s["ok"] for s in log], "cloned": (base / "dst" / ".git").is_dir()}))
`;
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
    const out = spawnSync(PYTHON, ["-c", py, join(__dirname, "..", "scripts")], { encoding: "utf8", timeout: 50_000, env });
    expect(out.stderr).toBe("");
    expect(JSON.parse(out.stdout)).toEqual({ steps: [true, true], cloned: true });
  }, 60_000);
  // (the deterministic half: a program that exists only on the plain PATH, never on this process's. A bare name can't be
  // found there, so it is run only if run() starts it by the full path the plain PATH gives)
  it("run() starts a program from the env's PATH, not this process's: one found only there runs", () => {
    const py = String.raw`
import json, os, sys, tempfile
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from clone_check import run, tool
d = Path(tempfile.mkdtemp(prefix="tni-onlyhere-"))
(d / "onlyhere.cmd").write_text("@echo off\r\nexit /b 0\r\n") if os.name == "nt" else None
if os.name != "nt":
    (d / "onlyhere").write_text("#!/bin/sh\nexit 0\n"); os.chmod(d / "onlyhere", 0o755)
env = {**os.environ, "PATH": str(d) + os.pathsep + os.environ.get("SystemRoot", "C:\\Windows") + "\\System32"}
log = []
run("only", ["onlyhere"], d, env, log)
print(json.dumps({"ok": log[0]["ok"], "full": Path(tool(["onlyhere"], env)[0]).parent == d}))
`;
    const out = spawnSync(PYTHON, ["-c", py, join(__dirname, "..", "scripts")], { encoding: "utf8", timeout: 30_000 });
    expect(out.stderr).toBe("");
    expect(JSON.parse(out.stdout)).toEqual({ ok: true, full: true });
  }, 60_000);
  it("takes git from Git for Windows' cmd folder, never mingw64\\bin, and npm's folder apart from node's", () => {
    const py = String.raw`
import json, os, sys, tempfile
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from clone_check import git_dir, plain_path
g = Path(tempfile.mkdtemp(prefix="tni-gitdir-")) / "Git"
for d in ("cmd", "mingw64/bin", "usr/bin"): (g / d).mkdir(parents=True)
for d in ("cmd", "mingw64/bin"): (g / d / "git.exe").write_text("")
lone = Path(tempfile.mkdtemp(prefix="tni-gitlone-")) / "git.exe"
lone.write_text("")
fake = {"git": str(g / "mingw64/bin/git.exe"), "node": "/fnm/shell/node", "npm": "/nodejs/npm"}
print(json.dumps({"mingw": str(git_dir(g / "mingw64/bin/git.exe")) == str(g / "cmd"), "cmd": str(git_dir(g / "cmd/git.exe")) == str(g / "cmd"),
  "lone": str(git_dir(lone)) == str(lone.parent), "path": plain_path(fake.get).split(os.pathsep)[:3] == [str(g / "cmd"), str(Path("/nodejs")), str(Path("/fnm/shell"))]}))
`;
    const out = spawnSync(PYTHON, ["-c", py, join(__dirname, "..", "scripts")], { encoding: "utf8", timeout: 30_000 });
    expect(out.stderr).toBe("");
    expect(JSON.parse(out.stdout)).toEqual({ mingw: true, cmd: true, lone: true, path: true });
  }, 60_000);
  it("a parent loop in the process table (a reused pid) ends, each pid once", () => {
    const table = { 100: 101, 101: 100, 102: 100, 0: 0 };
    const py = `import json,sys; sys.path.insert(0, sys.argv[1]); from clone_check import descendants; print(json.dumps(sorted(descendants({int(k): v for k, v in json.loads(sys.argv[2]).items()}, 100))))`;
    const out = spawnSync(PYTHON, ["-c", py, join(__dirname, "..", "scripts"), JSON.stringify(table)], { encoding: "utf8", timeout: 30_000 });
    expect(out.stderr).toBe("");
    expect(JSON.parse(out.stdout)).toEqual([100, 101, 102]);
  }, 60_000);
  // (found: the server's log was closed only on the success path, so a run failing after it opened left
  // the handle open, and rmtree's ignore_errors silently left the clone folder; five were found from the day's runs)
  it("a run that fails with the server's log still open leaves no folder: finish closes it, removes the folder, and says so", () => {
    const py = String.raw`
import json, sys, tempfile
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from clone_check import finish
base = Path(tempfile.mkdtemp(prefix="tni-clone-test-"))
log = (base / "server.log").open("w", encoding="utf-8")
log.write("a run that failed after the log opened\n")
out = finish(base, None, base / "tokens-not-included", log, False)
print(json.dumps({"left": out["left"], "exists": base.exists(), "closed": log.closed}))
`;
    const out = spawnSync(PYTHON, ["-c", py, join(__dirname, "..", "scripts")], { encoding: "utf8", timeout: 30_000 });
    expect(out.stderr).toBe("");
    expect(JSON.parse(out.stdout)).toEqual({ left: false, exists: false, closed: true });
  }, 60_000);
  // THE FOLDER GOES ONCE WHAT HELD IT HAS GONE (public CI's first run, 0.1.0 on Windows: every check passed and the run
  // failed on `left`, its temp clone still there after one rmtree straight after the kill). A child holds a file in the
  // folder open and exits a moment later, as a just-stopped node can still hold its handles: the folder must still go. One
  // that holds it for good must leave `left` true and name the file, so a failure says what was in the way.
  const holder = String.raw`
import json, os, subprocess, sys, tempfile, time
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from clone_check import finish
hold_s = float(sys.argv[2])
base = Path(tempfile.mkdtemp(prefix="tni-clone-test-"))
(base / "tokens-not-included").mkdir()
f = base / "tokens-not-included" / "held.log"
f.write_text("x")
# (the child takes the path from its environment, so its command line names no folder and no stop finds it)
child = subprocess.Popen([sys.executable, "-c", "import os, time; h = open(os.environ['HELD'], 'a'); print('open', flush=True); time.sleep(float(os.environ['HOLD_S']))"],
                         env={**os.environ, "HELD": str(f), "HOLD_S": str(hold_s)}, stdout=subprocess.PIPE, text=True)
child.stdout.readline()
t0 = time.monotonic()
out = finish(base, None, base / "tokens-not-included", None, False, wait_s=4)
took = time.monotonic() - t0
child.kill(); child.wait()
import shutil; shutil.rmtree(base, ignore_errors=True)
print(json.dumps({"left": out["left"], "left_files": out.get("left_files", []), "took": round(took, 1)}))
`;
  const held = (holdS: number) => {
    const out = spawnSync(PYTHON, ["-c", holder, join(__dirname, "..", "scripts"), String(holdS)], { encoding: "utf8", timeout: 60_000 });
    expect(out.status, out.stderr).toBe(0);
    return JSON.parse(out.stdout.trim().split("\n").pop()!) as { left: boolean; left_files: string[]; took: number };
  };
  it.runIf(process.platform === "win32")("a folder held a moment after the stop still goes: left false", () => {
    expect(held(1.5)).toMatchObject({ left: false, left_files: [] });
  }, 60_000);
  it.runIf(process.platform === "win32")("a folder held for good is left, and the run names what is still there", () => {
    const r = held(30);
    expect(r.left).toBe(true);
    expect(r.left_files).toEqual([join("tokens-not-included", "held.log")]);
    expect(r.took).toBeLessThan(10);
  }, 60_000);
  // A READ-ONLY FILE IN THE FOLDER STILL GOES (public CI's second Windows run: every file left was under .git, git writes
  // its pack files read-only, and rmtree on Windows cannot delete a read-only file: WinError 5, Access is denied). Two
  // shapes: one file made read-only by hand, and a real git clone of a tiny repo, the clone proof's own case.
  const readOnly = String.raw`
import json, os, stat, subprocess, sys, tempfile
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from clone_check import finish
base = Path(tempfile.mkdtemp(prefix="tni-clone-test-"))
if sys.argv[2] == "file":
    f = base / "tokens-not-included" / "locked.txt"; f.parent.mkdir(); f.write_text("x"); os.chmod(f, stat.S_IREAD)
else:
    src = base / "src"; src.mkdir()
    # (no GIT_* of whoever runs this: under a commit hook GIT_DIR and GIT_INDEX_FILE name the real repository, and these
    # calls would init, add and commit there; it happened once)
    clean = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    run = lambda *a, cwd: subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", *a], cwd=cwd, check=True, capture_output=True, env=clean)
    run("init", "-q", "-b", "main", cwd=src); (src / "a.txt").write_text("a"); run("add", "-A", cwd=src); run("commit", "-q", "-m", "a", cwd=src)
    (src / "b.txt").write_text("b"); run("add", "-A", cwd=src); run("commit", "-q", "-m", "b", cwd=src)
    # (CI's shape: its checkout is shallow, fetch-depth 1, and the proof copies it with --no-hardlinks; from a shallow
    # source git writes a new pack, read-only: the .idx, .pack and .rev CI left)
    shallow = base / "checkout"
    run("clone", "-q", "--depth", "1", src.as_uri(), str(shallow), cwd=base)
    run("clone", "-q", "--no-hardlinks", str(shallow), str(base / "tokens-not-included"), cwd=base)
out = finish(base, None, base / "tokens-not-included", None, False, wait_s=3)
print(json.dumps({"left": out["left"], "exists": base.exists(), "why": out.get("left_why")}))
`;
  for (const shape of ["file", "git clone of a shallow checkout"]) {
    it(`a folder holding a read-only file still goes (${shape}): left false`, () => {
      const out = spawnSync(PYTHON, ["-c", readOnly, join(__dirname, "..", "scripts"), shape === "file" ? "file" : "git"], { encoding: "utf8", timeout: 60_000 });
      expect(out.status, out.stderr).toBe(0);
      expect(JSON.parse(out.stdout.trim().split("\n").pop()!)).toEqual({ left: false, exists: false, why: null });
    }, 60_000);
  }
  // (found: a regex over the source stays green on a stop that is wired but broken, so the run's stop is run on a
  // real tree: a "server" with a detached "gatherer" child, as npm start leaves them, and a sleeper that isn't the run's)
  it("and the run's own stop takes down a real tree it started, the detached child included, and nothing else", () => {
    const py = String.raw`
import json, os, subprocess, sys, tempfile, time
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from clone_check import process_table, stop_run
sleep = [sys.executable, "-c", "import time; time.sleep(120)"]
detached = 8 if os.name == "nt" else 0
server = subprocess.Popen([sys.executable, "-c",
    "import subprocess, sys; p = subprocess.Popen(%r, creationflags=%d); print(p.pid, flush=True); p.wait()" % (sleep, detached)],
    stdout=subprocess.PIPE, text=True)
child = int(server.stdout.readline())
other = subprocess.Popen(sleep)
try:
    stop_run(server, Path(tempfile.gettempdir()) / "tni-clone-none")
    # (a stopped process leaves the table when the system has reaped it, sooner or later on a loaded runner: look until
    # the stopped ones are gone, up to a deadline, never once at a fixed instant; at the deadline the result names who stayed)
    deadline = time.monotonic() + 10
    while True:
        alive = process_table()
        if not ({server.pid, child} & set(alive)) or time.monotonic() > deadline:
            break
        time.sleep(0.1)
    print(json.dumps({"server": server.pid in alive, "child": child in alive, "other": other.pid in alive}))
finally:
    other.kill()
`;
    const out = spawnSync(PYTHON, ["-c", py, join(__dirname, "..", "scripts")], { encoding: "utf8", timeout: 50_000 });
    expect(out.stderr).toBe("");
    expect(JSON.parse(out.stdout)).toEqual({ server: false, child: false, other: true });
  }, 60_000);
  // (found on Linux: a server started in a session of its own, as the run starts it there, whose group holds a process
  // no longer under it, orphaned when the shell between them exited, as npm's shell can leave node; a tree walk can't
  // find it, the group stop does. Process groups are POSIX's)
  it.skipIf(process.platform === "win32")("off Windows the stop takes the server's whole group, an orphaned member included, and reaps the server", () => {
    const py = String.raw`
import json, os, subprocess, sys, tempfile, time
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from clone_check import process_table, start_server, stop_run
sleep = [sys.executable, "-c", "import time; time.sleep(120)"]
# the server: starts a shell that starts a sleeper and exits, so the sleeper is orphaned but still in the server's group
# (the sleeper's output goes nowhere: holding the shell's captured pipe, it would keep the shell's run waiting on it)
mid = "import subprocess, sys; p = subprocess.Popen(%r, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); print(p.pid, flush=True)" % (sleep,)
server = start_server([sys.executable, "-c",
    "import subprocess, sys, time; m = subprocess.run([sys.executable, '-c', %r], capture_output=True, text=True); print(m.stdout.strip(), flush=True); time.sleep(120)" % mid],
    stdout=subprocess.PIPE, text=True)
orphan = int(server.stdout.readline())
other = subprocess.Popen(sleep)
try:
    time.sleep(0.3)
    before = process_table()
    stop_run(server, Path(tempfile.gettempdir()) / "tni-clone-none")
    # (the orphan, reparented once its shell exited, leaves the table only when its new parent reaps it: on public CI's
    # macOS runner that took longer than a fixed 0.5 s. Look until the stopped ones are gone, up to a deadline)
    deadline = time.monotonic() + 10
    while True:
        alive = process_table()
        if not ({server.pid, orphan} & set(alive)) or time.monotonic() > deadline:
            break
        time.sleep(0.1)
    print(json.dumps({"orphaned": before.get(orphan) != server.pid, "server": server.pid in alive, "orphan": orphan in alive,
                      "other": other.pid in alive, "reaped": server.returncode is not None}))
finally:
    other.kill()
`;
    const out = spawnSync(PYTHON, ["-c", py, join(__dirname, "..", "scripts")], { encoding: "utf8", timeout: 50_000 });
    expect(out.stderr).toBe("");
    expect(JSON.parse(out.stdout)).toEqual({ orphaned: true, server: false, orphan: false, other: true, reaped: true });
  }, 60_000);
  // (a server that crashed mid-run and was waited on before the stop: its group, the orphan in it included, is still the
  // run's, since the run started it in a session of its own; asking the dead server whether it leads anything can't tell)
  it.skipIf(process.platform === "win32")("off Windows a server that died and was reaped before the stop still has its group stopped, its orphan included", () => {
    const py = String.raw`
import json, os, subprocess, sys, tempfile, time
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from clone_check import process_table, start_server, stop_run
sleep = [sys.executable, "-c", "import time; time.sleep(120)"]
mid = "import subprocess, sys; p = subprocess.Popen(%r, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); print(p.pid, flush=True)" % (sleep,)
# the server: leaves an orphan in its group, then crashes
server = start_server([sys.executable, "-c",
    "import subprocess, sys; m = subprocess.run([sys.executable, '-c', %r], capture_output=True, text=True); print(m.stdout.strip(), flush=True); sys.exit(3)" % mid],
    stdout=subprocess.PIPE, text=True)
orphan = int(server.stdout.readline())
other = subprocess.Popen(sleep)
try:
    server.wait(timeout=20)
    stop_run(server, Path(tempfile.gettempdir()) / "tni-clone-none")
    deadline = time.monotonic() + 10
    while True:
        alive = process_table()
        if orphan not in alive or time.monotonic() > deadline:
            break
        time.sleep(0.1)
    print(json.dumps({"crashed": server.returncode, "orphan": orphan in alive, "other": other.pid in alive}))
finally:
    other.kill()
`;
    const out = spawnSync(PYTHON, ["-c", py, join(__dirname, "..", "scripts")], { encoding: "utf8", timeout: 50_000 });
    expect(out.stderr).toBe("");
    expect(JSON.parse(out.stdout)).toEqual({ crashed: 3, orphan: false, other: true });
  }, 60_000);
  // (the one danger of stopping by the dead server's pid: once reaped, that pid is free, and a new process can hold it)
  it("a reaped server's group is stopped only while members are left and none of them took its pid", () => {
    const py = String.raw`
import json, sys
sys.path.insert(0, sys.argv[1])
from clone_check import group_is_ours
print(json.dumps([group_is_ours(500, False, set()), group_is_ours(500, True, {501, 502}), group_is_ours(500, True, set()),
                  group_is_ours(500, True, {500, 501})]))
`;
    const out = spawnSync(PYTHON, ["-c", py, join(__dirname, "..", "scripts")], { encoding: "utf8", timeout: 30_000 });
    expect(out.stderr).toBe("");
    // (alive or a zombie: ours; reaped with its orphans left: ours; reaped and empty: nothing to stop; its pid taken anew: not ours)
    expect(JSON.parse(out.stdout)).toEqual([true, true, false, false]);
  });
  // (found: a run whose own checks passed but whose folder couldn't be removed said left true and ok true;
  // a stranger's clone that leaves itself behind is a failed run. The verdict is one helper, and the run takes it: the
  // second case drives main() itself, its clone, install, build and server stood in for, finish() saying what it left)
  it("a run that leaves its folder behind fails: ok false, exit 1, whatever its checks said", () => {
    const py = String.raw`
import json, sys
sys.path.insert(0, sys.argv[1])
from clone_check import verdict
print(json.dumps([verdict({"ok": True, "left": False}), verdict({"ok": True, "left": True}), verdict({"ok": False, "left": False}), verdict({"ok": True})]))
`;
    const out = spawnSync(PYTHON, ["-c", py, join(__dirname, "..", "scripts")], { encoding: "utf8", timeout: 30_000 });
    expect(out.stderr).toBe("");
    expect(JSON.parse(out.stdout)).toEqual([true, false, false, true]);   // (the last: --keep, nothing was to be removed)
  }, 60_000);
  it.each([[false, 0, true], [true, 1, false]])("main() with finish() leaving the folder %s: exit %i, ok %s", (left, code, ok) => {
    const py = String.raw`
import io, json, os, sys, contextlib
sys.path.insert(0, sys.argv[1])
import clone_check as c
left = sys.argv[2] == "true"
class Server:
    pid = 0
c.run = lambda *a, **k: None
c.plain_path = lambda: os.environ["PATH"]
c.tool = lambda cmd, env: cmd
c.generated_home = lambda home: home
# (only clone_check's own Popen, the server's start, is stood in for: patching the module's Popen broke subprocess.run,
# which main() still uses for its real git rev-parse; seen as "'Server' object does not support the context
# manager protocol")
import subprocess as _sp
class _Sub:
    Popen = staticmethod(lambda *a, **k: Server())
    def __getattr__(self, name): return getattr(_sp, name)
c.subprocess = _Sub()
c.get = lambda url: (200, json.dumps({"agents": [{"lane": c.LANE}]}))
c.time.sleep = lambda s: None
import shutil
c.finish = lambda base, server, clone, log, keep: (log and log.close(), shutil.rmtree(base), {"stopped": [], "left": left})[2]   # (the folder really goes)
sys.argv = ["clone_check.py", "--port", "0"]
buf = io.StringIO()
with contextlib.redirect_stdout(buf):
    code = c.main()
r = json.loads(buf.getvalue())
print(json.dumps({"code": code, "ok": r["ok"], "error": r.get("error")}))
`;
    const out = spawnSync(PYTHON, ["-c", py, join(__dirname, "..", "scripts"), String(left)], { encoding: "utf8", timeout: 30_000 });
    expect(out.stderr).toBe("");
    // (the run's own error rides along: a stand-in that missed a step shows here, not as a bare ok false)
    expect(JSON.parse(out.stdout)).toEqual({ code, ok, error: null });
  }, 60_000);
});

// THE RELEASE PROOF, the stranger's path end to end as CI runs it: `--demo --install ci --port 0`. The run itself clones,
// installs, builds and serves, a heavy job for a slot and for CI; here its decisions, each run for real with stand-ins
describe("the clone check as the release proof (--demo --install ci --port 0)", () => {
  const py = (code: string, ...args: string[]) => spawnSync(PYTHON, ["-c", code, join(__dirname, "..", "scripts"), ...args], { encoding: "utf8", timeout: 30_000 });
  it("the install step is the README's npm install, or npm ci when asked: the lockfile's tree", () => {
    const out = py(`import json,sys; sys.path.insert(0, sys.argv[1]); from clone_check import install_cmd; print(json.dumps([install_cmd("install")[:2], install_cmd("ci")[:2]]))`);
    expect(out.stderr).toBe("");
    expect(JSON.parse(out.stdout)).toEqual([["npm", "install"], ["npm", "ci"]]);
  }, 60_000);
  // (the plain PATH named Windows' two folders on every system; a Linux run worked only where git sat in /usr/bin, since
  // npm runs each script through `sh`)
  it("the plain PATH ends in the system's own folders: sh's on Linux and macOS, System32 on Windows", () => {
    const out = py(String.raw`
import json, os, sys
sys.path.insert(0, sys.argv[1])
from clone_check import plain_path, system_dirs
fake = {"git": "/opt/git/bin/git", "node": "/opt/node/bin/node", "npm": "/opt/node/bin/npm"}
# (Windows' folders whole, made by Windows' rules on every host: asked on Linux, they came out C:\Windows/System32)
os.environ["SystemRoot"] = r"C:\Windows"
print(json.dumps({"posix": system_dirs("posix"), "nt": [d.lower() for d in system_dirs("nt")],
                  "tail": plain_path(fake.get).split(os.pathsep)[-len(system_dirs()):] == system_dirs()}))
`);
    expect(out.stderr).toBe("");
    expect(JSON.parse(out.stdout)).toEqual({ posix: ["/usr/local/bin", "/usr/bin", "/bin"], nt: ["c:\\windows\\system32", "c:\\windows"], tail: true });
  }, 60_000);
  // (the server's answers, stood in for by url: the demo's own contract, src/server/demo.ts)
  const DEMO = String.raw`
import json, sys
sys.path.insert(0, sys.argv[1])
import clone_check as c
def answers(broken):
    table = {"/world": (200, json.dumps({"t": 1, "floors": [], "agents": []})),
             "/world?agents=" + c.DEMO_SCENE: (200, json.dumps({"t": 1, "floors": [], "agents": [{"lane": "vega"}, {"lane": "rigel"}]})),
             "/": (200, "<html>"), "/app.js": (200, "x"), "/agents": (404, "")}
    if broken == "live world": table["/world"] = (200, json.dumps({"agents": [{"lane": "someone"}]}))
    if broken == "no scene": table["/world?agents=" + c.DEMO_SCENE] = (404, "")
    if broken == "empty scene": table["/world?agents=" + c.DEMO_SCENE] = (200, json.dumps({"agents": []}))
    if broken == "no script": table["/app.js"] = (404, "")
    if broken == "no page": table["/"] = (0, "")
    if broken == "live route": table["/agents"] = (200, "{}")
    return lambda url: table[url[len("http://x"):]]
`;
  it("a demo passes on its own answers: an empty building, a shipped scene's agents, the page, its script, a live route refused", () => {
    const out = py(DEMO + String.raw`
checks = c.demo_checks("http://x", answers(None))
print(json.dumps({"checks": checks, "ok": c.demo_ok(checks, False, [])}))
`);
    expect(out.stderr).toBe("");
    expect(JSON.parse(out.stdout)).toEqual({ checks: { world_empty: true, scene_agents: 2, page: 200, script: 200, live_refused: true }, ok: true });
  }, 60_000);
  it.each(["live world", "no scene", "empty scene", "no script", "no page", "live route"])("and fails when the demo answers wrong: %s", (broken) => {
    const out = py(DEMO + String.raw`
print(json.dumps(c.demo_ok(c.demo_checks("http://x", answers(sys.argv[2])), False, [])))
`, broken);
    expect(out.stderr).toBe("");
    expect(JSON.parse(out.stdout)).toBe(false);
  }, 60_000);
  it("a demo that started a gatherer, or logged an error, fails whatever it answered", () => {
    const out = py(DEMO + String.raw`
checks = c.demo_checks("http://x", answers(None))
print(json.dumps([c.demo_ok(checks, True, []), c.demo_ok(checks, False, ["tni: error"]), c.demo_ok(checks, False, [])]))
`);
    expect(out.stderr).toBe("");
    expect(JSON.parse(out.stdout)).toEqual([false, false, true]);
  }, 60_000);
  // (main() itself, its clone, install, build and server stood in for: what it runs and asks, by the flags)
  const MAIN = DEMO + String.raw`
import io, os, contextlib, shutil, subprocess as _sp
ran, started, asked = [], [], []
c.run = lambda step, cmd, cwd, env, log: (ran.append(cmd), log.append({"step": step, "ok": True, "s": 0}))[1]
c.plain_path = lambda: os.environ["PATH"]
c.tool = lambda cmd, env: cmd
class Server:
    pid = 0
class _Sub:
    Popen = staticmethod(lambda cmd, **k: (started.append(cmd), Server())[1])
    def __getattr__(self, name): return getattr(_sp, name)
c.subprocess = _Sub()
inner = answers(None)
def fake_get(url):
    asked.append(url)
    return inner("http://x" + url[url.index("/", len("http://")):])
c.get = fake_get
c.time.sleep = lambda s: None
c.port_free = lambda port: True
c.finish = lambda base, server, clone, log, keep: (log and log.close(), shutil.rmtree(base), {"stopped": [], "left": False})[2]
def main(*argv):
    sys.argv = ["clone_check.py", *argv]
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        code = c.main()
    return code, json.loads(buf.getvalue())
`;
  it("--demo --install ci --port 0: npm ci, the demo started on a free port of the run's own, every check asked on that port, no generated home", () => {
    const out = py(MAIN + String.raw`
made = []
c.generated_home = lambda home: made.append(home)
code, r = main("--demo", "--install", "ci", "--port", "0")
port = r["port"]
print(json.dumps({"code": code, "ok": r["ok"], "error": r.get("error"), "install": [x[:2] for x in ran if x[0] == "npm"][0], "port": port > 0,
                  "start": started[0][1:] == ["start", "--", "--port", str(port), "--demo"], "asked": all(u.startswith("http://127.0.0.1:%d/" % port) for u in asked),
                  "scene": any(u.endswith("/world?agents=" + c.DEMO_SCENE) for u in asked), "home": made, "demo": r["demo"], "steps": [s["step"] for s in r["steps"]]}))
`);
    expect(out.stderr).toBe("");
    expect(JSON.parse(out.stdout)).toEqual({ code: 0, ok: true, error: null, install: ["npm", "ci"], port: true, start: true, asked: true, scene: true, home: [], demo: true,
      steps: ["clone", "checkout", "npm ci", "npm run build"] });
  }, 60_000);
  // WHAT THE CLONE WEIGHS IS IN THE RESULT (spec 006 NFR3: "the clone's size" in the report): the fresh clone's files and
  // bytes, its history included, taken before the install and the build add theirs
  it("the result carries the fresh clone's weight, history included, as it was before the install", () => {
    const out = py(MAIN + String.raw`
from pathlib import Path
def fake_run(step, cmd, cwd, env, log):
    log.append({"step": step, "ok": True, "s": 0})
    if step == "clone":
        clone = Path(cmd[-1])
        (clone / ".git").mkdir(parents=True)
        (clone / ".git" / "pack").write_bytes(b"x" * 700)
        (clone / "src").mkdir()
        (clone / "src" / "a.ts").write_bytes(b"y" * 300)
    if step.startswith("npm"):
        (Path(cwd) / "node_modules").mkdir(exist_ok=True)
        (Path(cwd) / "node_modules" / "big.js").write_bytes(b"z" * 5000)
c.run = fake_run
code, r = main("--demo", "--install", "ci", "--port", "0")
print(json.dumps({"code": code, "error": r.get("error"), "clone": r.get("clone")}))
`);
    expect(out.stderr).toBe("");
    expect(JSON.parse(out.stdout)).toEqual({ code: 0, error: null, clone: { files: 2, bytes: 1000 } });
  }, 60_000);
  it("a demo whose gatherer port is taken once it runs fails: it started something live", () => {
    const out = py(MAIN + String.raw`
free = {"n": 0}
def port_free(port):
    free["n"] += 1
    return free["n"] <= 1          # (the port's own refusal check passes; the gatherer's port, asked after, is held)
c.port_free = port_free
code, r = main("--demo", "--install", "ci", "--port", "0")
print(json.dumps({"code": code, "ok": r["ok"], "gatherer_started": r["gatherer_started"]}))
`);
    expect(out.stderr).toBe("");
    expect(JSON.parse(out.stdout)).toEqual({ code: 1, ok: false, gatherer_started: true });
  }, 60_000);
  it("without --demo nothing changes: npm install, no --demo on the start line, a generated home, the agent waited for", () => {
    const out = py(MAIN + String.raw`
made = []
c.generated_home = lambda home: made.append(1)
c.get = lambda url: (200, json.dumps({"agents": [{"lane": c.LANE}]}))
code, r = main("--port", "0")
print(json.dumps({"code": code, "ok": r["ok"], "install": [x[:2] for x in ran if x[0] == "npm"][0], "start": started[0][1:4], "demo_flag": "--demo" in started[0],
                  "home": made, "has": sorted(k for k in ("agent_on_world_s", "checks") if k in r)}))
`);
    expect(out.stderr).toBe("");
    expect(JSON.parse(out.stdout)).toEqual({ code: 0, ok: true, install: ["npm", "install"], start: ["start", "--", "--port"], demo_flag: false, home: [1], has: ["agent_on_world_s"] });
  }, 60_000);

  // THE PAGE IS OPENED, NOT ONLY ASKED FOR (--browse): "a page loads" was an HTTP 200 for the page and its script, which a
  // page that throws on its first line also gives. The browser is the real run's; what it read is judged here
  const GOOD = `{"errors": [], "failed": [], "workers": 4, "floors": 3, "canvas": [1280, 720]}`;
  it("browse_verdict: a page with no error, its agents, a floor and a sized canvas passes; each thing missing fails by itself", () => {
    const out = py(String.raw`
import json, sys
sys.path.insert(0, sys.argv[1])
import clone_check as c
good = json.loads(sys.argv[2])
cases = {"good": good, "page error": {**good, "errors": ["page error: x is not defined"]}, "console error": {**good, "errors": ["console: boom"]},
         "a script missing": {**good, "failed": ["http://127.0.0.1:1/app.js"]}, "data missing": {**good, "failed": ["http://127.0.0.1:1/world?agents=demo-work"]},
         "a style missing": {**good, "failed": ["http://127.0.0.1:1/style.css?v=3"]}, "art missing": {**good, "failed": ["http://127.0.0.1:1/cast/vega.png", "http://127.0.0.1:1/art/x.WEBP?v=2"]},
         "fewer agents": {**good, "workers": 3}, "no agents": {**good, "workers": 0}, "no floor": {**good, "floors": 0}, "never drew": {**good, "workers": None, "floors": None},
         "no canvas": {**good, "canvas": None}, "a canvas of no size": {**good, "canvas": [0, 720]}, "nothing read": {}}
print(json.dumps({k: c.browse_verdict(v, 4)["ok"] for k, v in cases.items()}))
print(json.dumps(c.browse_verdict(cases["art missing"], 4)))
print(json.dumps(c.browse_verdict(good, 0)["ok"]))
print(json.dumps(c.browse_verdict({**good, "failed": ["http://h/app.js", "http://h/app.js", "http://h/a.png", "http://h/a.png"]}, 4)))
`, GOOD);
    expect(out.stderr).toBe("");
    const [oks, art, noScene, twice] = out.stdout.trim().split("\n").map((l) => JSON.parse(l));
    // (a file that failed is said once, however many times the browser reported it: the real run named app.js twice)
    expect(twice).toMatchObject({ ok: false, failed: ["http://h/app.js"], art_missing: 1 });
    expect(oks).toEqual({ good: true, "page error": false, "console error": false, "a script missing": false, "data missing": false, "a style missing": false, "art missing": true,
      "fewer agents": false, "no agents": false, "no floor": false, "never drew": false, "no canvas": false, "a canvas of no size": false, "nothing read": false });
    // (art that did not come is counted and said, never a failure, and never listed among the files the page needs)
    expect(art).toMatchObject({ ok: true, art_missing: 2, failed: [] });
    // (a scene /world gave no agents for is no scene to have drawn)
    expect(noScene).toBe(false);
  });
  // (the bare URL, the one a demo's start prints: the server sends it to the scene, so the scene's agents drawn there are
  // the proof that a stranger's `npm start -- --demo` opens on the colony at work)
  it("--demo --browse: the bare page is opened on the run's own port while the server is up, and its verdict is the run's", () => {
    const out = py(MAIN + String.raw`
opened, read = [], json.loads(sys.argv[2])     # (read now: main() runs with an argv of its own)
def browse(url, wait_s=30):
    opened.append((url, len(started)))
    return read
c.browse = browse
code, r = main("--demo", "--install", "ci", "--port", "0", "--browse")
print(json.dumps({"code": code, "ok": r["ok"], "error": r.get("error"), "url": opened[0][0] == "http://127.0.0.1:%d/" % r["port"], "once": len(opened),
                  "server_up": opened[0][1] == 1, "browse": r["browse"]["ok"], "want": r["browse"]["want_agents"] == r["checks"]["scene_agents"]}))
`, `{"errors": [], "failed": [], "workers": 99, "floors": 3, "canvas": [1280, 720]}`);
    expect(out.stderr).toBe("");
    expect(JSON.parse(out.stdout)).toEqual({ code: 0, ok: true, error: null, url: true, once: 1, server_up: true, browse: true, want: true });
  }, 60_000);
  it("a page that throws fails the proof though every route answered 200", () => {
    const out = py(MAIN + String.raw`
read = json.loads(sys.argv[2])
c.browse = lambda url, wait_s=30: read
code, r = main("--demo", "--install", "ci", "--port", "0", "--browse")
print(json.dumps({"code": code, "ok": r["ok"], "page": r["checks"]["page"], "script": r["checks"]["script"], "errors": r["browse"]["errors"]}))
`, `{"errors": ["page error: boom"], "failed": [], "workers": 99, "floors": 3, "canvas": [1280, 720]}`);
    expect(out.stderr).toBe("");
    expect(JSON.parse(out.stdout)).toEqual({ code: 1, ok: false, page: 200, script: 200, errors: ["page error: boom"] });
  }, 60_000);
  it("without --browse no browser is opened and the result has no browse", () => {
    const out = py(MAIN + String.raw`
opened = []
c.browse = lambda url, wait_s=30: opened.append(url)
code, r = main("--demo", "--install", "ci", "--port", "0")
print(json.dumps({"code": code, "opened": opened, "browse": "browse" in r}))
`);
    expect(out.stderr).toBe("");
    expect(JSON.parse(out.stdout)).toEqual({ code: 0, opened: [], browse: false });
  }, 60_000);
  // (a proof that quietly drops its browser half proves what it proved before)
  it("NEVER SKIPPED: with Playwright missing where it runs, --browse fails the run by name and says what to install", () => {
    const out = py(MAIN + String.raw`
sys.modules["playwright"] = None
sys.modules["playwright.sync_api"] = None
code, r = main("--demo", "--install", "ci", "--port", "0", "--browse")
print(json.dumps({"code": code, "ok": r["ok"], "names": "playwright" in r.get("error", "").lower(), "how": "pip install playwright" in r.get("error", "") and "playwright install chromium" in r.get("error", "")}))
`);
    expect(out.stderr).toBe("");
    expect(JSON.parse(out.stdout)).toEqual({ code: 1, ok: false, names: true, how: true });
  }, 60_000);
  it("--browse without --demo is refused before anything is cloned: it opens the demo's scene", () => {
    const before = clones();
    const r = spawnSync(PYTHON, [SCRIPT, "--browse", "--port", "0", "--dry-run"], { encoding: "utf8", timeout: 30_000 });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("--demo");
    expect(clones()).toBe(before);
  });
});
