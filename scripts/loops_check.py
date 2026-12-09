"""A machine someone works at plays its working loop, in the real page: the check the unit tests can't make.

JJ, on the stations: "I would like all of the stations to have animations" while an agent
works at them. The world says which station is worked at (`Station.working`), and the units hold that, the loop's frames
and where a frame sits; only the page's frame loop (colony.ts) swaps the still for the loop, and only a browser sees it.

This serves this checkout's `web/` statically (no TNI server, never the live one), opens a one-document world fixture
as a staged shot, waits for the loop sheets, and holds the page's own report (`snapshot().loops`) against the fixture:
every machine with a loop shows the loop when its station is working, and the still when it isn't. Run `npm run build`
first: it checks the `web/app.js` that is there.

    python scripts/loops_check.py [--fixture eleven-in-one-repo] [--shot out.png]      # exit 1 on a mismatch
"""
from __future__ import annotations

import argparse
import functools
import http.server
import json
import pathlib
import sys
import threading
import time

WEB = pathlib.Path(__file__).resolve().parents[1] / "web"


def working_keys(fixture: str) -> set[str]:
    """The stations the fixture's (only) document marks working."""
    docs = json.loads((WEB / "fixtures" / "world" / f"{fixture}.json").read_text(encoding="utf-8"))
    docs = docs if isinstance(docs, list) else [docs]
    if len(docs) != 1:
        raise SystemExit(f"{fixture}: {len(docs)} documents; this check wants a one-document fixture, a still scene")
    return {s["key"] for f in docs[0]["floors"] for s in f["stations"] if s.get("working")}


def main() -> int:
    ap = argparse.ArgumentParser()
    # (eleven-in-one-repo: 8 of its 11 script machines worked at and 3 not, so both sides of the swap are held)
    ap.add_argument("--fixture", default="eleven-in-one-repo")
    ap.add_argument("--shot", default="", help="save the page here")
    args = ap.parse_args()
    if not (WEB / "app.js").exists():
        print("no web/app.js: run `npm run build` first")
        return 2
    want = working_keys(args.fixture)

    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, format, *a):  # noqa: A002 — the base class's own parameter name
            pass

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(WEB)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{srv.server_address[1]}/?state={args.fixture}&shot=3"
    from playwright.sync_api import sync_playwright

    from browser_low import launch_browser   # (below normal, its GPU process included: scripts/browser_low.py)
    try:
        with sync_playwright() as p:
            b = launch_browser(p)
            page = b.new_page(viewport={"width": 1600, "height": 900})
            errors: list[str] = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(url)
            page.wait_for_function("window.__ready === true || !!window.__fatal", timeout=300_000)
            fatal = page.evaluate("window.__fatal || null")
            # (the loop sheets are asked for after the first floors and never waited on: give them their seconds)
            loops, end = [], time.monotonic() + 60
            while not loops and time.monotonic() < end:
                loops = page.evaluate("window.__tni.snapshot().loops")
                if not loops:
                    page.wait_for_timeout(500)
            # (two whole frames past their arrival, counted, not timed: a big scene on a software renderer draws a frame in
            # well over half a second, and a read before the swap reads the stills; caught on eleven-in-one-repo)
            n0 = page.evaluate("window.__frames")
            page.wait_for_function(f"window.__frames >= {n0 + 2}", timeout=60_000)
            loops = page.evaluate("window.__tni.snapshot().loops")
            if args.shot:
                page.screenshot(path=args.shot)
            b.close()
    finally:
        srv.shutdown()
    bad = []
    if fatal or errors:
        bad.append(f"page errors: {fatal or errors[:3]}")
    if not loops:
        bad.append("no machine with a loop was drawn (the sheets never came, or the fixture has none)")
    for d in loops:
        w = d["key"] in want
        # (a loop drawn over its still, a station's, leaves the still showing under it: the still is always shown)
        if (d["loop"], d["still"]) != (w, (not w) or bool(d.get("over"))):
            bad.append(f"{d['key']}: working={w} but loop={d['loop']} still={d['still']} over={d.get('over')}")
    shown = sorted(d["key"] for d in loops if d["loop"])
    print(json.dumps({"fixture": args.fixture, "machines_with_loops": len(loops), "playing": shown,
                      "working": sorted(want), "problems": bad}))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
