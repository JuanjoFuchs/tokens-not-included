"""Colony parity, in a real browser on a fake /world (spec 002 AC12): each feature Command Bridge's colony has, shown
working here. Uses the served page but its own fake world documents; never touches anything else.

Usage: TNI_URL=<a rig server's url> python scripts/parity.py [shot-prefix]
The URL is required and never the live server (8790): rig_url.py.
"""
import os
import sys
import time

from rig_url import rig_url

# the page under test: a rig server's, never the live one (refused before the browser is even loaded)
URL = rig_url(os.environ.get("TNI_URL"))

from playwright.sync_api import sync_playwright  # noqa: E402

from browser_low import launch_browser  # noqa: E402
from world_route import route_world  # noqa: E402
prefix = sys.argv[1] if len(sys.argv) > 1 else None
results = []


def check(ok, name, detail=""):
    results.append(bool(ok))
    print(("PASS  " if ok else "FAIL  ") + name + ("" if ok else f"   {detail}"))


# WHAT A JUMP IS, FROM THE PAGE'S OWN NUMBERS (the old bound, 680 u/s, was the run before the "half as fast again",
# and wanted a floor change within 3 units of the ladder, where a climber steps off a few units out; it failed on every
# branch, before and after that night's changes): read from src/web, so the bound moves when the page does
import pathlib
import re

_WEB = pathlib.Path(__file__).resolve().parent.parent / "src" / "web"
_colony, _layout = (_WEB / "colony.ts").read_text(encoding="utf-8"), (_WEB / "layout.ts").read_text(encoding="utf-8")
RUN = int(re.search(r"^const RUN = (\d+);", _colony, re.M).group(1))                       # the run, world units a second
_caps = re.search(r"cap = \(timed [^?]*\? (\d+) : (\d+)\) \* run", _layout)
PACE_CAP, UNTIMED_CAP = int(_caps.group(1)), int(_caps.group(2))   # walkPace's most, in runs: a walk timed, late or on air; any other
SHAFT_W = int(re.search(r"^const LADDER_W = (\d+);", _colony, re.M).group(1)) + 8          # the shaft, its ladder and a margin
STEP_OFF = SHAFT_W / 2      # how far from the ladder's middle a climber stands as it steps on or off a floor


def jumped(a, x, dt, order):
    """Whether one agent's move between two sampled frames is a jump: further along a floor than the fastest walk the page
    allows covers in the frame's own measured time, with a 10% margin and a few units; or a change of floor away from the
    ladder. Its floor gone from under it, it stays put on what's there now. The fastest walk is walkPace's: UNTIMED_CAP runs,
    or PACE_CAP with its clip on (`r`, its radio talking or listening). This script's worlds give every agent an `arrive`
    long past, so none of its walks is timed or just out of time, the other two cases that allow PACE_CAP."""
    cap = PACE_CAP if {a.get("r"), x.get("r")} & {"talk", "listen"} else UNTIMED_CAP
    reach = cap * RUN * dt * 1.1
    if x["on"] == a["on"] or a["on"] not in order:
        return abs(x["dl"] - a["dl"]) + abs(x["df"] - a["df"]) > reach + 4
    # (a change of floor is by the ladder: in one sampled frame it can walk to the ladder, climb, and walk out along the new
    # floor, so the way to and from the ladder, past a step-off each side, has to fit the frame: 242 units out on the new
    # floor in the frame it arrived, a frame of a slow headless page)
    return abs(a["dl"]) + abs(x["dl"]) > reach + 2 * STEP_OFF


# (the rule seen red, every run, before the page is asked anything: a teleport of 600 units in one 16 ms frame, and a floor
# changed 200 units out from the ladder, are jumps; a fast timed walk's frame and a step off the ladder aren't)
_on = lambda floor, dl: {"on": floor, "dl": dl, "df": 0}
check(jumped(_on("a", 0), _on("a", 600), 0.016, ["a"]) and jumped(_on("a", 0), _on("b", 200), 0.016, ["a", "b"]) and not jumped(_on("a", 0), _on("b", 242), 0.2, ["a", "b"])
      and not jumped(_on("a", 0), _on("a", 375), 0.2, ["a"]) and jumped(_on("a", 0), _on("a", 600), 0.2, ["a"])
      and not jumped({**_on("a", 0), "r": "talk"}, {**_on("a", 600), "r": "talk"}, 0.2, ["a"]) and not jumped(_on("a", 0), _on("b", 23), 0.05, ["a", "b"]),
      f"the jump rule: a teleport, a walk past the run's cap and a floor changed off the ladder are jumps; a walk inside it, one on air at its higher cap and a step off aren't (run {RUN}, caps {UNTIMED_CAP}x/{PACE_CAP}x, step-off {STEP_OFF})")


