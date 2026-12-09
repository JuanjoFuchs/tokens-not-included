"""AC10 and AC11 (spec 002): agent-state fixtures run through the transform, watched every animation frame.

AC10: fixture 3 (idle, then working again inside the grace): the agent goes straight to its new station, never the cafe.
AC11: fixture 8 (an agent's only file goes out of view while it walks): no jump between frames larger than a walking step.

Usage: python scripts/agents_check.py <a rig server's url> [--grace <fixture>] [--walk <fixture>]
The URL is required and never the live server (8790): rig_url.py. The fixture names default to stage 2's (spec 002 FR8,
fixtures 3 and 8). Exits 1 on any failure.
"""
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from rig_url import rig_url  # noqa: E402

# (refused before the browser is even loaded)
URL = rig_url(next((a for a in sys.argv[1:] if a.startswith("http")), None))

from playwright.sync_api import sync_playwright  # noqa: E402

from browser_low import launch_browser  # noqa: E402
from walk_jumps import jumps as walk_jumps  # noqa: E402

REPO = pathlib.Path(__file__).resolve().parent.parent
arg = lambda flag, default: sys.argv[sys.argv.index(flag) + 1] if flag in sys.argv else default
GRACE, WALK = arg("--grace", "idle-then-back-in-grace"), arg("--walk", "file-out-of-view-while-walking")
results = []

# every frame, each SPRITE as drawn (never what the page was told): its floor, its quad's centre against the ladder and its
# feet against the floor line, world units; `walking` from the snapshot
# (`df` stays against the agent's own floor line, so a re-lay moving the floors under it isn't read as it moving)
SAMPLE = """() => { const t = window.__tni; window.__s = [];
  const f = () => { const s = t.snapshot(), d = t.drawnDebug(), sp = Object.values(s.spots)[0], ladder = sp ? sp.x - sp.dl : 0;
    window.__s.push({ t: performance.now(), order: s.order, w: s.workers.map((o) => { const q = d.find((x) => x.lane === o.lane);
      return { l: o.lane, on: q.on, dl: q.wx - ladder, df: o.df, wx: q.wx, wb: q.wb, walking: o.walking, moved: o.moved, shown: q.inScene && q.visible && q.ready && q.ink > 0.01 }; }) });
    requestAnimationFrame(f); }; f(); }"""


def check(ok, name, detail: object = ""):
    results.append(bool(ok))
    print(("PASS  " if ok else "FAIL  ") + name + ("" if ok else f"   {detail}"))


def run(b, name):
    """Open ?agents=<name>, sample every frame for the fixture's length and 15 s after. Returns (frames, page errors)."""
    docs = json.loads((REPO / "web" / "fixtures" / "agents" / f"{name}.json").read_text(encoding="utf8"))
    docs = docs if isinstance(docs, list) else [docs]
    span = docs[-1]["t"] - docs[0]["t"]
    pg = b.new_page(viewport={"width": 1920, "height": 1080})
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    pg.goto(URL + f"?frames=0&agents={name}")
    try:
        pg.wait_for_function("window.__tni && window.__tniWorld && window.__tni.snapshot().workers.length > 0", timeout=60000)
        pg.evaluate(SAMPLE)
        pg.wait_for_timeout((span + 15) * 1000)
        frames = pg.evaluate("window.__s")
    except Exception as e:
        errors.append(f"never drawn: {str(e).splitlines()[0]}")
        frames = []
    pg.close()
    return frames, errors


def span_of(name):
    docs = json.loads((REPO / "web" / "fixtures" / "agents" / f"{name}.json").read_text(encoding="utf8"))
    docs = docs if isinstance(docs, list) else [docs]
    return docs[-1]["t"] - docs[0]["t"]


# (it plays each fixture in real time: AC11's documents span 1001 s, so a run takes about 18 minutes, and a cap set
# shorter killed it mid-fixture and read as a hang; say so first)
print(f"expected run time: about {round(sum(span_of(n) + 15 for n in (GRACE, WALK)) / 60 + 0.5)} min "
      f"({GRACE} {span_of(GRACE):.0f} s, {WALK} {span_of(WALK):.0f} s, each + 15 s)", flush=True)
MIN_FRAMES = 30   # (a check over no frames passes on nothing: each one below needs this many first)

with sync_playwright() as p:
    b = launch_browser(p)

    frames, errors = run(b, GRACE)
    cafe = sorted({x["l"] for f in frames for x in f["w"] if x["on"] == "cafe"})
    moved = {x["l"] for f in frames for x in f["w"] if x["walking"]}
    played = len(frames) > MIN_FRAMES
    check(played and not errors, f"AC10 {GRACE}: plays with no page error", (len(frames), errors[:2]))
    check(played and not cafe, f"AC10 {GRACE}: nobody is sent to or through the cafe", (len(frames), cafe))
    check(moved, f"AC10 {GRACE}: the agent did walk to its new station", moved)

    frames, errors = run(b, WALK)
    # (a move the page didn't walk is a jump: walk_jumps.py, held to hand-written frames in tests/agents-check-jumps.test.ts)
    jumps = walk_jumps(frames)
    played = len(frames) > MIN_FRAMES
    check(played and not errors, f"AC11 {WALK}: plays with no page error", (len(frames), errors[:2]))
    check(played and not jumps, f"AC11 {WALK}: no jump between frames larger than one walking step", (len(frames), jumps[:4]))
    hidden = sorted({x["l"] for f in frames for x in f["w"] if not x["shown"]})
    check(played and not hidden, f"AC11 {WALK}: every sprite drawn in every frame", (len(frames), hidden))
    b.close()

print(f"{sum(results)}/{len(results)} passed")
sys.exit(0 if all(results) else 1)
