"""AC9 (spec 002): every world fixture renders with no page error, every agent's SPRITE drawn where the world puts it, no
two sprites overlapping. Read off what is drawn, never off what the page was told: each sprite's quad (its centre x and its
feet, in world units, visible and textured) against the station's spot in the building's own geometry, to within 2 units.
Where it should stand is worked out here from the fixture file on disk, by the renderer's seating rules (seat k at a station
is a SHARE_STEP out, alternating sides; the cafe queue right then left, passing over a meeting; a meeting's walker right
beside its host, their measured half widths apart; anyone else in the way an AWAY multiple past the pair). And the gap between
two in a meeting is clear: nobody between them or over either. And (spec 003 AC4) at each of several frames per document,
every agent is drawn doing exactly the world's one action for it, never a meeting and its radio to the user at once. And (spec 004
AC3, AC4) each life bar: an agent's beside its name only while its name shows, filled to its context fraction in its colour; a
station's beside its shown name, its shares stacked; nothing under a station. `life-bars` is hovered agent by agent and
selected from the roster.

A planted fixture must fail: the page is served a VALID variant of one fixture with an agent moved to another real station,
while the check still expects the file's. The loader passes it, so only the render check can catch it.

Usage: python scripts/fixture_render.py <a rig server's url> [--only <fixture name>]
Needs a rig server from this checkout, never the live server (8790): rig_url.py. Exits 1 on any failure (or if the planted
one passes).
"""
import copy
import json
import math
import pathlib
import sys
import urllib.request

from rig_url import rig_url

# (refused before the browser is even loaded)
URL = rig_url(next((a for a in sys.argv[1:] if a.startswith("http")), None))

from playwright.sync_api import sync_playwright  # noqa: E402

from browser_low import launch_browser  # noqa: E402

REPO = pathlib.Path(__file__).resolve().parent.parent
FIXTURES = REPO / "web" / "fixtures" / "world"
ONLY = sys.argv[sys.argv.index("--only") + 1] if "--only" in sys.argv else None
SEAT, CAFE, BODY = 64, 72, 32     # colony.ts: SHARE_STEP, CAFE_STEP; two feet closer than BODY overlap (a meeting's spacing is read off the page)
TOL_X, TOL_Y, FEET = 2, 3, 3                     # world units; a sprite's quad bottom sits 2-4 under its spot's line


def place(a):
    at = a["at"]
    return "cafe:0" if at == "cafe" else f"bed:{at['bed']}" if "bed" in at else at["station"]


class Seats:
    """The renderer's seats, kept across documents: a newcomer takes the first free seat, the others keep theirs."""
    def __init__(self):
        self.s = {}

    def update(self, world):
        here = {}
        for a in world["agents"]:
            here.setdefault(place(a), []).append(a["lane"])
        for k in list(self.s):
            if k not in here:
                del self.s[k]
        for k, lanes in here.items():
            s = self.s.setdefault(k, [])
            s[:] = [x if x in lanes else None for x in s]
            for l in lanes:
                if l in s:
                    continue
                if None in s:
                    s[s.index(None)] = l
                else:
                    s.append(l)
        return {l: i for s in self.s.values() for i, l in enumerate(s) if l}


def queue_x(k, start, step, d, spans):
    """layout.ts queueX: the k-th spot of a queue from `start`, `step` apart in direction d, passing over every spot strictly
    inside a span (a meeting's two and the widest body round them)."""
    x, i = start, 0
    while True:
        s = next(((lo, hi) for lo, hi in spans if lo < x < hi), None)
        if s:
            x = (s[1] if d > 0 else s[0]) - d * step
        elif i == k:
            return x
        else:
            i += 1
        x += d * step


def seat_x(spot, k, key, spans=()):
    if key.startswith("bed:"):
        return spot["x"]
    if key == "cafe:0":
        return queue_x(k >> 1, spot["x"], CAFE, 1, spans) if k % 2 == 0 else queue_x(k >> 1, spot["both"], CAFE, -1, spans)
    return spot["x"] + (0 if k == 0 else (1 if k % 2 else -1) * math.ceil(k / 2) * SEAT)