# OVER A TENTH OF A SECOND, NOT ONE SAMPLE (two samples 4 ms apart showed a 47-unit move: the sampler and the page
# draw on their own frames, so one sample can carry a long page frame's whole walk): each agent's move is judged against
# where it was at least WINDOW_MS before. A sprite snapping across a floor still beats the cap over that window
WINDOW_MS = 100


def jumps_of(frames):
    """Every jump in a run of sampled frames ({t (ms), order, w: [{l, on, dl, df, r}]}), each judged over WINDOW_MS or more."""
    jumps, past = [], {}
    for f in frames:
        for x in f["w"]:
            hist = past.setdefault(x["l"], [])
            back = [h for h in hist if f["t"] - h[0] >= WINDOW_MS]
            if back:
                t0, a = back[-1]
                dt = (f["t"] - t0) / 1000
                if jumped(a, x, dt, f["order"]):
                    jumps.append((x["l"], a["on"], x["on"], round(a["dl"]), round(x["dl"]), round(a["df"]), round(x["df"]), round(dt, 3)))
            hist.append((f["t"], x))
            del hist[:max(0, len(hist) - 200)]
    return jumps


# (and over frames: a steady walk at the run, sampled every 16 ms with one 4 ms pair, has none; the same walk with a 600-unit
# snap in one frame has one)
_walk = [{"t": i * 16 + (12 if i == 20 else 0), "order": ["a"], "w": [{"l": "v", **_on("a", i * 16 * RUN / 1000)}]} for i in range(40)]
_snap = [{**f, "w": [{**f["w"][0], "dl": f["w"][0]["dl"] + (600 if i >= 25 else 0)}]} for i, f in enumerate(_walk)]
check(not jumps_of(_walk) and jumps_of(_snap), "the jump rule over frames: a steady walk with an uneven pair of samples has none, a snap has one")

# (and stamped by the page's frame, not the sampler's refresh: a walk at its cap, drawn only every 80 ms as a page waiting
# between sprite steps draws it, and read every 16 ms refresh, each read holding the last frame the page drew. Stamped
# with the refresh's own time, a read can carry a frame 80 ms old, and the walk reads as a jump; stamped with the frame's
# time, as the tab's sampler is (`__t`), it has none)
_cap = UNTIMED_CAP * RUN / 1000
_drawn = [k * 80 for k in range(40)]
_reads = [(tick, max(d for d in _drawn if d < tick)) for tick in range(16, 3200, 16)]
_by_refresh = [{"t": tick, "order": ["a"], "w": [{"l": "v", **_on("a", d * _cap)}]} for tick, d in _reads]
_by_frame = [{"t": d, "order": ["a"], "w": [{"l": "v", **_on("a", d * _cap)}]} for _, d in _reads]
check(jumps_of(_by_refresh) and not jumps_of(_by_frame),
      "the jump rule over a page that draws every 80 ms: stamped by the refresh a walk at its cap reads as a jump, by the page's frame it doesn't")


def st(floor, ident, art, label=None, lit=True, machine=False):
    """A station of the world: a file (`o`) or a subcommand (`m`) on a floor."""
    return {"key": f"{floor}|{'m' if machine else 'o'}|{ident}", "art": art, "label": label or ident.split("/")[-1], "lit": lit, "touching": None,
            "shares": {"vela": 3, "magnus": 1} if lit else {}}


def fl(key, stations):
    return {"key": key, "label": key, "stations": stations}


