"""OVERLAY 8 ON A PHONE, ZOOMED IN: every socket on screen is seen, and the whole layer draws in front of the colony (JJ:
"whenever an overlay is displayed, the overlay takes the front ... That's why it's called an overlay."; this
replaces the earlier rule that kept each socket off the agent working at its station, now that the socket stands at the
station's centre, drawn over that agent).

A generated world: web/fixtures/world/nineteen-floors.json with spend put on every station, handed to the page by the
browser, never written into fixtures/world (AC4 counts that folder). A phone's screen (390x844 at 3x), overlay 8 on,
zoomed in on a station as a pinch would:
  1. in front: every piece of overlay 8 draws over every other mesh in the scene (powerDebug's `orders`, read off the scene
     as drawn, however each order was set), the other overlays' layers left out;
  2. seen: for each socket on screen, at least SEEN of its middle's pixels in the rendered frame are its own tint.

With `--open`, no zoom: the page as it opens, overlay 8 on, and EVERY STATION ITS SOCKET (JJ: "I don't
see um the sockets in all of the stations. I would expect to see them. Always."): a socket for every station on a floor
the page draws, the first station given no spend, so an unspent one is counted too. `--size WxH` sets the screen (default the
phone's 390x844).

With `--unpriced`, the world also has spend by models with no price: overlay 8 says so in one line, whole on the screen and
under the panel's buttons, and the line goes with the overlay. Without it, no line.

Usage: python scripts/power_check.py [base url, default http://127.0.0.1:8790/] [--shot <png>] [--open] [--size WxH] [--unpriced]
Serve with --demo (generated data, never the real dirs). Exits 1 on any failure.
"""
import json
import pathlib
import sys

from playwright.sync_api import TimeoutError as PlaywrightTimeout
from playwright.sync_api import sync_playwright

from browser_low import launch_browser

REPO = pathlib.Path(__file__).resolve().parent.parent
URL = next((a for a in sys.argv[1:] if a.startswith("http")), "http://127.0.0.1:8790/")
SHOT = sys.argv[sys.argv.index("--shot") + 1] if "--shot" in sys.argv else None
OPEN = "--open" in sys.argv
UNPRICED = {"claude-new-9": 2_460_000, "claude-small-9": 41_000} if "--unpriced" in sys.argv else {}
W, H = (int(n) for n in (sys.argv[sys.argv.index("--size") + 1] if "--size" in sys.argv else "390x844").lower().split("x"))
NAME = "power-check-generated"
SEEN = 0.3          # of a socket's middle, the share that must be its own tint
TOL = 60            # a pixel is the tint when its r, g and b differ from it by this much at most, summed
MIN_SOCKETS = 2     # (a check over no sockets passes on nothing)
results = []


def check(ok, name, detail: object = ""):
    results.append(bool(ok))
    print(("PASS  " if ok else "FAIL  ") + name + ("" if ok else f"   {detail}"))


def world():
    """nineteen-floors.json, spend on every station over the scale (window 1 h, so usd is $/h)."""
    docs = json.loads((REPO / "web" / "fixtures" / "world" / "nineteen-floors.json").read_text(encoding="utf-8"))
    docs = docs if isinstance(docs, list) else [docs]
    keys = [s["key"] for f in docs[-1]["floors"] for s in f.get("stations", [])]
    spread = [0.05, 0.3, 0.7, 1.2, 2.5, 4.5, 9.0]
    power = {"window_s": 3600, "stations": {k: {"usd": spread[i % len(spread)], "calls": 3 + i, "by": {"worker-a": spread[i % len(spread)]}}
                                           for i, k in enumerate(keys)}}
    if UNPRICED:
        power["unpriced"] = UNPRICED
    if OPEN:
        del power["stations"][keys[0]]   # (one station unspent: it keeps its socket too)
    for d in docs:
        d["power"] = power
    return json.dumps(docs), keys


# in the page: the line for spend with no price, where it stands, and the lowest edge of the panel's buttons and badges
NOTE = """() => {
  const n = document.getElementById("unpriced"), r = n.getBoundingClientRect();
  const under = Math.max(...[...document.querySelectorAll("#overlays button, #overlays .badge")].map((e) => e.getBoundingClientRect().bottom));
  return { text: n.textContent, shown: r.width > 0, l: r.left, t: r.top, r: r.right, b: r.bottom, under, w: innerWidth, h: innerHeight };
}"""

# in the page: whether the stations placed are the last world's, every one on a drawn floor and none of an earlier world's
LAST_WORLD = """(keys) => {
  const s = window.__tni.snapshot(), placed = Object.keys(s.spots).filter((k) => k.includes("|"));
  return placed.length > 0 && placed.every((k) => keys.includes(k)) && keys.every((k) => !s.order.includes(k.split("|")[0]) || k in s.spots);
}"""

