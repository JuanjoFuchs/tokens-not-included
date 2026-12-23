"""WHAT THE COLONY COSTS THE MACHINE: CPU and memory of the browser drawing it, as a share of the whole machine.

A made-up fleet (idle_frames.py's scene: throwaway logs and repo, its own gatherer, server and stub voice on scratch
ports), never the live colony or the machine's real sessions. One browser of its own; every one of its processes is read
with psutil, so the GPU process counts as well as the renderer. Phases, each `--seconds` long unless said:
  idle       the fleet settled (idle agents in the cafe, one at work, sleepers)
  walk       one idle agent walks to a new station (smooth motion: the page draws at the screen's rate)
  minimized  the window minimized (the page should draw nothing)
  back       the window shown again
  reload     the page left for about:blank and opened again: seconds to its first drawn world, memory before and after
  dpr1-idle, dpr1-walk   the same two phases with the pixel ratio held at 1 (the price of drawing at 2x)
Per phase: cpu_share (browser CPU seconds over wall seconds times the machine's cores), cpu_core_pct (the same as a
percent of one core), private_mb (all browser processes), the GPU process's and the top renderer's share, frames drawn.

    <python with playwright and psutil> scripts/colony_cost.py [--headed] [--seconds 45] [--size WxH] [--out file]
        [--port 8788] [--agents-port 8789] [--voice-port 8793]

`--headed` draws on the machine's own GPU in a visible window (launch_browser's real_gpu); without it, headless at a small
size to prove the rig (SwiftShader: its numbers are not the GPU's). `--size` defaults to the primary screen's size.
Below normal (launch_browser). A HARD STOP kills everything it started after the phases' time plus 180 s. Prints one JSON
line a phase, and writes them to `--out` as well.
"""
import argparse
import ctypes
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

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import idle_frames as rig  # noqa: E402  (its scene, stub voice and port rules)

CORES = psutil.cpu_count(logical=True) or 1


def screen_size() -> tuple[int, int]:
    """The primary screen's size in the browser's (DPI-scaled) pixels, or 1600x900 where it can't be read."""
    try:
        u = ctypes.windll.user32
        return u.GetSystemMetrics(0), u.GetSystemMetrics(1)
    except Exception:  # noqa: BLE001 — not Windows: the default size
        return 1600, 900


def browser_tree(root_pid: int) -> list[psutil.Process]:
    try:
        root = psutil.Process(root_pid)
        return [root, *root.children(recursive=True)]
    except psutil.NoSuchProcess:
        return []


def kind(p: psutil.Process) -> str:
    try:
        cmd = " ".join(p.cmdline())
    except psutil.Error:
        return "?"
    for k in ("gpu-process", "renderer", "utility"):
        if f"--type={k}" in cmd:
            return k
    return "browser" if "--type=" not in cmd else "other"


def sample(procs):
    """CPU seconds and private memory per process, keyed by pid."""
    out = {}
    for p in procs:
        try:
            t = p.cpu_times()
            mem = p.memory_info()
            out[p.pid] = (t.user + t.system, getattr(mem, "private", mem.rss), kind(p))
        except psutil.Error:
            pass
    return out


def measure(page, root_pid: int, seconds: float, during=None) -> dict:
    """The browser's cost over `seconds` from now. `during()` runs once at the start (to set off a walk)."""
    f0 = page.evaluate("window.__frames || 0")
    s0, t0 = sample(browser_tree(root_pid)), time.monotonic()
    if during:
        during()
    time.sleep(seconds)
    s1, t1 = sample(browser_tree(root_pid)), time.monotonic()
    f1 = page.evaluate("window.__frames || 0")
    dt = t1 - t0
    per = {pid: (cpu - s0[pid][0], mem, k) for pid, (cpu, mem, k) in s1.items() if pid in s0}
    cpu = sum(c for c, _, _ in per.values())
    by_kind = {}
    for c, _, k in per.values():
        by_kind[k] = by_kind.get(k, 0) + c
    top_renderer = max((c for c, _, k in per.values() if k == "renderer"), default=0)
    return {"seconds": round(dt, 1), "cpu_share": round(cpu / (dt * CORES), 4), "cpu_core_pct": round(100 * cpu / dt, 1),
            "gpu_core_pct": round(100 * by_kind.get("gpu-process", 0) / dt, 1),
            "renderer_core_pct": round(100 * top_renderer / dt, 1),
            "private_mb": round(sum(m for _, m, _ in per.values()) / 2**20),
            "gpu_mb": round(sum(m for _, m, k in per.values() if k == "gpu-process") / 2**20),
            "renderer_mb": round(max((m for _, m, k in per.values() if k == "renderer"), default=0) / 2**20),
            "frames": f1 - f0, "fps": round((f1 - f0) / dt, 1)}


