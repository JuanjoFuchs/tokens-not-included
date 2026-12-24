"""Film a staged scene to MP4, one picture per step of the shot's clock: --fps frames a second of the scene's own time,
however slowly the machine draws each one.

Usage: python scripts/record.py <out.mp4> <url> --from <s> --to <s> [--size 1280x720] [--fps 30] [--keep <frames dir>]
           [--tap <lane>@<s> ...] [--reduced-motion]

Frame some floors with `&cam=<floor>,<floor>` (and `&camside=left|right` for one wing) on the url.
`--tap rigel@8.5` clicks that agent as a viewer would, where it is drawn at that second of the scene; each tap is printed
with where it landed, and one on an agent that isn't on screen, or that another agent or a panel takes, stops the run.
`--reduced-motion` films it for a viewer whose system asks for less motion. A page that threw an error exits 1.

The url is a fixture (`?agents=demo-rogue`, from scripts/demo_world.py); this adds `shot=<to>&rec=1`, which holds the
page's clock between pictures (src/web/clock.ts). A browser run: it is a heavy job on the machine.
"""
import argparse
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

STEP_S = 1 / 30


def tap_of(text: str) -> tuple[str, int]:
    """PURE. `<lane>@<seconds>` as the lane and the clock step it is tapped at."""
    lane, sep, s = text.rpartition("@")
    if not sep or not lane:
        raise argparse.ArgumentTypeError(f"{text!r}: a tap is <lane>@<seconds>")
    try:
        step = round(float(s) / STEP_S)
    except (ValueError, OverflowError):
        raise argparse.ArgumentTypeError(f"{text!r}: {s!r} is no time in seconds") from None
    if step < 0:
        raise argparse.ArgumentTypeError(f"{text!r}: before the scene starts")
    return lane, step


def due(taps: list[tuple[str, int]], after: int, upto: int) -> list[str]:
    """PURE. The lanes tapped in the steps past `after`, up to and with `upto`, in the order of their times."""
    return [lane for lane, step in sorted(taps, key=lambda t: t[1]) if after < step <= upto]


def tap_point(drawn: list[dict], lane: str, w: int, h: int) -> tuple[float, float] | None:
    """PURE. Where on a `w` by `h` page to click `lane`, from what the page says it drew (`__tni.drawnDebug`): the middle of
    its sprite, or low on it for a sleeper, which lies at the foot of its cell. None when it isn't drawn there."""
    d = next((d for d in drawn if d["lane"] == lane and d["visible"]), None)
    if not d:
        return None
    x, y = d["x"], d["y"] + (d["h"] * 0.35 if d["pose"] == "sleep" else 0)
    return (x, y) if 0 <= x < w and 0 <= y < h else None


def last_picture(first: int, last: int, every: int) -> int:
    """PURE. The clock step of the last picture: under 30 fps the pictures can stop a step or more before `last`."""
    return first + (last - first) // every * every


def missed(drawn: list[dict], lane: str, follow: str | None, on_canvas: bool) -> str | None:
    """PURE. Why a click on `lane` didn't take, or None when it did: the page must have got it on its canvas (a panel over it
    takes a click in silence, and an agent already followed would read as tapped again), and now follow the lane a click on
    that agent follows."""
    if not on_canvas:
        return "something over the canvas took the click"
    want = next(d["follow"] for d in drawn if d["lane"] == lane)
    return None if follow == want else f"the page follows {follow or 'nobody'}, not {want}"


def main() -> None:
    from playwright.sync_api import sync_playwright

    from browser_low import launch_browser, no_text

    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("url")
    ap.add_argument("--from", dest="start", type=float, default=0.0)
    ap.add_argument("--to", dest="end", type=float, required=True)
    ap.add_argument("--size", default="1280x720")
    ap.add_argument("--fps", type=int, default=30, help="pictures a second of the scene: a divisor of 30")
    ap.add_argument("--keep")
    ap.add_argument("--tap", type=tap_of, action="append", default=[])
    ap.add_argument("--reduced-motion", action="store_true")
    a = ap.parse_args()
    w, h = (int(x) for x in a.size.split("x"))
    # (no agent's file text in a recording: browser_low.no_text)
    url = no_text(f"{a.url}{'&' if '?' in a.url else '?'}shot={a.end}&rec=1")
    first, last = round(a.start / STEP_S), round(a.end / STEP_S)
    every = 30 // a.fps   # clock steps between pictures
    n_pics = (last - first) // every + 1
    outside = [f"{lane}@{step * STEP_S:.2f}" for lane, step in a.tap if not first <= step <= last_picture(first, last, every)]
    if outside:
        raise SystemExit(f"outside the recording, so never tapped: {', '.join(outside)}")
    frames = Path(a.keep) if a.keep else Path(tempfile.mkdtemp(prefix="tni-rec-"))
    frames.mkdir(parents=True, exist_ok=True)

    t0 = time.time()
    with sync_playwright() as p:
        b = launch_browser(p)
        # dark around the building, not the light scheme's pale grey (seen on the preview)
        page = b.new_page(viewport={"width": w, "height": h}, color_scheme="dark", reduced_motion="reduce" if a.reduced_motion else "no-preference")
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(url)
        page.wait_for_function("window.__drawable === true || !!window.__fatal", timeout=300_000)
        if page.evaluate("window.__fatal || null"):
            raise SystemExit(f"page failed: {page.evaluate('window.__fatal')}")
        at = lambda n: page.wait_for_function(f"window.__t >= {n * STEP_S - 1e-9} && window.__frames > {page.evaluate('window.__frames')}", timeout=60_000)
        page.evaluate(f"window.__advance({first})")
        at(first)
        before = first - 1
        for i, n in enumerate(range(first, last + 1, every)):
            page.screenshot(path=str(frames / f"{i:05d}.png"))
            # (after the step's picture, so the first one the tap can change is the next)
            for lane in due(a.tap, before, n):
                drawn = page.evaluate("window.__tni.drawnDebug()")
                spot = tap_point(drawn, lane, w, h)
                if spot is None:
                    raise SystemExit(f"{lane} is not on screen at {n * STEP_S:.2f} s, so it can't be tapped")
                on_canvas = page.evaluate("([x, y]) => document.elementFromPoint(x, y)?.tagName === 'CANVAS'", list(spot))
                page.mouse.click(*spot)
                why = missed(drawn, lane, page.evaluate("window.__tni.camera().follow"), on_canvas)
                if why:
                    raise SystemExit(f"the tap on {lane} at {n * STEP_S:.2f} s didn't take: {why}")
                print(f"tapped {lane} at {n * STEP_S:.2f} s, on {spot[0]:.0f},{spot[1]:.0f} (picture {i:05d})")
            before = n
            if n + every <= last:
                page.evaluate(f"window.__advance({every})")
                at(n + every)
        b.close()
    shot_s = time.time() - t0
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(a.fps), "-i", str(frames / "%05d.png"),
                    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", a.out], check=True)
    print(f"{n_pics} frames {w}x{h} at {a.fps} fps in {shot_s:.0f} s ({shot_s / n_pics:.2f} s a frame) -> {a.out}")
    if not a.keep:
        shutil.rmtree(frames)
    if errors:   # (the film is kept to look at, but a run whose page threw is a failed one)
        raise SystemExit("\n  ".join(["page errors:", *errors[:5]]))


if __name__ == "__main__":
    main()
