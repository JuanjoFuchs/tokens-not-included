"""EVERY BROWSER RUN STAYS BELOW NORMAL, ITS GPU PROCESS INCLUDED (headless Chrome raises its own GPU process
to AboveNormal, so starting the run below normal does not hold for it; on every browser run, the chrome GPU process is
lowered to BelowNormal by pid right after launch). Every TNI script that drives a browser launches it through
`launch_browser`, which lowers this run's own browser processes by pid once its GPU process is up, so no run of ours sits
above the user's work however it was started. And then keeps them there for the browser's life (a raise later than 2 s,
likely under load, or a restarted GPU process would otherwise stay high).

Only this process's descendants are touched: not another run's browser, not the user's own Chrome, nothing else.
"""
import os
import re
import threading
import time

import psutil

# the page's WebGL on the CPU, as every TNI script has run it (the colony draws the same on any machine)
ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
GPU_ARGS = ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=gl-egl"]
BROWSERS = ("chrome", "headless_shell", "chromium", "msedge")
# A PRIORITY, BY SYSTEM, IN THIS MODULE'S OWN NUMBERS: Windows has priority classes, every other system a nice value, and
# psutil has the class names only on Windows (naming one anywhere else is an AttributeError, which failed this module's own
# test on Linux). So the Windows classes are written here as the Win32 constants they are, and each rule takes the system's
# name: both systems' rules can be run, and tested, on either.
WIN_LOW, WIN_ABOVE, WIN_HIGH, WIN_REALTIME = 0x4000, 0x8000, 0x80, 0x100     # BELOW_NORMAL, ABOVE_NORMAL, HIGH, REALTIME
NICE_LOW, NICE_ABOVE = 10, -1                                                # a nice value: higher is lower priority


def low(system: str = os.name) -> int:
    """Below normal, as `system` says it: what every browser process of a run is set to."""
    return WIN_LOW if system == "nt" else NICE_LOW


def raised(system: str = os.name) -> int:
    """Just above normal, as `system` says it: what Chrome sets its GPU process to, and what the real check sets to see
    the keeper lower it again."""
    return WIN_ABOVE if system == "nt" else NICE_ABOVE


def no_text(url: str) -> str:
    """`url` with `text=0` in its query, unless it says `text=` itself: the page then asks for no agent's file text
    (src/web/layout.ts textAsk), whatever else is true of it. A shot, a recording or a story page is a picture others may
    see, and on a live page the text of the file a followed agent is writing would be in it. The page already asks for
    none in a browser a program drives; this is the tools' own word for it, so the guard is not the browser's alone.
    A url that says `text=1` is the proof of the plate itself and is left as it is."""
    head, sep, frag = url.partition("#")
    if re.search(r"[?&]text=", head):
        return url
    return f"{head}{'&' if '?' in head else '?'}text=0{sep}{frag}"


LOW = low()
GPU_WAIT_S = 2.0     # how long a launch watches for Chrome to raise its GPU process, so it is lowered after that
KEEP_S = 1.0         # then, for the browser's life, how often it looks again


def is_raised(nice, system: str = os.name) -> bool:
    """A priority above normal: what Chrome sets its GPU process to, ~0.5 s after launch (measured)."""
    if system == "nt":
        return nice in (WIN_ABOVE, WIN_HIGH, WIN_REALTIME)
    return nice < 0


def is_browser(proc) -> bool:
    try:
        return proc.name().lower().removesuffix(".exe").startswith(BROWSERS)
    except psutil.Error:
        return False


def is_gpu(proc) -> bool:
    try:
        return "--type=gpu-process" in " ".join(proc.cmdline())
    except psutil.Error:
        return False


def lower_browser(root=None, ps=psutil, system: str = os.name) -> list[int]:
    """Set every browser process under `root` (this process by default) to below normal; the pids lowered."""
    out = []
    for c in ps.Process(root if root is not None else os.getpid()).children(recursive=True):
        if not is_browser(c):
            continue
        try:
            c.nice(low(system))
            out.append(c.pid)
        except psutil.Error:   # (gone already, or not ours to set)
            pass
    return out


