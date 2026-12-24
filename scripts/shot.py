"""Open the page in a private headless browser, report errors, and save a screenshot.

Usage: python scripts/shot.py <out.png> [url] [--wait seconds] [--size WxH] [--scale N] [--touch] [--click <selector>]... [--dblclick X,Y]
                              [--eval <js expression> --eval-out <out.json>] [--timeout seconds]

A url with `?shot=<s>` and a fixture (`state=`, `agents=` or `contract=`) is a staged scene: the page plays the fixture on
its own clock to <s> and sets `window.__ready`, and the screenshot waits for that rather than `--wait`, so it's the same
picture every run. Example: http://127.0.0.1:8790/?state=meetings&shot=12

`--size` sets the viewport (default 1920x1080; a phone is 390x844), and `--scale` its device pixel ratio (default 1; a
phone's is 2 or 3, and the picture is that many times the size). `--touch` makes it a touch screen, as a phone's is: the
page draws at the screen's density there, and at one pixel per CSS pixel without it. Once the page is ready, each `--click` clicks the
first element its CSS selector matches, in order, and `--dblclick` double-clicks the page at X,Y (CSS px), each followed
by a second's settle, before the screenshot. The printout carries the fit's numbers (`insets`: the glass, the bar's and
the clear rectangle, the camera).

`--eval <expression>` reads one JavaScript expression in the page once the screenshot is taken, the same moment, and
writes its value as JSON to `--eval-out` (e.g. `window.__tni.wormsDebug("sirius")`, the worm book's stamps for the
space-time mock). Both or neither; the value must be JSON.

`--timeout <seconds>` (default 300) bounds the whole shot, from the browser's start to its close: past it the run says so
on stderr and exits 3, wherever it hangs (a page that never readies, a screenshot or a browser call that never returns),
so a series of shots run unattended ends itself rather than holding the machine.
"""
import json
import os
import sys
import threading

TIMEOUT_EXIT = 3
FIRED = threading.Event()   # set once the deadline has fired: from then on the timer thread owns the exit


def timeout_of(argv: list[str]) -> float:
    """`--timeout <seconds>`, default 300; a value that isn't a positive number is refused."""
    v = opts(argv, "--timeout")
    try:
        t = float(v[0]) if v else 300.0
    except ValueError:
        raise SystemExit(f"--timeout takes seconds, not {v[0]!r}")
    if t <= 0:
        raise SystemExit("--timeout takes a positive number of seconds")
    return t


def kill_tree() -> list[int]:
    """Kill every process this run started, the whole tree (Playwright's node driver, the browser and its helpers), and
    wait briefly for them to go; returns their pids. Taken from the tree at that moment: a hard exit alone skips the
    driver's close, and a hung browser would outlive the run, holding the machine the timeout was meant to free."""
    import psutil
    kids = psutil.Process().children(recursive=True)
    for k in kids:
        try:
            k.kill()
        except psutil.Error:   # (gone already)
            pass
    psutil.wait_procs(kids, timeout=5)
    return [k.pid for k in kids]


def arm_deadline(seconds: float) -> threading.Timer:
    """End the run `seconds` from now, from a timer thread, whatever the main thread is waiting on: a browser call
    blocked in Playwright's driver doesn't return to raise a timeout of its own. Every process the run started is killed
    first (kill_tree), then the process exits."""
    def stop() -> None:
        FIRED.set()
        print(f"shot.py: stopped after {seconds:g} s (--timeout)", file=sys.stderr, flush=True)
        try:
            kill_tree()
        finally:
            os._exit(TIMEOUT_EXIT)
    t = threading.Timer(seconds, stop)
    t.daemon = True
    t.start()
    return t


def run(fn, argv: list[str]) -> None:
    """Run `fn(argv)`; if it fails after the deadline has fired, wait for the timer thread to finish its tree kill and its
    exit 3. Killing the driver makes the blocked browser call raise at once, and without this the main thread's error would
    end the process with exit 1 first, so a stopped run would read as an ordinary failure."""
    try:
        fn(argv)
    except BaseException:
        if FIRED.is_set():
            threading.Event().wait(60)   # (the timer thread's exit ends the process during this wait)
        raise