def problems(world, seat, snap, drawn):
    """What is drawn against where the fixture says: [] when every sprite stands where it should."""
    out, spots, by = [], snap["spots"], {d["lane"]: d for d in drawn}
    lanes = {a["lane"]: a for a in world["agents"]}
    away = 2 * drawn[0]["maxHalf"] if drawn else 138
    gap_of = lambda a, b: by[a]["half"] + by[b]["half"] + by[a]["pad"]
    # the meetings first, from the hosts' seats (a host never steps aside), so the cafe queue can pass over them
    hosts = {}
    for a in world["agents"]:
        k = place(a)
        if k not in spots:
            out.append(f"{a['lane']}: the page has no spot {k}"); continue
        hosts[a["lane"]] = (seat_x(spots[k], seat[a["lane"]], k), spots[k]["y"], spots[k]["on"])
    meetings = []
    for a in world["agents"]:
        m = a["action"] if (a["action"] or {}).get("kind") == "meeting" else None
        if m and m["side"] == 0 and m["with"] in hosts and a["lane"] in hosts:
            hx, hy, on = hosts[m["with"]]
            meetings.append((on, hx, a["lane"], m["with"]))
    def spans(on, lane):
        return [(min(hx, by[wl]["wx"]) - away, max(hx, by[wl]["wx"]) + away) for mon, hx, wl, hl in meetings
                if mon == on and lane not in (wl, hl) and wl in by]
    expect = {}
    for a in world["agents"]:
        k = place(a)
        if k in spots:
            expect[a["lane"]] = (seat_x(spots[k], seat[a["lane"]], k, spans(spots[k]["on"], a["lane"])), spots[k]["y"], spots[k]["on"])
    for a in world["agents"]:
        lane, d = a["lane"], by.get(a["lane"])
        if lane not in expect:
            continue
        if not d or not (d["inScene"] and d["visible"] and d["opacity"] > 0 and d["ready"] and d["ink"] > 0.01 and d["w"] > 4):
            out.append(f"{lane}: no sprite drawn ({d})"); continue
        x, y, on = expect[lane]
        walker = next((mt for mt in meetings if mt[2] == lane), None)
        if walker:
            _, y, on = hosts[walker[3]]   # a walker goes to its host's floor, from any other
        if d["on"] != on:
            out.append(f"{lane}: drawn on {d['on']}, the world puts it on {on}"); continue
        if abs(d["wb"] - (y - FEET)) > TOL_Y:
            out.append(f"{lane}: feet at {d['wb']:.0f}, its spot's floor at {y:.0f}")
        if walker:
            # RIGHT BESIDE ITS HOST, either side: their two visible half widths (measured off each one's art by the page) and
            # the pad apart, centre to centre (JJ: "even more" closer)
            hx, host = walker[1], walker[3]
            want = gap_of(lane, host) if host in by else None
            off = abs(d["wx"] - hx)
            if want is None or abs(off - want) > TOL_X:
                out.append(f"{lane}: {off:.0f} from its host, beside it is {want and round(want)}")
            continue
        if abs(d["wx"] - x) <= TOL_X:
            continue
        # stepped aside from a meeting on its floor: to an AWAY multiple past either end of the span round the two
        stepped = any(lo < x < hi and any(abs(d["wx"] - e) <= TOL_X for j in range(6) for e in (lo - j * away, hi + j * away))
                      for lo, hi in spans(on, lane))
        if not stepped:
            out.append(f"{lane}: sprite at {d['wx']:.0f}, its seat at {place(a)} is {x:.0f} ({d['wx'] - x:+.0f})")
    # THE GAP BETWEEN TWO TALKING IS CLEAR (JJ: "Bellatrix is in the middle"): nobody else's centre between them, and
    # nobody's visible body over either of them (half widths measured off the art)
    for on, hx, wl, hl in meetings:
        if wl not in by or hl not in by:
            continue
        lo, hi = sorted((by[wl]["wx"], by[hl]["wx"]))
        for o in drawn:
            if o["on"] != on or o["lane"] in (wl, hl):
                continue
            if lo < o["wx"] < hi or any(abs(o["wx"] - by[m]["wx"]) < o["half"] + by[m]["half"] for m in (wl, hl)):
                out.append(f"{o['lane']} stands in or on the meeting of {wl} and {hl}")
    for i, p in enumerate(drawn):
        for q in drawn[i + 1:]:
            if p["on"] == q["on"] and abs(p["wx"] - q["wx"]) < BODY and abs(p["wb"] - q["wb"]) < BODY:
                out.append(f"{p['lane']} and {q['lane']} overlap on {p['on']}")
    return out


SAMPLES, SAMPLE_MS = 5, 200     # frames read per settled document, for the one-action check (spec 003 AC4)