FLOORS = [
    fl("notes", [st("notes", "guide:", "vstation:guide", "Style Guide"), st("notes", "concept:", "vstation:concept", "x"), st("notes", "book:", "vstation:book", "book", lit=False)]),
    fl("$ git", [st("$ git", "status", "machine:git", machine=True), st("$ git", "commit", "machine:git", machine=True)]),
    fl("tokens-not-included", [st("tokens-not-included", "src/colony.ts", "machine:script"), st("tokens-not-included", "tests/test_colony.py", "machine:herdr")]),
    fl("$ command-bridge", [st("$ command-bridge", s, f"station:{s}", machine=True) for s in ("say", "reload", "status")]),
]
COLORS = ["#5fae4e", "#4f8fe0", "#e0a13c", "#c75fd0", "#40c0b0", "#e05f5f", "#b0b84a", "#8f7fe6"]
LANES = ["vela", "magnus", "mira", "orion", "kepler", "draco", "lyra"]


def at(key, pose):
    return {"floor": key.split("|")[0], "station": key, "pose": pose}


def w(lane, where, radio=None, meeting=None, waiting=False, thinking=False):
    """An agent of the world: `where` is at(...), "cafe" or {"bed": n}. Its one action (spec 003) is its meeting, or its radio
    talking or listening; a "hold" radio is the held pose, with no action."""
    action = {"kind": "meeting", **meeting} if meeting else {"kind": radio} if radio in ("talk", "listen") else None
    # (`arrive`: when it gets there, which the page times its walk to; every world since spec 002 stage 4's timed moves carries
    # it, and the page refuses one without it, so this fake world went undrawn. Already there: a place this
    # script changes is walked at the page's own run, as before)
    since = time.time() - 10
    return {"lane": lane, "color": COLORS[LANES.index(lane) % len(COLORS)] if lane in LANES else "#888888", "at": where,
            "since": since, "arrive": since, "action": action, "hold": radio == "hold", "waiting": waiting, "thinking": thinking, "context": None}


def world(agents, floors=None):
    """A world document: the stations an agent stands at are lit, `touching` the file it works on (here its label)."""
    floors = [{**f, "stations": [dict(s) for s in f["stations"]]} for f in (floors or FLOORS)]
    for a in agents:
        for f in floors:
            for s in f["stations"]:
                if isinstance(a["at"], dict) and a["at"].get("station") == s["key"]:
                    s["touching"], s["lit"] = s["label"], True
    return {"t": time.time(), "floors": floors, "agents": agents, "beds": max(2, len(agents))}


def meet(a, b):
    """`a` briefs `b`: a walks (side 0), b holds (side 1)."""
    t = time.time()
    return {"with": b, "side": 0, "since": t, "talks": True}, {"with": a, "side": 1, "since": t, "talks": False}


SRC = at("tokens-not-included|o|src/colony.ts", "vwrite")
GUIDE = at("notes|o|guide:", "vread")
RELOAD = at("$ command-bridge|m|reload", "crank")
GIT = at("$ git|m|status", "lever")
BASE = [w("vela", SRC), w("magnus", GUIDE), w("mira", GIT), w("orion", RELOAD), w("kepler", "cafe"), w("draco", {"bed": 0}), w("lyra", {"bed": 1})]


def base(**change):
    """BASE with some agents changed: base(vela=w("vela", ...))."""
    return [change.get(a["lane"], a) for a in BASE]


current = {"s": world(BASE)}
# (the radios ride in the world: the server redoes them from Command Bridge's voice on every /world, spec 002 stage 4)
serve = lambda: {**current["s"], "t": time.time()}


