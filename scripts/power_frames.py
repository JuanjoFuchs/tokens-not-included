"""HOW MUCH OF A PINCH'S FRAME TIME IS OVERLAY 8's (frame p95 ~100 ms with overlay 8 on against 33-50
off in a zoom sweep, 17-19 full rebuilds of its layer from the scene's own world updates; the phone measure
decides whether it ships, so the measure attributes frame time to overlay 8 alone).

A generated world, never the real dirs: web/fixtures/world/nineteen-floors.json's last document, played as DOCS documents a
second apart, each station's spend nudged each second (so every world update reaches overlay 8 with the same pieces and new
numbers, the case the in-place path is for), handed to the page by the browser, never written into fixtures/world. A phone
(390x844 at 3x, touch) on Lighthouse's mobile CPU, 4x slower (as cold_boot.py --phone). The same zoom sweep twice, overlay 8
off then on: the pointer over the building, wheel steps out and back in, one every STEP_MS.

Per sweep: every frame's interval (requestAnimationFrame), p50 and p95. With overlay 8 on, from the page's own record of each
draw (colony.ts powerDebug().times: its start, its ms, and "built", "floor" (only the floors whose pieces changed built
again), "in place" or "off"): how many of each, their ms, and the
frames split by whether a draw ran inside them, so the time overlay 8 itself spent is read apart from the rest of the frame.
  overlay8_ms_share   all draw time over all frame time, overlay 8 on
  frames_with_draw    p50/p95 of frames a draw ran in; frames_without the same for the others
  p95_on_minus_off    the sweep's own frame p95, 8 on less 8 off

Usage: python scripts/power_frames.py <base url> [--label <name>] [--no-throttle]
The URL is required and never the live server (8790): serve a build of the checkout under test with --demo (generated data) on
a scratch port. Prints one JSON line per sweep and a last line comparing them.
"""
import json
import pathlib
import sys

from browser_low import launch_browser

REPO = pathlib.Path(__file__).resolve().parent.parent
# (no default: 8790 is the live server, and a CPU-throttled sweep on it would sit on what is being watched)
URL = next((a for a in sys.argv[1:] if a.startswith("http")), None)
LIVE_PORT = 8790
LABEL = sys.argv[sys.argv.index("--label") + 1] if "--label" in sys.argv else REPO.name
THROTTLE = "--no-throttle" not in sys.argv
NAME = "power-frames-generated"
DOCS = 40           # documents, a second apart: the sweep runs inside them
STEPS = 24          # wheel steps: half out, half back in
STEP_MS = 250       # (about a pinch's pace on a phone, and enough world updates land inside the sweep)
PHONE_CPU = 4       # (Lighthouse mobile, as cold_boot.py --phone)


def world():
    """DOCS documents a second apart from nineteen-floors.json's last, every station drawing, its spend nudged each second
    within one colour band's worth so the pieces stay the same and their numbers move."""
    docs = json.loads((REPO / "web" / "fixtures" / "world" / "nineteen-floors.json").read_text(encoding="utf-8"))
    base = (docs if isinstance(docs, list) else [docs])[-1]
    keys = [s["key"] for f in base["floors"] for s in f.get("stations", [])]
    spread = [0.05, 0.3, 0.7, 1.2, 2.5, 4.5, 9.0]
    out = []
    for i in range(DOCS):
        d = json.loads(json.dumps(base))
        d["t"] = base["t"] + i
        d["power"] = {"window_s": 3600, "stations": {k: {"usd": spread[j % len(spread)] * (1 + 0.02 * ((i + j) % 5)), "calls": 3 + j, "by": {"worker-a": 1}}
                                                    for j, k in enumerate(keys)}}
        out.append(d)
    return json.dumps(out)


# (its own name: colony.ts keeps a frame COUNTER at window.__frames for shot.py and record.py, and set it to 0 over this
# record as the colony mounted, so the first sweep read a number)
FRAMES = """(() => { const f = window.__powerFrames = []; let last = null;
  const tick = (t) => { if (last !== null && window.__powerRecording) f.push({ t: last, ms: t - last }); last = t; requestAnimationFrame(tick); };
  requestAnimationFrame(tick); })();"""


def pct(xs, q):
    if not xs:
        return None
    s = sorted(xs)
    return round(s[min(len(s) - 1, int(q * len(s)))], 1)


