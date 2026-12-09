"""OVERLAY 7, TOKEN HEAT, AS DRAWN, TO THE REVISION (JJ): "The overlay must always render on
top of everything" · "not rendering on top of the agents ... I do not like that" · "trace the shape of the station or the
agent instead of just being a circle" · "what determines intensity is the colour" · the hover "show the token consumption
and maybe a spark line ... Similar to what we do with the spend power on eight". Rewritten to these;
it once held the glow under the agents.

A generated world: web/fixtures/world/nineteen-floors.json with heat on every station and every agent, handed to the page by
the browser, never written into fixtures/world (AC4 counts that folder). Serve a build of this checkout with --demo
(generated data, never the real dirs) on a scratch port. On a phone's screen (390x844 at 3x), zoomed in, 7 off and on:
  1. over the agents: on each hot agent's own pixels (its chest and its head) the frame's red rises with 7 on, past what
     the dim alone would leave (7 off, times 1 - the overlays' dim, dim.ts OVERLAY_DIM), by at least LIFT;
  2. the shape, not a box: just above an agent's head, inside its sprite's box but off its art and off every other tint,
     7 on is the dim alone, within HOLD;
  3. the layer holds the dim and the tints only; each agent's tint the size of its sprite;
  4. the colour is the heat: hotter tints are redder, never less red, each sprite read by its tint's heat; a scratch pile
     added to the world is tinted on every one of its boxes;
  5. the names over the heat with 7 on, back under the agents with it off.
On a desktop page, the pointer on an agent's chest: with 7 on the card says no name, its tokens a minute, and then its last
hour as a sparkline (/heat); on empty floor, off every sprite, the card is gone; with 8 on, no heat card. Then a walker (a
generated fourth document sends worker-a to the cafe): its tint on its sprite every frame of the walk.

Usage: python scripts/heat_check.py <base url> [--shot <png>]
The URL is required and never the live server (8790). Exits 1 on any failure.
"""
import json
import pathlib
import sys

from playwright.sync_api import sync_playwright

from browser_aim import aim_point, drawn_steps
from browser_low import launch_browser

REPO = pathlib.Path(__file__).resolve().parent.parent
_url = next((a for a in sys.argv[1:] if a.startswith("http")), None)
if not _url or ":8790" in _url:
    print("a scratch server's URL is required, never the live server (8790)", file=sys.stderr)
    sys.exit(2)
URL: str = _url if _url.endswith("/") else _url + "/"
arg = lambda flag: sys.argv[sys.argv.index(flag) + 1] if flag in sys.argv else None
SHOT = arg("--shot")
NAME = "heat-check-generated"
LIFT = 12      # an agent's red rises at least this much (0-255) with 7 on, past the dim alone
# off the art, 7 on stays the dim alone within this: a sample's edge can take in a pixel of the art beside it (7.3 on one
# agent with the dim); a tint drawn over the whole box moves it by its colour, 30 and more
HOLD = 15
WALKER = "worker-a"
WALK_S = 12      # how long its walk to the cafe takes, document time
PILE, PILE_BOXES = "~ scratch|o|pile", 6      # the scratch pile the world adds, and its boxes
# the fewest frames that must draw the walker somewhere new for its tint to have been followed across the walk: one a
# second of the walk at the least, which even a lowered headless browser exceeds
WALK_STEPS = WALK_S
results = []


def check(ok, name, detail: object = ""):
    results.append(bool(ok))
    print(("PASS  " if ok else "FAIL  ") + name + ("" if ok else f"   {detail}"))


PER_MIN = [300, 900, 1800, 3000, 4500, 6000, 8000]


