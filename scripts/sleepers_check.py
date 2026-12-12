"""THE SLEEPERS BEHIND ONE COUNTER, IN A BROWSER (JJ: "Yes." to sleeping agents leaving the bar for one counter at its end,
opening in up to three rows): for 16 and for 30 asleep, on a phone and on a desktop, the bar holds only the agents up and
its counter names how many sleep; a tap opens them five to a row, three rows tall, scrolling past that; a tap on a face in
the third row follows its agent, and so does the last face once scrolled to; a second tap on the counter closes the list.

A generated world: web/fixtures/world/life-bars.json's agents, with N copies of one of them asleep in the bunks, handed
to the page by the browser and never written into fixtures/world. Serve a build of this checkout with --demo on a
scratch port.

Usage: python scripts/sleepers_check.py <base url, never 8790> [--shots <folder>]
With --shots, the phone runs also write the bar closed and open, clipped to the bar and the list, at scale 6
(sleepers-<n>-closed.png, -open.png): at least 2289 wide and no taller than wide, else refused, so a frame lands sharp and
readable on a phone (Command Bridge's canvas).
Prints one JSON line {"checks": [[name, ok, detail]...], "errors": [...]}; exits 1 on any failed check or page error."""
import json
import pathlib
import sys

from playwright.sync_api import sync_playwright

from browser_low import launch_browser

REPO = pathlib.Path(__file__).resolve().parent.parent
NAME = "life-bars"
_url = next((a for a in sys.argv[1:] if a.startswith("http")), None)
if not _url or ":8790" in _url:
    print("usage: sleepers_check.py <scratch server url, never 8790>", file=sys.stderr)
    sys.exit(2)
URL: str = _url if _url.endswith("/") else _url + "/"
SHOTS = pathlib.Path(sys.argv[sys.argv.index("--shots") + 1]) if "--shots" in sys.argv else None
ROW, ROWS = 5, 3
SCALE, MIN_W, PAD = 6, 2289, 10


def shot(pg, path: pathlib.Path, *sel: str, errors: list) -> None:
    """The bar (and the list) only, with PAD css px round them, the page's whole width; refused under MIN_W or taller than wide."""
    top, bottom = pg.evaluate("(s) => { const r = s.map((q) => document.querySelector(q).getBoundingClientRect());"
                              " return [Math.min(...r.map((x) => x.top)), Math.max(...r.map((x) => x.bottom))]; }", list(sel))
    y = max(0, top - PAD)
    vp = pg.viewport_size
    pg.screenshot(path=str(path), clip={"x": 0, "y": y, "width": vp["width"], "height": min(vp["height"], bottom + PAD) - y})
    from PIL import Image
    with Image.open(path) as im:
        w, h = im.size
    if w < MIN_W or h > w:
        path.unlink()
        errors.append(f"{path.name} is {w}x{h}: under {MIN_W} wide or taller than wide, not written")


def world(n: int) -> str:
    seq = json.loads((REPO / "web" / "fixtures" / "world" / f"{NAME}.json").read_text(encoding="utf-8"))
    seq = seq if isinstance(seq, list) else [seq]
    for w in seq:
        base = next(a for a in w["agents"] if not a.get("copy"))
        for i in range(n):
            s = {**base, "lane": f"zz-sleeper-{i:02d}", "at": {"bed": i}, "working": False, "waiting": False, "context": 0.2}
            s.pop("beside", None)
            w["agents"].append(s)
        w["beds"] = max(w["beds"], n)
    return json.dumps(seq)


