"""Film a staged scene to MP4, one picture per step of the shot's clock: --fps frames a second of the scene's own time,
however slowly the machine draws each one.

Usage: python scripts/record.py <out.mp4> <url> --from <s> --to <s> [--size 1280x720] [--fps 30] [--keep <frames dir>]

Frame some floors with `&cam=<floor>,<floor>` (and `&camside=left|right` for one wing) on the url.

The url is a fixture (`?agents=demo-rogue`, from scripts/demo_world.py); this adds `shot=<to>&rec=1`, which holds the
page's clock between pictures (src/web/clock.ts). A browser run: it is a heavy job on the machine.
"""
import argparse
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

from browser_low import launch_browser, no_text

STEP_S = 1 / 30

ap = argparse.ArgumentParser()
ap.add_argument("out")
ap.add_argument("url")
ap.add_argument("--from", dest="start", type=float, default=0.0)
ap.add_argument("--to", dest="end", type=float, required=True)
ap.add_argument("--size", default="1280x720")
ap.add_argument("--fps", type=int, default=30, help="pictures a second of the scene: a divisor of 30")
ap.add_argument("--keep")
a = ap.parse_args()
w, h = (int(x) for x in a.size.split("x"))
frames = Path(a.keep) if a.keep else Path(tempfile.mkdtemp(prefix="tni-rec-"))
frames.mkdir(parents=True, exist_ok=True)
# (no agent's file text in a recording: browser_low.no_text)
url = no_text(f"{a.url}{'&' if '?' in a.url else '?'}shot={a.end}&rec=1")
first, last = round(a.start / STEP_S), round(a.end / STEP_S)
every = 30 // a.fps   # clock steps between pictures
n_pics = (last - first) // every + 1

t0 = time.time()
with sync_playwright() as p:
    b = launch_browser(p)
    # dark around the building, not the light scheme's pale grey (seen on the preview)
    page = b.new_page(viewport={"width": w, "height": h}, color_scheme="dark")
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(url)
    page.wait_for_function("window.__drawable === true || !!window.__fatal", timeout=300_000)
    if page.evaluate("window.__fatal || null"):
        raise SystemExit(f"page failed: {page.evaluate('window.__fatal')}")
    at = lambda n: page.wait_for_function(f"window.__t >= {n * STEP_S - 1e-9} && window.__frames > {page.evaluate('window.__frames')}", timeout=60_000)
    page.evaluate(f"window.__advance({first})")
    at(first)
    for i, n in enumerate(range(first, last + 1, every)):
        page.screenshot(path=str(frames / f"{i:05d}.png"))
        if n + every <= last:
            page.evaluate(f"window.__advance({every})")
            at(n + every)
    b.close()
shot_s = time.time() - t0
subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(a.fps), "-i", str(frames / "%05d.png"),
                "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", a.out], check=True)
print(f"{n_pics} frames {w}x{h} at {a.fps} fps in {shot_s:.0f} s ({shot_s / n_pics:.2f} s a frame) -> {a.out}")
if errors:
    print("page errors:", *errors[:5], sep="\n  ")
if not a.keep:
    shutil.rmtree(frames)
