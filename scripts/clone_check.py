"""A stranger's clone, run as the README says, with nothing of this machine's fleet: one command, one JSON line.

    python scripts/clone_check.py [--ref HEAD] [--port 8786] [--source file|contract] [--keep]
    python scripts/clone_check.py --demo --install ci --port 0 --browse      # the release proof, as CI runs it

`--demo` is the stranger's path with no data of anyone's: fresh clone, `npm ci` (`--install ci`: the lockfile's tree), build,
`npm start -- --demo` on a free port (`--port 0`), then the demo's answers: its bare /world an empty building, a shipped
scene with its agents, the page and its script, a live route refused, and no gatherer started. One JSON line, exit 0 or 1,
everything stopped and the folder gone, as below. `--browse` then opens the scene's page in a headless browser and fails
on a script error, a file the page needs that did not come, or a page that drew no agent or no floor (it needs Playwright
and its Chromium where the proof runs, and fails by name without them).

The open-source card (JJ: "instantiate a new session ... that does not use command bridge or reference
it at all and drive an instance of TNI out of that session"). It clones this repo at `--ref` into a fresh folder outside
it, runs the README's steps (npm install, npm run build, npm start), and serves it against a GENERATED home: one Claude
Code log written for the run, never the user's real Claude folders (generated data only). The server and
the gatherer it starts get a PATH of node, git and the system alone, so no `command-bridge` and none of the machine's
other tools can be found, and a gatherer port of their own, never the default 8792.

It passes when the page answers, `/world` names the generated session's agent, and the server's log holds no error.
Everything it started is stopped at the end (the gatherer outlives the server it was started by: it is found by the
clone's own path on its command line), and the folder removed unless `--keep`. Run it on a slot: it installs, builds and
serves, so it is a heavy run, and it lowers its own children's priority to below normal.
"""
from __future__ import annotations

import argparse
import json
import ntpath
import os
import shutil
import socket
import stat
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
LANE = "vega"   # a cast member: the clone draws it from web/cast, as a stranger's session named so would be
BELOW = getattr(subprocess, "BELOW_NORMAL_PRIORITY_CLASS", 0)
# (the default ports of an installed TNI, its page and its gatherer, and of Command Bridge, which TNI reads: refused even
# when free, since an install restarting would want them back and find the check on them)
DEFAULT_PORTS = {8765, 8790, 8792}


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def port_free(port: int) -> bool:
    """Whether nothing holds `port` on this machine: another server there would answer /world and fake a pass.
    A bind alone isn't enough: on Windows a bind to 127.0.0.1 succeeds beside a listener on 0.0.0.0,
    on :: or at node's default listen(port), each of which still answers http://127.0.0.1:port (on the
    fix). So the port is busy when anything answers a connect there, or the bind is refused."""
    with socket.socket() as c:
        c.settimeout(1)
        if c.connect_ex(("127.0.0.1", port)) == 0:
            return False
    with socket.socket() as s:
        try:
            s.bind(("127.0.0.1", port))
            return True
        except OSError:
            return False


def descendants(parents: dict[int, int], root: int) -> list[int]:
    """Every process under `root` in a {pid: parent pid} table, deepest first, `root` last: what a stop takes down. The
    gatherer the server starts is detached but still its child, so it is in the tree while the server lives."""
    kids: dict[int, list[int]] = {}
    for pid, parent in parents.items():
        if pid != parent:
            kids.setdefault(parent, []).append(pid)
    # (each pid once: a reused pid can make a parent loop, which would recurse until RecursionError and skip the stop by
    # folder after it)
    out: list[int] = []
    seen = {root}
    def walk(p: int) -> None:
        for k in kids.get(p, []):
            if k in seen:
                continue
            seen.add(k)
            walk(k)
            out.append(k)
    walk(root)
    return out + [root]


