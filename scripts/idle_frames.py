"""HOW OFTEN THE PAGE DRAWS, IDLE AND WALKING: the live page (no fixture: a staged scene draws every frame by design) over
throwaway session logs, as scripts/e2e.py writes them, with a real gatherer, server and browser. The scene is a mostly idle
fleet: one agent at work (its call open), two idle in the cafe, three asleep (roster lanes with no session, the z's over
them). Each phase counts the frames the page drew (`window.__frames`) and the page thread's busy time (Chrome's
TaskDuration and ScriptDuration) over `--seconds`: first idle, then while one idle agent walks to a new station.

FRAMES DRAWN AGAINST FRAMES OFFERED: on a software renderer (SwiftShader) a full-size draw takes longer than a frame, so
every build draws as fast as it can and the counts can't tell a page that draws every frame from one that draws only
when the picture changes. So each phase also counts the frames the browser offered (`offered`, an animation-frame loop of
the script's own, which draws nothing), and `drawn_share` is drawn over offered; `--viewport` makes the draw small
enough to keep up with the offer.

Usage: python scripts/idle_frames.py [--repo <checkout, built>] [--seconds 30] [--bob step|smooth] [--runs 1]
                                     [--port 8788] [--agents-port 8789] [--voice-port 8793]  (never 8790 or 8792)
                                     [--viewport 1600x900]
Prints one JSON line a phase: {"run", "bob", "viewport", "phase", "seconds", "frames", "fps", "offered", "offered_per_s",
"drawn_share", "task_per_s", "script_per_s"}; the walk phase adds the walk itself, between the `since` and `arrive` the
server gave the walker (read from /world): "walk_s", "walk_offered", "walk_frames", "walk_drawn_share".
`--repo` is the checkout whose dist/ is served (default this one): the same script measures a build before a change.
A browser run: on a slot, below normal (launch_browser).
"""
import argparse
import http.server
import json
import os
import pathlib
import shutil
import subprocess
import tempfile
import threading
import time
import urllib.request

PORT, AGENTS_PORT, VOICE_PORT = 8788, 8789, 8793
NEVER = {8790: "the live server", 8792: "the live gatherer"}
"""Ports a rig must never take: the live colony's own, which a rig started on them would drive or shadow."""


def check_ports(*ports: int) -> None:
    """Refuse a live port, or the same port twice, before anything starts."""
    for p in ports:
        if p in NEVER:
            raise SystemExit(f"port {p} is {NEVER[p]}: never a rig's")
    if len(set(ports)) != len(ports):
        raise SystemExit(f"the ports must differ: {ports}")
SETTLE_S = 40          # past the idle grace (30 s): the idle agents have left their floors for the cafe before counting
SLEEPERS = ["altair", "deneb", "mira"]


def iso(t):
    return time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(t))


def scene(tmp: pathlib.Path):
    """The throwaway repo and logs, and a writer of one more call for an agent: (the logs folder, call(name, tool, **input))."""
    code = tmp / "shop-api"
    (code / "src").mkdir(parents=True)
    subprocess.run(["git", "init", "-q", str(code)], check=True)
    projects = tmp / "cfg" / "projects" / "p"
    projects.mkdir(parents=True)

    def call(name, tool, **inp):
        with open(projects / f"{name}-session.jsonl", "a", encoding="utf-8") as f:
            for rec in ({"type": "agent-name", "agentName": name},
                        {"type": "assistant", "timestamp": iso(time.time()), "cwd": str(code),
                         "message": {"usage": {"output_tokens": 50}, "content": [{"type": "tool_use", "name": tool, "input": inp}]}}):
                f.write(json.dumps(rec) + "\n")

    call("vega", "Bash", command="npm run build")                       # (open: no result follows, so vega stays at work)
    call("rigel", "Read", file_path=str(code / "src" / "pay.py"))
    call("draco", "Read", file_path=str(code / "src" / "cart.py"))
    return code, call


