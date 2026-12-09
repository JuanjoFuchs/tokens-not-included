"""The people's sheets let go of their page copies, and the colony still draws everyone after the GPU loses its context:
a character's or a generic look's sheet keeps its decoded image on the page only while something reads it
(src/web/sheet-copies.ts), so after a lost context, when three.js uploads every texture again from its image, a let-go
sheet must get its copy back first. This loads a live world, waits until the sheets' copies are let go, loses the WebGL
context and gets it back, and checks every agent is drawn again, as it was before.

Its own stub server on 8783 (the built web/ folder, a /world/stream pushing a world fixture every second, /build and
/frames) and a headless browser; never the open page on 8790. Needs `npm run build` first.

Usage: python scripts/sheet_release_check.py
"""
import http.server
import io
import json
import pathlib
import tempfile
import threading
import time

from PIL import Image
from playwright.sync_api import sync_playwright

from browser_low import launch_browser

REPO = pathlib.Path(__file__).resolve().parents[1]
WEB = REPO / "web"
PORT = 8783
OUT = pathlib.Path(tempfile.mkdtemp(prefix="sheet-release-"))   # the shots, outside the repo
RELEASE_WAIT_S = 45     # the copies go RELEASE_AFTER_MS (20 s) after their upload and last read; the tick runs every 5 s
BACK_WAIT_S = 30         # after the context is back: every copy fetched again and uploaded
results = []


def check(ok, name, detail: object = ""):
    results.append(bool(ok))
    print(("PASS  " if ok else "FAIL  ") + name + ("" if ok else f"   {detail}"))