def run(pw, n: int, viewport: dict, mobile: bool, checks: list, errors: list) -> None:
    b = launch_browser(pw)
    shots = SHOTS is not None and mobile
    pg = b.new_page(viewport=viewport, is_mobile=mobile, has_touch=mobile, **({"device_scale_factor": SCALE} if shots else {}))
    pg.on("pageerror", lambda e: errors.append(str(e)[:400]))
    body = world(n)
    pg.route(f"**/fixtures/world/{NAME}.json", lambda route: route.fulfill(status=200, content_type="application/json", body=body))
    pg.goto(URL + f"?state={NAME}")
    pg.wait_for_function("window.__ready === true", timeout=120_000)
    pg.wait_for_timeout(1500)
    where = f"{n} asleep, {viewport['width']}x{viewport['height']}"
    state = pg.evaluate("""() => ({
        barAsleep: [...document.querySelectorAll('#roster button[data-mark="none"]')].length,
        listed: [...document.querySelectorAll('#sleepers button')].map((b) => b.getAttribute('aria-label').replace(/^Follow /, '')),
        count: document.querySelector('#roster-sleepers')?.textContent, last: document.querySelector('#roster').lastElementChild.id,
        open: !!document.querySelector('#sleepers') && !document.querySelector('#sleepers').hidden })""")
    checks.append([f"{where}: no sleeper in the bar, all {n} behind its last circle, which names them, closed",
                   state["barAsleep"] == 0 and len(state["listed"]) == n and state["count"] == f"z{n}"
                   and state["last"] == "roster-sleepers" and not state["open"], state])
    # (a page with no counter, a build from before it, fails here rather than ending the run on a missing element)
    if state["count"] is None:
        checks.append([f"{where}: the counter is there to open", False, None])
        b.close()
        return
    if shots:
        SHOTS.mkdir(parents=True, exist_ok=True)
        shot(pg, SHOTS / f"sleepers-{n}-closed.png", "#roster", errors=errors)
    pg.click("#roster-sleepers")
    pg.wait_for_timeout(300)
    if shots:
        shot(pg, SHOTS / f"sleepers-{n}-open.png", "#roster", "#sleepers", errors=errors)
    box = pg.evaluate("""() => { const l = document.querySelector('#sleepers'), r = l.getBoundingClientRect(),
        bar = document.querySelector('#roster').getBoundingClientRect(),
        tops = [...new Set([...l.querySelectorAll('button')].map((b) => Math.round(b.getBoundingClientRect().top + l.scrollTop)))];
        return { rows: tops.length, perRow: [...l.querySelectorAll('button')].filter((b) => Math.round(b.getBoundingClientRect().top + l.scrollTop) === tops[0]).length,
                 shownRows: tops.filter((t) => t - l.scrollTop >= r.top - 4 && t - l.scrollTop + 52 <= r.bottom + 4).length,
                 peek: tops.some((t) => t - l.scrollTop < r.bottom - 8 && t - l.scrollTop + 52 > r.bottom + 4),
                 scrolls: l.scrollHeight > l.clientHeight + 1, above: r.bottom <= bar.top, inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 }; }""")
    rows = -(-n // ROW)
    checks.append([f"{where}: open, five to a row, three whole rows shown, past fifteen the top of a fourth and a scroll, above the bar and on screen",
                   box["perRow"] == ROW and box["rows"] == rows and box["shownRows"] == min(ROWS, rows) and box["peek"] == (n > ROW * ROWS)
                   and box["scrolls"] == (n > ROW * ROWS) and box["above"] and box["inside"], box])
    third = state["listed"][2 * ROW]          # the first face of the third row
    pg.click(f'#sleepers button[aria-label="Follow {third}"]')
    pg.wait_for_timeout(300)
    checks.append([f"{where}: a tap on a third-row face follows {third}", pg.evaluate("() => window.__tni.following()") == third,
                   pg.evaluate("() => window.__tni.following()")])
    last = state["listed"][-1]
    pg.locator(f'#sleepers button[aria-label="Follow {last}"]').scroll_into_view_if_needed()
    pg.click(f'#sleepers button[aria-label="Follow {last}"]')
    pg.wait_for_timeout(300)
    checks.append([f"{where}: the last face, scrolled to, follows {last}", pg.evaluate("() => window.__tni.following()") == last,
                   pg.evaluate("() => window.__tni.following()")])
    pg.click("#roster-sleepers")
    pg.wait_for_timeout(300)
    checks.append([f"{where}: a second tap on the counter closes the list", pg.is_hidden("#sleepers"), None])
    b.close()


checks: list = []
errors: list = []
with sync_playwright() as pw:
    for n in (15, 16, 30):      # (15: three full rows, no peek; 16 and 30: the top of a fourth row, a scroll)
        run(pw, n, {"width": 390, "height": 844}, True, checks, errors)
        run(pw, n, {"width": 1674, "height": 1155}, False, checks, errors)
print(json.dumps({"checks": checks, "errors": errors}))
sys.exit(0 if all(ok for _, ok, _ in checks) and not errors else 1)
