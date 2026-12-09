"""Every sleeper in a made bed (JJ: "The blanket is being placed on top of them but does not cover their body
entirely" · "I still see their body behind it. And sometimes, I guess when they breathe, it's hidden and shown" ·
"there's different body shapes around the blanket"). Read off what the page DRAWS, never off what it was told.

Every character in the cast (web/cast/colony.json) is put to bed in a fake /world. Then, for each one, at
each of its four breathing frames and at two zooms (its atlas, and up close where its HD strip is drawn), once the camera
has settled there, the page is captured in one instant several ways (`holdSleep`):

1. COVERED: as it is, and with that one sprite left out. A pixel that differs is the sprite showing. Each is mapped back into
   the character's own sleep frame: if it lands on a BODY pixel there, the body shows outside the blanket.
2. NOTHING TOUCHES THE BED ABOVE: with its sprite and its blanket both left out, the highest pixel that differs must be under
   the underside of the tier above its bed, read off the bunk art (prop-bunk-bare's middle column) where the page drew it.
3. ITS OWN PILLOW: with every pillow left out, each pixel that differs is a pillow showing; mapped into the bunk art where
   the page drew that bunk, it must land on (or within 3 px of) something the made bed has and the bare one doesn't. A pillow
   cut with a slice of another bed's frame behind it fails.

The body is worked out here, independently of the page: the cast's `sleep_necks.json` holds, per character, where its head
meets its body (the top-left of the suit at the shoulder), measured by eye. The body is every ink pixel below and right of
that point (3 px of slack), everything 40 px past it, and, frame by frame, every pixel past the neck in the suit's colour
read at that point (a shoulder the breath lifts above it is still body); the head, on its pillow, stays out.

4. TO BED AND UP AGAIN: one sleeper gets up for the cafe and goes back to bed, every frame of it recorded. Its blanket shows
   exactly while it lies in its bed (never while it walks, never missing once it lies down), and it is never drawn standing
   in its bed; its z's follow the same rule. With --strip <png>, the frames around each change are saved as a strip to look at.

Usage: python scripts/blanket_audit.py [base url, default http://127.0.0.1:8799/] [--only <name>] [--zoom atlas|hd|both]
                                       [--strip <png>]
Needs a server from this checkout. Exits 1 on any failure.
"""
import base64
import io
import json
import pathlib
import sys
import time

import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

from browser_low import launch_browser
from world_route import route_world

REPO = pathlib.Path(__file__).resolve().parent.parent
ART = REPO / "web" / "art"
PRIVATE = REPO / "web" / "cast"   # the named cast, in the repo
URL = next((a for a in sys.argv[1:] if a.startswith("http")), "http://127.0.0.1:8799/")
arg = lambda k: sys.argv[sys.argv.index(k) + 1] if k in sys.argv else None
ONLY, ZOOM, STRIP = arg("--only"), arg("--zoom") or "both", arg("--strip")
META = json.loads((ART / "colony.json").read_text(encoding="utf-8"))
SLEEP, NR = META["rows"].index("sleep"), len(META["rows"])
CW, CH = META["cell"]
INK, DIFF = 40, 24          # an ink pixel's alpha; a pixel that changes by more than this (summed RGB) is the thing left out
SLACK, REACH = 3, 40        # the eye's measure of the neck is good to SLACK px; the head never reaches REACH px past it
SUIT = 40                   # a pixel this near the suit's colour (RGB distance) is the suit


def body_of(name, necks):
    """-> four masks (one per breathing frame) of the body's pixels in the character's sleep cell, and its neck point."""
    im = np.asarray(Image.open(PRIVATE / f"char-{name}.webp").convert("RGBA"))
    ch, cw = im.shape[0] // NR, im.shape[1] // 4
    ax, ay = necks[name]
    ys, xs = np.mgrid[0:ch, 0:cw]
    region = ((xs >= ax + SLACK) & (ys >= ay + SLACK)) | (xs >= ax + REACH)
    cells = [im[SLEEP * ch:(SLEEP + 1) * ch, f * cw:(f + 1) * cw].astype(int) for f in range(4)]
    # ...and, in every frame, any pixel past the neck of the suit's own colour, wherever the breath lifts it: the colour
    # read just inside the measured shoulder (the median of its 10 x 10 on the first frame, ink lines left out: an outline is
    # every character's colour, never a suit's)
    lit = lambda c: c[..., :3].max(-1) >= 80
    patch = cells[0][ay + 6:ay + 16, ax + 6:ax + 16]
    suit = np.median(patch[lit(patch)][:, :3], 0)
    shirt = lambda c: lit(c) & (np.sqrt(((c[..., :3] - suit) ** 2).sum(2)) < SUIT) & (xs >= ax + SLACK)
    return [(c[..., 3] > INK) & (region | shirt(c)) for c in cells], (ax, ay)


