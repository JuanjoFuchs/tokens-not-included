"""Paused while hidden (Command Bridge's colony tab): the page inside a same-origin parent closes its /world stream, stops
checking /build, recording frames and drawing when the parent posts `{tni: "pause"}`, and on `{tni: "resume"}` opens the
stream again at once. A pause from another origin, or posted to a page with no parent, changes nothing; nor does a hidden
tab's coming back.

Its own stub server on 8794 (the built web/ folder, a fake /world/stream pushing a world every 250 ms, /build and /frames,
each request and each world pushed counted) and a headless browser; never the open page on 8790. Needs `npm run build`
first.

Usage: python scripts/pause_check.py
"""
import http.server
import json
import pathlib
import threading
import time

from playwright.sync_api import sync_playwright

from browser_low import launch_browser

REPO = pathlib.Path(__file__).resolve().parents[1]
WEB = REPO / "web"
PORT = 8794   # (in the test servers' range, 8788-8799, and held by name in tests/ports.ts)
WINDOW_S = 6
# RUNNING MEANS IT DRAWS, NOT HOW FAST. The page's loop asks for a frame as soon as the last is drawn, and every run of this
# script draws on the CPU with its browser held below normal (browser_low), so the frames in a window are only how much of
# the machine was left over: a floor of ten a second failed a build on a busy machine and passed it on the next run. A
# paused page asks for no frame at all, so the floor is the smallest count that is plainly a loop still going.
RENDER_ALIVE = WINDOW_S * 2
# The slow-machine case hands each frame on this late, which holds the page under ten frames a second on any machine.
SLOW_FRAME_MS = 150
# STILL ON THE WALL CLOCK, and so still able to fail on a busy machine: the two "opened at once" checks below want the
# stream asked for within 0.15 s of the word to resume.
results = []


def check(ok, name, detail: object = ""):
    results.append(bool(ok))
    print(("PASS  " if ok else "FAIL  ") + name + ("" if ok else f"   {detail}"))


seq = json.loads((WEB / "fixtures" / "world" / "leads-one-talking.json").read_text(encoding="utf-8"))
WORLD = seq[0] if isinstance(seq, list) else seq
hits = []      # (path, time) of every request the page makes
lock = threading.Lock()
PARENT = "<!doctype html><body style='margin:0'><iframe id=f src='{src}' style='width:1280px;height:720px;border:0'></iframe></body>"
# (Command Bridge tells a page it loads into a hidden tab to rest at once: this parent says pause from the moment its frame
# exists, every few ms, so the word lands while the page is still loading, until the check stops it and resumes)
PARENT_PAUSING = (PARENT.format(src="/") + "<script>const f = document.getElementById('f');"
                  " window.__pausing = setInterval(() => f.contentWindow.postMessage({ tni: 'pause' }, location.origin), 2);"
                  "</script>")
TYPES = {".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".webp": "image/webp", ".map": "application/json"}


class Stub(http.server.BaseHTTPRequestHandler):
    def send(self, code, body=b"", ctype="text/plain", headers=()):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in headers:
            self.send_header(k, v)
        self.end_headers()
        try:
            self.wfile.write(body)
        except ConnectionError:
            pass     # a page navigated away mid-poll

    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length", 0)))
        with lock:
            hits.append((self.path.split("?")[0], time.time()))
        self.send(204)

    def do_GET(self):
        path = self.path.split("?")[0]
        with lock:
            hits.append((path, time.time()))
        if path == "/world/stream":
            # (a world pushed every 250 ms, each counted as "/world", while the page holds the stream; a closed one ends it)
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            try:
                while True:
                    now = time.time()
                    self.wfile.write(f"data: {json.dumps({'now': now, 'world': {**WORLD, 't': now}})}\n\n".encode())
                    self.wfile.flush()
                    with lock:
                        hits.append(("/world", now))
                    time.sleep(0.25)
            except OSError:
                return     # the page closed its stream (resting, or gone)
        if path == "/build":
            return self.send(200, b"one-build")
        if path == "/parent-pausing.html":
            return self.send(200, PARENT_PAUSING.encode(), "text/html")
        if path.startswith("/parent"):
            # the same origin, or another one (localhost against 127.0.0.1) framing this page
            src = f"http://127.0.0.1:{PORT}/?frames=1" if path == "/parent-foreign.html" else "/"
            return self.send(200, PARENT.format(src=src).encode(), "text/html")
        f = (WEB / ("index.html" if path == "/" else path.lstrip("/"))).resolve()
        if WEB not in f.parents or not f.is_file():
            return self.send(404)
        self.send(200, f.read_bytes(), TYPES.get(f.suffix, "application/octet-stream"))

    def log_message(self, format, *args):  # noqa: A002 (the base class's name)
        pass


def count(since, until, path):
    with lock:
        return sum(1 for p, t in hits if p == path and since <= t < until)


srv = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Stub)
threading.Thread(target=srv.serve_forever, daemon=True).start()