def serve_voice(lanes):
    """A stand-in for Command Bridge's /status: its lanes are the roster, so a lane with no session sleeps."""
    body = json.dumps({"lane": "vega", "lanes": lanes, "liaisons": {}, "lane_states": {}, "speech_pending": 0}).encode()

    class Voice(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)

        def log_message(self, format, *args):
            pass

    vs = http.server.ThreadingHTTPServer(("127.0.0.1", VOICE_PORT), Voice)
    threading.Thread(target=vs.serve_forever, daemon=True).start()
    return vs


def stand_in(folder: pathlib.Path, body: str):
    """A command-bridge that answers `body`: a .cmd on Windows, a sh script elsewhere (voice.ts runs the one its system has)."""
    if os.name == "nt":
        (folder / "command-bridge.cmd").write_text(f"@echo {body}\n")
    else:
        (folder / "command-bridge").write_text(f"#!/bin/sh\necho '{body}'\n")
        (folder / "command-bridge").chmod(0o755)


def walk_of(world: dict, lane: str, file: str):
    """The walk `lane` was given to the station of `file` in a /world document: (since, arrive), or None before it."""
    for a in world.get("agents", []):
        at = a.get("at")
        if a.get("lane") == lane and isinstance(at, dict) and str(at.get("station", "")).endswith(file):
            return a["since"], a["arrive"]
    return None


def in_window(ticks, t0: float, t1: float):
    """Frames offered and drawn between `t0` and `t1` (epoch s), from the offered loop's ticks [[t, frames drawn so far]]."""
    inside = [(t, f) for t, f in ticks if t0 <= t <= t1]
    if len(inside) < 2:
        return {"walk_s": round(t1 - t0, 3), "walk_offered": len(inside), "walk_frames": 0, "walk_drawn_share": None}
    drawn = inside[-1][1] - inside[0][1]
    return {"walk_s": round(t1 - t0, 3), "walk_offered": len(inside) - 1, "walk_frames": drawn,
            "walk_drawn_share": round(drawn / (len(inside) - 1), 4)}


def in_page_window(ticks, set_at: float, arrived: float):
    """Frames offered and drawn while the PAGE walked the agent: from the frame that set the walk off (`set`, the page clock)
    to the one it arrived in (`at`), from ticks [[t, frames drawn so far, page clock of the last frame drawn]]. The server's
    window opens before the page can know of the walk (its next world read), so frames offered then show nobody walking
    whatever the loop does; this one counts only the frames that could show the walk."""
    inside = [(f, p) for _, f, p in ticks if p is not None and set_at <= p <= arrived]
    if len(inside) < 2:
        return {"page_walk_offered": len(inside), "page_walk_frames": 0, "page_walk_drawn_share": None}
    drawn = inside[-1][0] - inside[0][0]
    return {"page_walk_offered": len(inside) - 1, "page_walk_frames": drawn,
            "page_walk_drawn_share": round(drawn / (len(inside) - 1), 4)}