def one_action(world, workers):
    """Spec 003 AC4, read off what one frame draws: no agent in a meeting and on its radio to the user at once, and each doing
    exactly the world's action for it (its meeting side, its radio to its mouth or ear, or neither). [] when so."""
    out, by = [], {w["lane"]: w for w in workers}
    for a in world["agents"]:
        o = by.get(a["lane"])
        if not o:
            continue
        drawn = ([f"meeting side {o['meet']}"] if o["meet"] is not None else []) + ([o["radio"]] if o["radio"] in ("talk", "listen") else [])
        act = a["action"]
        want = [] if not act else [f"meeting side {act['side']}"] if act["kind"] == "meeting" else [act["kind"]]
        if len(drawn) > 1:
            out.append(f"{a['lane']} drawn doing two things at once: {drawn}")
        elif drawn != want:
            out.append(f"{a['lane']} drawn {drawn or 'doing no action'}, the world says {want or 'none'}")
        # who talks is the world's (JJ: "I would like the animation to follow reality"): a bubble only on the one
        # whose turn it is, and on that one once the pair has met
        if act and act["kind"] == "meeting":
            if o["talking"] and not act["talks"]:
                out.append(f"{a['lane']} drawn talking, the world says it listens")
            other = by.get(act["with"])
            if act["talks"] and not o["talking"] and not o["walking"] and other and not other["walking"]:
                out.append(f"{a['lane']} drawn listening, the world says it talks")
    return out


BAR_TOL, BAR_MIN_PX = 2, 3     # px: a fill against its fraction of the frame (spec 004 AC3); the frame's least height (NFR2)


def roster_hues():
    """The cast's roster hues (web/cast/roster.json), {} without one: an agent's own colour wins over the world's hash
    colour (spec 004 FR3: "its own roster colour")."""
    try:
        return json.load(urllib.request.urlopen(URL + "cast/roster.json", timeout=10))
    except Exception:
        return {}


HUES = None


def bars(world, dbg, names, labels):
    """Spec 004 AC3 and AC4, off what is drawn (`barsDebug`, screen px off the meshes): no bar under any station; each agent's
    bar shown exactly when its name should be (`names`: the lanes hovered or selected, and those at work, `working`), its fill the world's fraction of its
    frame in its own colour, an unknown one an empty frame; each shown station plate a bar, its segments the shares, biggest
    first, each in that agent's colour. [] when so."""
    global HUES
    if HUES is None:
        HUES = roster_hues()
    # (a sub-agent's copy has no bar: its context is its parent's to show, and its plate is a chip of its tool's name)
    copies = {a["lane"]: a["copy"] for a in world["agents"] if a.get("copy")}
    out, lanes = [], {a["lane"]: {**a, "color": HUES.get(a["lane"], a["color"])} for a in world["agents"] if not a.get("copy")}
    shares = {s["key"]: s["shares"] for f in world["floors"] for s in f["stations"]}
    if dbg["under"]:
        out.append(f"{dbg['under']} bar(s) drawn under a station")
    framed = {b["lane"] for b in dbg["bars"] if b["worker"] and b["frame"] > 0}
    out += [f"{l}: no bar frame beside its name" for l in lanes if l not in framed]
    out += [f"{l}: a copy drawn with a bar frame" for l in copies if l in framed]
    # each copy shows its tool's chip, always (`pinned`), its tool's name or "…" before its first call
    chips = {l["text"].lower() for l in labels if l["worker"] and l["visible"]}
    out += [f"{l}: no visible chip reading {c['tool'] or '…'}" for l, c in copies.items() if (c["tool"] or "…").lower() not in chips]
    for b in dbg["bars"]:
        segs = [s for s in b["segs"] if s["visible"] and s["w"] > 0]
        who = b["lane"] if b["worker"] else b["key"]
        if segs and not b["shown"]:
            out.append(f"{who}: its bar's fill drawn while its name is hidden")
        if b["worker"]:
            a = lanes.get(b["lane"])
            if not a:
                continue
            if b["shown"] != (b["lane"] in names):
                out.append(f"{who}: bar {'shown' if b['shown'] else 'hidden'} while its name should be {'shown' if b['lane'] in names else 'hidden'}")
            if not b["shown"]:
                continue
            f = a["context"] or 0
            want = [(a["color"], f * b["frame"])] if f > 0 else []
        else:
            if not b["shown"]:
                continue
            rows = sorted(((l, n) for l, n in (shares.get(b["key"]) or {}).items() if n > 0), key=lambda r: -r[1])
            total = sum(n for _, n in rows)
            want = [(lanes[l]["color"] if l in lanes else "#888", n / total * b["frame"]) for l, n in rows]
        got = [(s["color"], s["w"]) for s in segs]
        if len(got) != len(want) or any(gc.lower() != wc.lower() or abs(gw - ww) > BAR_TOL for (gc, gw), (wc, ww) in zip(got, want)):
            out.append(f"{who}: bar drawn {[(c, round(w, 1)) for c, w in got]} in a {b['frame']:.0f} px frame, the world says {[(c, round(w, 1)) for c, w in want]}")
        if b["frameH"] < BAR_MIN_PX:
            out.append(f"{who}: bar {b['frameH']:.1f} px tall, under {BAR_MIN_PX}")
    # every station name on show carries its bar (a lit station's label)
    plates = sum(1 for l in labels if l["visible"] and not l["worker"] and l["top"] is not None)
    shown = sum(1 for b in dbg["bars"] if b["shown"] and not b["worker"])
    if plates != shown:
        out.append(f"{plates} station names shown, {shown} with a bar")
    return out