def sweep(pg, on):
    """One zoom sweep with overlay 8 `on`; its frames and, on, the draws inside it."""
    if on:
        pg.keyboard.press("8")
        pg.wait_for_timeout(500)
    pg.evaluate("() => { window.__powerFrames.length = 0; window.__powerRecording = true; }")
    t0 = pg.evaluate("() => performance.now()")
    pg.mouse.move(195, 500)
    for i in range(STEPS):
        pg.mouse.wheel(0, 300 if i < STEPS // 2 else -300)
        pg.wait_for_timeout(STEP_MS)
    pg.evaluate("() => { window.__powerRecording = false; }")
    frames = pg.evaluate("() => window.__powerFrames.slice()")
    # (a build from before the in-place path keeps no record of its draws: its frames are still measured, for the before)
    times = pg.evaluate("() => window.__tni.powerDebug().times || null") if on else None
    draws = [d for d in times if d["t"] >= t0] if times is not None else []
    if on:
        pg.keyboard.press("8")
    ms = [f["ms"] for f in frames]
    row = {"label": LABEL, "overlay8": on, "throttle": THROTTLE, "frames": len(ms), "p50": pct(ms, 0.5), "p95": pct(ms, 0.95)}
    if on and times is None:
        row["draws"] = "not recorded (a build from before powerDebug().times)"
    elif on:
        # (a draw belongs to the frame it ran in: the frame that started at or before it and ended after it began)
        inside = [any(f["t"] <= d["t"] < f["t"] + f["ms"] for d in draws) for f in frames]
        hows = {}
        for d in draws:
            h = hows.setdefault(d["how"], {"n": 0, "ms": 0.0, "each": []})
            h["n"] += 1; h["ms"] += d["ms"]; h["each"].append(d["ms"])
        row["draws"] = {k: {"n": v["n"], "ms": round(v["ms"], 1), "p95": pct(v["each"], 0.95)} for k, v in hows.items()}
        # (each build's reason, colony.ts powerBuildWhy: the first floor whose pieces differ, and the ids that differ there;
        # a "floor" draw built only the floors that changed, the rest in place)
        row["built_why"] = [d.get("why") for d in draws if d["how"] in ("built", "floor")]
        row["overlay8_ms_share"] = round(sum(d["ms"] for d in draws) / sum(ms), 3) if ms else None
        row["frames_with_draw"] = {"n": sum(inside), "p50": pct([m for m, i in zip(ms, inside) if i], 0.5), "p95": pct([m for m, i in zip(ms, inside) if i], 0.95)}
        row["frames_without"] = {"n": len(ms) - sum(inside), "p50": pct([m for m, i in zip(ms, inside) if not i], 0.5), "p95": pct([m for m, i in zip(ms, inside) if not i], 0.95)}
    return row


def refused(url):
    """Why this run won't start, or None: a server's URL is required, and never the live server's."""
    if not url:
        return "a server's URL is required: serve a build of this checkout on a scratch port with --demo, and pass its URL"
    if f":{LIVE_PORT}/" in url.rstrip("/") + "/":
        return f"refused: {url} is the live server (port {LIVE_PORT}); serve this checkout on a scratch port"
    return None


def main():
    why = refused(URL)
    if why or URL is None:
        print(why, file=sys.stderr)
        return 2
    base = URL if URL.endswith("/") else URL + "/"
    # (Playwright only for the run itself: the tests import this module's rules with only psutil installed)
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        b = launch_browser(pw)
        ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=3, is_mobile=True, has_touch=True)
        pg = ctx.new_page()
        errors = []
        pg.on("pageerror", lambda e: errors.append(str(e)[:400]))
        if THROTTLE:
            ctx.new_cdp_session(pg).send("Emulation.setCPUThrottlingRate", {"rate": PHONE_CPU})
        body = world()
        pg.route(f"**/fixtures/world/{NAME}.json", lambda route: route.fulfill(status=200, content_type="application/json", body=body))
        pg.add_init_script(FRAMES)
        pg.goto(base + f"?state={NAME}")
        pg.wait_for_function("window.__ready === true", timeout=300_000)
        off = sweep(pg, False)
        print(json.dumps(off), flush=True)
        on = sweep(pg, True)
        print(json.dumps(on), flush=True)
        b.close()
    if errors:
        print(json.dumps({"label": LABEL, "page_errors": errors[:3]}))
        return 1
    print(json.dumps({"label": LABEL, "p95_on_minus_off": round(on["p95"] - off["p95"], 1) if on["p95"] is not None and off["p95"] is not None else None,
                      "overlay8_ms_share": on.get("overlay8_ms_share"), "draws": on.get("draws")}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
