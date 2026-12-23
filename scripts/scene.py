"""A SHORT SCENE OF ITS OWN FOR A BROWSER CHECK: a made-up home, the programs started for it, and a teardown that runs on
every way out, a failed check, a thrown error or an interrupt included. Leaving the block stops every program it started,
last started first (the server before its gatherer, so the server can't start a new one in the gap), each with every
process under it, then anything of the scene's own still listening on its ports (a gatherer the server started detached,
whose parent may be gone), then removes the home. A listener that isn't the scene's is never stopped: it is named and the
scene reports itself not gone. Ports are checked free before a start, so a scene never talks to another run's server.

    with Scene(HOMES) as s:
        s.need_free(8798, 8799)
        g = s.start([node, "dist/agents.js"], env)
        ...
"""
import shutil
import socket
import subprocess
import tempfile
import threading
import pathlib
from typing import Callable

import psutil


def port_free(port: int) -> bool:
    """Nothing accepts on 127.0.0.1:`port`."""
    with socket.socket() as so:
        so.settimeout(0.5)
        return so.connect_ex(("127.0.0.1", port)) != 0


def stop_tree(pid: int) -> None:
    """The process and every process under it, the children gathered before the parent goes."""
    try:
        top = psutil.Process(pid)
        procs = top.children(recursive=True) + [top]
    except psutil.NoSuchProcess:
        return
    for p in procs:
        try:
            p.terminate()
        except psutil.NoSuchProcess:
            pass
    _, alive = psutil.wait_procs(procs, timeout=10)
    for p in alive:
        try:
            p.kill()
        except psutil.NoSuchProcess:
            pass
    psutil.wait_procs(alive, timeout=10)


def names_home(pid: int, home: pathlib.Path) -> bool:
    """Whether process `pid` is the scene's: its command line, its folder or its environment (HOME, USERPROFILE,
    TNI_CLAUDE_DIRS, as every program of a scene is started with) names the scene's home. A gatherer a server started
    detached names it only in its environment."""
    mark = str(home).lower()
    try:
        p = psutil.Process(pid)
        seen = [" ".join(p.cmdline()), p.cwd()]
        try:
            env = p.environ()
            seen += [env.get(k, "") for k in ("HOME", "USERPROFILE", "TNI_CLAUDE_DIRS")]
        except (psutil.AccessDenied, OSError):
            pass
        return any(mark in s.lower() for s in seen)
    except (psutil.NoSuchProcess, psutil.AccessDenied, OSError):
        return False


def listeners(port: int) -> list[int]:
    """The pids listening on 127.0.0.1:`port` (none readable is none)."""
    try:
        return sorted({c.pid for c in psutil.net_connections(kind="tcp")
                       if c.pid and c.status == psutil.CONN_LISTEN and c.laddr and c.laddr.port == port})
    except (psutil.AccessDenied, OSError):
        return []


class Scene:
    def __init__(self, parent: pathlib.Path, prefix: str = "tni-scene-"):
        parent.mkdir(parents=True, exist_ok=True)
        self.home = pathlib.Path(tempfile.mkdtemp(prefix=prefix, dir=parent))
        self.procs: list[subprocess.Popen] = []
        self.ports: list[int] = []
        self.strangers: list[tuple[int, int]] = []

    def need_free(self, *ports: int) -> None:
        busy = [p for p in ports if not port_free(p)]
        if busy:
            raise RuntimeError(f"ports {busy} are taken: the scene would talk to another run's server")
        self.ports += ports

    def start(self, cmd: list[str], env: dict, ready: bool = False) -> subprocess.Popen:
        """Starts `cmd`. With `ready`, waits for its first line of output, then keeps reading the rest in the background so
        a chatty program never blocks on a full pipe."""
        p = subprocess.Popen(cmd, env=env, stdout=subprocess.PIPE if ready else subprocess.DEVNULL, text=True)
        self.procs.append(p)
        if ready and p.stdout:
            p.stdout.readline()
            threading.Thread(target=p.stdout.read, daemon=True).start()
        return p

    def _stop_listeners(self, port: int) -> None:
        """What still listens on a scene port: stopped only when it is the scene's own (names_home); anything else, another
        run's test on the same port, is left alone and named in `strangers`, and gone() is then false."""
        for pid in listeners(port):
            if names_home(pid, self.home):
                stop_tree(pid)
            else:
                self.strangers.append((port, pid))

    def __enter__(self) -> "Scene":
        return self

    def __exit__(self, *exc) -> None:
        # (each step in its own try, so an interrupt or an error in one leaves none of the rest running)
        problem = None
        steps: list[Callable[[], object]] = [lambda p=p: stop_tree(p.pid) for p in reversed(self.procs)]
        steps += [lambda port=port: self._stop_listeners(port) for port in self.ports]
        steps.append(lambda: shutil.rmtree(self.home, ignore_errors=True))
        for step in steps:
            try:
                step()
            except BaseException as e:   # noqa: BLE001 (an interrupt too: the rest still run, then it is raised)
                problem = problem or e
        for p in self.procs:
            try:
                p.wait(timeout=10)
            except BaseException as e:   # noqa: BLE001
                problem = problem or e
        if problem is not None and not exc[0]:
            raise problem

    def gone(self) -> bool:
        """After the block: every program ended, the home removed, every port it needed free again, and no stranger found
        on one of them."""
        return (all(p.poll() is not None for p in self.procs) and not self.home.exists() and not self.strangers
                and all(port_free(p) for p in self.ports))