def count(page, cdp, seconds, walk=None, ticks=None):
    """Frames drawn and the page thread's busy seconds over `seconds`, from now. `walk` (port, lane, file): also the frames
    drawn against those offered while that agent walks to that file's station, between the `since` and `arrive` the server
    gave it (read from /world as the phase runs). `ticks` (file, run, bob): append that walk's offers to the file as one
    JSON line, stamped with the run and the bob mode, so a file several runs wrote says which line came from which."""
    def metrics():
        return {m["name"]: m["value"] for m in cdp.send("Performance.getMetrics")["metrics"]}
    (f0, o0), m0, t0 = page.evaluate("[window.__frames, window.__offered]"), metrics(), time.monotonic()
    span = None
    if walk:
        port, lane, file = walk
        while time.monotonic() - t0 < seconds:
            if span is None:
                try:
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}/world", timeout=2) as r:
                        span = walk_of(json.loads(r.read()), lane, file)
                except OSError:
                    pass
            time.sleep(0.1)
    else:
        time.sleep(seconds)
    (f1, o1), m1, t1 = page.evaluate("[window.__frames, window.__offered]"), metrics(), time.monotonic()
    dt = t1 - t0
    out = {"seconds": round(dt, 2), "frames": f1 - f0, "fps": round((f1 - f0) / dt, 2),
           "offered": o1 - o0, "offered_per_s": round((o1 - o0) / dt, 2), "drawn_share": round((f1 - f0) / max(1, o1 - o0), 4),
           "task_per_s": round((m1["TaskDuration"] - m0["TaskDuration"]) / dt, 4),
           "script_per_s": round((m1["ScriptDuration"] - m0["ScriptDuration"]) / dt, 4)}
    if walk:
        offers = page.evaluate("window.__ticks")
        out.update(in_window([t[:2] for t in offers], *span) if span else {"walk_s": None})
        lane = walk[1]
        arrived = [a for a in page.evaluate("window.__tni.takeArrivals()") if a.get("lane") == lane and a.get("set") is not None]
        out.update(in_page_window(offers, arrived[-1]["set"], arrived[-1]["at"]) if arrived else {"page_walk_offered": None})
        if ticks and arrived:
            path, n, bob = ticks
            with open(path, "a", encoding="utf-8") as fh:
                fh.write(json.dumps({"run": n, "bob": bob,
                                     **walk_ticks(offers, arrived[-1]["set"], arrived[-1]["at"])}) + "\n")
    return out


def walk_ticks(ticks, set_at: float, arrived: float, margin: float = 0.5):
    """PURE. Every offer the browser made over the page's walk window (and `margin` s either side), as [time, frames
    drawn so far, page clock], with how many offers inside the window itself brought no new frame: a tick whose drawn
    count did not rise is a frame the page skipped; a long gap between ticks is an offer the renderer never made."""
    near = [t for t in ticks if t[2] is not None and set_at - margin <= t[2] <= arrived + margin]
    inside = [t for t in near if set_at <= t[2] <= arrived]
    skipped = sum(1 for p, q in zip(inside, inside[1:]) if q[1] == p[1])
    return {"set": set_at, "at": arrived, "offers_inside": max(0, len(inside) - 1), "skipped_inside": skipped, "ticks": near}


# (the frames the browser offers: a loop of our own that draws nothing, started before the page's script, each tick kept
# with the time and the page's drawn count then, so a walk's window can be counted after)
OFFERED = ("window.__offered = 0; window.__ticks = []; (function tick() { window.__offered++; "
           "window.__ticks.push([Date.now() / 1000, window.__frames || 0, window.__t ?? null]); requestAnimationFrame(tick); })();")