# what the frame does in one window: its /world and /build requests (server side), and its recorder's and render loop's
# work (in the frame: the recorder calls the view's snapshot() every second, the loop asks requestAnimationFrame each frame)
COUNTERS = """() => { const v = window.__tni; if (!window.__n) { window.__n = { snap: 0, raf: 0 };
  const s = v.snapshot.bind(v); v.snapshot = () => { window.__n.snap++; return s(); };
  const r = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => { window.__n.raf++; const ms = window.__slowMs || 0;
    return ms ? setTimeout(() => r(cb), ms) : r(cb); }; }
  return { ...window.__n }; }"""


def measure(fr, secs=WINDOW_S):
    a, t0 = fr.evaluate(COUNTERS), time.time()
    time.sleep(secs)
    b, t1 = fr.evaluate(COUNTERS), time.time()
    return {"world": count(t0, t1, "/world"), "build": count(t0, t1, "/build"), "recorder": b["snap"] - a["snap"], "render": b["raf"] - a["raf"]}


def ready(pg, url, framed=True):
    pg.goto(url)
    if framed:
        pg.wait_for_selector("iframe")
    fr = pg.frames[1] if framed else pg.main_frame
    fr.wait_for_function("() => window.__tni && window.__tni.snapshot().workers.length > 0", timeout=60000)
    fr.evaluate(COUNTERS)
    return fr


def quiet(m):
    return m["world"] == 0 and m["build"] == 0 and m["recorder"] == 0 and m["render"] == 0


def running(m):
    # (at least one world a second: the stub pushes one every 250 ms; paused is 0)
    return m["world"] >= WINDOW_S and m["build"] >= 1 and m["recorder"] >= WINDOW_S - 2 and m["render"] >= RENDER_ALIVE