def working(world):
    """layout.ts workedAt, off the fixture: the lanes the world names at work at the station they stand at (its `workedBy`),
    whose names show unhovered and unselected (JJ: "even if the agent is not selected"). This check's page is wide; on a
    narrow one there are none."""
    by = {s["key"]: s.get("workedBy") or [] for f in world["floors"] for s in f["stations"]}
    return {a["lane"] for a in world["agents"]
            if isinstance(a["at"], dict) and a["lane"] in by.get(a["at"].get("station"), [])}


def hovered_and_selected(pg, world):
    """Spec 004 AC4 by real input on the fixture page: the pointer over each agent shows its bar and no other agent's; off
    every agent, none; its face clicked in the roster (selected, followed), its bar alone, held to AC3 at the zoom the follow
    gives; clicked again, none."""
    out = []
    box = pg.evaluate("(() => { const r = document.querySelector('#colony canvas').getBoundingClientRect(); return [r.left, r.top]; })()")
    def look(names):
        dbg, labels = pg.evaluate("[window.__tni.barsDebug(), window.__tni.labelsDebug()]")
        return bars(world, dbg, names | working(world), labels)
    for a in world["agents"]:
        d = next(x for x in pg.evaluate("window.__tni.drawnDebug()") if x["lane"] == a["lane"])
        pg.mouse.move(box[0] + d["x"], box[1] + d["y"])
        pg.wait_for_timeout(150)
        out += [f"hover {a['lane']}: {p}" for p in look({a["lane"]})]
    pg.mouse.move(box[0] + 5, box[1] + 5)
    pg.wait_for_timeout(150)
    out += [f"hover nobody: {p}" for p in look(set())]
    # (the one nearest half full: measured again at the follow's closer zoom, where a fill's error is the most pixels)
    lane = min(world["agents"], key=lambda a: abs((a["context"] if a["context"] is not None else 9) - 0.5))["lane"]
    # (a sleeper's face is behind the bar's counter: open it first, as a hand would)
    face = f':is(#roster, #sleepers) button[aria-label="Follow {lane}"]'
    if pg.locator(f'#sleepers button[aria-label="Follow {lane}"]').count() and pg.locator("#sleepers").is_hidden():
        pg.click("#roster-sleepers")
    pg.click(face)
    pg.wait_for_timeout(1500)
    out += [f"select {lane}: {p}" for p in look({lane})]
    pg.click(face)
    pg.wait_for_timeout(800)
    out += [f"let {lane} go: {p}" for p in look(set())]
    return out


BAR_FIXTURES = {"life-bars"}    # spec 004's: hovered and selected agent by agent