def process_table() -> dict[int, int]:
    """{pid: parent pid} for every process now running. Off Windows a zombie, a process stopped but not yet reaped by its
    parent, is left out: it runs nothing, and `ps` lists it until it is reaped."""
    if os.name != "nt":
        rows = subprocess.run(["ps", "-eo", "pid=,ppid=,stat="], capture_output=True, text=True).stdout.split("\n")
        return {int(r[0]): int(r[1]) for r in (x.split() for x in rows if x.strip()) if len(r) >= 3 and not r[2].startswith("Z")}
    ps = "Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId) $($_.ParentProcessId)\" }"
    rows = subprocess.run([powershell(), "-NoProfile", "-Command", ps], capture_output=True, text=True).stdout.split("\n")
    return {int(a): int(b) for a, b in (r.split() for r in rows if len(r.split()) == 2)}


def stop_tree(root: int) -> list[int]:
    """Stop the tree the check started, from its own process down (npm start may run node with a relative
    path, so a command-line match alone can miss the server)."""
    gone = []
    for pid in descendants(process_table(), root):
        try:
            if os.name == "nt":
                subprocess.run(["taskkill", "/PID", str(pid), "/F"], capture_output=True)
            else:
                os.kill(pid, 9)
            gone.append(pid)
        except OSError:
            pass
    return gone


def stop_run(server: subprocess.Popen | None, clone: Path) -> list[int]:
    """Everything the run started: the tree under the process it started first, while the server still holds its detached
    gatherer as a child; off Windows also the server's whole process group, which npm's shell and node share with it
    and a tree walk can miss; then any node left that names the clone's folder. The server is reaped, so it is gone,
    not a zombie that still lists."""
    if not server:
        return stop_clone_processes(clone)
    gone = stop_tree(server.pid) + stop_group(server)
    try:
        server.wait(timeout=10)
    except subprocess.TimeoutExpired:
        pass
    return gone + stop_clone_processes(clone)


def group_members(group: int) -> set[int]:
    """Off Windows, the pids now in process group `group`, zombies left out (they run nothing)."""
    rows = subprocess.run(["ps", "-eo", "pid=,pgid=,stat="], capture_output=True, text=True).stdout.split("\n")
    return {int(r[0]) for r in (x.split() for x in rows if x.strip()) if len(r) >= 3 and int(r[1]) == group and not r[2].startswith("Z")}


def group_is_ours(leader: int, reaped: bool, members: set[int]) -> bool:
    """Whether group `leader` is still the one the run started (its server, in a session of its own, so the group's id is
    the server's pid by construction), and so safe to kill. Not yet reaped, the server's pid is held by it, alive or a
    zombie, so no other process can have it: ours. Reaped (it crashed mid-run and was waited on), its pid is free again:
    the group is ours only while members are left (a pid can't be handed out while a group of that id has members) and
    none of them is a new process under that pid; with none left there is nothing to stop."""
    if not reaped:
        return True
    return bool(members) and leader not in members


def stop_group(server: subprocess.Popen) -> list[int]:
    """Off Windows, the process group of a server the run started in a session of its own, every member killed: npm's
    shell and node share it, and an orphan in it is out of reach of a tree walk. Decided by how the run started it, never
    by asking the server, so a server that died before the stop still has its group stopped. A server in the caller's
    group (a test's, started without a session of its own) is never stopped by group, so a stop can't take down whoever
    ran the check."""
    if os.name == "nt" or server.pid not in OWN_SESSION:
        return []
    reaped = server.returncode is not None
    if not group_is_ours(server.pid, reaped, group_members(server.pid) if reaped else set()):
        return []
    try:
        os.killpg(server.pid, 9)
        return [server.pid]
    except OSError:   # (no member left: the group went with the tree)
        return []


# (the servers this run started in a session of their own: their group id is their pid, start_server)
OWN_SESSION: set[int] = set()


def start_server(args: list[str], **kw) -> subprocess.Popen:
    """The server, off Windows in a session of its own, so the stop takes its whole group, and only it."""
    server = subprocess.Popen(args, start_new_session=os.name != "nt", **kw)
    if os.name != "nt":
        OWN_SESSION.add(server.pid)
    return server


