"""THE AGENT BAR, AS DRAWN (JJ: "the bottom bar that has the Agent buttons to kind of display the context window.
Replacing the colored circle line" · "differentiate who is idle [vs who] was working"): a still of the bar over a staged
world.

A generated world: web/fixtures/world/life-bars.json's agents, restaged so the one at work stands alone at its station
with its window 82% full, and the others share another station: one between tasks at 35%, one with its hand up at 60%, one
between tasks with its window unknown; so the followed view shows the one at work, not a crowd. Handed to the page by
the browser, never written into fixtures/world (AC4 counts that folder). Serve a build of this checkout with --demo
(generated data, never the real dirs) on a scratch port. Writes the whole page and the bar alone, then presses the
follow-who-is-working button and writes the page again: the view on the one at work.

Usage: python scripts/agentbar_still.py <base url> <out folder>
The URL is required and never the live server (8790). Prints the page's errors and each face's mark; exits 1 on an error.
"""
import json
import pathlib
import sys

from playwright.sync_api import sync_playwright

from browser_low import launch_browser

REPO = pathlib.Path(__file__).resolve().parent.parent
NAME = "life-bars"
_url = next((a for a in sys.argv[1:] if a.startswith("http")), None)
_out = next((a for a in sys.argv[1:] if not a.startswith("http")), None)
if not _url or ":8790" in _url or not _out:
    print("usage: agentbar_still.py <scratch server url, never 8790> <out folder>", file=sys.stderr)
    sys.exit(2)
URL: str = _url if _url.endswith("/") else _url + "/"
OUT = pathlib.Path(_out)
OUT.mkdir(parents=True, exist_ok=True)

# (lane: working, waiting, context) — worker-d stands alone at its station in this world: it is the one at work; the other
# three share a station: one between tasks, one with its hand up, one whose window is unknown
STAGE = {"worker-d": (True, False, 0.82), "worker-a": (False, False, 0.35), "worker-c": (False, True, 0.6), "worker-b": (False, False, None)}
# and one asleep in a bed, a copy of worker-a under its own lane: the only face the bar dims
SLEEPER = "worker-e"


def world() -> str:
    seq = json.loads((REPO / "web" / "fixtures" / "world" / f"{NAME}.json").read_text(encoding="utf-8"))
    seq = seq if isinstance(seq, list) else [seq]
    for w in seq:
        for a in w["agents"]:
            if a["lane"] in STAGE:
                a["working"], a["waiting"], a["context"] = STAGE[a["lane"]]
        sleeper = {**next(a for a in w["agents"] if a["lane"] == "worker-a"), "lane": SLEEPER, "at": {"bed": 0},
                   "working": False, "waiting": False, "context": 0.2}
        sleeper.pop("beside", None)
        w["agents"].append(sleeper)
        w["beds"] = max(w["beds"], 1)
    return json.dumps(seq)


body = world()
with sync_playwright() as pw:
    b = launch_browser(pw)
    pg = b.new_page(viewport={"width": 1674, "height": 1155})
    errors: list[str] = []
    pg.on("pageerror", lambda e: errors.append(str(e)[:400]))
    pg.on("console", lambda m: errors.append(m.text[:400]) if m.type == "error" else None)
    pg.route(f"**/fixtures/world/{NAME}.json", lambda route: route.fulfill(status=200, content_type="application/json", body=body))
    pg.goto(URL + f"?state={NAME}")
    pg.wait_for_function("window.__ready === true", timeout=120_000)
    pg.wait_for_timeout(1500)
    pg.screenshot(path=str(OUT / "agentbar-page.png"))
    pg.locator("#roster").screenshot(path=str(OUT / "agentbar-bar.png"))
    marks = pg.evaluate("""() => [...document.querySelectorAll(':is(#roster, #sleepers) button[data-mark]')].map((b) =>
        [b.getAttribute('aria-label').replace(/^Follow /, ''), b.dataset.mark])""")
    pg.click("#follow-working")
    pg.wait_for_timeout(2500)
    following = pg.evaluate("window.__tni.following()")
    pg.screenshot(path=str(OUT / "agentbar-following.png"))
    b.close()

print(json.dumps({"marks": marks, "following": following, "errors": errors, "out": str(OUT)}))
sys.exit(1 if errors else 0)