def first_line(proc, wait_s: float) -> None:
    """Wait for a started node's first stdout line, at most `wait_s` (a start that prints nothing must not hang the run)."""
    done = threading.Event()
    threading.Thread(target=lambda: (proc.stdout.readline(), done.set()), daemon=True).start()
    done.wait(wait_s)


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--seconds", type=float, default=45)
    ap.add_argument("--size", default=None, help="WIDTHxHEIGHT; default the screen's (headed) or 480x270 (headless)")
    ap.add_argument("--out", default=None)
    ap.add_argument("--port", type=int, default=rig.PORT)
    ap.add_argument("--agents-port", type=int, default=rig.AGENTS_PORT)
    ap.add_argument("--voice-port", type=int, default=rig.VOICE_PORT)
    a = ap.parse_args(argv)
    rig.check_ports(a.port, a.agents_port, a.voice_port)
    if 8795 in (a.port, a.agents_port, a.voice_port):
        raise SystemExit("port 8795 may be a running colony's: never a rig's")
    rig.PORT, rig.AGENTS_PORT, rig.VOICE_PORT = a.port, a.agents_port, a.voice_port
    w, h = (int(v) for v in a.size.lower().split("x")) if a.size else (screen_size() if a.headed else (480, 270))
    secs = a.seconds
    total = rig.SETTLE_S + secs * 4 + secs * 0.0 + 30 + 30 + 60 + 20 + secs * 2
    started: list[int] = []

    def hard_stop():
        for pid in reversed(started):
            for p in browser_tree(pid):
                try:
                    p.kill()
                except psutil.Error:
                    pass
        os._exit(3)
    timer = threading.Timer(total + 180, hard_stop)
    timer.daemon = True
    timer.start()

    from playwright.sync_api import sync_playwright
    from browser_low import launch_browser

    homes = pathlib.Path(tempfile.gettempdir()) / "tni-colony-cost"
    homes.mkdir(exist_ok=True)
    tmp = pathlib.Path(tempfile.mkdtemp(dir=homes))
    code, call = rig.scene(tmp)
    vs = rig.serve_voice(["vega", "rigel", "draco", *rig.SLEEPERS])
    stub = tmp / "bin"
    stub.mkdir()
    rig.stand_in(stub, json.dumps({"url": f"http://127.0.0.1:{rig.VOICE_PORT}/?token=x"}))
    node, git = shutil.which("node"), shutil.which("git")
    sys_root = os.environ.get("SystemRoot") or "C:\\Windows"
    env = {"TNI_CLAUDE_DIRS": str(tmp / "cfg"), "PATH": os.pathsep.join([str(stub), str(pathlib.Path(git).parent),
           os.path.join(sys_root, "System32")]), "SystemRoot": sys_root, "USERPROFILE": str(tmp), "HOME": str(tmp),
           "TNI_AGENTS_PORT": str(rig.AGENTS_PORT), "TNI_SOURCE": "contract", "TNI_HERDR": "off", "TNI_TOOLS": "none"}
    repo = pathlib.Path(__file__).resolve().parents[1]
    gatherer = subprocess.Popen([node, str(repo / "dist" / "agents.js")], env=env, stdout=subprocess.PIPE, text=True,
                                creationflags=psutil.BELOW_NORMAL_PRIORITY_CLASS if os.name == "nt" else 0)
    started.append(gatherer.pid)
    first_line(gatherer, 30)
    srv = subprocess.Popen([node, str(repo / "dist" / "main.js"), "--port", str(rig.PORT)], env=env,
                           stdout=subprocess.PIPE, text=True,
                           creationflags=psutil.BELOW_NORMAL_PRIORITY_CLASS if os.name == "nt" else 0)
    started.append(srv.pid)
    first_line(srv, 30)
    rows = []

    def emit(phase, row):
        row = {"phase": phase, "size": f"{w}x{h}", "headed": a.headed, **row}
        rows.append(row)
        print(json.dumps(row), flush=True)
        if a.out:
            with open(a.out, "a", encoding="utf-8") as fh:
                fh.write(json.dumps(row) + "\n")

    url = f"http://127.0.0.1:{rig.PORT}/"
    try:
        with sync_playwright() as pw:
            b = launch_browser(pw, real_gpu=a.headed)
            root = next((p.pid for p in psutil.Process().children(recursive=True)
                         if p.name().lower() in ("chrome.exe", "chrome", "headless_shell.exe", "headless_shell")
                         and "--type=" not in " ".join(p.cmdline())), None)
            # (no root found means every reading below would be this script's own process tree: refuse instead)
            if not root:
                raise SystemExit("colony_cost: the browser's own process was not found, so nothing it costs can be read")
            started.append(root)
            emit("browser", {"root_pid": root, "cores": CORES})
            ctx = b.new_context(viewport={"width": w, "height": h})
            page = ctx.new_page()
            page.goto(url)
            page.wait_for_function("window.__ready === true", timeout=120_000)
            emit("ready", {"dpr": page.evaluate("window.devicePixelRatio")})
            time.sleep(rig.SETTLE_S)
            emit("idle", measure(page, root, secs))
            emit("walk", measure(page, root, secs, lambda: call("rigel", "Edit", file_path=str(code / "src" / "ship.py"), new_string="x")))
            cdp = ctx.new_cdp_session(page)
            win = cdp.send("Browser.getWindowForTarget")["windowId"]
            cdp.send("Browser.setWindowBounds", {"windowId": win, "bounds": {"windowState": "minimized"}})
            emit("minimized", measure(page, root, 30))
            cdp.send("Browser.setWindowBounds", {"windowId": win, "bounds": {"windowState": "normal"}})
            emit("back", measure(page, root, 30))
            before = sample(browser_tree(root))
            page.goto("about:blank")
            time.sleep(10)
            blank = sample(browser_tree(root))
            t0 = time.monotonic()
            page.goto(url)
            page.wait_for_function("window.__ready === true", timeout=120_000)
            reload_s = time.monotonic() - t0
            time.sleep(10)
            after = sample(browser_tree(root))
            mb = lambda s: round(sum(m for _, m, _ in s.values()) / 2**20)  # noqa: E731
            emit("reload", {"reload_s": round(reload_s, 2), "private_mb_on_colony": mb(before),
                            "private_mb_on_blank": mb(blank), "private_mb_after_reload": mb(after)})
            ctx.close()
            ctx1 = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=1)
            p1 = ctx1.new_page()
            p1.goto(url)
            p1.wait_for_function("window.__ready === true", timeout=120_000)
            time.sleep(20)
            emit("dpr1-idle", {"dpr": p1.evaluate("window.devicePixelRatio"), **measure(p1, root, secs)})
            emit("dpr1-walk", measure(p1, root, secs, lambda: call("rigel", "Edit", file_path=str(code / "src" / "pay.py"), new_string="y")))
            ctx1.close()
            b.close()
    finally:
        for p in (srv, gatherer):
            p.kill()
            p.wait()
        vs.shutdown()
        vs.server_close()
        shutil.rmtree(tmp, ignore_errors=True)
        timer.cancel()
    left = [p.pid for p in psutil.process_iter() if p.pid in started]
    emit("end", {"left_running": left})


if __name__ == "__main__":
    main()