def world(walk=False, cold_stations=False):
    """nineteen-floors.json, every station and agent heated over the scale (tokens in 900 s). `walk`: one more document, 6 s
    after the last, sends WALKER to the cafe, arriving WALK_S later, so the page walks it while its tint must follow.
    `cold_stations`: the agents alone heated, so above an agent's head the only tint near is its own (every agent stands at
    a station, so with the stations hot each head's top lies in a station's tint box, and the shape check had no place)."""
    docs = json.loads((REPO / "web" / "fixtures" / "world" / "nineteen-floors.json").read_text(encoding="utf-8"))
    docs = docs if isinstance(docs, list) else [docs]
    # (and a scratch floor whose pile is PILE_BOXES boxes, heated with the rest: a pile's every box is tinted, and each box
    # must read its pile's heat, never a heat of its own)
    for d in docs:
        d["floors"].append({"key": "~ scratch", "label": "~ scratch", "stations": [
            {"key": PILE, "art": "station:files", "label": f"{PILE_BOXES} files", "lit": False, "touching": None,
             "shares": {}, "stack": PILE_BOXES}]})
    keys =[] if cold_stations else [s["key"] for f in docs[-1]["floors"] for s in f.get("stations", [])]
    lanes = sorted({a["lane"] for d in docs for a in d["agents"]})
    heat = {"window_s": 900, "stations": {k: PER_MIN[i % 7] * 15 for i, k in enumerate(keys)},
            "agents": {l: PER_MIN[(i + 3) % 7] * 15 for i, l in enumerate(lanes)}, "elsewhere": 0, "unseen": 0}
    if walk:
        last = json.loads(json.dumps(docs[-1]))
        last["t"] += 6
        for a in last["agents"]:
            if a["lane"] == WALKER:
                a.update(at="cafe", since=last["t"], arrive=last["t"] + WALK_S, thinking=False)
        docs.append(last)
    for d in docs:
        d["heat"] = heat
    return json.dumps(docs), heat


# the frame as rendered: each box's mean red and mean brightness (screen CSS px)
FRAME = """(boxes) => {
  const c = window.__tni.capture(), r = c.width / c.clientWidth;
  const g = document.createElement("canvas"); g.width = c.width; g.height = c.height;
  const x = g.getContext("2d"); x.drawImage(c, 0, 0);
  return boxes.map((b) => {
    const x0 = Math.max(0, Math.round(b.l * r)), y0 = Math.max(0, Math.round(b.t * r));
    const w = Math.max(1, Math.min(c.width - x0, Math.round((b.r - b.l) * r))), h = Math.max(1, Math.min(c.height - y0, Math.round((b.b - b.t) * r)));
    const d = x.getImageData(x0, y0, w, h).data; let red = 0, all = 0;
    for (let i = 0; i < d.length; i += 4) { red += d[i]; all += (d[i] + d[i + 1] + d[i + 2]) / 3; }
    return [red / (d.length / 4), all / (d.length / 4)];
  });
}"""


# (the heat card's last hour, generated as the world is: a demo server refuses /heat, which reads the live world,
# since a demo server was found holding the live gatherer's history; twelve 5-minute steps, rising, so the line has a shape)
SERIES = json.dumps({"step_s": 300, "tokens": [1000 * (i + 1) for i in range(12)], "tokens_total": 78_000})


def open_page(ctx, body):
    pg = ctx.new_page()
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)[:400]))
    pg.on("console", lambda m: errors.append(m.text[:400]) if m.type == "error" else None)
    pg.route(f"**/fixtures/world/{NAME}.json", lambda route: route.fulfill(status=200, content_type="application/json", body=body))
    pg.route("**/heat?*", lambda route: route.fulfill(status=200, content_type="application/json", body=SERIES))
    pg.goto(URL + f"?state={NAME}")
    pg.wait_for_function("window.__ready === true", timeout=120_000)
    return pg, errors