seq = json.loads((WEB / "fixtures" / "world" / "leads-one-talking.json").read_text(encoding="utf-8"))
WORLD = seq[0] if isinstance(seq, list) else seq
TYPES = {".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".webp": "image/webp", ".map": "application/json"}


class Stub(http.server.BaseHTTPRequestHandler):
    def send(self, code, body=b"", ctype="text/plain"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except ConnectionError:
            pass

    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length", 0)))
        self.send(204)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/world/stream":
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            try:
                while True:
                    now = time.time()
                    self.wfile.write(f"data: {json.dumps({'now': now, 'world': {**WORLD, 't': now}})}\n\n".encode())
                    self.wfile.flush()
                    time.sleep(1.0)
            except OSError:
                return
        if path == "/build":
            return self.send(200, b"one-build")
        f = (WEB / ("index.html" if path == "/" else path.lstrip("/"))).resolve()
        if WEB not in f.parents or not f.is_file():
            return self.send(404)
        self.send(200, f.read_bytes(), TYPES.get(f.suffix, "application/octet-stream"))

    def log_message(self, format, *args):  # noqa: A002 (the base class's name)
        pass


AGENTS = "() => window.__tni.drawnDebug().filter((a) => a.inScene && a.visible && a.opacity > 0.5)"
LOSE = """() => new Promise((done) => {
  const c = document.querySelector('canvas'), gl = c.getContext('webgl2') || c.getContext('webgl');
  const ext = gl.getExtension('WEBGL_lose_context');
  if (!ext) { done(false); return; }
  c.addEventListener('webglcontextrestored', () => done(true), { once: true });
  ext.loseContext();
  setTimeout(() => ext.restoreContext(), 500);
})"""


CHANGED = 60            # a pixel whose three channels moved this much in sum has changed
# How much of an agent's rectangle may differ between the shot before the context is lost and the one after it is back.
# The agents animate (a sip, a talking frame) and a timer plate ticks inside a rectangle: up to 0.14 measured with every
# sprite drawn; a sprite that never came back leaves the room where it stood, most of its rectangle.
CHANGED_MAX = 0.25


def shoot(pg, name: str) -> Image.Image:
    """The page now, kept as OUT/<name>.png so a run can be looked at."""
    shot = Image.open(io.BytesIO(pg.screenshot())).convert("RGB")
    shot.save(OUT / f"{name}.png")
    return shot


def box(a) -> tuple[int, int, int, int]:
    x0, y0 = max(0, int(a["x"] - a["w"] / 2)), max(0, int(a["y"] - a["h"] / 2))
    return x0, y0, int(x0 + a["w"]), int(y0 + a["h"])


def changed(s1: Image.Image, s2: Image.Image, agents) -> list[float]:
    """For each agent's rectangle, the share of its pixels that differ between the two shots.
    An agent stands on room art, so a rectangle's own pixels can't say whether its sprite is drawn (the room alone fills
    it); what can is the same rectangle before and after: a sprite that never came back leaves the room where it stood."""
    out = []
    for a in agents:
        b = box(a)
        p1, p2 = list(s1.crop(b).getdata()), list(s2.crop(b).getdata())
        out.append(sum(1 for x, y in zip(p1, p2) if sum(abs(i - j) for i, j in zip(x, y)) > CHANGED) / max(1, len(p1)))
    return out


def drawn(shot: Image.Image, agents) -> list[float]:
    """For each agent's rectangle, the share of its pixels that aren't the empty background (a first sanity check
    only: see `changed`)."""
    out = []
    for a in agents:
        px = list(shot.crop(box(a)).getdata())
        out.append(sum(1 for p in px if sum(p) > 60) / max(1, len(px)))
    return out


srv = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Stub)
srv.daemon_threads = True
threading.Thread(target=srv.serve_forever, daemon=True).start()
errors: list[str] = []
try:
    with sync_playwright() as p:
        browser = launch_browser(p)
        pg = browser.new_page(viewport={"width": 1280, "height": 720})
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.goto(f"http://127.0.0.1:{PORT}/")
        pg.wait_for_function("() => window.__tni && window.__tni.drawnDebug().some((a) => a.ready)", timeout=60000)
        time.sleep(3)
        agents = pg.evaluate(AGENTS)
        check(agents and all(a["ready"] for a in agents), "every agent on screen has its art in", [a["lane"] for a in agents if not a["ready"]])
        shot_before = shoot(pg, "before")
        before = drawn(shot_before, agents)
        check(all(f > 0.02 for f in before), "every agent is drawn before", before)

        # NOTHING ASKS drawnDebug FROM HERE UNTIL THE LAST SHOT: it reads each drawn agent's sheet through the page's own
        # copy (its ink), and a read keeps a copy, so asking it would keep exactly the sheets on screen and the restore
        # would never have to bring one back. The rectangles above stand for the rest: the world fixture doesn't move.
        end, sheets = time.time() + RELEASE_WAIT_S, {}
        while time.time() < end:
            sheets = pg.evaluate("() => window.__tni.sheets()")
            if sheets["uploaded"] and sheets["released"] == sheets["uploaded"]:
                break
            time.sleep(1)
        # (a sheet never drawn is never on the GPU, and keeps its copy to upload from: only the uploaded ones can go)
        check(sheets.get("uploaded", 0) > 0 and sheets.get("released") == sheets.get("uploaded"),
              "every sheet on the GPU let go of its page copy, the ones on screen included", sheets)
        shot_still = shoot(pg, "still")
        still = drawn(shot_still, agents)
        check(all(f > 0.02 for f in still), "everyone still drawn with the copies let go (the GPU has them)", still)
        animation = changed(shot_before, shot_still, agents)

        check(pg.evaluate(LOSE), "the WebGL context was lost and given back")
        end = time.time() + BACK_WAIT_S
        while time.time() < end:
            if pg.evaluate("() => window.__tni.sheets().released") == 0:
                break
            time.sleep(0.5)
        time.sleep(2)
        print(f"sheets after the restore and the wait: {pg.evaluate('() => window.__tni.sheets()')}")
        after = changed(shot_still, shoot(pg, "after"), agents)
        after_agents = pg.evaluate(AGENTS)            # (only now: the shot is taken)
        check(len(after_agents) == len(agents) and all(a <= CHANGED_MAX for a in after),
              "every agent is drawn again after the context came back (its rectangle as before, within its animation)",
              {"changed_after": [round(a, 3) for a in after], "max": CHANGED_MAX})
        print(f"changed per agent: after the restore {[round(a, 3) for a in after]}, "
              f"animation alone (before vs still) {[round(n, 3) for n in animation]}")
        check(not errors, "no page error", errors[:3])
        browser.close()
finally:
    srv.shutdown()
print(f"shots: {OUT}")
print("ALL PASS" if all(results) else f"{results.count(False)} FAILED")
raise SystemExit(0 if all(results) else 1)