def git_dir(git: Path) -> Path:
    """The folder git runs from on a plain PATH. On Windows, Git for Windows' own `cmd` folder: its `mingw64\\bin` git, which
    `which` can find first, crashes on a clone with nothing of the install beside it (0xC0000005 in 0.1 s).
    Anywhere else, git's own folder."""
    for up in git.parents:
        if (up / "cmd" / git.name).exists() and (up / "mingw64").is_dir():
            return up / "cmd"
    return git.parent


def plain_path(which=shutil.which) -> str:
    """The folder of every tool the README runs (git, node and npm, each found on its own: an fnm shell's node has no npm
    beside it), then the system's: nothing else of this machine's PATH."""
    found = {t: which(t) for t in ("git", "node", "npm")}
    missing = [t for t, p in found.items() if not p]
    if missing:
        sys.exit(f"not on PATH: {', '.join(missing)}")
    dirs = [git_dir(Path(found["git"])), Path(found["npm"]).parent, Path(found["node"]).parent]
    return os.pathsep.join(dict.fromkeys([str(d) for d in dirs] + system_dirs()))


def powershell() -> str:
    """Windows PowerShell by its full path under the system's root: it lives in System32\\WindowsPowerShell\\v1.0, which
    the plain PATH (system_dirs) doesn't hold, so a bare `powershell` was not found in a stranger's fresh clone. Windows'
    own: elsewhere its callers read the process table with `ps`, and asking for it there is a mistake said."""
    if os.name != "nt":
        raise RuntimeError("Windows PowerShell is asked for on a system that isn't Windows")
    return ntpath.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")


def system_dirs(name: str = os.name) -> list[str]:
    """The system's own folders, what any shell has before a user adds a thing: on Windows System32 and the root; anywhere
    else the three every POSIX system has, where `sh` is, which npm runs each script through. (The plain PATH named the
    Windows two on every system, and a Linux run worked only where git happened to sit in /usr/bin.)"""
    if name == "nt":
        # (Windows' path rules whatever the host: asked on Linux, os.path would make C:\Windows/System32)
        root = os.environ.get("SystemRoot", r"C:\Windows")
        return [ntpath.join(root, "System32"), root]
    return ["/usr/local/bin", "/usr/bin", "/bin"]


def folder_weight(folder: Path) -> dict:
    """What a folder holds: its files and their bytes, everything under it counted, a clone's history (.git) included.
    Taken of the fresh clone before anything is installed or built, it is what cloning the repo costs a stranger."""
    sizes = [p.stat().st_size for p in folder.rglob("*") if p.is_file()]
    return {"files": len(sizes), "bytes": sum(sizes)}


def install_cmd(kind: str) -> list[str]:
    """The install step: `install`, the README's own line, or `ci`, the lockfile's exact tree and nothing else, which is
    what proves a release installs as it was tested."""
    return ["npm", "ci" if kind == "ci" else "install", "--no-audit", "--no-fund"]


DEMO_SCENE = "demo-work"   # a scene the repo ships (scripts/demo_world.py), made-up files in a public repo's shape


def demo_checks(base: str, fetch=None) -> dict:
    """What a demo server must answer (`--demo`: fixtures only, nothing live read or started): its bare /world is an empty
    building, a shipped scene plays with its agents, the page and its script load, and a live route is refused."""
    fetch = fetch or get
    def world(url: str) -> list | None:
        code, body = fetch(url)
        if code != 200:
            return None
        try:
            w = json.loads(body)
        except ValueError:
            return None
        w = w[-1] if isinstance(w, list) and w else w
        return w.get("agents") if isinstance(w, dict) and isinstance(w.get("agents"), list) else None
    bare, scene = world(f"{base}/world"), world(f"{base}/world?agents={DEMO_SCENE}")
    return {"world_empty": bare == [], "scene_agents": len(scene or []), "page": fetch(f"{base}/")[0], "script": fetch(f"{base}/app.js")[0],
            "live_refused": fetch(f"{base}/agents")[0] == 404}


def demo_ok(checks: dict, gatherer_started: bool, errors: list[str]) -> bool:
    """Whether a demo run passed: every answer above, no gatherer on the port it was given, and a clean log."""
    return (checks.get("world_empty") is True and checks.get("scene_agents", 0) > 0 and checks.get("page") == 200 and checks.get("script") == 200
            and checks.get("live_refused") is True and not gatherer_started and not errors)