def check(b, name, seq, served=None):
    """Open ?state=<name> (the page served `served` instead of the file, if given); check each document of `seq` once it
    has played and everyone has stopped walking. Returns the problems found."""
    pg = b.new_page(viewport={"width": 1920, "height": 1080})
    errors, found, seats = [], [], Seats()
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    if served is not None:
        pg.route(f"**/fixtures/world/{name}.json", lambda r: r.fulfill(json=served))
    # stepped, one document at a time (`&step`): played in its own time a fixture's documents can be a second apart, less
    # than a walk takes to settle, or fifteen minutes apart
    pg.goto(URL + f"?frames=0&step&state={name}")
    try:
        for i, d in enumerate(seq):
            seat = seats.update(d)
            pg.wait_for_function("typeof window.__tniStep === 'function'", timeout=60000)
            pg.evaluate(f"window.__tniStep({i})")
            pg.wait_for_function(f"window.__tniWorld && window.__tniWorld.t >= {d['t']} && window.__tni && window.__tni.snapshot().workers.length >= {len(d['agents'])}", timeout=60000)
            pg.wait_for_function("window.__tni.snapshot().workers.every((w) => !w.walking)", timeout=60000)
            pg.wait_for_timeout(800)
            t, snap, drawn = pg.evaluate("[window.__tniWorld.t, window.__tni.snapshot(), window.__tni.drawnDebug()]")
            if t != d["t"]:
                found.append(f"t={d['t']}: the page had moved on to t={t} before it settled"); continue
            found += [f"t={d['t']}: {p}" for p in problems(d, seat, snap, drawn)]
            # LIFE BARS (spec 004): with the pointer on no agent, only the bars of those at work at their station; every lit
            # station's name with its bar
            dbg, labels = pg.evaluate("[window.__tni.barsDebug(), window.__tni.labelsDebug()]")
            found += [f"t={d['t']}: {p}" for p in bars(d, dbg, working(d), labels)]
            if name in BAR_FIXTURES and served is None:
                found += [f"t={d['t']}: {p}" for p in hovered_and_selected(pg, d)]
            # ONE ACTION AT A TIME (spec 003 AC4), at every sampled frame of the settled document
            for k in range(SAMPLES):
                if k:
                    pg.wait_for_timeout(SAMPLE_MS)
                # (inside a frame: a poll's apply clears a meeting's bubble and the next frame sets it, so a read between the two isn't what's drawn)
                workers = pg.evaluate("new Promise((r) => requestAnimationFrame(() => r(window.__tni.snapshot().workers)))")
                found += sorted({f"t={d['t']}: {p}" for p in one_action(d, workers)} - set(found))
    except Exception as e:     # never drawn at all is a failure too, not a crash
        found.append(f"never drawn: {str(e).splitlines()[0]}")
    found += [f"page error: {e}" for e in errors[:3]]
    pg.close()
    return found


def planted(seqs):
    """A valid variant of the first fixture that has an agent at a station with another station on its floor: that agent
    moved to the other one in every document. Returns (name, the file's sequence, the variant), or None."""
    for name, seq in seqs.items():
        for a in seq[0]["agents"]:
            at = a["at"]
            if not isinstance(at, dict) or "station" not in at:
                continue
            others = [s["key"] for f in seq[0]["floors"] if f["key"] == at["floor"] for s in f["stations"] if s["key"] != at["station"]]
            if others and all(any(s["key"] == others[0] for f in d["floors"] for s in f["stations"]) for d in seq):
                bad = copy.deepcopy(seq)
                for d in bad:
                    for x in d["agents"]:
                        if x["lane"] == a["lane"] and isinstance(x["at"], dict) and x["at"].get("station") == at["station"]:
                            x["at"] = {**x["at"], "station": others[0]}
                return name, seq, bad, f"{a['lane']} moved from {at['station']} to {others[0]}"
    return None


def load(p):
    doc = json.loads(p.read_text(encoding="utf8"))
    return doc if isinstance(doc, list) else [doc]


seqs = {p.stem: load(p) for p in sorted(FIXTURES.glob("*.json")) if not ONLY or p.stem == ONLY}
ok = True
with sync_playwright() as p:
    b = launch_browser(p)
    for n, seq in seqs.items():
        found = check(b, n, seq)
        ok &= not found
        # (every problem, one a line: a cap of four hid a second red behind a first on main)
        print(("PASS  " if not found else "FAIL  ") + n + "".join(f"\n      {p}" for p in found))
    plant = planted({p.stem: load(p) for p in sorted(FIXTURES.glob("*.json"))})
    if not plant:
        ok = False
        print("FAIL  no fixture to plant a misplaced agent in")
    else:
        name, seq, bad, what = plant
        found = check(b, name, seq, served=bad)
        caught = any("sprite at" in f or "drawn on" in f for f in found) and not any(f.startswith("page error") for f in found)
        ok &= caught
        print(("PASS  " if caught else "FAIL  ") + f"a planted fixture ({name}, {what}) fails the render check" + (f"   ({found[0]})" if found else "   (it passed)"))
    b.close()
print("all fixtures render" if ok else "FAILED")
sys.exit(0 if ok else 1)