def keep_low(ps=psutil, every=KEEP_S, sleep=time.sleep, system: str = os.name) -> int:
    """For the browser's life: every `every` seconds, each browser process under this run not below normal is set there (a
    raise Chrome makes late under load, a GPU process it restarts at its own priority). Ends when no browser process is left
    under this run (the browser closed), never by asking Playwright, whose sync objects aren't for another thread. The
    number of processes it lowered."""
    me, n = ps.Process(os.getpid()), 0
    while True:
        sleep(every)
        kids = [c for c in me.children(recursive=True) if is_browser(c)]
        if not kids:
            return n
        for c in kids:
            try:
                if c.nice() != low(system):
                    c.nice(low(system))
                    n += 1
            except psutil.Error:
                pass


def _in_background(fn) -> None:
    threading.Thread(target=fn, name="browser-low", daemon=True).start()   # (daemon: never holds the script's exit)


def launch_browser(pw, ps=psutil, wait_s=GPU_WAIT_S, sleep=time.sleep, background=_in_background, real_gpu=False,
                   system: str = os.name, unseen_gpu=False):
    """Playwright's Chromium, launched as every TNI script launches it, its processes kept below normal through Chrome's
    own raise of its GPU process. That process starts at our priority and Chrome lifts it to above normal about half a
    second later (the real check caught it: lowered as it appeared, it was above normal again by the first page), so
    each tick lowers whatever isn't low, and the watch ends once the raised GPU process has been caught and lowered (it
    stays there: measured through new pages and WebGL), or after `wait_s`. Then keep_low runs in the background for the
    browser's life. `real_gpu`: a headed window on the machine's own GPU, no SwiftShader, for a measure of how the page
    really plays (a frame rate); kept below normal the same way. `unseen_gpu`: the machine's own GPU with no window, so a
    cost can be measured while someone is using the screen; the caller checks which renderer it got."""
    b = (pw.chromium.launch(headless=False) if real_gpu else
         pw.chromium.launch(channel="chromium", args=GPU_ARGS) if unseen_gpu else pw.chromium.launch(args=ARGS))
    me, end = ps.Process(os.getpid()), time.monotonic() + wait_s
    while True:
        caught = False
        for c in me.children(recursive=True):
            if not is_browser(c):
                continue
            try:
                n = c.nice()
                caught = caught or (is_gpu(c) and is_raised(n, system))
                if n != low(system):
                    c.nice(low(system))
            except psutil.Error:
                pass
        if caught or time.monotonic() >= end:
            break
        sleep(0.05)
    lower_browser(ps=ps, system=system)
    background(lambda: keep_low(ps=ps, system=system))
    return b


def priorities(ps=psutil) -> list[dict]:
    """Every browser process under this run: pid, its --type (browser for the main one) and its priority now."""
    out = []
    for c in ps.Process(os.getpid()).children(recursive=True):
        if not is_browser(c):
            continue
        try:
            kind = next((a.split("=", 1)[1] for a in c.cmdline() if a.startswith("--type=")), "browser")
            out.append({"pid": c.pid, "type": kind, "nice": int(c.nice())})
        except psutil.Error:
            pass
    return out


def main() -> int:
    """The real check: launch as every script does, open a page, and report each browser process's priority. Then, as a
    late raise would, set the GPU process above normal itself, and read again after one and a half of keep_low's looks:
    the keeper must have lowered it. Exit 1 if no GPU process was found, or any process sits above below normal either
    time."""
    import json
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        b = launch_browser(p)
        b.new_page().goto("about:blank")
        procs = priorities()
        gpu = next((r["pid"] for r in procs if r["type"] == "gpu-process"), None)
        if gpu is not None:
            try:
                psutil.Process(gpu).nice(raised())
            except psutil.Error:   # (a system that lets no plain user raise a priority: no late raise to stage, or to fear)
                pass
        time.sleep(1.5 * KEEP_S)
        later = priorities()
        b.close()
    all_low = lambda rs: bool(rs) and all(r["nice"] == LOW for r in rs)
    ok = gpu is not None and all_low(procs) and all_low(later)
    print(json.dumps({"ok": ok, "low": LOW, "procs": procs, "after_a_late_raise": later}, indent=1))
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