with sync_playwright() as p:
    b = launch_browser(p)
    pg = b.new_page(viewport={"width": 1920, "height": 1080})
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    route_world(pg, serve)
    pg.goto(URL)
    pg.wait_for_function("window.__tni && window.__tni.snapshot().workers.length > 0", timeout=30000)

    def workers():
        return {x["lane"]: x for x in pg.evaluate("window.__tni.snapshot().workers")}

    def settled():
        pg.wait_for_function("window.__tni.snapshot().workers.every((w) => !w.walking)", timeout=60000)
        pg.wait_for_timeout(1500)

    settled()
    snap = pg.evaluate("window.__tni.snapshot()")
    check(set(snap["order"]) == {"notes", "$ git", "tokens-not-included", "$ command-bridge", "cafe", "sleep"} and snap["order"][-2:] == ["cafe", "sleep"], "floors: a floor per repo, a floor per command, cafeteria, bunks", snap["order"])
    ws = workers()
    check(ws["vela"]["pose"] == "vwrite", "writing pose at a file", ws["vela"])
    check(ws["magnus"]["pose"] == "vread", "reading pose at a note", ws["magnus"])
    check(ws["mira"]["pose"] == "lever", "a machine's own action", ws["mira"])
    check(ws["orion"]["pose"] == "crank", "a Command Bridge station's own action", ws["orion"])
    check(ws["kepler"]["pose"] == "coffee", "nothing to do: coffee", ws["kepler"])
    check(ws["draco"]["pose"] == "sleep" and ws["lyra"]["pose"] == "sleep", "an agent not up: asleep in a bunk", ws["draco"])
    labels = pg.evaluate("window.__tni.labelsDebug().filter((l) => l.visible).map((l) => l.text)")
    check("Style Guide" in labels and "colony.ts" in labels, "a file's name shows only while touched", labels)
    check(not any(t in labels for t in ("book",)), "an unlit thing has no name", labels)
    plates = pg.evaluate("window.__tni.labelsDebug().filter((l) => l.plate).map((l) => l.text)")
    check(set(plates) == {"notes", "$ git", "tokens-not-included", "$ command-bridge", "cafeteria", "bunks"}, "floor plates carry names, no numbers", plates)
    if prefix:
        pg.screenshot(path=prefix + "-floors.png")

    v = ws["vela"]
    rect = [0, 0]
    hit = pg.evaluate(f"window.__tni.hover({v['x']}, {v['y'] - 20})")
    pg.wait_for_timeout(900)
    shown = [l for l in pg.evaluate("window.__tni.labelsDebug()") if l["worker"] and l["visible"]]
    check(hit == "vela" and len(shown) == 1, "an agent's name on hover", (hit, shown))
    pg.evaluate("window.__tni.hover(-9999, -9999)")
    pg.mouse.click(v["x"], v["y"] - 20)
    pg.wait_for_timeout(600)
    check(pg.evaluate("window.__tni.following()") == "vela", "tap an agent to follow it")
    pg.mouse.click(5, 5)
    pg.evaluate("window.__tni.fit()")

    current["s"] = world(base(vela=w("vela", SRC, thinking=True)))
    pg.wait_for_timeout(4000)
    check(workers()["vela"]["pose"] == "think", "thinking pose, for an agent with the art", workers()["vela"])

    mv, mm = meet("vela", "magnus")
    current["s"] = world(base(vela=w("vela", SRC, meeting=mv), magnus=w("magnus", GUIDE, meeting=mm)))
    pg.wait_for_function("(() => { const w = window.__tni.snapshot().workers.find((x) => x.lane === 'vela'); return w.meet === 0 && !w.walking; })()", timeout=30000)
    pg.wait_for_timeout(600)
    ws = workers()
    check(ws["vela"]["floor"] == ws["magnus"]["floor"], "a brief: the sender walks to the one briefed", ws["vela"])
    check(ws["vela"]["meet"] == 0 and ws["magnus"]["meet"] == 1, "both agents in the meeting")
    seen = set()
    for _ in range(14):
        s = workers()
        seen |= {x for x in ("vela", "magnus") if s[x]["talking"]}
        pg.wait_for_timeout(400)
    check(seen == {"vela"}, "the sender talks and the one briefed listens, a bubble over the sender only", seen)
    if prefix:
        pg.screenshot(path=prefix + "-meeting.png")
    current["s"] = world(BASE)
    pg.wait_for_timeout(2000)
    settled()

    # the host is still on its way when the meeting starts: the walker has one spot, chosen when the host arrives
    current["s"] = world(base(vela=w("vela", SRC, meeting=mv), magnus=w("magnus", RELOAD, meeting=mm)))
    goals, host_walked = set(), False
    for _ in range(90):
        ws = workers()
        if ws["vela"]["meet"] == 0:
            goals.add((round(ws["vela"]["goal"]["x"]), ws["vela"]["goal"]["floor"]))
        host_walked = host_walked or (ws["magnus"]["meet"] == 1 and ws["magnus"]["walking"])
        pg.wait_for_timeout(100)
    check(len(goals) == 1 and not host_walked, "a meeting: one spot for the walker, and the host has arrived", (goals, host_walked))
    current["s"] = world(BASE)
    pg.wait_for_timeout(2000)
    settled()

    current["s"] = world(base(magnus=w("magnus", GUIDE, radio="listen")))
    pg.wait_for_timeout(4000)
    check(workers()["magnus"]["drawn"] == "radio_listen", "the live agent's radio to its ear while the user speaks", workers()["magnus"])
    current["s"] = world(base(magnus=w("magnus", GUIDE, radio="talk")))
    pg.wait_for_timeout(4000)
    ws = workers()
    check(ws["magnus"]["drawn"] == "radio_talk" and ws["magnus"]["iconOn"], "its radio to its mouth, a bubble over it, while it speaks", ws["magnus"])
    frames = set()
    for _ in range(8):
        frames.add(workers()["magnus"]["fr"])
        pg.wait_for_timeout(150)
    check(len(frames) > 1, "its radio moves while it speaks", frames)
    # JJ, every lead holds its radio; a moving one read as speaking: quiet, it's one still frame
    current["s"] = world(base(magnus=w("magnus", GUIDE, radio="hold"), vela=w("vela", SRC, radio="hold")))
    pg.wait_for_timeout(2000)
    frames = set()
    for _ in range(8):
        ws = workers()
        frames.add((ws["vela"]["drawn"], ws["vela"]["still"], ws["vela"]["fr"], ws["magnus"]["drawn"], ws["magnus"]["still"], ws["magnus"]["fr"], ws["magnus"]["iconOn"]))
        pg.wait_for_timeout(150)
    check(frames == {("radio_listen", True, 0, "radio_listen", True, 0, False)}, "a quiet lead holds its radio up, still, no bubble", frames)
    if prefix:
        pg.screenshot(path=prefix + "-radio.png")
    current["s"] = world(BASE)
    pg.wait_for_timeout(2000)

    current["s"] = world(base(vela=w("vela", at("notes|o|concept:", "vwrite"))))
    climbed = False
    for _ in range(40):
        climbed = climbed or workers()["vela"]["walking"]
        pg.wait_for_timeout(100)
    settled()
    ws = workers()
    check(climbed and ws["vela"]["floor"] == 0, "runs and climbs the ladder between floors", ws["vela"])

    current["s"] = world(base(vela=w("vela", SRC, waiting=True)))
    pg.wait_for_timeout(4000)
    settled()
    ws = workers()
    check(ws["vela"]["iconOn"] and ws["vela"]["icon"] == "handup", "blocked: a hand up and a warning sign", ws["vela"])

    # the camera can't leave the building
    pg.mouse.move(960, 540); pg.mouse.down(); pg.mouse.move(60000, -60000); pg.mouse.up()
    pg.wait_for_timeout(300)
    ws = workers().values()
    check(any(0 <= x["x"] <= 1920 and 0 <= x["y"] <= 1080 for x in ws), "the camera can't leave the building")
    pg.evaluate("window.__tni.fit()")
    m0 = pg.evaluate("window.__tni.memory()")
    pg.wait_for_timeout(15000)
    m1 = pg.evaluate("window.__tni.memory()")
    check(m1["textures"] - m0["textures"] < 5 and m1["geometries"] - m0["geometries"] < 5, "no GPU leak across updates", (m0, m1))

    # a crowded building: every label above its station, none touching another, what's cut shows whole on hover
    LONG = "Weekly Updates Style Guide"
    # (the last of these is past what three lines hold at any size: the others now fit, wrapped, at 1920 x 1080)
    NAMES = [LONG, "generated-migration-for-the-invoice-reconciliation-warehouse-schema-with-a-name-nobody-chose-by-hand.sql", "Standard Procedure - Close the Week", "reader.test.ts", "colony.ts", "behaviour.py", "main.ts", "acmecorp-invoice-reconciliation.ts", "model.ts", "x.py", "PROJECT_UNDERSTANDING.md"]
    SUBS = ("status", "commit", "rebase", "cherry-pick", "bisect", "worktree")
    repo = lambda i: fl(f"repo-{i}", [st(f"repo-{i}", f"src/{n}", "machine:script") for n in NAMES])
    cmd = lambda i: fl(f"$ cmd{i}", [st(f"$ cmd{i}", n, "machine:git", machine=True) for n in SUBS])
    many = [repo(i) for i in range(5)] + [cmd(i) for i in range(7)]
    current["s"] = world([w("vela", at(f"repo-0|o|src/{LONG}", "vread"))], many)
    pg.wait_for_function("window.__tni.snapshot().order.length >= 14", timeout=30000)
    pg.wait_for_timeout(2500)
    pg.evaluate("window.__tni.fit()")
    pg.wait_for_timeout(1000)
    info = pg.evaluate("""(() => { const t = window.__tni, v = t.snapshot().view;
      const ls = t.labelsDebug().filter((l) => l.visible && !l.worker && !l.plate);
      const boxes = t.snapshot().labels.filter((l) => !l.worker);
      return { k: v.k, ls, boxes }; })()""")
    shown = info["ls"]
    check(len(shown) > 20, "crowded: the names still show", len(shown))
    # (a plate fills 76/96 of its quad's height on one line, and its size follows the room: measure its bottom edge)
    low = [l for l in shown if l["y"] - l["plateH"] / 2 < l["top"]]
    check(not low, "crowded: every plate stands above its station", low[:3])
    bx = info["boxes"]
    hits = [(a, c) for i, a in enumerate(bx) for c in bx[i + 1:] if abs(a["x"] - c["x"]) < (a["w"] + c["w"]) / 2 and abs(a["y"] - c["y"]) < (a["h"] + c["h"]) / 2]
    check(not hits, "crowded: no two plates touch", hits[:2])
    if prefix:
        pg.screenshot(path=prefix + "-crowded.png")
    settled()     # (it walks here now: a re-lay no longer snaps it)
    vela = workers()["vela"]
    cut = next((l for l in shown if l["lines"][-1].endswith("…")), None)
    check(cut is not None, "crowded: a long name ends in …", shown[:3])
    sx, sy = pg.evaluate(f"(() => {{ const v = window.__tni.snapshot().view, r = document.querySelector('#colony canvas').getBoundingClientRect(); return [r.left + r.width / 2 + ({cut['bx']} - v.cx) * v.k, r.top + r.height / 2 + (v.cy - {cut['top']}) * v.k + 20]; }})()")
    pg.evaluate(f"window.__tni.hover({sx}, {sy})")
    pg.wait_for_timeout(500)
    tip = pg.evaluate("window.__tni.tip()")
    check(tip is not None and tip.replace(" ", "") == cut["text"].replace(" ", ""), "crowded: hover shows the whole name", (cut, tip))
    hit = pg.evaluate(f"window.__tni.hover({vela['x']}, {vela['y'] - 20})")
    pg.wait_for_timeout(500)
    check(hit == "vela", "crowded: an agent's name on hover still works", hit)
    pg.evaluate("window.__tni.hover(-9999, -9999)")
    pg.wait_for_timeout(300)
    check(pg.evaluate("window.__tni.tip()") is None, "crowded: the tip goes when the pointer moves away")
    current["s"] = world(BASE)
    check(not errors, "no page errors", errors[:3])
    pg.close()     # software GL: an open crowded page more than doubles the next one's load, past the wait below

    # a tab: Command Bridge's frame at 1600 x 900 (1051 x 777, 78 of it the bar), 19 floors, the work far down the building
    TALL = [repo(i) for i in range(6)] + [cmd(i) for i in range(11)]
    current["s"] = world([w("vela", at("$ cmd9|m|commit", "lever"))], TALL)
    tab = b.new_page(viewport={"width": 1051, "height": 777})
    route_world(tab, serve)
    tab.goto(URL + "?frames=0")
    tab.wait_for_function("window.__tni && window.__tni.snapshot().order.length >= 19", timeout=60000)
    tab.wait_for_timeout(2000)
    SEEN = """(() => { const t = window.__tni, s = t.snapshot(), v = s.view, r = document.querySelector('#colony canvas').getBoundingClientRect();
      const on = t.labelsDebug().filter((l) => !l.worker && !l.plate).filter((l) => { const x = (l.bx - v.cx) * v.k + r.width / 2, y = (v.cy - l.top) * v.k + r.height / 2; return x > 0 && x < r.width && y > 0 && y < r.height; });
      const vela = s.workers.find((w) => w.lane === 'vela');
      return { floors: s.order.length, on: on.length, shown: on.filter((l) => l.visible).length, plate: Math.min(...on.filter((l) => l.visible).map((l) => l.plateH * v.k)),
               vela: vela.y > 0 && vela.y < r.height, view: v, moved: t.camera().moved, h: r.height }; })()"""
    o = tab.evaluate(SEEN)
    check(o["floors"] == 19 and o["on"] > 20 and o["shown"] >= 0.8 * o["on"], "tab, 19 floors: 80% of the stations on screen are named at load", o)
    check(o["plate"] >= 9.4, "tab, 19 floors: a name's plate is readable at load", o)
    check(o["vela"], "tab, 19 floors: the view opens on the floors at work", o)
    if prefix:
        tab.screenshot(path=prefix + "-tab.png")
    tab.mouse.move(500, 300); tab.mouse.down(); tab.mouse.move(500, 200, steps=4); tab.mouse.up()
    tab.wait_for_timeout(300)
    dragged = tab.evaluate(SEEN)
    check(dragged["view"]["cy"] < o["view"]["cy"] - 300 or dragged["view"]["cy"] > o["view"]["cy"] + 300, "tab, 19 floors: a drag scrolls the floors", dragged["view"])
    tab.mouse.move(500, 300); tab.mouse.wheel(0, 4000)
    tab.wait_for_timeout(300)
    check(tab.evaluate("window.__tni.snapshot().view.k") < o["view"]["k"] / 2, "tab, 19 floors: the wheel zooms out past the opening view", o["view"])
    tab.evaluate("window.__tni.fit()")
    # a new build reloads into the same view, moved or not, even after the work has gone to other floors
    kept = {**o["view"], "cy": o["view"]["cy"] - 400}
    tab.evaluate("(c) => sessionStorage.setItem('tni-camera', JSON.stringify({ view: c, moved: false, follow: null }))", kept)
    current["s"] = world([w("vela", at("repo-0|o|src/main.ts", "vread"))], TALL)
    tab.reload()
    tab.wait_for_function("window.__tni && window.__tni.snapshot().order.length >= 10", timeout=60000)
    tab.wait_for_timeout(2500)
    cam = tab.evaluate("window.__tni.snapshot().view")
    check(abs(cam["cy"] - kept["cy"]) < 1 and abs(cam["k"] - kept["k"]) < 1e-6, "tab: a reload keeps the view it had, moved or not", (kept, cam))
    tab.close()

    # A TAB, FOLLOWING VELA WHILE THE FLOORS CHANGE UNDER IT: in every frame every up agent is drawn, and none moves
    # further than a run covers (JJ: "I have seen Vela run to the notes floor multiple times and then
    # disappear", "Like if it teleports")
    SIDE = fl("$ side", [st("$ side", n, "machine:git", machine=True) for n in ("one", "two", "three")])
    ONSIDE = at("$ side|m|one", "lever")
    GIT2 = at("$ git|m|commit", "lever")
    current["s"] = world(BASE)
    wt = b.new_page(viewport={"width": 1051, "height": 699})
    route_world(wt, serve)
    wt.goto(URL + "?frames=0")
    wt.wait_for_function("window.__tni && window.__tni.snapshot().workers.length > 5", timeout=60000)
    wt.wait_for_timeout(3000)
    wt.evaluate("window.__tni.follow('vela')")
    wt.mouse.move(500, 300); wt.mouse.wheel(0, -2000)     # close enough for the HD strips
    wt.wait_for_timeout(3000)
    wt.evaluate("""() => { const t = window.__tni; window.__s = []; window.__rt = [];
      const f = () => { const s = t.snapshot(), d = t.drawnDebug();
        // (stamped with the page's own frame time, `__t`, the clock its walks moved by: this callback can run before the
        // page's frame in the same refresh, and then holds the last frame's positions, which a stamp of now would date a
        // frame late. A page that waits between sprite steps flips that order on each wake, and a walk read so outran its cap)
        window.__s.push({ t: (window.__t ?? performance.now() / 1000) * 1000, hd: d.filter((x) => x.hd).length, undrawn: d.filter((x) => !(x.inScene && x.visible && x.opacity > 0 && x.ready && x.ink > 0.01 && x.w > 4)).map((x) => x.lane),
                          order: s.order, w: s.workers.map((o) => ({ l: o.lane, on: o.on, dl: o.dl, df: o.df, r: o.radio })), path: t.pathDebug().shown, end: t.pathDebug().points.at(-1) });
        window.__rt.push(...t.takeRetargets()); requestAnimationFrame(f); }; f(); }""")
    def go(where, floors, radio=None):
        current["s"] = world(base(vela=w("vela", where, radio=radio)), floors)
    go(GUIDE, floors=FLOORS + [SIDE])     # a floor appears as it sets off
    wt.wait_for_timeout(700)
    go(ONSIDE, floors=FLOORS + [SIDE])    # a newer target, mid-walk: it finishes this trip first
    wt.wait_for_timeout(300)
    go(GIT2, floors=FLOORS + [SIDE])      # and only the latest is kept
    wt.wait_for_timeout(9000)
    walked = wt.evaluate("window.__tni.pathDebug()")
    if prefix:
        wt.screenshot(path=prefix + "-follow.png")
    # the floor it stands on goes as it leaves. It walks there talking on its radio, so one sampled walk is on air and the
    # jump rule's higher on-air cap is judged on the page's own frames, not only in its self-check
    go(ONSIDE, floors=FLOORS + [SIDE], radio="talk")
    wt.wait_for_timeout(5000)
    go(SRC, floors=FLOORS)     # (the world has let it go: the page keeps no floor of its own)
    wt.wait_for_timeout(4000)
    frames, rt = wt.evaluate("[window.__s, window.__rt]")
    jumps = jumps_of(frames)
    undrawn = [f["undrawn"] for f in frames if f["undrawn"]]
    check(len(frames) > 30 and not undrawn, "tab: in every sampled frame every agent is drawn", (len(frames), undrawn[:2]))
    check(not jumps, "tab: nobody jumps as floors come and go", jumps[:4])
    # (or the on-air walk above judged nothing: vela sampled moving with its radio talking)
    onair = [(a, x) for a, x in zip(frames, frames[1:]) for va in a["w"] for vx in x["w"]
             if va["l"] == vx["l"] == "vela" and vx["r"] == "talk" and (va["on"], round(va["dl"]), round(va["df"])) != (vx["on"], round(vx["dl"]), round(vx["df"]))]
    check(len(onair) > 5, "tab: the sample caught a walk on air, judged at its own cap", len(onair))
    check(any(f["hd"] for f in frames), "tab: the sample went through the HD strips", len(frames))
    seq = [r["to"] for r in rt if r["lane"] == "vela" and r["cause"] == "arrived"]
    check(seq[:1] == ["$ git"], "a new target waits for arrival, and only the latest is kept", rt)
    check(order_gone := "$ side" not in wt.evaluate("window.__tni.snapshot().order"), "the floor really went, under the sample", order_gone)
    check(any(f["path"] > 0 for f in frames), "the followed agent's path is drawn", len(frames))
    wt.evaluate("window.__tni.follow(null)")
    wt.wait_for_timeout(300)
    check(wt.evaluate("window.__tni.pathDebug().shown") == 0, "letting go removes the path", walked)
    wt.close()

    ph = b.new_page(viewport={"width": 390, "height": 844})
    route_world(ph, serve)
    ph.goto(URL)
    ph.wait_for_function("window.__tni && window.__tni.snapshot().workers.length > 0", timeout=30000)
    ph.wait_for_timeout(1500)
    # (a floor's name plate is always shown, JJ "floor names always visible": only a station's or
    # an object's label waits for a tap; the plates were once counted here, 6 of them on this fake world)
    shown = ph.evaluate("window.__tni.labelsDebug().filter((l) => l.visible && !l.worker).map((l) => [l.text, l.plate])")
    vis = [t for t, plate in shown if not plate]
    check(not vis, "phone: labels only on tap", vis)
    if prefix:
        ph.screenshot(path=prefix + "-phone.png")
    b.close()

print(f"{sum(results)}/{len(results)} passed")
sys.exit(0 if all(results) else 1)