# in the page: each socket on screen, the agents' bodies, and each socket's middle read off the frame as rendered
PROBE = """() => {
  const t = window.__tni, p = t.powerDebug(), c = t.capture(), r = c.width / c.clientWidth;
  const g = document.createElement("canvas"); g.width = c.width; g.height = c.height;
  const x2 = g.getContext("2d"); x2.drawImage(c, 0, 0);
  const W = c.clientWidth, H = c.clientHeight;
  const bodies = t.drawnDebug().filter((o) => o.inScene && o.visible).map((o) => ({ lane: o.lane, l: o.x - o.half * p.k, r: o.x + o.half * p.k, t: o.y - o.h / 2, b: o.y + o.h / 2 }));
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const sockets = p.sockets.filter((s) => s.x > 0 && s.x < W && s.y > 0 && s.y < H).map((s) => {
    const [tr, tg, tb] = hex(s.color), m = 0.25;
    const x0 = Math.round((s.x - s.w * m) * r), y0 = Math.round((s.y - s.h * m) * r), w = Math.max(1, Math.round(s.w * 2 * m * r)), h = Math.max(1, Math.round(s.h * 2 * m * r));
    const d = x2.getImageData(x0, y0, w, h).data;
    let n = 0; for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - tr) + Math.abs(d[i + 1] - tg) + Math.abs(d[i + 2] - tb) <= %TOL%) n++;
    const box = { l: s.x - s.w / 2, r: s.x + s.w / 2, t: s.y - s.h / 2, b: s.y + s.h / 2 };
    const on = bodies.filter((o) => box.l < o.r && box.r > o.l && box.t < o.b && box.b > o.t).map((o) => o.lane);
    return { id: s.id, seen: n / (d.length / 4), on };
  });
  return { on: p.on, k: p.k, sockets, bodies: bodies.length, all: p.sockets.length, ids: p.sockets.map((s) => s.id), floors: t.snapshot().order, orders: p.orders };
}""".replace("%TOL%", str(TOL))

with sync_playwright() as pw:
    b = launch_browser(pw)
    phone = W < 600
    ctx = b.new_context(viewport={"width": W, "height": H}, device_scale_factor=3 if phone else 1, is_mobile=phone, has_touch=phone)
    pg = ctx.new_page()
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)[:400]))
    pg.on("console", lambda m: errors.append(m.text[:400]) if m.type == "error" else None)
    body, stations = world()
    pg.route(f"**/fixtures/world/{NAME}.json", lambda route: route.fulfill(status=200, content_type="application/json", body=body))
    pg.goto(URL + f"?state={NAME}")
    pg.wait_for_function("window.__ready === true", timeout=120_000)
    pg.keyboard.press("8")
    if not OPEN:
        # (zoomed in on a station as a pinch would: the pointer on the building's lower floors, six steps in)
        pg.mouse.move(215, 600)
        for _ in range(6):
            pg.mouse.wheel(0, -600)
            pg.wait_for_timeout(60)
    # (the fixture plays its worlds in turn, and the stations counted are the LAST one's: read before it was drawn, a phone's
    # page was short two stations that weren't there yet. Placed stations are waited for, never their sockets, so a station
    # with no socket still fails)
    try:
        pg.wait_for_function(LAST_WORLD, arg=stations, timeout=30_000)
    except PlaywrightTimeout:
        check(False, "the fixture's last world drawn within 30 s")
    pg.wait_for_timeout(1500)
    got = pg.evaluate(PROBE)
    note = pg.evaluate(NOTE)
    if SHOT:
        pg.screenshot(path=SHOT)
    pg.keyboard.press("8")
    pg.wait_for_timeout(200)
    after = pg.evaluate(NOTE)
    b.close()

socks = got["sockets"]
if UNPRICED:
    check(note["shown"] and all(m in note["text"] for m in UNPRICED), "spend with no price is said, each model named", note)
    check(note["l"] >= 0 and note["r"] <= note["w"] and note["b"] <= note["h"] and note["t"] >= note["under"], "that line is whole on the screen, under the panel's buttons", note)
else:
    check(not note["shown"], "every model priced: no line about it", note)
check(not after["shown"], "overlay 8 off: the line is gone with it", after)
check(not errors, "the page draws with no error", errors[:2])
check(got["on"] and got["bodies"] > 0, "overlay 8 on, agents drawn", got)
if OPEN:
    # (the stations of the floors the page draws: a world can hold more floors than are drawn)
    drawn = [k for k in stations if k.split("|")[0] in got["floors"]]
    missing = [k for k in drawn if not any(i.endswith("|socket|" + k) for i in got["ids"])]
    check(stations[0] in drawn and not missing, f"as it opens (k {got['k']:.3f}), every station on a drawn floor its socket, the unspent one too: {got['all']} of {len(drawn)}", missing)
check(len(socks) >= MIN_SOCKETS, f"zoomed in (k {got['k']:.2f}), at least {MIN_SOCKETS} sockets on screen", len(socks))
orders = got["orders"]
check(orders["pieces"] is not None and orders["rest"] is not None and orders["pieces"][0] > orders["rest"],
      "every piece of overlay 8 draws in front of every other mesh in the scene", orders)
on = [s for s in socks if s["on"]]
print(f"(sockets drawn over an agent, as the rule allows: {len(on)})")
hidden = [s for s in socks if s["seen"] < SEEN]
check(socks and not hidden, f"every socket seen: at least {SEEN:.0%} of its middle its own tint", hidden[:4])
print(f"{sum(results)}/{len(results)} passed")
sys.exit(0 if all(results) else 1)