def run(repo: pathlib.Path, seconds: float, bob: str, n: int, viewport: tuple[int, int] = (1600, 900),
        ticks_out: str | None = None):
    # (imported here, not at the top: the counting above is tested without a browser installed)
    from playwright.sync_api import sync_playwright

    from browser_low import launch_browser
    homes = pathlib.Path(tempfile.gettempdir()) / "tni-idle-frames"
    homes.mkdir(exist_ok=True)
    tmp = pathlib.Path(tempfile.mkdtemp(dir=homes))
    code, call = scene(tmp)
    vs = serve_voice(["vega", "rigel", "draco", *SLEEPERS])
    stub = tmp / "bin"
    stub.mkdir()
    stand_in(stub, json.dumps({"url": f"http://127.0.0.1:{VOICE_PORT}/?token=x"}))
    node, git = shutil.which("node"), shutil.which("git")
    if not node or not git:
        raise SystemExit("idle_frames needs node and git on PATH")
    git_dir = str(pathlib.Path(git).parent)
    # (Windows' own folder from the system's word for it, SystemRoot, or else the system drive's Windows folder)
    sys_root = os.environ.get("SystemRoot") or os.path.join(os.environ.get("SystemDrive", "C:") + os.sep, "Windows")
    sys_dirs, sys_env = ([os.path.join(sys_root, "System32")], {"SystemRoot": sys_root}) \
        if os.name == "nt" else (["/usr/local/bin", "/usr/bin", "/bin"], {})
    env = {"TNI_CLAUDE_DIRS": str(tmp / "cfg"), "PATH": os.pathsep.join([str(stub), git_dir, *sys_dirs]), **sys_env,
           "USERPROFILE": str(tmp), "HOME": str(tmp), "TNI_AGENTS_PORT": str(AGENTS_PORT), "TNI_SOURCE": "contract"}
    # (the gatherer first, on a port of our own, so the server's own start of one exits at once; each started when it prints)
    gatherer = subprocess.Popen([node, str(repo / "dist" / "agents.js")], env=env, stdout=subprocess.PIPE, text=True)
    if gatherer.stdout:
        gatherer.stdout.readline()
    srv = subprocess.Popen([node, str(repo / "dist" / "main.js"), "--port", str(PORT)], env=env, stdout=subprocess.PIPE, text=True)
    if srv.stdout:
        srv.stdout.readline()
    out = []
    try:
        with sync_playwright() as pw:
            b = launch_browser(pw)
            page = b.new_page(viewport={"width": viewport[0], "height": viewport[1]})
            page.add_init_script(OFFERED)
            # (the picture record on, as on the owner's page: its capture every 5 s draws too)
            page.goto(f"http://127.0.0.1:{PORT}/" + ("?bob=smooth" if bob == "smooth" else ""))
            page.wait_for_function("window.__ready === true", timeout=120_000)
            cdp = page.context.new_cdp_session(page)
            cdp.send("Performance.enable")
            time.sleep(SETTLE_S)
            size = f"{viewport[0]}x{viewport[1]}"
            out.append({"run": n, "bob": bob, "viewport": size, "phase": "idle", **count(page, cdp, seconds)})
            # (rigel, idle in the cafe, gets a call on another file: it walks to that station)
            call("rigel", "Edit", file_path=str(code / "src" / "ship.py"), new_string="x")
            out.append({"run": n, "bob": bob, "viewport": size, "phase": "walk",
                        **count(page, cdp, seconds, (PORT, "rigel", "ship.py"), (ticks_out, n, bob) if ticks_out else None)})
            b.close()
    finally:
        for p in (srv, gatherer):
            p.kill(); p.wait()
        vs.shutdown(); vs.server_close()
        shutil.rmtree(tmp, ignore_errors=True)
    return out


def main(argv: list[str] | None = None):
    global PORT, AGENTS_PORT, VOICE_PORT
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=str(pathlib.Path(__file__).resolve().parents[1]))
    ap.add_argument("--seconds", type=float, default=30)
    ap.add_argument("--bob", choices=["smooth", "step"], default="step",
                    help="the page's default is step; smooth asks the page for &bob=smooth")
    ap.add_argument("--runs", type=int, default=1)
    ap.add_argument("--viewport", default="1600x900", help="the page's size, WIDTHxHEIGHT")
    ap.add_argument("--port", type=int, default=PORT, help="the rig's server")
    ap.add_argument("--agents-port", type=int, default=AGENTS_PORT, help="the rig's gatherer")
    ap.add_argument("--voice-port", type=int, default=VOICE_PORT, help="the stub voice server")
    ap.add_argument("--ticks", default=None,
                    help="append each walk's offers, frame by frame, to this file, one line a walk with its run and bob")
    a = ap.parse_args(argv)
    check_ports(a.port, a.agents_port, a.voice_port)
    PORT, AGENTS_PORT, VOICE_PORT = a.port, a.agents_port, a.voice_port
    w, h = (int(v) for v in a.viewport.lower().split("x"))
    viewport = (w, h)
    for n in range(1, a.runs + 1):
        for row in run(pathlib.Path(a.repo), a.seconds, a.bob, n, viewport, ticks_out=a.ticks):
            print(json.dumps(row), flush=True)


if __name__ == "__main__":
    main()
