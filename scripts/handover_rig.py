"""Who owns the gatherer after a server restart, in an isolated rig: the server's own gatherer must hold the agents
port, not one that Command Bridge's companion watch starts in the gap, which a Command Bridge restart would take down.

    python scripts/handover_rig.py --checkout <a built checkout> [--restarts 5] [--port 8777] [--agents-port 8779]

It starts the checkout's built server on spare ports with a throwaway home (no session logs, herdr and Command Bridge off,
so nothing live is read), waits for its gatherer, then restarts the server `--restarts` times. Each restart marks the
checkout's gatherer file newer (so the new server reads the running gatherer as an older build and replaces it), stops the
server, and starts it again, while a stand-in starts the gatherer every 200 ms, once each, the way Command Bridge's
companion watch does when it sees none (a start that finds the port held leaves at once). After each restart it reads who
holds the agents port and that process's parent. Prints one JSON line per restart and a last line with the count of
restarts whose gatherer is the new server's own child.

It never touches what runs live: `--checkout` is required, and a checkout whose built server or gatherer any process
outside the rig runs is refused (marking its gatherer file newer would have the next live start replace the live
gatherer). The live ports 8790 and 8792 are refused. Everything it starts runs below normal priority, and at the end it
stops only the processes it started (its servers, their gatherers, the stand-in's starts), never whatever holds a port."""
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import threading
import time

import psutil

ARGS = sys.argv[1:]
LIVE_PORTS = (8790, 8792)
# (below normal on Windows; elsewhere the scheduler's default, the rig's few processes being light)
LOW = getattr(subprocess, "BELOW_NORMAL_PRIORITY_CLASS", 0)


def arg(name: str, default: str = "") -> str:
    return ARGS[ARGS.index(name) + 1] if name in ARGS else default


def holder(port: int) -> psutil.Process | None:
    """The process listening on `port`, or None."""
    for c in psutil.net_connections(kind="tcp"):
        if c.status == psutil.CONN_LISTEN and c.laddr and c.laddr.port == port and c.pid:
            try:
                return psutil.Process(c.pid)
            except psutil.NoSuchProcess:
                return None
    return None


def runs_elsewhere(files: list[pathlib.Path], mine: set[int]) -> list[int]:
    """The pids outside `mine` whose command line runs one of `files`, slashes and case alike."""
    want = [str(f).replace("/", "\\").lower() for f in files]
    out = []
    for p in psutil.process_iter(["pid", "cmdline"]):
        try:
            cmd = " ".join(p.info["cmdline"] or []).replace("/", "\\").lower()
        except (psutil.Error, TypeError):
            continue
        if p.info["pid"] not in mine and any(w in cmd for w in want):
            out.append(p.info["pid"])
    return out


def wait_for(cond, seconds: float) -> bool:
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if cond():
            return True
        time.sleep(0.1)
    return False