def bunk_art():
    """-> the bunk art's tiers (mattress and rail, (bottom, top) as fractions of its height from its base, read down its middle
    column), and what the made bed has that the bare one doesn't (pillows, blankets), grown by 3 px."""
    made = np.asarray(Image.open(ART / "prop-bunk.webp").convert("RGBA")).astype(int)
    bare = np.asarray(Image.open(ART / "prop-bunk-bare.webp").convert("RGBA").resize((made.shape[1], made.shape[0]))).astype(int)
    a = bare[..., 3] > INK
    h, col = a.shape[0], a[:, a.shape[1] // 2]
    spans, start = [], None
    for y in range(h):
        if col[y] and start is None:
            start = y
        if (not col[y] or y == h - 1) and start is not None:
            spans.append(((h - y) / h, (h - start) / h))
            start = None
    own = np.abs(made - bare).sum(2) > 60
    grown = own.copy()
    for dy in range(-3, 4):
        for dx in range(-3, 4):
            grown |= np.roll(np.roll(own, dy, 0), dx, 1)
    return sorted(spans), grown


def world(names):
    # (`arrive`: when it is there, as every /world agent carries since spec 003's walks; with none, the page drew nobody,
    # and the audit timed out waiting for 23 sleepers. `since` when it didn't move: in bed all along)
    t = time.time() - 60
    agents = [{"lane": n, "color": "#5fae4e", "at": {"bed": i}, "since": t, "arrive": t, "action": None, "hold": False,
               "waiting": False, "thinking": False, "context": None} for i, n in enumerate(names)]
    # (one empty floor: the page takes a camera only once it has a floor of work)
    return {"t": time.time(), "floors": [{"key": "work", "label": "work", "stations": []}], "agents": agents, "beds": len(names)}


# the page-side half: captures in one instant: as is (a), without `lane`'s sprite (b), without its sprite and blanket (e),
# and without any pillow (p). Every pixel the sprite changed, as (u, v) in its quad; the highest pixel of anything drawn for
# this sleeper, and every pixel a pillow changed, in world units
GRAB = """async ({lane, frame}) => {
  const t = window.__tni;
  const raf = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  t.holdSleep(frame, null); await raf();
  const grab = () => { const c = t.capture(), g = document.createElement('canvas'); g.width = c.width; g.height = c.height;
                       const x = g.getContext('2d'); x.drawImage(c, 0, 0); return [x.getImageData(0, 0, c.width, c.height).data, c]; };
  const [a, c] = grab(); t.holdSleep(frame, lane); const [b] = grab(); t.holdSleep(frame, lane, true); const [e] = grab();
  t.holdSleep(frame, null, false, false); const [p] = grab(); t.holdSleep(frame, null);
  const d = t.drawnDebug().find((w) => w.lane === lane), s = c.width / c.clientWidth, v = t.camera().view;
  const wx = (x) => v.cx + (x / s - c.clientWidth / 2) / v.k, wy = (y) => v.cy - (y / s - c.clientHeight / 2) / v.k;
  const differs = (P, Q, i) => Math.abs(P[i] - Q[i]) + Math.abs(P[i + 1] - Q[i + 1]) + Math.abs(P[i + 2] - Q[i + 2]) > %d;
  const x0 = (d.x - d.w / 2) * s, y0 = (d.y - d.h / 2) * s, w = d.w * s, h = d.h * s, out = [];
  for (let y = Math.max(0, Math.floor(y0)); y < Math.min(c.height, Math.ceil(y0 + h)); y++)
    for (let x = Math.max(0, Math.floor(x0)); x < Math.min(c.width, Math.ceil(x0 + w)); x++)
      if (differs(a, b, (y * c.width + x) * 4)) out.push([(x + 0.5 - x0) / w, (y + 0.5 - y0) / h]);
  let topY = null;
  for (let y = 0; y < c.height && topY === null; y++)
    for (let x = 0; x < c.width; x++) if (differs(a, e, (y * c.width + x) * 4)) { topY = y; break; }
  const pillow = [];
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (differs(a, p, (y * c.width + x) * 4)) pillow.push([wx(x + 0.5), wy(y + 0.5)]);
  return { hd: d.hd, k: v.k, px: out, top: topY === null ? null : wy(topY), wx: d.wx, wb: d.wb, pillow };
}""" % DIFF


def settle(pg, view):
    """Set the camera and wait until the page has it (a sample taken mid-move once read a zoom of 2.49 for 0.96)."""
    pg.evaluate("c => window.__tni.setCamera(c)", {"view": view, "moved": True, "follow": None})
    pg.wait_for_function("v => { const c = window.__tni.camera().view; return Math.abs(c.k - v.k) < 0.01 * v.k && Math.abs(c.cx - v.cx) < 1 && Math.abs(c.cy - v.cy) < 1; }",
                         arg=view, timeout=15000)
    pg.evaluate("() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))")


def shot(pg):
    return Image.open(io.BytesIO(base64.b64decode(pg.evaluate("window.__tni.capture().toDataURL('image/png').split(',')[1]")))).convert("RGB")


def to_bed_and_up(pg, doc, lane):
    """Send `lane` to the cafe and back to bed, recording every frame: its pose, walking, blanket. -> (failures, strip)."""
    rec, frames = [], []

    def watch(seconds):
        rec.extend(pg.evaluate("""([lane, ms]) => new Promise((done) => {
          const out = [], t0 = performance.now();
          const tick = () => { const w = window.__tni.snapshot().workers.find((x) => x.lane === lane);
            out.push({ t: performance.now() - t0, drawn: w.drawn, walking: w.walking, blanket: w.blanket, on: w.on, zzz: w.icon === 'sleep' && w.iconOn });
            if (performance.now() - t0 < ms) requestAnimationFrame(tick); else done(out); };
          requestAnimationFrame(tick); })""", [lane, seconds * 1000]))

    me = next(a for a in doc["agents"] if a["lane"] == lane)
    bed = me["at"]
    pg.evaluate("window.__tni.holdSleep(null)")
    pg.evaluate(f"window.__tni.follow({json.dumps(lane)})")   # (the camera on it, for the strip)
    for where in ("cafe", bed):
        me["at"], doc["t"] = where, time.time()
        if STRIP:
            for _ in range(6):
                frames.append(shot(pg)); pg.wait_for_timeout(120)
        watch(9)
        if STRIP:
            frames.append(shot(pg))
    pg.evaluate("window.__tni.follow(null)")
    bad = []
    for r in rec:
        lying = r["drawn"] == "sleep" and not r["walking"]
        if r["blanket"] != lying:
            bad.append(f"{r['t']:.0f} ms: blanket {r['blanket']} while {'lying' if lying else 'up'} ({r['drawn']}, walking {r['walking']})")
        if r["zzz"] != lying:   # the z's by the blanket's rule: only while it lies in its bed
            bad.append(f"{r['t']:.0f} ms: z's {'on' if r['zzz'] else 'off'} while {'lying' if lying else 'up'} ({r['drawn']}, walking {r['walking']})")
        if r["on"] == "sleep" and not r["walking"] and not lying:
            bad.append(f"{r['t']:.0f} ms: stands in its bed ({r['drawn']})")
    went = any(r["on"] == "cafe" for r in rec) and rec[-1]["drawn"] == "sleep" and rec[-1]["blanket"]
    if not went:
        bad.append(f"never made the round trip (last: {rec[-1] if rec else None})")
    strip = None
    if frames:
        w, h = frames[0].size
        strip = Image.new("RGB", (w // 2 * min(len(frames), 7), h // 2 * ((len(frames) + 6) // 7)))
        for i, f in enumerate(frames):
            strip.paste(f.resize((w // 2, h // 2)), ((i % 7) * (w // 2), (i // 7) * (h // 2)))
    return bad, len(rec), strip


def main():
    names = json.loads((PRIVATE / "colony.json").read_text(encoding="utf-8"))["characters"]
    necks = json.loads((PRIVATE / "sleep_necks.json").read_text(encoding="utf-8"))
    missing = [n for n in names if n not in necks]
    if missing:
        sys.exit(f"no measured neck for {missing} in {PRIVATE / 'sleep_necks.json'}")
    doc, (spans, own) = world(names), bunk_art()
    ah, aw = own.shape
    fails, results = 0, {}
    with sync_playwright() as p:
        b = launch_browser(p)
        pg = b.new_page(viewport={"width": 1280, "height": 800})
        errors = []
        pg.on("pageerror", lambda e: errors.append(str(e)))
        route_world(pg, lambda: doc)
        pg.goto(URL)
        pg.wait_for_function(f"window.__tni && window.__tni.drawnDebug().filter((w) => w.ready).length >= {len(names)}", timeout=60000)
        pg.wait_for_function("window.__tni.snapshot().workers.every((w) => !w.walking && w.pose === 'sleep')", timeout=60000)
        zooms = {"atlas": 200, "hd": 520}
        for name in names:
            if ONLY and name != ONLY:
                continue
            bodies, neck = body_of(name, necks)
            bh, bw = bodies[0].shape
            row, touch, gaps, pillow_bad, pillow_seen = [], [], [], 0, 0
            for zname, px in zooms.items():
                if ZOOM not in ("both", zname):
                    continue
                d = next(w for w in pg.evaluate("window.__tni.drawnDebug()") if w["lane"] == name)
                k = px / CH
                settle(pg, {"cx": d["wx"], "cy": d["wb"] + CH / 2, "k": k})
                if zname == "hd":   # its strip loads once it's on screen at that size
                    try:
                        pg.wait_for_function(f"window.__tni.drawnDebug().find((w) => w.lane === {json.dumps(name)}).hd", timeout=8000)
                    except Exception:
                        pass
                bunks = pg.evaluate("window.__tni.bunksDebug()")
                for f in range(4):
                    r = pg.evaluate(GRAB, {"lane": name, "frame": f})
                    shown = sum(1 for u, v in r["px"] if 0 <= u < 1 and 0 <= v < 1 and bodies[f][int(v * bh), int(u * bw)])
                    bunk = min(bunks, key=lambda q: abs(q["x"] - r["wx"]))
                    unders = [bunk["y0"] + lo * bunk["h"] for lo, _ in spans]
                    tier = max(i for i, u in enumerate(unders) if u <= r["wb"] + 6)
                    if tier + 1 < len(unders):
                        over = (r["top"] - unders[tier + 1]) if r["top"] is not None else 999
                        gaps.append(-over)
                        if over >= 0:
                            touch.append(f"{zname}:{f} {over:+.1f}")
                            shown = max(shown, 1)
                    if f == 0:   # every pillow in view, each on its own bunk's art
                        for x, y in r["pillow"]:
                            q = min(bunks, key=lambda q: abs(q["x"] - x))
                            ix, iy = int((x - q["x"]) / q["w"] * aw + aw / 2), int((1 - (y - q["y0"]) / q["h"]) * ah)
                            pillow_seen += 1
                            if not (0 <= ix < aw and 0 <= iy < ah and own[iy, ix]):
                                pillow_bad += 1
                    if abs(r["k"] - k) > 0.1 * k or not r["px"]:   # not at the zoom asked, or the sprite never seen: no evidence
                        shown = max(shown, 1)
                        print(f"  {name} {zname}:{f}: zoom {r['k']:.2f} (wanted {k:.2f}), {len(r['px'])} sprite px seen")
                    row.append((zname + ("/hd" if r["hd"] else "/atlas"), f, shown, len(r["px"])))
            bad = [x for x in row if x[2] > 0] or pillow_bad or not pillow_seen
            fails += bool(bad)
            results[name] = row
            pn = next(w for w in pg.evaluate("window.__tni.drawnDebug()") if w["lane"] == name).get("shoulder")
            print(("PASS  " if not bad else "FAIL  ") + f"{name:10s} neck {neck} (page {pn and (pn['x'], pn['y'])})  " +
                  "  ".join(f"{z}:{f} {s}" for z, f, s, _ in row) + (f"  clear of the bed above by {min(gaps):.1f}" if gaps else "  (top bed)") +
                  f"  pillows {pillow_seen - pillow_bad}/{pillow_seen} px their own" + (f"  TOUCHES THE BED ABOVE {touch}" if touch else ""))
        lane = ONLY or names[0]
        trip, n, strip = to_bed_and_up(pg, doc, lane)
        print(("PASS  " if not trip else "FAIL  ") + f"{lane} up for the cafe and back to bed: {n} frames, blanket exactly while lying" +
              ("" if not trip else f"   {trip[:5]}"))
        if strip and STRIP:
            strip.save(STRIP)
        b.close()
    n = len(results)
    print(f"\n{n - fails}/{n} sleepers fully covered, clear of the bed above, on their own pillows" + (f"; page errors: {errors[:3]}" if errors else ""))
    sys.exit(1 if fails or errors or trip else 0)


if __name__ == "__main__":
    main()