try:
    with sync_playwright() as p:
        b = launch_browser(p)
        pg = b.new_page(viewport={"width": 1280, "height": 720})
        errors = []
        pg.on("pageerror", lambda e: errors.append(str(e)))

        fr = ready(pg, f"http://127.0.0.1:{PORT}/parent.html")
        shown = measure(fr)
        print("  shown:", shown)
        check(running(shown), "framed: shown, worlds come, it checks the build, records and draws", shown)
        pg.evaluate("() => document.querySelector('iframe').contentWindow.postMessage({ tni: 'pause' }, location.origin)")
        time.sleep(0.6)     # a poll already in flight may land
        paused = measure(fr)
        print("  paused:", paused)
        check(quiet(paused), "framed: paused, no world pushed, no /build, no recording, no drawing", paused)
        t = time.time()
        pg.evaluate("() => document.querySelector('iframe').contentWindow.postMessage({ tni: 'resume' }, location.origin)")
        end = t + 5
        while time.time() < end and not count(t, time.time() + 1, "/world/stream"):
            time.sleep(0.01)
        with lock:
            first = next((at for pth, at in hits if pth == "/world/stream" and at >= t), None)
        lag = None if first is None else round(first - t, 3)
        print("  resume to /world/stream:", lag, "s")
        check(lag is not None and lag < 0.15, "framed: resumed, the stream is opened at once", lag)
        again = measure(fr)
        print("  resumed:", again)
        check(running(again), "framed: resumed, all of it runs again", again)

        # a slow machine: every frame handed on late, so it draws under ten a second, and that is still running
        fr.evaluate("(ms) => { window.__slowMs = ms; }", SLOW_FRAME_MS)
        time.sleep(0.6)     # the frames already asked for at full speed land
        slow = measure(fr)
        fr.evaluate("() => { window.__slowMs = 0; }")
        print("  slow machine:", slow)
        # (the case counts only if it really was slow: no more frames than the delay allows, one over for the window's edge)
        check(0 < slow["render"] <= WINDOW_S * 1000 // SLOW_FRAME_MS + 1, "framed: the slow-machine case drew slowly", slow)
        check(running(slow), "framed: drawing slowly is still running", slow)

        # not the parent's origin: ignored
        fr = ready(pg, f"http://localhost:{PORT}/parent-foreign.html")
        pg.evaluate("() => document.querySelector('iframe').contentWindow.postMessage({ tni: 'pause' }, '*')")
        time.sleep(0.6)
        foreign = measure(fr)
        print("  foreign pause:", foreign)
        check(running(foreign), "framed: a pause from another origin is ignored", foreign)

        # standalone: a pause posted to itself is no parent's, and changes nothing
        fr = ready(pg, f"http://127.0.0.1:{PORT}/", framed=False)
        pg.evaluate("() => window.postMessage({ tni: 'pause' }, location.origin)")
        time.sleep(0.6)
        alone = measure(fr)
        print("  standalone, pause posted:", alone)
        check(running(alone), "standalone: a pause with no parent changes nothing", alone)

        # its own tab hidden (the visibility the browser reports, faked: a headless page is always visible)
        hide = """(h) => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
                         Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => h ? 'hidden' : 'visible' });
                         document.dispatchEvent(new Event('visibilitychange')); }"""
        pg.evaluate(hide, True)
        time.sleep(0.6)
        hidden = measure(pg.main_frame)
        print("  standalone, hidden:", hidden)
        check(quiet(hidden), "standalone: its tab hidden, it stops too", hidden)
        t = time.time()
        pg.evaluate(hide, False)
        end = t + 5
        while time.time() < end and not count(t, time.time() + 1, "/world/stream"):
            time.sleep(0.01)
        with lock:
            first = next((at for pth, at in hits if pth == "/world/stream" and at >= t), None)
        lag = None if first is None else round(first - t, 3)
        check(lag is not None and lag < 0.15, "standalone: visible again, the stream opened at once", lag)
        check(not errors, "page: no errors", errors[:3])

        # paused while it loads: the word comes before the page has set up its stream, and is still a plain rest
        pg.close()      # (its stream would count here)
        pg2 = b.new_page(viewport={"width": 1280, "height": 720})
        early = []
        pg2.on("pageerror", lambda e: early.append(str(e)))
        pg2.goto(f"http://127.0.0.1:{PORT}/parent-pausing.html")
        pg2.wait_for_selector("iframe")
        fr2 = pg2.frames[1]
        fr2.wait_for_function("() => !!window.__tni", timeout=60000)
        t = time.time()
        time.sleep(1.5)
        check(count(t, time.time(), "/world") == 0, "loaded paused: it rests, no world pushed")
        pg2.evaluate("() => { clearInterval(window.__pausing);"
                     " document.querySelector('iframe').contentWindow.postMessage({ tni: 'resume' }, location.origin); }")
        fr2.wait_for_function("() => window.__tni.snapshot().workers.length > 0", timeout=30000)
        check(True, "loaded paused: resumed, it draws the world")
        check(not early, "loaded paused: no page error", early[:3])
        b.close()
finally:
    srv.shutdown()
    srv.server_close()

print(f"{sum(results)}/{len(results)} passed")
raise SystemExit(0 if all(results) else 1)