def main() -> int:
    if hasattr(psutil, "BELOW_NORMAL_PRIORITY_CLASS"):
        psutil.Process().nice(psutil.BELOW_NORMAL_PRIORITY_CLASS)
    co = arg("--checkout")
    if not co:
        print("refused: --checkout <a built checkout> is required (the rig marks its gatherer file newer)", file=sys.stderr)
        return 2
    checkout = pathlib.Path(co).resolve()
    restarts, port, aport = int(arg("--restarts", "5")), int(arg("--port", "8777")), int(arg("--agents-port", "8779"))
    gatherer, server_js = checkout / "dist" / "agents.js", checkout / "dist" / "main.js"
    if port in LIVE_PORTS or aport in LIVE_PORTS:
        print(f"refused: the live ports {LIVE_PORTS} are never used by the rig", file=sys.stderr)
        return 2
    if not gatherer.exists() or not server_js.exists():
        print(f"refused: {checkout} is not built (npm run build there first)", file=sys.stderr)
        return 2
    live = runs_elsewhere([gatherer, server_js], {os.getpid()})
    if live:
        print(f"refused: {checkout}'s server or gatherer is running (pid {', '.join(map(str, live))}): the rig would mark "
              "a running gatherer older", file=sys.stderr)
        return 2
    if holder(port) or holder(aport):
        print(f"refused: {port} or {aport} is held already", file=sys.stderr)
        return 2
    node = shutil.which("node")
    if not node:
        print("refused: no node on PATH", file=sys.stderr)
        return 2
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="tni-handover-"))
    (tmp / "cfg" / "projects").mkdir(parents=True)
    env = {**os.environ, "USERPROFILE": str(tmp), "HOME": str(tmp), "TNI_CLAUDE_DIRS": str(tmp / "cfg"), "TNI_CODEX_DIRS": "",
           "TNI_AGENTS_PORT": str(aport), "TNI_HERDR": "off", "TNI_BRIDGE": "off"}
    env.pop("TNI_GATHERER_SUCCEEDS", None)
    log = open(tmp / "server.log", "a")
    # every process the rig started, and every one its servers started, as the psutil.Process taken while it ran: a
    # process object knows its own creation time, so one that has ended is never mistaken for a new process given its
    # pid (Windows reuses pids fast, and a losing stand-in start exits at once)
    started: dict[int, psutil.Process] = {}
    servers: list[subprocess.Popen] = []

    def keep(pid: int) -> None:
        try:
            started.setdefault(pid, psutil.Process(pid))
        except psutil.Error:
            pass

    def keep_children(pid: int) -> None:
        """A live server's children, taken while it runs (a successor still waiting for the port among them)."""
        try:
            for c in psutil.Process(pid).children(recursive=True):
                started.setdefault(c.pid, c)
        except psutil.Error:
            pass

    def start_server() -> subprocess.Popen:
        s = subprocess.Popen([node, str(server_js), "--port", str(port)], env=env, cwd=checkout, stdout=log,
                             stderr=subprocess.STDOUT, creationflags=LOW)
        servers.append(s)
        keep(s.pid)
        return s

    def note_holder() -> psutil.Process | None:
        h = holder(aport)
        if h is not None:
            try:
                if h.ppid() in started or h.pid in stand_ins:
                    started.setdefault(h.pid, h)
            except psutil.Error:
                pass
        return h

    # the stand-in: a start every 200 ms while `racing`, each one leaving at once on a held port, as Command Bridge's
    # companion watch does when it sees no gatherer
    racing, stopping = threading.Event(), threading.Event()
    stand_ins: set[int] = set()
    stand_in_procs: list[subprocess.Popen] = []

    def stand_in():
        while not stopping.is_set():
            if racing.wait(0.2) and holder(aport) is None:
                p = subprocess.Popen([node, str(gatherer)], env=env, cwd=checkout, stdout=subprocess.DEVNULL,
                                     stderr=subprocess.DEVNULL, creationflags=LOW)
                # (kept as its Popen: it acts through the process's own handle, never by a pid another process may have now)
                stand_ins.add(p.pid)
                stand_in_procs.append(p)
            time.sleep(0.2)
    racer = threading.Thread(target=stand_in, daemon=True)
    racer.start()
    own = 0
    try:
        server = start_server()
        if not wait_for(lambda: note_holder() is not None, 30):
            print("refused: the first server's gatherer never took the agents port", file=sys.stderr)
            return 2
        for i in range(1, restarts + 1):
            os.utime(gatherer)                    # (a newer build: the next server replaces the running gatherer)
            old = note_holder()
            keep_children(server.pid)
            server.terminate()
            server.wait(10)
            racing.set()
            server = start_server()
            # (the old gatherer gone and the port held again, by whoever won)
            wait_for(lambda: (h := note_holder()) is not None and (old is None or h.pid != old.pid), 40)
            time.sleep(1)
            racing.clear()
            h = note_holder()
            parent = h.ppid() if h else None
            mine = h is not None and parent == server.pid
            own += mine
            print(json.dumps({"restart": i, "server": server.pid, "gatherer": h.pid if h else None, "parent": parent,
                              "server_child": mine, "stand_in": h is not None and h.pid in stand_ins,
                              "old": old.pid if old else None}), flush=True)
        print(json.dumps({"restarts": restarts, "server_child": own}), flush=True)
        return 0 if own == restarts else 1
    finally:
        racing.clear()
        stopping.set()
        racer.join(2)
        note_holder()
        for s in servers:
            if s.poll() is None:
                keep_children(s.pid)
        # (only what the rig started: its servers, their gatherers, the stand-in's starts, each by the process object taken
        # while it ran, skipped once it has ended; never a port's holder as such, never a pid alone)
        alive = [p for p in started.values() if p.is_running()]
        for p in alive:
            try:
                p.terminate()
            except psutil.Error:
                pass
        psutil.wait_procs(alive, timeout=10)
        for p in stand_in_procs + servers:
            if p.poll() is None:
                p.terminate()
        log.close()
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