# THE PAGE IS OPENED, NOT ONLY ASKED FOR (`--browse`): "a page loads" was an HTTP 200 for the page and for its script, which a
# page that throws on its first line also gives. A headless browser opens the demo's bare page, which the server sends to its
# scene, and the proof reads what the page itself says it drew.
ART = (".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".ico", ".avif")
BROWSE_WAIT_S = 30


def optional_file(url: str) -> bool:
    """A file the page may be without: art alone (a clone with no art sheet draws its stand-ins). A script, a style or the
    page's data is needed, whatever its name ends in after a `?`."""
    return urllib.parse.urlsplit(url).path.lower().endswith(ART)


def browse_verdict(seen: dict, want_agents: int) -> dict:
    """WHAT THE PAGE SHOWED, JUDGED (pure: `seen` is what `browse` read off the browser). It passes when the page threw no
    error and logged none, every file it needs came (a failed request for art is counted and said, never a failure), its own
    snapshot holds the scene's agents and at least one floor, and its canvas has a size. `seen`: `errors` (page errors and
    console errors, as text), `failed` (the URL of every request that failed or answered 400 or more), `workers` and `floors`
    (counts from the page's snapshot, None if the page never had one) and `canvas` ([width, height] or None)."""
    errors = [str(e) for e in seen.get("errors") or []]
    # (each file once: a 404 is heard as a response and, for a script, again as a load that failed)
    failed = list(dict.fromkeys(str(u) for u in seen.get("failed") or []))
    needed = [u for u in failed if not optional_file(u)]
    workers, floors, canvas = seen.get("workers"), seen.get("floors"), seen.get("canvas")
    drawn = isinstance(workers, int) and workers >= want_agents > 0 and isinstance(floors, int) and floors > 0
    sized = isinstance(canvas, (list, tuple)) and len(canvas) == 2 and all(isinstance(v, (int, float)) and v > 0 for v in canvas)
    return {"ok": not errors and not needed and drawn and sized, "errors": errors[:5], "failed": needed[:5], "art_missing": len(failed) - len(needed),
            "workers": workers, "floors": floors, "canvas": canvas, "want_agents": want_agents}


def browse(url: str, wait_s: float = BROWSE_WAIT_S) -> dict:
    """Open `url` in headless Chromium and return what `browse_verdict` judges. NEVER SKIPPED: with Playwright or its browser
    missing it raises by name, since a proof that quietly drops its browser half proves what it did before."""
    try:
        from playwright.sync_api import Error as PlaywrightError, sync_playwright
        from browser_low import launch_browser
    except ImportError as e:
        raise RuntimeError(f"--browse needs Playwright and psutil where the proof runs ({e.name} is missing): "
                           "pip install playwright psutil, then: playwright install chromium") from e
    seen: dict = {"errors": [], "failed": [], "workers": None, "floors": None, "canvas": None}
    try:
        with sync_playwright() as p:
            b = launch_browser(p)
            try:
                pg = b.new_page(viewport={"width": 1280, "height": 720})
                pg.on("pageerror", lambda e: seen["errors"].append(f"page error: {e}"))
                # (a failed load is in `failed`, by its URL, where art is told from what the page needs: its console line
                # names no file)
                pg.on("console", lambda m: seen["errors"].append(f"console: {m.text}") if m.type == "error" and "Failed to load resource" not in m.text else None)
                pg.on("requestfailed", lambda r: seen["failed"].append(r.url))
                pg.on("response", lambda r: seen["failed"].append(r.url) if r.status >= 400 else None)
                pg.goto(url, wait_until="load", timeout=wait_s * 1000)
                try:
                    pg.wait_for_function("() => window.__tni && window.__tni.snapshot().workers.length > 0", timeout=wait_s * 1000)
                except PlaywrightError:
                    pass     # (a page that never drew: said by the counts below, with whatever errors it gave)
                pg.wait_for_timeout(1000)     # (a second of frames: an error thrown while drawing is one too)
                read = pg.evaluate("""() => { const s = window.__tni ? window.__tni.snapshot() : null, c = document.querySelector('canvas');
                    return { workers: s ? s.workers.length : null, floors: s ? Object.keys(s.order || {}).length : null,
                             canvas: c ? [c.width, c.height] : null }; }""")
                seen.update(read)
            finally:
                b.close()
    except PlaywrightError as e:
        # (no browser installed, or the page never loaded: a failure of the proof, said, not a crash of the script)
        seen["errors"].append(f"browser: {str(e).splitlines()[0][:200]}")
    return seen


def generated_home(home: Path) -> Path:
    """One session's log under home/.claude/projects: a named lane and one Read, written now."""
    proj = home / ".claude" / "projects" / "clone-check"
    proj.mkdir(parents=True)
    now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    recs = [{"type": "agent-name", "agentName": LANE},
            {"type": "assistant", "timestamp": now, "message": {"content": [
                {"type": "tool_use", "id": "toolu_clone_1", "name": "Read", "input": {"file_path": str(home / "work" / "notes.md")}}]}}]
    (proj / "s-clone.jsonl").write_text("".join(json.dumps(r) + "\n" for r in recs), encoding="utf-8")
    return home / ".claude"


def tool(cmd: list[str], env: dict[str, str]) -> list[str]:
    """The command with its program's full path, found on `env`'s PATH alone: on Windows a bare name is resolved through
    this process's own PATH, not the child's env, so `git` ran mingw64's git whatever the plain PATH said
    (clone exit 3221225477 in 0.1 s). With the full path, the PATH printed is the one that runs. No shell."""
    found = shutil.which(cmd[0], path=env["PATH"])
    if not found:
        raise RuntimeError(f"{cmd[0]} is not on the plain PATH")
    return [found, *cmd[1:]]


def run(step: str, cmd: list[str], cwd: Path, env: dict[str, str], log: list[dict]) -> None:
    t0 = time.monotonic()
    r = subprocess.run(tool(cmd, env), cwd=cwd, env=env, capture_output=True, text=True, creationflags=BELOW)
    log.append({"step": step, "ok": r.returncode == 0, "s": round(time.monotonic() - t0, 1)})
    if r.returncode != 0:
        raise RuntimeError(f"{step} failed ({r.returncode}): {(r.stderr or r.stdout)[-800:]}")


def get(url: str) -> tuple[int, str]:
    try:
        with urllib.request.urlopen(url, timeout=5) as r:
            return r.status, r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, ""
    except OSError:
        return 0, ""


def stop_clone_processes(clone: Path) -> list[int]:
    """Every node whose command line names the clone's folder (the server, and the gatherer it left detached)."""
    if os.name != "nt":
        out = subprocess.run(["pgrep", "-f", str(clone)], capture_output=True, text=True).stdout.split()
        for p in out:
            subprocess.run(["kill", p])
        return [int(p) for p in out]
    ps = ("Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -like '*' + $env:CLONE + '*' } |"
          " ForEach-Object { Stop-Process -Id $_.ProcessId -Force; $_.ProcessId }")
    out = subprocess.run([powershell(), "-NoProfile", "-Command", ps], capture_output=True, text=True, env={**os.environ, "CLONE": str(clone)}).stdout
    return [int(x) for x in out.split() if x.isdigit()]


def pid_alive(pid: int) -> bool:
    """Whether process `pid` still runs (Windows: still listed; elsewhere: still signalable and not a zombie)."""
    if os.name == "nt":
        out = subprocess.run(["tasklist", "/FI", f"PID eq {pid}", "/NH", "/FO", "CSV"], capture_output=True, text=True).stdout
        return f'"{pid}"' in out
    return pid in process_table()


LEFT_FILES = 10


def remove_folder(base: Path, wait_s: float) -> tuple[bool, list[str], str | None]:
    """Remove `base`, trying again for up to `wait_s` seconds with short pauses: on Windows a process just stopped can hold
    its files a moment longer, and one rmtree straight after the stop lost to it on public CI's first Windows run. Returns
    (left, up to LEFT_FILES paths still there, relative to `base`, and the last error's words) when it gives up."""
    deadline, why = time.monotonic() + wait_s, None
    # (git writes its pack files read-only, and on Windows a read-only file cannot be deleted: WinError 5, every file left
    # under .git on public CI's second Windows run. The handler makes such a path writable and tries it once more)
    def writable(func, path, _exc):
        os.chmod(path, stat.S_IWRITE)
        func(path)
    while True:
        try:
            if sys.version_info >= (3, 12):
                shutil.rmtree(base, onexc=writable)
            else:
                shutil.rmtree(base, onerror=writable)
        except FileNotFoundError:
            pass
        except OSError as e:
            why = f"{type(e).__name__}: {e}"
        if not base.exists():
            return False, [], None
        if time.monotonic() >= deadline:
            break
        time.sleep(0.25)
    files = sorted(str(p.relative_to(base)) for p in base.rglob("*") if p.is_file())[:LEFT_FILES]
    return True, files, why


def finish(base: Path, server: subprocess.Popen | None, clone: Path, log, keep: bool, wait_s: float = 10) -> dict:
    """The end of every run, failed or not: what it started stopped and waited for until gone, the server's log closed
    (its open handle kept the folder from going on Windows), then the folder removed unless kept, tried again for up to
    `wait_s` s while something still holds it. `left`: the folder is still there when it should be gone, with `left_files`
    naming what was still in it and `left_why` the last error, so a failure says what was in the way."""
    out: dict = {"stopped": stop_run(server, clone)}
    if log is not None and not log.closed:
        log.close()
    deadline = time.monotonic() + wait_s
    while any(pid_alive(p) for p in out["stopped"]) and time.monotonic() < deadline:
        time.sleep(0.25)
    if not keep:
        out["left"], files, why = remove_folder(base, max(0.0, deadline - time.monotonic()))
        if out["left"]:
            out["left_files"], out["left_why"] = files, why
    return out


def verdict(result: dict) -> bool:
    """Whether the run passed: its own checks, and nothing left behind. A clone that ran but whose folder is still there
    when it should be gone is a failed run (once `left` said true and `ok` still said true)."""
    return bool(result.get("ok")) and not result.get("left", False)


def main() -> int:
    ap = argparse.ArgumentParser(description=(__doc__ or "").split("\n")[0])
    ap.add_argument("--ref", default="HEAD", help="what to clone (default HEAD of this checkout)")
    ap.add_argument("--port", type=int, default=8786, help="the clone's page port (default 8786; 0: a free one, picked for the run)")
    ap.add_argument("--source", choices=["file", "contract"], default="file", help="npm start's default is file")
    ap.add_argument("--keep", action="store_true", help="leave the clone folder for a look")
    ap.add_argument("--wait", type=float, default=120, help="seconds to wait for the agent on /world")
    # (the refusals alone, then stop: what the port tests run, so a refusal a plant breaks fails fast and starts nothing;
    # a broken one used to clone, install and serve until the test's timeout killed Python and orphaned the tree)
    ap.add_argument("--dry-run", action="store_true", help="check the port and stop: clone nothing, start nothing")
    # THE RELEASE PROOF (the stranger's path end to end, for CI): `--demo --install ci --port 0`
    ap.add_argument("--demo", action="store_true", help="start the demo (fixtures only) and check its answers, with no generated home")
    ap.add_argument("--install", choices=["install", "ci"], default="install", help="npm install, the README's line (default), or npm ci, the lockfile's tree")
    ap.add_argument("--browse", action="store_true", help="with --demo: open the scene's page in a headless browser; fail on a script error, a needed file missing, or nothing drawn")
    a = ap.parse_args()
    if a.browse and not a.demo:
        print("--browse opens the demo's scene: give --demo with it", file=sys.stderr)
        return 1
    if a.port in DEFAULT_PORTS:
        print(f"--port {a.port} is a default port of TNI or Command Bridge; pick another", file=sys.stderr)
        return 1
    if not port_free(a.port):
        print(f"--port {a.port} is in use; pick a free one", file=sys.stderr)
        return 1
    if a.dry_run:
        print(json.dumps({"ok": True, "dry_run": True, "port": a.port, "ref": a.ref}))
        return 0
    # (`--port 0`: a free port of the run's own, known before the server starts, so every check asks the port it serves on;
    # 0 passed the refusals above and was then asked for as port 0)
    port = a.port or free_port()

    base = Path(tempfile.mkdtemp(prefix="tni-clone-"))
    clone, home = base / "tokens-not-included", base / "home"
    steps: list[dict] = []
    result: dict = {"ref": a.ref, "port": port, "source": a.source, "folder": str(base), "demo": a.demo, "install": a.install}
    server, log = None, None
    try:
        ref = subprocess.run(["git", "-C", str(REPO), "rev-parse", a.ref], capture_output=True, text=True, check=True).stdout.strip()
        result["commit"] = ref
        env = {k: v for k, v in os.environ.items() if not k.startswith(("TNI_", "GIT_", "COMMAND_BRIDGE", "CLAUDE"))}
        env.update(PATH=plain_path(), HOME=str(home), USERPROFILE=str(home))
        home.mkdir()
        run("clone", ["git", "clone", "--quiet", "--no-hardlinks", str(REPO), str(clone)], base, env, steps)
        run("checkout", ["git", "-C", str(clone), "checkout", "--quiet", ref], base, env, steps)
        # (weighed here, before the install and the build add theirs: the clone alone)
        result["clone"] = folder_weight(clone)
        cmd = install_cmd(a.install)
        run(" ".join(cmd[:2]), cmd, clone, env, steps)
        run("npm run build", ["npm", "run", "build"], clone, env, steps)
        if not a.demo:
            generated_home(home)
        agents_port = free_port()
        senv = {**env, "TNI_AGENTS_PORT": str(agents_port), "TNI_SOURCE": a.source}
        log = (base / "server.log").open("w", encoding="utf-8")
        url = f"http://127.0.0.1:{port}"
        server = start_server(tool(["npm", "start", "--", "--port", str(port), *(["--demo"] if a.demo else [])], senv), cwd=clone, env=senv,
                              stdout=log, stderr=subprocess.STDOUT, creationflags=BELOW)
        t0, found = time.monotonic(), None
        while time.monotonic() - t0 < a.wait and found is None:
            code, body = get(f"{url}/world")
            # (a demo's bare /world is an empty building from its first answer; a live one is waited on for its agent)
            if code == 200 and (a.demo or LANE in [w.get("lane") for w in json.loads(body).get("agents", [])]):
                found = round(time.monotonic() - t0, 1)
            if found is None:
                time.sleep(1)
        checks = demo_checks(url) if a.demo else {}
        page = checks["page"] if a.demo else get(f"{url}/")[0]
        # (the page opened, while the server is still up, at the bare URL a demo's start prints: the server sends it to the
        # scene, so what it drew is held to the agents /world just counted for that scene)
        browsed = browse_verdict(browse(f"{url}/"), checks.get("scene_agents", 0)) if a.browse else None
        # (a demo starts nothing live: the gatherer port it was given must still be free)
        gatherer_started = a.demo and not port_free(agents_port)
        log.close()
        text = (base / "server.log").read_text(encoding="utf-8", errors="replace")
        errors = [l for l in text.splitlines() if "error" in l.lower() or "refused" in l.lower()]
        result.update(page=page, log_errors=errors[:5], agents_port=agents_port)
        if a.demo:
            result.update(answered_s=found, checks=checks, gatherer_started=gatherer_started)
            result["ok"] = found is not None and demo_ok(checks, gatherer_started, errors)
            if browsed is not None:
                result["browse"] = browsed
                result["ok"] = result["ok"] and browsed["ok"]
        else:
            result.update(agent_on_world_s=found)
            result["ok"] = page == 200 and found is not None and not errors
    except Exception as e:  # a step's failure is the result, said in one line
        result.update(ok=False, error=str(e))
    finally:
        result["steps"] = steps
        result.update(finish(base, server, clone, log, a.keep))
        result["ok"] = verdict(result)
    print(json.dumps(result))
    return 0 if result.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