def opts(argv: list[str], name: str) -> list[str]:
    return [argv[i + 1] for i, a in enumerate(argv[:-1]) if a == name]


def evals(argv: list[str]) -> tuple[str, str] | None:
    """The `--eval` expression and its `--eval-out` file, or None for neither; one without the other is an error."""
    e, o = opts(argv, "--eval"), opts(argv, "--eval-out")
    if not e and not o:
        return None
    if not e or not o:
        raise SystemExit("--eval and --eval-out go together")
    return e[0], o[0]


def scale_of(argv: list[str]) -> float:
    """`--scale <ratio>`, the device pixel ratio, default 1; a value that isn't a positive number is refused."""
    v = opts(argv, "--scale")
    try:
        s = float(v[0]) if v else 1.0
    except ValueError:
        raise SystemExit(f"--scale takes a pixel ratio, not {v[0]!r}")
    if s <= 0:
        raise SystemExit("--scale takes a positive pixel ratio")
    return s


def picture_of(argv: list[str]) -> str:
    """The picture's file, first on the line. A request for help prints it and ends; a line with no `.png`, `.jpg` or
    `.jpeg` first is refused: `--help` was once taken for the file, and a browser opened on the live page for it."""
    if {"-h", "--help"} & set(argv[1:]):
        print(__doc__)
        raise SystemExit(0)
    if len(argv) < 2 or not argv[1].lower().endswith((".png", ".jpg", ".jpeg")):
        raise SystemExit("shot.py takes the picture's file first: python scripts/shot.py <out.png> [url]; --help for the rest")
    return argv[1]


def main(argv: list[str]) -> None:
    out = picture_of(argv)
    from playwright.sync_api import sync_playwright

    from browser_low import launch_browser, no_text

    # (no agent's file text in a shot, on a live page too: browser_low.no_text)
    url = no_text(next((a for a in argv[2:] if a.startswith("http")), "http://127.0.0.1:8790/"))
    wait = float(argv[argv.index("--wait") + 1]) if "--wait" in argv else 5
    w, h = (int(n) for n in (opts(argv, "--size") or ["1920x1080"])[0].lower().split("x"))
    shot = "shot=" in url
    ev = evals(argv)
    limit = timeout_of(argv)
    scale = scale_of(argv)
    arm_deadline(limit)
    with sync_playwright() as p:
        b = launch_browser(p)
        page = b.new_page(viewport={"width": w, "height": h}, device_scale_factor=scale, is_mobile="--touch" in argv, has_touch="--touch" in argv)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.goto(url)
        if shot:
            # (no bound of its own: one equal to the deadline would race it and end as an ordinary timeout, exit 1)
            page.wait_for_function("window.__ready === true || !!window.__fatal", timeout=0)
        else:
            page.wait_for_timeout(wait * 1000)
        for sel in opts(argv, "--click"):
            page.click(sel)
            page.wait_for_timeout(1000)
        for at in opts(argv, "--dblclick"):
            x, y = (float(n) for n in at.split(","))
            page.mouse.dblclick(x, y)
            page.wait_for_timeout(1000)
        page.screenshot(path=out)
        if ev:
            with open(ev[1], "w", encoding="utf-8") as f:
                json.dump(page.evaluate(ev[0]), f)
        snap = page.evaluate("window.__tni ? window.__tni.snapshot() : null")
        fit = page.evaluate("window.__tni && window.__tni.insetsDebug ? window.__tni.insetsDebug() : null")
        extra = page.evaluate("({fatal: window.__fatal || null, frames: window.__frames ?? null})") if shot else {}
        print({"errors": errors[:5], **extra, "insets": fit, "order": snap and snap["order"], "workers": snap and [[w["lane"], w["pose"], round(w["x"]), round(w["y"])] for w in snap["workers"]], **({"eval": ev[1]} if ev else {})})
        b.close()


if __name__ == "__main__":
    run(main, sys.argv)