def zoom_in(pg):
    """The phone's view zoomed in on the hot agents: the page zooms about the pointer, so the pointer goes to one of them
    first (browser_aim.aim_point). Aimed at a fixed spot, the zoom landed wherever the camera was, with no hot agent left on
    screen to measure, once the camera's own start moved."""
    w, h = pg.evaluate("[window.__tni.capture().clientWidth, window.__tni.capture().clientHeight]")
    x, y = aim_point(pg.evaluate("window.__tni.drawnDebug()"), HEAT["agents"], w, h)
    pg.mouse.move(x, y)
    for _ in range(6):
        pg.mouse.wheel(0, -600)
        pg.wait_for_timeout(60)
    pg.wait_for_timeout(1000)


def on_screen_bodies(pg, tints, w, h):
    """Each drawn agent on screen whose own tint is drawn, with room for its whole sprite."""
    inside = lambda x, y, m: m < x < w - m and m < y < h - m
    return [o for o in pg.evaluate("window.__tni.drawnDebug()") if o["inScene"] and o["visible"] and inside(o["x"], o["y"], o["h"] / 2)
            and f"agent|{o['lane']}" in tints]


sq = lambda x, y, a: {"l": x - a, "r": x + a, "t": y - a, "b": y + a}


body, HEAT = world()
with sync_playwright() as pw:
    b = launch_browser(pw)

    # ON A PHONE, ZOOMED IN: the tint over each agent, the layer, the colours, the names
    phone = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=3, is_mobile=True, has_touch=True)
    pg, errors = open_page(phone, body)
    zoom_in(pg)
    order_off = pg.evaluate("window.__tni.heatDebug().labelOrder")
    pg.keyboard.press("7"); pg.wait_for_timeout(800)
    hd = pg.evaluate("window.__tni.heatDebug()")
    W, H = pg.evaluate("[window.__tni.capture().clientWidth, window.__tni.capture().clientHeight]")
    tints = {t["id"]: t for t in hd["tints"]}
    bodies = on_screen_bodies(pg, tints, W, H)
    own = lambda o: [sq(o["x"], o["y"], o["w"] / 40), sq(o["x"], o["y"] - 0.16 * o["h"], o["w"] / 40)]
    probe = [bx for o in bodies for bx in own(o)]
    on = pg.evaluate(FRAME, probe)
    order_on = hd["labelOrder"]
    if SHOT:
        pg.screenshot(path=SHOT)
    pg.keyboard.press("7"); pg.wait_for_timeout(800)
    off = pg.evaluate(FRAME, probe)
    order_back = pg.evaluate("window.__tni.heatDebug().labelOrder")
    keep = 1 - hd["dim"]
    lift =[max(on[2 * i][0] - keep * off[2 * i][0], on[2 * i + 1][0] - keep * off[2 * i + 1][0]) for i in range(len(bodies))]
    check(not errors, "the page draws with no error", errors[:2])
    check(hd["on"] and len(bodies) >= 1, f"zoomed in (k {hd['k']:.2f}), hot agents on screen", len(bodies))
    weak = [(o["lane"], round(l, 1)) for o, l in zip(bodies, lift) if l < LIFT]
    check(bodies and not weak, f"over the agents: each hot agent's red at least {LIFT} past the dim alone with 7 on", weak[:4])
    kinds = {k: hd["layer"].count(k) for k in set(hd["layer"])}
    check(kinds.get("dim") == 1 and kinds.get("tint", 0) >= 2 and set(kinds) <= {"dim", "tint"},
          "the heat layer holds the dim and the tints only", kinds)
    sized = [(o["lane"], round(tints[f"agent|{o['lane']}"]["w"] - o["w"], 1)) for o in bodies if abs(tints[f"agent|{o['lane']}"]["w"] - o["w"]) > 1]
    check(bodies and not sized, "each agent's tint is its sprite's own size, never a size of its own", sized[:4])
    # (the colour is the heat: by tokens a minute, a hotter tint never less red; each sprite's heat is its tint's, `tint`,
    # so every box of the pile reads the pile's)
    pm = lambda tid: (HEAT["agents"] if tid.startswith("agent|") else HEAT["stations"]).get(tid.split("|", 1)[1], 0)
    reds = sorted(((pm(t["tint"]), int(t["color"][1:3], 16)) for t in hd["tints"]))
    pile = [t for t in hd["tints"] if t["tint"] == f"station|{PILE}"]
    check(len(pile) == PILE_BOXES and len({t["id"] for t in pile}) == PILE_BOXES,
          f"the scratch pile tinted on each of its {PILE_BOXES} boxes, each its own sprite", len(pile))
    worse = [(a, b) for a, b in zip(reds, reds[1:]) if b[0] > a[0] and b[1] < a[1]]
    check(len(reds) >= 2 and not worse, "the colour is the heat: a hotter tint is never less red", worse[:3])
    check(order_on == 10.9 and order_off == 10 and order_back == 10, "the names over the heat with 7 on, back under the agents with it off", (order_off, order_on, order_back))

    # THE SHAPE, NOT A BOX, on the same world with its stations cold: just above each agent's head, inside its sprite's box
    # but off its art (its cell's top 4%, centred), 7 on is the dim alone. (With the stations hot every head's top lies in a
    # station's tint box, every agent standing at one, so no place was left to look: 0 places.)
    cold, _ = world(cold_stations=True)
    pg, errors_c = open_page(phone, cold)
    zoom_in(pg)
    pg.keyboard.press("7"); pg.wait_for_timeout(800)
    hc = pg.evaluate("window.__tni.heatDebug()")
    tints_c = {t["id"]: t for t in hc["tints"]}
    boxes_of = lambda t: {"l": t["x"] - t["w"] / 2, "r": t["x"] + t["w"] / 2, "t": t["y"] - t["h"] / 2, "b": t["y"] + t["h"] / 2}
    over = lambda a, c: a["l"] < c["r"] and a["r"] > c["l"] and a["t"] < c["b"] and a["b"] > c["t"]
    tops = []
    for o in on_screen_bodies(pg, tints_c, W, H):
        s = sq(o["x"], o["y"] - 0.48 * o["h"], o["w"] / 40)
        if not any(over(s, boxes_of(t)) for tid, t in tints_c.items() if tid != f"agent|{o['lane']}"):
            tops.append((o, s))
    on_c = pg.evaluate(FRAME, [s for _, s in tops])
    pg.keyboard.press("7"); pg.wait_for_timeout(800)
    off_c = pg.evaluate(FRAME, [s for _, s in tops])
    keep_c = 1 - hc["dim"]
    spill = [(o["lane"], round(a[1] - keep_c * z[1], 1)) for (o, _), a, z in zip(tops, on_c, off_c) if abs(a[1] - keep_c * z[1]) > HOLD]
    check(not errors_c and not any(t["kind"] == "station" for t in hc["tints"]), "the stations-cold page draws with no error, no station tinted", errors_c[:2])
    check(tops and not spill, f"the shape, not a box: above each head, off the art, 7 on is the dim alone within {HOLD}", (len(tops), spill[:4]))
    phone.close()

    # ON A DESKTOP: the hover card, no name, tokens a minute and the last hour, on 7 alone
    desk = b.new_context(viewport={"width": 1280, "height": 800})
    pg, errors = open_page(desk, body)
    pg.keyboard.press("7"); pg.wait_for_timeout(800)
    hdd = pg.evaluate("window.__tni.heatDebug()")
    drawn = {o["lane"]: o for o in pg.evaluate("window.__tni.drawnDebug()") if o["inScene"] and o["visible"]}
    ag = next((t for t in hdd["tints"] if t["kind"] == "agent" and t["key"] in drawn and 0 < t["x"] < 1280 and 0 < t["y"] < 800), None)
    card = """() => { const c = [...document.querySelectorAll('div')].find((d) => d.style.zIndex === '6');
      return c && c.style.display === 'block' ? { text: c.textContent, spark: !!c.querySelector('svg polyline') } : null; }"""
    box = pg.locator("canvas").first.bounding_box()
    tip7 = tip7b = tip8 = gone = None
    lane = ag["key"] if ag else None
    # (an empty spot: off every tinted sprite's box by a margin)
    empty = next(((x, y) for y in range(60, 760, 40) for x in range(40, 1240, 40)
                  if all(not (t["x"] - t["w"] / 2 - 20 < x < t["x"] + t["w"] / 2 + 20 and t["y"] - t["h"] / 2 - 20 < y < t["y"] + t["h"] / 2 + 20) for t in hdd["tints"])), None)
    if ag and box and empty:
        chest = (box["x"] + drawn[lane]["x"], box["y"] + drawn[lane]["y"])
        pg.mouse.move(*chest); pg.wait_for_timeout(300)
        tip7 = pg.evaluate(card)
        pg.wait_for_timeout(1500)     # (its last hour, fetched from /heat on hover)
        tip7b = pg.evaluate(card)
        pg.mouse.move(box["x"] + empty[0], box["y"] + empty[1]); pg.wait_for_timeout(300)
        gone = pg.evaluate(card)
        pg.mouse.move(*chest); pg.wait_for_timeout(300)
        pg.keyboard.press("8"); pg.wait_for_timeout(500)
        pg.mouse.move(chest[0] + 1, chest[1]); pg.wait_for_timeout(300)
        tip8 = pg.evaluate(card)
    check(tip7 is not None and "tokens/min" in tip7["text"] and lane not in tip7["text"], "on 7, the pointer on an agent: its tokens a minute, no name", (lane, tip7))
    check(tip7b is not None and tip7b["spark"], "and then its last hour, a sparkline from /heat", tip7b)
    check(tip7 is not None and empty is not None and gone is None, "then on empty floor, off every sprite: the card is gone", (empty, gone))
    check(lane is not None and "tokens/min" not in ((tip8 or {}).get("text") or ""), "on 8, no heat on the card", tip8)
    check(not errors, "the desktop page draws with no error", errors[:2])

    # A WALKER'S TINT WALKS WITH IT: every frame of its walk to the cafe, its tint's centre on its sprite's
    pg, errors = open_page(desk, world(walk=True)[0])
    pg.keyboard.press("7"); pg.wait_for_timeout(300)
    pg.evaluate(f"""() => {{ window.__hs = []; const f = () => {{ const t = window.__tni;
      const a = t.drawnDebug().find((o) => o.lane === "{WALKER}"), g = t.heatDebug().tints.find((h) => h.id === "agent|{WALKER}");
      window.__hs.push(a && g ? [a.x, a.y, g.x, g.y] : null); if (window.__hs.length < 3000) requestAnimationFrame(f); }}; f(); }}""")
    pg.wait_for_timeout((10 + WALK_S + 3) * 1000)
    hs = [s for s in pg.evaluate("window.__hs") if s]
    moved = max((abs(s[0] - hs[0][0]) + abs(s[1] - hs[0][1]) for s in hs), default=0)
    off_by = max((abs(s[0] - s[2]) + abs(s[1] - s[3]) for s in hs), default=0)
    # (the walk counted by the frames that drew the walker somewhere new, browser_aim.drawn_steps, never by callbacks a
    # second: a lowered headless browser ran about 2 a second, and the tint was checked on every one of them all the same)
    steps = drawn_steps(hs)
    check(steps >= WALK_STEPS and moved > 60, f"{WALKER} walks to the cafe ({steps} drawn steps, {moved:.0f} px)", (steps, moved))
    check(steps >= WALK_STEPS and off_by <= 2, f"its tint on it every frame of the walk (at most {off_by:.1f} px off)", (steps, off_by))
    check(not errors, "the walking page draws with no error", errors[:2])
    b.close()

print(f"{sum(results)}/{len(results)} passed")
sys.exit(0 if all(results) else 1)
