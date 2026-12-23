"""The whole thing, end to end, on its own ports with nothing faked inside the product: a throwaway repo and throwaway
session logs written the way Claude Code writes them, the real server built from dist/, a real browser, and a stub
voice server standing in for Command Bridge (never the live one). The machine's own tools and command-bridge are out of
PATH (a stub command-bridge stands in).

Usage: python scripts/e2e.py [--shots <dir>]
       python scripts/e2e.py --walker <N> [--load <K>]   the meeting-walker scenario alone, N times, beside K processes
                                                       that each keep a core busy (to catch its rare failure under load)
       python scripts/e2e.py --trio [--load <K>]         the server alone, no browser: where the three agents with a call
                                                       open stand, second by second (to catch "the whole crew at coffee")
       python scripts/e2e.py --hand                      the hand-up scene alone (it also runs last in a whole run)
"""
import http.client
import http.server
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request

from playwright.sync_api import sync_playwright

from browser_low import launch_browser
from e2e_waits import RECORDER, Workers, first_at, frames_to_move, holds, no_chase, setoff_split, stale_worlds
from scene import Scene

REPO = pathlib.Path(__file__).resolve().parents[1]
PORT, VOICE_PORT = 8799, 8791
shots = sys.argv[sys.argv.index("--shots") + 1] if "--shots" in sys.argv else None
walker_n = int(sys.argv[sys.argv.index("--walker") + 1]) if "--walker" in sys.argv else 0
load_n = int(sys.argv[sys.argv.index("--load") + 1]) if "--load" in sys.argv else 0
trio = "--trio" in sys.argv
# how long --trio watches the three: past the page's own 30 s wait for them, which is what times out when it hits
TRIO_S = 45
# an agent leaves its station no sooner than this after its last call: the idle grace (src/server/model.ts IDLE_GRACE_S,
# 30 s), less two samples of slack
LEAVE_S = 29
# the walker gate's bound, ruling A: the page shows a meeting this soon after /world makes it. The
# stage stamps measured 0.77 s from /world (5.97 s) to the page (6.74 s), one run, no load
PAGE_MEET_S = 2
results = []


def check(ok, name, detail=""):
    results.append(bool(ok))
    print(("PASS  " if ok else "FAIL  ") + name + ("" if ok else f"   {detail}"))


def iso(t):
    return time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(t))


# (a home outside %TEMP% and outside every repo: once the walker loop's gatherer had its agents.json rename refused for
# 7.7 s under load in %TEMP%, where each just-written file is scanned, and none in a run with its home elsewhere; a home
# inside the repo's .vitest/ made the repo itself a floor, so it sits beside the repo, never in it)
HOMES = REPO.parent / ".tni-e2e-tmp"
HOMES.mkdir(parents=True, exist_ok=True)
tmp = pathlib.Path(tempfile.mkdtemp(prefix="tni-e2e-", dir=HOMES))
code, vault = tmp / "shop-api", tmp / "notes"
for d, sub in ((code, "src"), (code, "tests"), (vault, ".obsidian")):
    (d / sub).mkdir(parents=True, exist_ok=True)
for d in (code, vault):
    subprocess.run(["git", "init", "-q", str(d)], check=True)
# (the shop's branch named the way a person types one, so the repo state is seen never to carry it; and the file vega
# edits really there, untracked in a repository with no commit yet)
subprocess.run(["git", "-C", str(code), "symbolic-ref", "HEAD", "refs/heads/zebra-typed-branch"], check=True)
(code / ".gitignore").write_text("scratch/\n")
(code / "src" / "pay.py").write_text("x\n")
(vault / "Idea.md").write_text("---\ntags: [concept]\n---\n")
projects = tmp / "cfg" / "projects" / "p"
projects.mkdir(parents=True)


class Log:
    def __init__(self, name, cwd, named=True, folder=None):
        self.path = (folder or projects) / f"{name}-session.jsonl"
        self.cwd = str(cwd)
        if named:
            self.say({"type": "agent-name", "agentName": name})

    def say(self, rec):
        with open(self.path, "a", encoding="utf-8") as f:
            f.write(json.dumps(rec) + "\n")

    def tool(self, name, call_id=None, **inp):
        # (a call with an id stays open until a result names it: none of the main world's has one, so none is ever open)
        use = {"type": "tool_use", "name": name, "input": inp, **({"id": call_id} if call_id else {})}
        self.say({"type": "assistant", "timestamp": iso(time.time()), "cwd": self.cwd,
                  "message": {"usage": {"output_tokens": 50}, "content": [use]}})


vega, rigel, draco = Log("vega", code), Log("rigel", code), Log("draco", vault)
vega.say({"type": "user", "timestamp": iso(time.time()), "message": {"content": "fix the checkout, password hunter2"}})
vega.tool("Edit", file_path=str(code / "src" / "pay.py"), new_string="x" * 4000)
# OUTSIDE EVERY REPO: THE SCRATCH FLOOR, BY AN AGENT OF ITS OWN. It was vega's second call, straight after her edit: the long
# edit's hold kept her at pay.py in /state, as it should (a short write does not end a long edit's hold), so where she stood
# said nothing about scratch; and the page checks below need her at pay.py. lyra does nothing else, so her place is the box
lyra = Log("lyra", code)
lyra.tool("Write", file_path=str(tmp / "scratchpad" / "note.py"), content="x")
rigel.tool("Bash", command="git status --short --secret-flag-hunter2")
draco.tool("Read", file_path=str(vault / "Idea.md"))
# A SESSION NOBODY NAMED, as every session of a stranger's fleet is: the world names it for its folder and gives it a cast
# character to be drawn as, its face (src/server/faces.ts). It runs the command rigel runs, so it adds no floor and no station
CAST_NAMES = {"vega", "rigel", "draco", "lyra", "mira"}
stranger = Log("stranger", code, named=False)
stranger.tool("Bash", command="git status")
# A SESSION THAT HAS EXITED, so the bar's sleepers counter is judged holding one: it read the vault's concept note (no floor
# or station of its own) and its harness wrote its exit record going down, so it sleeps
mira = Log("mira", vault)
mira.tool("Read", file_path=str(vault / "Idea.md"))
mira.say({"type": "cost-state"})
os.utime(projects, None)
logged_t = time.time()     # (the trio's calls are in their logs from here, each open: no result follows)

voice = {"lane": "vega", "speech_pending": 0, "user_speaking": False, "liaisons": {"vega": []}, "lane_states": {"vega": "idle"}}


class Voice(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        body = json.dumps(voice).encode()
        self.send_response(200); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)

    def log_message(self, *a):
        pass


vs = http.server.ThreadingHTTPServer(("127.0.0.1", VOICE_PORT), Voice)
threading.Thread(target=vs.serve_forever, daemon=True).start()
voice_hung = voice_stopped = False


def hang_voice():
    """The voice stub hung, once: its serve_forever loop stopped, its port still bound, so an ask connects and nothing
    answers (a voice server that hangs)."""
    global voice_hung
    if voice_hung:
        return
    voice_hung = True
    vs.shutdown()


def stop_voice():
    """The voice stub, stopped once: hung first if it isn't, then its socket closed, so an ask is refused (a voice server that
    crashed). Always its loop before its socket (--walker left by sys.exit past the voice-loss
    check, so the finally closed the socket under a loop still selecting on it, and every walker run ended in WinError 10038
    after its result)."""
    global voice_stopped
    if voice_stopped:
        return
    hang_voice()
    voice_stopped = True
    vs.server_close()


def system_part() -> tuple[list[str], dict[str, str]]:
    """The system's own folders for PATH and what a process needs from it (spec 006 FR6(e)): on Windows System32, and
    SystemRoot, without which node can't open a socket; anywhere else the three folders every POSIX system has, where sh
    is, which the command-bridge stub runs under."""
    if os.name == "nt":
        root = os.environ.get("SystemRoot", "C:\\Windows")
        return [os.path.join(root, "System32")], {"SystemRoot": root}
    return ["/usr/local/bin", "/usr/bin", "/bin"], {}


def write_stub(folder: pathlib.Path, body: str) -> None:
    """A command-bridge that answers `body`: a .cmd launcher on Windows, a sh script elsewhere (voice.ts runs the one its
    system has)."""
    if os.name == "nt":
        (folder / "command-bridge.cmd").write_text(f"@echo {body}\n")
    else:
        (folder / "command-bridge").write_text(f"#!/bin/sh\necho '{body}'\n")
        (folder / "command-bridge").chmod(0o755)


stub = tmp / "bin"
stub.mkdir()
write_stub(stub, json.dumps({"url": f"http://127.0.0.1:{VOICE_PORT}/?token=x"}))

node = shutil.which("node")
git_dir = str(pathlib.Path(shutil.which("git")).parent)
sys_dirs, sys_env = system_part()
env = {"TNI_CLAUDE_DIRS": str(tmp / "cfg"), "PATH": os.pathsep.join([str(stub), git_dir, *sys_dirs]), **sys_env, "USERPROFILE": str(tmp), "HOME": str(tmp),
       # (spec 005 stage 4b, B3: TNI here reads agent state only from the gatherer's contract, whatever the live setting)
       "TNI_AGENTS_PORT": "8798", "TNI_SOURCE": "contract", "TNI_HERDR": "off"}


# A HAND UP, IN A SCENE OF ITS OWN (agent-bar.ts's raised hand): only herdr raises one, a pane blocked on a permission
# prompt with a call of the agent's own open (fold.ts). Once herdr is read, a lane it has no pane for is closed, so the main
# world, which runs on its logs alone, can't hold one without herdr's word for every lane. So: a made-up home with one
# agent, nova, whose call is open, the stand-in herdr (scripts/herdr_standin.mjs) saying its pane is blocked, the page's bar
# read, and the scene torn down on every way out (scripts/scene.py). On the main world's ports, once they are free: run
# last in a whole run, or alone with --hand.
HAND_BODY = """
const a = process.argv.slice(2);
if (a[0] === "pane" && a[1] === "list") process.stdout.write(JSON.stringify({ result: { panes: [
  { pane_id: "p1", agent: "claude", label: "nova", agent_status: "blocked" }] } }));
else process.stdout.write("");
process.exit(0);
"""


HAND_HOLD_S = 4      # longer than the bar's own wait for its mark would need, so a hand that falls is seen falling


def hand_scene(after=()):
    """The scene, once every process in `after` (the main world's server and gatherer) has ended."""
    for p in after:
        p.wait(timeout=30)
    url = f"http://127.0.0.1:{PORT}/"
    with Scene(HOMES, prefix="tni-e2e-hand-") as s:
        s.need_free(PORT, 8798)
        work = s.home / "notes"
        (work / ".obsidian").mkdir(parents=True)
        folder = s.home / "cfg" / "projects" / "p"
        folder.mkdir(parents=True)
        nova = Log("nova", work, folder=folder)
        nova.tool("Bash", call_id="toolu_hand_1", command="git status")
        body = s.home / "herdr-body.js"
        body.write_text(HAND_BODY, encoding="utf-8")
        # (node copied once into a cache beside the homes, on their volume, and linked from there each run)
        made = json.loads(subprocess.run([node, str(REPO / "scripts" / "herdr_standin.mjs"), str(s.home / "herdr-bin"), str(body),
                                          str(HOMES / "herdr-cache")], capture_output=True, text=True, check=True).stdout)
        print(f"  hand scene: the stand-in herdr {made['how']}")
        env2 = {"TNI_CLAUDE_DIRS": str(s.home / "cfg"), "PATH": os.pathsep.join([made["dir"], git_dir, *sys_dirs]), **sys_env,
                "USERPROFILE": str(s.home), "HOME": str(s.home), "TNI_AGENTS_PORT": "8798", "TNI_SOURCE": "contract",
                "TNI_HERDR": "on", "TNI_BRIDGE": "off", **made["env"]}
        s.start([node, str(REPO / "dist" / "agents.js")], env2, ready=True)
        s.start([node, str(REPO / "dist" / "main.js"), "--port", str(PORT)], env2, ready=True)
        # THE HAND HELD, NOT ONCE: a hand that rises for a moment and falls (its call closed, so nothing keeps it up) read true
        # on its first sample, while the bar, read later, showed it down. Once up, every sample over HAND_HOLD_S must say so
        def nova_waiting():
            try:
                wd = json.load(urllib.request.urlopen(url + "world?peek=1", timeout=10))
                return next((a["waiting"] for a in wd.get("agents", []) if a.get("lane") == "nova"), None)
            except (OSError, ValueError, http.client.HTTPException):
                return None
        up, end = None, time.time() + 30
        while time.time() < end and up is not True:
            up = nova_waiting()
            time.sleep(0.5)
        held = [up]
        if up is True:
            end = time.time() + HAND_HOLD_S
            while time.time() < end:
                time.sleep(0.5)
                held.append(nova_waiting())
        check(up is True and all(h is True for h in held),
              "hand scene: /world raises nova's hand on herdr's blocked pane with its call open, and holds it", held)
        with sync_playwright() as p:
            b = launch_browser(p)
            try:
                pg = b.new_page(viewport={"width": 1280, "height": 800})
                pg.goto(url)
                mark, end = None, time.time() + 30
                while time.time() < end and mark != "hand":
                    mark = pg.evaluate("() => document.querySelector('#roster button[aria-label=\"Follow nova\"]')?.dataset.mark ?? null")
                    time.sleep(0.3)
                check(mark == "hand", "hand scene: the bar marks nova's face with the raised hand", mark)
            finally:
                b.close()
    check(s.gone(), "hand scene: torn down, its programs ended, its home removed and both ports free again")


if "--hand" in sys.argv:
    # (the scene alone: the main world's logs were written above, and nothing of it was started but the voice stub)
    stop_voice()
    try:
        hand_scene()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print(f"{sum(results)}/{len(results)} passed")
    sys.exit(0 if all(results) else 1)

# the server starts a gatherer if none runs, detached: one of our own on a test port first, so the server's exits at once
# and none outlives this run
gatherer = subprocess.Popen([node, str(REPO / "dist" / "agents.js")], env=env, stdout=subprocess.PIPE, text=True)
gatherer.stdout.readline()
srv = subprocess.Popen([node, str(REPO / "dist" / "main.js"), "--port", str(PORT)], env=env, stdout=subprocess.PIPE, text=True)
srv.stdout.readline()
URL = f"http://127.0.0.1:{PORT}/"
# (each a core kept busy, killed in the `finally` below: the load three earlier failures ran under)
busy = [subprocess.Popen([sys.executable, "-c", "while True: pass"]) for _ in range(load_n)]


def state(deadline_s=30):
    """/state, asked again until it answers: one slow answer under load is no failure (one 10 s timeout ended the
    walker loop after its first run). Past `deadline_s` it fails by name, with the last error."""
    end, last = time.time() + deadline_s, None
    while True:
        try:
            return json.load(urllib.request.urlopen(URL + "state", timeout=10))
        except (OSError, ValueError, http.client.HTTPException) as e:     # (a timeout, a reset connection, a cut-off body)
            last = e
        if time.time() > end:
            raise RuntimeError(f"/state gave no answer for {deadline_s} s: {last!r}")
        time.sleep(0.5)


TRIO = {"vega": "pay.py", "rigel": "git", "draco": "Idea.md"}


def trio_watch():
    """THE WHOLE CREW AT COFFEE (seen in about one end-to-end run in ten: the page draws the three at the cafe and its 30 s
    wait for "an edit puts vega / a git command puts rigel / a read puts draco" times out). The server's side of it, with no
    browser: for TRIO_S, twice a second, what /agents (the document), /world (what the page draws from) and /state say of
    each of the three. Each change is printed with its second, counted from when the calls were logged.
    WHAT IT FOUND, its first run: nothing is lost. A call with no result is not open to the document; 20 s after it the
    document says idle (work that old is not working), and 30 s after it /world sends all three for coffee (the idle grace),
    every run. The page's wait for the three raced those 30 s and lost when the start was slow. So the cafe is no failure
    here: RED only when /world never has one at its station, or sends it away sooner than the grace (LEAVE_S)."""
    def get(route):
        r = urllib.request.urlopen(URL + route, timeout=10)
        return r.headers.get("X-TNI-Source"), json.load(r)

    def short(x):
        return x if isinstance(x, str) or x is None else ("bed" if "bed" in x else str(x.get("station") or x.get("file") or x.get("machine") or x)[-28:])

    last, away, first_doc = {}, {l: [] for l in TRIO}, None
    placed: dict[str, float | None] = {l: None for l in TRIO}
    end = time.time() + TRIO_S
    while time.time() < end:
        now = round(time.time() - logged_t, 1)
        try:
            a_src, agents = get("agents")
            w_src, world = get("world?peek=1")
            st = state(5)
        except (OSError, ValueError, http.client.HTTPException, RuntimeError) as e:
            row = ("no answer", str(e)[:60])
            if last.get("_") != row:
                print(f"  {now:5.1f} s  {row}")
                last["_"] = row
            time.sleep(0.5)
            continue
        if first_doc is None:
            first_doc = now
            print(f"  first documents {now} s after the calls were logged (sources: /agents {a_src}, /world {w_src}, fallback {world.get('fallback')})")
        for lane, want in TRIO.items():
            rec = next((a for a in agents.get("agents", []) if a.get("lane") == lane), None)
            wa = next((a for a in world.get("agents", []) if a.get("lane") == lane), None)
            sw = next((w for w in st.get("workers", []) if w.get("name") == lane), None)
            doing = (rec or {}).get("doing") or {}
            row = (a_src, w_src, world.get("fallback"),
                   None if rec is None else (rec.get("up"), rec.get("activity"), short(doing.get("target") or doing.get("command")), doing.get("open")),
                   None if wa is None else (short(wa.get("at")), (wa.get("action") or {}).get("kind"), wa.get("hold"), wa.get("thinking")),
                   None if sw is None else short(sw.get("at")))
            if last.get(lane) != row:
                print(f"  {now:5.1f} s  {lane:6} sources {row[0]}/{row[1]} fallback {row[2]}  document(up, activity, doing, open) {row[3]}  world(at, action, hold, thinking) {row[4]}  state at {row[5]}")
                last[lane] = row
            at = None if wa is None else wa.get("at")
            if at == "cafe" or (isinstance(at, dict) and "bed" in at):
                away[lane].append(now)
            elif isinstance(at, dict) and want in str(at.get("station", "")) and placed[lane] is None:
                placed[lane] = now
        time.sleep(0.5)
    for lane, want in TRIO.items():
        check(placed[lane] is not None, f"trio: /world puts {lane} at {want} within {TRIO_S} s", "never")
        early = [t for t in away[lane] if t < LEAVE_S]
        check(not early, f"trio: /world keeps {lane} at its station for the idle grace, {LEAVE_S} s from its call at the least", f"away at {early[:5]} s")
    print(f"  trio: first documents at {first_doc} s; placed at {placed}; first away at { {l: (a[0] if a else None) for l, a in away.items()} }; beside {load_n} busy processes")


try:
    if trio:
        trio_watch()
        print(f"{sum(results)}/{len(results)} passed")
        sys.exit(0 if all(results) else 1)
    for _ in range(40):
        s = state()
        if s.get("voice") and {w["name"] for w in s["workers"]} >= {"vega", "rigel", "draco", "lyra"}:
            break
        time.sleep(0.5)
    raw = json.dumps(s)
    check({f["repo"] for f in s["floors"]} == {"shop-api", "notes", "$ commands", "~ scratch"}, "server: real logs make a floor per repo, a small command the shared floor, and a file outside every repo the scratch floor", [f["repo"] for f in s["floors"]])
    check([m["id"] for m in next(f for f in s["floors"] if f["repo"] == "$ commands")["machines"]] == ["git"], "server: a command with few subcommands is one station, named for it")
    check("hunter2" not in raw, "server: no prompt or command text reaches /state")
    check(s["voice"] == {"live": "vega", "speakers": [], "heSpeaks": False, "leads": ["vega"]}, "server: the voice link reads a running voice server, and its leads", s["voice"])
    shop = next(f for f in s["floors"] if f["repo"] == "shop-api")
    lw = next(w for w in s["workers"] if w["name"] == "lyra")
    pad = next(f for f in s["floors"] if f["repo"] == "~ scratch")
    check([o["id"] for o in shop["objects"]] == ["src/pay.py"] and [o["id"].rsplit("/", 1)[-1] for o in pad["objects"]] == ["note.py"]
          and (lw["at"] or {}).get("floor") == "~ scratch" and (lw["at"] or {}).get("file") == "note.py",
          "server: scratch outside every repo is a box on the scratch floor, never an object of a repo, and the agent stands at it", (shop["objects"], pad["objects"], lw["at"]))
    notes = next(f for f in s["floors"] if f["repo"] == "notes")
    # A NOTES VAULT IS A REPO LIKE ANY OTHER (JJ: "it shouldn't be types, it should be file names"): its note is
    # a station by its file type, a doc, no longer by its note type
    check([(o["id"], o["kind"]) for o in notes["objects"]] == [("Idea.md", "docs")], "server: a vault shows the stations in use", notes["objects"][:2])
    bad = urllib.request.Request(URL + "..%2f..%2fpackage.json")
    try:
        code_ = urllib.request.urlopen(bad, timeout=5).status
    except urllib.error.HTTPError as e:
        code_ = e.code
    check(code_ in (403, 404), "server: a path can't climb out of the web folder", code_)
    # (spec 005 stage 4b, B3: what the page draws here is the contract's, never agents.json's fallback)
    # (until the follower is current, about 2 s, both answer 200 from the file and say so: wait for the contract, not
    # for any answer; an e2e that took the first answer passed 31 of 33)
    srcs = []
    for _ in range(20):     # (a 503 while its follower catches up on the stream: seconds)
        try:
            srcs = [urllib.request.urlopen(URL + r, timeout=10).headers.get("X-TNI-Source") for r in ("agents", "world")]
            if srcs == ["contract", "contract"]:
                break
            time.sleep(0.5)
        except urllib.error.HTTPError as e:
            srcs = [e.code, e.headers.get("X-TNI-Source")]
            time.sleep(0.5)
        except urllib.error.URLError as e:     # (not listening yet, or a reset: retried too)
            srcs = [str(e.reason)]
            time.sleep(0.5)
    check(srcs == ["contract", "contract"], "server: /agents and /world answer from the gatherer's contract", srcs)
    # OVERLAY 9'S REPO STATE FROM REAL GIT (src/server/gitstate.ts): the shop's worktree read once the reader has met it, its
    # edited file marked untracked (a repository with no commit), its counts on the floor, and its branch's name nowhere
    gs, graw = {}, ""
    for _ in range(40):
        try:
            wd = json.load(urllib.request.urlopen(URL + "world?peek=1", timeout=10))
            gs, graw = (wd.get("git") or {}).get("state") or {}, json.dumps(wd)
            if gs.get("stations", {}).get("shop-api|o|src/pay.py"):
                break
        except (OSError, ValueError, http.client.HTTPException):
            pass
        time.sleep(0.5)
    shop_s = gs.get("floors", {}).get("shop-api") or {}
    check(gs.get("stations", {}).get("shop-api|o|src/pay.py") == "untracked" and shop_s.get("untracked", 0) >= 2
          and shop_s.get("modified") == 0 and shop_s.get("ahead") == 0 and shop_s.get("behind") == 0,
          "server: /world marks a dirty station and counts the floor's dirty files, from the worktree's own git status", gs)
    check("zebra-typed-branch" not in graw, "server: the repo state never carries a branch's name")
    # (the same in /world, what the page draws: her station is the file's box on the scratch floor, known by a hash and its
    # name, never its path)
    lyra_at = None
    for _ in range(20):
        try:
            wd = json.load(urllib.request.urlopen(URL + "world?peek=1", timeout=10))
            lyra_at = next((a["at"] for a in wd["agents"] if a["lane"] == "lyra"), None)
            if isinstance(lyra_at, dict) and str(lyra_at.get("station", "")).endswith("/note.py"):
                break
        except (OSError, ValueError, http.client.HTTPException):
            pass
        time.sleep(0.5)
    check(isinstance(lyra_at, dict) and lyra_at.get("floor") == "~ scratch" and str(lyra_at.get("station", "")).startswith("~ scratch|o|")
          and str(lyra_at.get("station", "")).endswith("/note.py") and tmp.name not in json.dumps(lyra_at),
          "server: /world puts the agent at its scratch file's box, by its name and never its path", lyra_at)
    # (the unnamed session: in /world under a name of its own, with a face that is a cast character nobody up is)
    characters = set(json.loads((REPO / "web" / "cast" / "colony.json").read_text(encoding="utf-8"))["characters"])
    faced = None
    for _ in range(20):
        try:
            wd = json.load(urllib.request.urlopen(URL + "world?peek=1", timeout=10))
            faced = next((a for a in wd["agents"] if a["lane"] not in CAST_NAMES and not (isinstance(a["at"], dict) and "bed" in a["at"])), None)
            if faced and faced.get("face"):
                break
        except (OSError, ValueError, http.client.HTTPException):
            pass
        time.sleep(0.5)
    check(bool(faced) and faced.get("face") in characters - CAST_NAMES,
          "server: /world gives a session nobody named a cast character as its face, one no agent up is", faced and (faced["lane"], faced.get("face")))

    # (the agent bar's status: /world says working exactly for the agents whose record works or delegates; a copy never.
    # Read from one document: /agents and /world asked until both carry the same `t`)
    pair = None
    for _ in range(40):
        try:
            ad = json.load(urllib.request.urlopen(URL + "agents", timeout=10))
            wd = json.load(urllib.request.urlopen(URL + "world?peek=1", timeout=10))
            if ad.get("t") == wd.get("t"):
                pair = (ad, wd)
                break
        except (OSError, ValueError, http.client.HTTPException):
            pass
        time.sleep(0.25)
    if pair:
        rec = {a["lane"]: a["activity"] for a in pair[0]["agents"]}
        wrong = [(a["lane"], a.get("working"), rec.get(a["lane"])) for a in pair[1]["agents"]
                 if a.get("working") is not (not a.get("copy") and rec.get(a["lane"]) in ("working", "delegating"))]
        check(not wrong, "server: /world's working is true exactly for the agents whose record works or delegates", wrong)
    else:
        check(False, "server: /agents and /world at the same moment, for the working check", "never the same t in 10 s")

    with sync_playwright() as p:
        b = launch_browser(p)
        pg = b.new_page(viewport={"width": 1920, "height": 1080})
        errors = []
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and "404" not in m.text else None)
        pg.add_init_script(RECORDER)     # (every frame stamped, for the timing checks: scripts/e2e_waits.py)
        pg.goto(URL)
        pg.wait_for_function("() => window.__tni && window.__tni.snapshot().workers.length >= 3", timeout=30000)

        def workers():
            return Workers({w["lane"]: w for w in pg.evaluate("() => window.__tni.snapshot().workers")})

        def until(pred, what, timeout=30):
            end = time.time() + timeout
            while time.time() < end:
                # (a lane the page has not drawn yet is not yet, never a crash: e2e_waits.holds)
                if holds(pred, workers()):
                    return True
                time.sleep(0.25)
            print("  (timed out on", what, workers(), ")")
            return False

        # THE THREE WORK AGAIN NOW THAT THE PAGE LOOKS (about one run in ten, "the whole crew at coffee": the page drew the
        # three at the cafe and each of the waits below ran out its 30 s). Their first calls are logged before the servers
        # start, and a call is working for 20 s and its agent at its station for 30 s, by rule; a start slower than that,
        # under load or a slow browser, and they had left before the page looked. Fresh calls rest on no such race, and are
        # seen on time, so the world queues them as it does live ones. The seconds are printed every run: the first calls'
        # age when the page is up says whether the old checks would have been late
        print(f"  the page was up {time.time() - logged_t:.1f} s after the first calls were logged (the three leave for coffee at 30 s)")
        vega.tool("Edit", file_path=str(code / "src" / "pay.py"), new_string="y" * 4000)
        rigel.tool("Bash", command="git status --short")
        draco.tool("Read", file_path=str(vault / "Idea.md"))
        check(until(lambda w: w["vega"]["pose"] in ("vwrite", "fix", "draw") and not w["vega"]["walking"], "write"), "page: an edit puts vega at the source object, writing")
        check(until(lambda w: w["rigel"]["pose"] == "lever", "lever"), "page: a git command puts rigel at the git machine")
        check(until(lambda w: w["draco"]["pose"] == "vread", "read"), "page: a read puts draco at the concept station, reading")
        labels = pg.evaluate("() => window.__tni.labelsDebug().filter((l) => l.visible).map((l) => l.text)")
        check("pay.py" in labels, "page: the file's name shows while it's touched", labels)
        # (the unnamed session on the page: under its own name, drawn from its face's own sheet, which the page fetched;
        # never as a generic look)
        if faced and faced.get("face"):
            fl, ff = faced["lane"], faced["face"]
            drawn = until(lambda w: fl in w and w[fl].get("art") == ff and w[fl].get("own") is True, "the unnamed session drawn as its face")
            sheets = pg.evaluate("() => performance.getEntriesByType('resource').map((e) => e.name.split('/').pop().split('?')[0])")
            check(drawn and f"char-{ff}.webp" in sheets, "page: a session nobody named is drawn as the cast character the world gave it, from that character's sheet",
                  (workers().get(fl), [s for s in sheets if s.startswith(("char-", "workers-"))]))
        else:
            check(False, "page: a session nobody named is drawn as the cast character the world gave it, from that character's sheet", "no face in /world")

        # AC8 (spec 002): read off what's drawn, never off what the page was told. Within 1 s of /world moving rigel to a
        # station, its sprite has set off for that station's spot in the building's own geometry (its walk's goal); once it
        # stops walking, its sprite is drawn there (centre x and feet, world units, visible and textured), a seat out at most
        def drawn(lane):
            snap, d = pg.evaluate("() => [window.__tni.snapshot(), window.__tni.drawnDebug()]")
            return snap, next(w for w in snap["workers"] if w["lane"] == lane), next(x for x in d if x["lane"] == lane)

        def near_seat(x, spot):     # its seat at the station: the spot, or a SHARE_STEP (64) multiple either side
            return min(abs(x - spot["x"] - k * 64) for k in range(-3, 4)) <= 2

        # (timed from the page's own frames: this loop read /world and the page in turn, each pass two
        # round trips, so the change and the set-off were both stamped a pass late, and it failed at 1.06 s alone. Now /world
        # is read with ?peek=1, light and changing nothing the page is served, and stamped as it answers; the set-off is the
        # first frame whose walk's goal is the station's seat, from scripts/e2e_waits.py's record)
        def station_of(lane, peek=False):
            a = next(a for a in json.load(urllib.request.urlopen(URL + ("world?peek=1" if peek else "world"), timeout=10))["agents"] if a["lane"] == lane)
            return a["at"]["station"] if isinstance(a["at"], dict) and "station" in a["at"] else None

        def lag_after(lane, event):
            before = station_of(lane, peek=True)
            pg.evaluate("() => { window.__rec.s = []; window.__rec.on = true; }")
            event()
            seen, key, end = None, None, time.time() + 15
            while time.time() < end and seen is None:
                k = station_of(lane, peek=True)
                if k and k != before:
                    seen, key = time.time() * 1000, k
                time.sleep(0.02)
            if seen is None:
                pg.evaluate("() => { window.__rec.on = false; }")
                return (None, None, None), False, None
            pg.wait_for_function(f"""() => {{ const s = window.__tni.snapshot(), w = s.workers.find((w) => w.lane === '{lane}');
                                      return !w.walking && s.spots['{key}'] && s.order[w.floor] === s.spots['{key}'].on; }}""", timeout=30000)
            pg.wait_for_timeout(300)
            rec = pg.evaluate("() => { window.__rec.on = false; return window.__rec.s; }")
            snap, _, d = drawn(lane)
            spot, order = snap["spots"][key], snap["order"]
            goes = lambda w: (g := w[lane]["goal"]) is not None and order[g["floor"]] == spot["on"] and near_seat(g["x"], spot)
            setoff = first_at(rec, seen, goes)
            # HELD BY COUNTS, NOT BY A SECOND ON THE CLOCK (scripts/e2e_waits.py): the bound was 1 s, and it failed only on
            # a busy machine, where the second went on answering and drawing. The world is pushed to the page when it
            # changes, so: the page draws at most STALE_WORLDS worlds after the change without it, and no frame comes
            # between its model having the station and its sprite walking there
            stale, frames = stale_worlds(rec, seen, lane, key), frames_to_move(rec, seen, lane, key, goes)
            # (and where the time went, every run, passed or not, so the margin on this machine is always in the output)
            knows, acts = setoff_split(rec, seen, lane, key, goes)
            ts = [s["t"] for s in rec if seen <= s["t"] <= seen + (setoff if setoff is not None else 2000)]
            gap = max((b - a for a, b in zip(ts, ts[1:])), default=None)
            print(f"  set-off of {lane} to {key.split('|')[-1]}: {setoff} ms; the page knew after {knows} ms, then moved after {acts} ms; "
                  f"widest gap between frames {gap} ms over {len(ts)} frames; {stale} worlds drawn after the change without it, "
                  f"{frames} frames from knowing to moving")
            there = (d["inScene"] and d["visible"] and d["ready"] and d["ink"] > 0.01 and d["on"] == spot["on"]
                     and near_seat(d["wx"], spot) and abs(d["wb"] - (spot["y"] - 3)) <= 3)
            return (setoff, stale, frames), there, d

        # (one world may already be on its way to the page when the change is seen here)
        STALE_WORLDS = 1
        runs = [lag_after("rigel", lambda: rigel.tool("Read", file_path=str(code / "src" / "pay.py"))), lag_after("rigel", lambda: rigel.tool("Bash", command="git log"))]
        check(all(stale is not None and stale <= STALE_WORLDS and frames == 0 for (_, stale, frames), _, _ in runs),
              "page: an agent sets off for the station /world names at once: at most one world drawn after the change without it, no frame between knowing and moving",
              [r[0] for r in runs])
        check(all(there for _, there, _ in runs), "page: and its sprite is then drawn at that station", [r[2] for r in runs])

        # A REAL MEETING WHOSE HOST IS WALKING: the brief lands as the host leaves for another floor, the reply and more
        # work land mid-walk. Every position is sampled in the page, ten times a second: nobody walks twice
        # (`--walker N` runs this scenario alone N times, beside `--load K` busy processes, to catch a 1-in-9 failure on
        # purpose rather than wait for it)
        def to_notes(w):
            """Walking, with the notes floor (the vault's, where Idea.md is) its goal."""
            order = pg.evaluate("() => window.__tni.snapshot().order")
            return bool(w["walking"] and w.get("goal") and order[w["goal"]["floor"]] == "notes")

        def walker(run=""):
          pg.evaluate("""() => { window.__s = []; window.__t = setInterval(() => window.__s.push(window.__tni.snapshot().workers.filter((w) => w.lane === 'vega' || w.lane === 'rigel')
                                 .map((w) => ({ lane: w.lane, walking: w.walking, meet: w.meet, floor: w.floor, gx: w.goal && Math.round(w.goal.x), gf: w.goal && w.goal.floor }))), 100); }""")
          time.sleep(5)    # vega's first edit holds it at its note this long; the walk has to be real
          read_t = time.time()
          vega.tool("Read", file_path=str(vault / "Idea.md"))
          # HER READ, TRACED (was it seen late and kept out of the queue, CALL_LATE_S 2 s, or lost some other
          # way?): when the gatherer's stream first holds it, against when it was logged, and the world's first document
          # placing her at the note. Printed only if a check below fails
          read_seen = {}
          def watch_read():
              while time.time() - read_t < 30 and "stream" not in read_seen:
                  for day in (tmp / ".agent-state" / "events").glob("*.jsonl"):
                      for line in day.read_text(encoding="utf-8").splitlines():
                          e = json.loads(line)
                          if e.get("kind") == "call" and e.get("tool") == "Read" and str(e.get("path", "")).endswith("Idea.md") and e["t"] >= read_t - 1:
                              read_seen["stream"] = (round(time.time() - read_t, 2), e["seq"], round(e["t"] - read_t, 2))
                  try:
                      d = json.load(urllib.request.urlopen(URL + "world?peek=1", timeout=5))
                      v = next(a for a in d["agents"] if a["lane"] == "vega")
                      if "world" not in read_seen and "Idea.md" in json.dumps(v["at"]):
                          read_seen["world"] = (round(time.time() - read_t, 2), round(d["t"] - read_t, 2))
                  except Exception:
                      pass
                  time.sleep(0.1)
          threading.Thread(target=watch_read, daemon=True).start()
          def read_trace():
              s, w = read_seen.get("stream"), read_seen.get("world")
              print(f"  {run}her Read, logged at 0: in the gatherer's stream " + (f"at {s[0]} s (seq {s[1]}, its t {s[2]} s)" if s else "never, in 30 s")
                    + "; the world first put her at the note " + (f"at {w[0]} s (document t {w[1]} s)" if w else "never")
                    + "; a call first seen over 2 s after its start isn't queued (CALL_LATE_S)")
          # THE BRIEF ONLY ONCE THE HOST IS SEEN WALKING (an earlier failure's timeline): sent straight after her
          # Read, it raced it. The world never moved her (why is unproven: the Read trace above says, next time); the meeting
          # played out at the cafe, and "the host is walking" then passed on her walk AFTER it, so the reply went into a meeting
          # already over and the walker check failed 45 s later for a reason it couldn't name. The premise is now its own check
          # (her walk TO THE NOTE, the notes floor her goal: any walk, one home after a meeting, passed the old check)
          if not until(lambda w: to_notes(w["vega"]), "host walking to her note", 15):
              read_trace()
              pg.evaluate("() => clearInterval(window.__t)")
              check(False, f"meeting: {run}the host sets off for its note before the brief")
              return False
          check(True, f"meeting: {run}the host sets off for its note before the brief")
          walk_t = time.time()
          rigel.tool("Bash", command='command-bridge brief --lane vega "[from rigel] first words"')
          # THE WALKER CHECK EXPLAINS ITS OWN FAILURE (it failed 1 in 9 runs that day and 2 nights running, rigel in
          # the cafe, never arriving; 0 of 6 instrumented runs failed, each with 4.7 s or more to spare). From the brief, every
          # change in the world's actions for rigel and vega (with /world's source and fallback, and vega's place), printed only
          # if the check fails, beside the page's view at each poll of it
          brief_t, world_log, page_log = time.time(), [], []
          def watch_world():
              last = None
              while time.time() - brief_t < 45:
                  try:
                      r = urllib.request.urlopen(URL + "world?peek=1", timeout=5)   # (never marks a move served: no observer)
                      src, d = r.headers.get("X-TNI-Source"), json.load(r)
                      ag = {x["lane"]: x for x in d["agents"]}
                      now_ = (src, d.get("fallback"), tuple((ag[l]["action"] or {}).get("kind") for l in ("rigel", "vega")),
                              json.dumps(ag["vega"]["at"])[:60], ag["vega"].get("hold"))
                      if now_ != last:
                          world_log.append((round(time.time() - brief_t, 2), *now_, round(ag["rigel"]["arrive"] - brief_t, 2)))
                          last = now_
                  except Exception as e:      # (a missed look is logged, never fatal)
                      world_log.append((round(time.time() - brief_t, 2), "look failed", str(e)[:60]))
                  time.sleep(0.25)
          threading.Thread(target=watch_world, daemon=True).start()
          # WHERE THE BRIEF'S SECONDS GO (the meeting showed 5.4-7.1 s after the brief, every run): the first
          # moment each stage holds it, after the brief was logged. stream: the gatherer's kept stream has its call; document:
          # TNI's document built from that stream (/agents) names a briefing; world: /world gives rigel the meeting; page: the
          # page draws it (`seen["at"]`, below)
          stages = {}
          def watch_stages():
              while time.time() - brief_t < 30 and len(stages) < 3:
                  now_t = time.time()
                  if "stream" not in stages:
                      for day in (tmp / ".agent-state" / "events").glob("*.jsonl"):
                          for line in day.read_text(encoding="utf-8").splitlines():
                              e = json.loads(line)
                              if e.get("kind") == "call" and e.get("cmd") == "command-bridge" and e.get("sub") == "brief" and e.get("agent") and e["t"] >= brief_t - 1 and "rigel" in json.dumps(e.get("name")):
                                  stages["stream"] = now_t - brief_t
                  if "document" not in stages:
                      try:
                          d = json.load(urllib.request.urlopen(URL + "agents", timeout=5))
                          if any(a.get("briefing") for a in d.get("agents", []) if a.get("lane") in ("rigel", "vega")):
                              stages["document"] = now_t - brief_t
                      except Exception:
                          pass
                  if "world" not in stages:
                      try:
                          d = json.load(urllib.request.urlopen(URL + "world?peek=1", timeout=5))
                          # (stamped as /world answers, not at the pass's top: the glob and /agents read before it run long
                          # under load, and gate A's page-after-world time would read long by them)
                          if any((a.get("action") or {}).get("kind") == "meeting" for a in d["agents"] if a["lane"] == "rigel"):
                              stages["world"] = time.time() - brief_t
                      except Exception:
                          pass
                  time.sleep(0.1)
          threading.Thread(target=watch_stages, daemon=True).start()
          # (the first sample with the meeting on must still have her on her way: met on arrival is the premise lost again)
          # (judged on the very sample that first saw the meeting: a fresh poll after `until` is the next moment)
          seen = {}
          def meeting_on(w):
              if w["rigel"]["meet"] == 0 and w["vega"]["meet"] == 1:
                  seen["vega"], seen["walking_to_note"], seen["at"] = w["vega"], to_notes(w["vega"]), time.time()
                  return True
              return False
          on = until(meeting_on, "meeting on", 15)
          # THE GAPS, MEASURED EVERY RUN: the premise holds only while her walk outlasts the brief's way to
          # a meeting, so both are printed, passed or not
          print(f"  {run}timing: her walk to the note began {walk_t - read_t:.2f} s after her Read; the brief went "
                f"{brief_t - walk_t:.2f} s into it; the meeting was on " + (f"{seen['at'] - brief_t:.2f} s after the brief" if on else "never, in 15 s"))
          st = lambda k: f"{stages[k]:.2f} s" if k in stages else "not seen"
          print(f"  {run}stages after the brief: in the gatherer's stream {st('stream')}; in TNI's document {st('document')}; "
                f"in /world {st('world')}; on the page " + (f"{seen['at'] - brief_t:.2f} s" if on else "not seen"))
          # THE MEETING COMES ONCE HER READ HAS PLAYED (spec 003, JJ "The animations should queue up"; the stage
          # stamps: the brief is in TNI's document 0.85 s after it, and the world's queue holds its meeting until her
          # walk to the note and her Read there have played): when the meeting is on, she is at her note, not on her way.
          # This once read "the brief makes a meeting while the host walks", which the queue never allows
          at_note = on and not seen["vega"]["walking"] and seen["vega"].get("place") == "notes|o|Idea.md"
          check(at_note, f"meeting: {run}the meeting begins once her Read has played, at her note", seen.get("vega", "no meeting"))
          # GATE A, ITS TIME (ruling A): once the world makes the meeting (her Read played), the page
          # shows it within PAGE_MEET_S, so a page that held it back reads as a failure, not as the queue's wait
          shown = seen["at"] - brief_t - stages["world"] if on and "world" in stages else None
          check(shown is not None and shown <= PAGE_MEET_S, f"meeting: {run}the page shows it within {PAGE_MEET_S} s of /world making it",
                "never in /world" if "world" not in stages else ("never on the page" if not on else f"{shown:.2f} s"))
          vega.tool("Bash", command='command-bridge brief --lane rigel "[from vega] reply one"')
          vega.tool("Bash", command="git log")
          replied_t = time.time()
          def arrived(w):
              page_log.append((round(time.time() - brief_t, 2), {l: (w[l]["meet"], w[l]["walking"], w[l]["on"], w[l]["radio"]) for l in ("rigel", "vega")}))
              return w["rigel"]["meet"] == 0 and w["vega"]["meet"] == 1 and not w["rigel"]["walking"]
          walker_ok = until(arrived, "walker arrived", 45)
          if not walker_ok:
              print(f"  the world from the brief (s after it; source, fallback, (rigel, vega) action, vega at, vega hold, rigel arrive), vega's reply and git log at {round(replied_t - brief_t, 2)} s:")
              for row in world_log:
                  print("   ", row)
              print("  the page at each poll (s after the brief; meet, walking, on, radio):")
              for row in page_log[::4]:
                  print("   ", row)
              read_trace()
          check(walker_ok, f"meeting: {run}the walker gets to the host")
          vega.tool("Bash", command='command-bridge brief --lane rigel "[from vega] reply two"')
          vega.tool("Edit", file_path=str(code / "src" / "pay.py"), new_string="z")
          time.sleep(6)
          rows = pg.evaluate("() => { clearInterval(window.__t); return window.__s; }")
          lanes = [{w["lane"]: w for w in r} for r in rows]
          met = [r for r in lanes if r["rigel"]["meet"] == 0 and r["vega"]["meet"] == 1]
          host_walks = sum(1 for r in lanes if r["vega"]["meet"] == 1 and r["vega"]["walking"])
          spots = {(r["rigel"]["gx"], r["rigel"]["gf"]) for r in met}
          stopped, rewalks = False, 0
          for r in met:
              stopped = stopped or not r["rigel"]["walking"]
              rewalks += 1 if stopped and r["rigel"]["walking"] else 0
          sampled = len(met) > 20 and host_walks == 0 and len(spots) == 1 and rewalks == 0
          check(sampled, f"meeting: {run}replies mid-walk, sampled: one spot, no re-walk, the host still", (len(met), host_walks, spots, rewalks))
          return walker_ok and sampled

        def meetings_over():
            end = time.time() + 45
            while time.time() < end and state()["meets"]:
                time.sleep(1)

        if walker_n:
            # A WALK LONG ENOUGH FOR THE PREMISE: once her walk from the shop floor to the notes floor,
            # next to it, ended before the brief became a meeting in 8 runs of 9 under 4 busy cores, so "a meeting made
            # mid-walk" never had the chance to happen. Three more repos make three floors below the rest (a new floor goes
            # below, layout floorOrder); she works on the lowest before each run, so her way to the note climbs past them
            far = [tmp / n for n in ("ledger-api", "audit-api", "billing-api")]
            for d in far:
                (d / "src").mkdir(parents=True, exist_ok=True)
                subprocess.run(["git", "init", "-q", str(d)], check=True)
                rigel.tool("Edit", file_path=str(d / "src" / "main.py"), new_string="x")
                time.sleep(1.5)     # (each its own document, so each floor is new in its turn, below the last)
            rest = far[-1] / "src" / "main.py"
            # ALONE, N TIMES: each run starts with the last meeting over and vega back at her work on the lowest floor
            passed = 0
            for i in range(walker_n):
                meetings_over()
                vega.tool("Edit", file_path=str(rest), new_string=f"run{i}")
                rigel.tool("Bash", command="git status --short")
                back = until(lambda w: not w["vega"]["walking"] and not w["rigel"]["walking"] and w["vega"]["meet"] is None and w["rigel"]["meet"] is None, "both back at work", 30)
                check(back, f"meeting: run {i + 1}/{walker_n}: both back at work before it starts")
                if not back:     # (a run started mid-meeting tests nothing: the loop stops here, by name)
                    break
                passed += walker(f"run {i + 1}/{walker_n}: ")
            print(f"walker alone: {passed}/{walker_n} runs passed, beside {load_n} busy processes")
            b.close()
            sys.exit(0 if passed == walker_n else 1)
        walker()
        if shots:
            pg.screenshot(path=f"{shots}/e2e-chase.png")
        meetings_over()
        rigel.tool("Bash", command="git status --short")
        vega.tool("Edit", file_path=str(code / "src" / "pay.py"), new_string="w")
        check(until(lambda w: w["vega"]["meet"] is None and w["rigel"]["meet"] is None and not w["rigel"]["walking"] and not w["vega"]["walking"], "meeting over", 30), "meeting: over, both go back to work")

        rigel.tool("Bash", command='command-bridge brief --lane vega "[from rigel] secret brief words"')
        check(until(lambda w: w["rigel"]["meet"] == 0 and w["vega"]["meet"] == 1 and not w["rigel"]["walking"], "meeting", 45), "page: a brief in the log walks rigel to vega")
        # the reply, and vega's work moving on: nobody chases anybody. JUDGED FROM THE PAGE'S OWN FRAMES (a fixed
        # 4 s sleep against the 4.8 s meeting minimum read the page after the meeting had yielded on a late poll): every frame
        # from the reply while the meeting holds, and only once /agents has her new call (her reply is before it in her log)
        pg.evaluate("() => { window.__rec.s = []; window.__rec.on = true; }")
        reply_ms = time.time() * 1000
        vega.tool("Bash", command='command-bridge brief --lane rigel "[from vega] got it"')
        vega.tool("Edit", file_path=str(code / "tests" / "test_pay.py"), new_string="y")
        landed_ms = None
        for _ in range(120):
            try:
                d = json.load(urllib.request.urlopen(URL + "agents", timeout=5))
                v = next((a for a in d.get("agents", []) if a.get("lane") == "vega"), None)
                if v and str((v.get("doing") or {}).get("target") or "").endswith("test_pay.py"):
                    landed_ms = time.time() * 1000
                    break
            except (OSError, ValueError, http.client.HTTPException):
                pass
            time.sleep(0.25)
        until(lambda w: w["rigel"]["meet"] is None, "the meeting after the reply ends", 45)
        rec = pg.evaluate("() => { window.__rec.on = false; return window.__rec.s; }")
        chased, why = (False, "her new call never reached /agents") if landed_ms is None else no_chase(rec, "vega", "rigel", reply_ms, landed_ms)
        check(chased, "page: a reply and new work don't start a chase", why)
        check("secret brief" not in json.dumps(state()), "server: the brief's words stay out of /state")
        if shots:
            pg.screenshot(path=f"{shots}/e2e-meeting.png")

        # EACH VOICE CHANGE ON THE PAGE WITHIN A SECOND (JJ: "the animations are behind the reality on Command
        # Bridge"), timed from the stub's change to the frame that draws it
        def within(pred, what, limit=1.0):
            # (sampled every 50 ms, so the sampling isn't the lag measured)
            t0 = time.time()
            while time.time() - t0 < 10:
                if holds(pred, workers()):
                    return time.time() - t0 <= limit, round(time.time() - t0, 2)
                time.sleep(0.05)
            print("  (timed out on", what, workers(), ")")
            return False, None

        talking = lambda w: w["vega"]["radio"] == "talk" and w["vega"]["iconOn"] and w["vega"]["icon"] == "talk"
        # (timed by the page's own frame stamps from the stub's change, not by a poll: a late poll failed it at
        # 1.0 s on the bound; the poll still waits for it, and for a time-out's diagnosis)
        pg.evaluate("() => { window.__rec.s = []; window.__rec.on = true; }")
        spoke_ms = time.time() * 1000
        voice["user_speaking"] = True
        listening = lambda w: w["vega"]["radio"] == "listen" and (w["vega"]["walking"] or w["vega"]["drawn"] in ("radio_listen", "nod"))
        within(listening, "listen", limit=10)
        heard_ms = first_at(pg.evaluate("() => { window.__rec.on = false; return window.__rec.s; }"), spoke_ms, listening)
        check(heard_ms is not None and heard_ms <= 1000, "page: the user speaks, the live agent's radio goes to its ear within a second",
              "never" if heard_ms is None else f"{heard_ms / 1000:.2f} s")
        voice["user_speaking"] = False
        voice["speech_pending"] = 1      # the user's words in transcription: nobody talks
        # (vega is a lead, but at work: a lead holds its radio only with nothing in hand, since a station's own call outranks
        # it (JJ: "background actions have less priority over actual actions"), so it's at its work, radio down. What
        # this holds is that the user's words in transcription neither keep it listening nor make it talk. Traced: radio none,
        # drawing at its station, 0.7 s after the user stopped; "hold" came 7 s later, when its call was done)
        ok, took = within(lambda w: w["vega"]["radio"] not in ("talk", "listen") and w["vega"]["drawn"] not in ("radio_listen", "radio_talk"), "he stopped")
        check(ok, "page: he stops, and his words in transcription aren't the agent talking", took)
        voice["speech_pending"] = 0
        voice["lane_states"] = {"vega": "speaking"}
        ok, took = within(lambda w: talking(w) and (w["vega"]["walking"] or w["vega"]["drawn"] in ("radio_talk", "talk")), "talk")
        check(ok, "page: its clip goes out, radio to its mouth and a bubble within a second", took)
        voice["lane_states"] = {"vega": "idle"}
        # (a meeting's own turns keep their bubble and talk row: only the radio says it's talking to the user)
        # (at its work, radio down, as above: traced, radio none and its bubble gone 0.3 s after the clip, "hold" only
        # 3-7 s later when its call was done)
        ok, took = within(lambda w: w["vega"]["radio"] != "talk" and w["vega"]["drawn"] != "radio_talk" and (w["vega"]["meet"] is not None or not w["vega"]["iconOn"]), "clip played")
        check(ok, "page: its clip played, the talking stops within a second", took)

        # a new build lands by itself and keeps the camera
        pg.evaluate("() => { window.__old = true; }")
        pg.mouse.move(960, 400); pg.mouse.wheel(0, -900)
        time.sleep(0.6)
        cam = pg.evaluate("() => window.__tni.snapshot().view")
        app = REPO / "web" / "app.js"
        os.utime(app, None)
        pg.wait_for_function("() => !window.__old && window.__tni && window.__tni.snapshot().workers.length >= 3", timeout=20000)
        time.sleep(1.5)
        cam2 = pg.evaluate("() => window.__tni.snapshot().view")
        check(abs(cam2["k"] - cam["k"]) < 1e-6 and abs(cam2["cx"] - cam["cx"]) < 1 and abs(cam2["cy"] - cam["cy"]) < 1, "page: a new build reloads by itself and keeps the camera", (cam, cam2))
        pg.evaluate("() => window.__tni.fit()")
        before = pg.evaluate("() => window.__tni.snapshot().order")
        # (named by its aria-label since its name went to a hover plate, JJ; a `title` was the old name)
        hit = pg.locator('#roster button[aria-label="Follow vega"]')
        hit.click()
        time.sleep(0.8)
        check(pg.evaluate("() => window.__tni.following()") == "vega", "page: clicking a face in the roster bar follows that agent")
        hit.click()
        vp = pg.evaluate("() => window.__tni.snapshot().view")
        pg.mouse.move(960, 540); pg.mouse.wheel(0, -1500)
        time.sleep(0.4)
        check(pg.evaluate("() => window.__tni.snapshot().view.k") > vp["k"], "page: the wheel zooms")
        pg.evaluate("() => window.__tni.fit()")
        check(before == pg.evaluate("() => window.__tni.snapshot().order"), "page: floors keep their places")

        # THE AGENT BAR (agent-bar.ts): each face's mark is the world's word, green at work, the hand up, grey between
        # tasks; its ring is filled from the context window; and the follow-who-is-working button, off at load, follows
        # only an agent the world says is at work, and lets go when pressed again
        # (the faces of agents up are in the bar, a sleeper's behind the bar's counter in #sleepers: read both)
        def bar():
            return pg.evaluate("""() => [...document.querySelectorAll(':is(#roster, #sleepers) button[data-mark]')].map((b) =>
                [b.getAttribute('aria-label').replace(/^Follow /, ''), b.dataset.mark, getComputedStyle(b).backgroundImage])""")
        # ONE AT WORK AND ONE AT REST, BY THIS CHECK'S OWN CALL: these logs' calls carry no id, so none is ever open and an
        # agent is at work for 20 s from its last (fold.ts WORK_RECENT_S). The last was vega's as the meeting ended, its end
        # (a wait of up to 45 s), the voice and a reload ago, so on a slower machine the bar was read with nobody at work. A
        # fresh call of vega's, where she stands; lyra, one call at the run's start, has long been between tasks
        vega.tool("Edit", file_path=str(code / "tests" / "test_pay.py"), new_string="v")
        end = time.time() + 15
        while time.time() < end and not {"work", "rest"} <= {mark for _, mark, _ in bar()}:
            time.sleep(0.2)
        wd = json.load(urllib.request.urlopen(URL + "world?peek=1", timeout=10))
        by = {a["lane"]: a for a in wd["agents"] if not a.get("copy")}
        marks = {lane: mark for lane, mark, _ in bar()}
        want = {lane: ("none" if isinstance(a["at"], dict) and "bed" in a["at"] else "hand" if a["waiting"] else "work" if a["working"] else "rest")
                for lane, a in by.items()}
        # (a poll can land between the two reads: a lane whose mark differs is read again once, a second later)
        off = [l for l in want if marks.get(l) != want[l]]
        if off:
            time.sleep(1.2)
            wd = json.load(urllib.request.urlopen(URL + "world?peek=1", timeout=10))
            by = {a["lane"]: a for a in wd["agents"] if not a.get("copy")}
            marks = {lane: mark for lane, mark, _ in bar()}
            off = [(l, marks.get(l), by[l].get("working"), by[l]["waiting"]) for l in off if l in by and marks.get(l) != (
                "none" if isinstance(by[l]["at"], dict) and "bed" in by[l]["at"] else "hand" if by[l]["waiting"] else "work" if by[l]["working"] else "rest")]
        check(not off, "page: each face in the bar is marked as the world says: at work, hand up, or between tasks", off)
        check(all("conic-gradient" in ring for _, _, ring in bar()), "page: each face's ring is drawn from its context window", bar()[:2])
        # (an agent that is up keeps its face whole, at work or between tasks; only its dot tells the two apart, the dot
        # between tasks a hollow grey ring)
        dims = pg.evaluate("""() => [...document.querySelectorAll(':is(#roster, #sleepers) button[data-mark]')].map((b) =>
            [b.dataset.mark, getComputedStyle(b).opacity,
             getComputedStyle(b, '::after').backgroundColor + ' / ' + getComputedStyle(b, '::after').borderTopColor])""")
        check(all(o == "1" for m, o, _ in dims if m in ("work", "rest", "hand"))
              and all(dot == "rgb(22, 38, 31) / rgb(138, 154, 144)" for m, _, dot in dims if m == "rest")
              and all(dot.startswith("rgb(94, 224, 138) / ") for m, _, dot in dims if m == "work")
              and all(o == "0.45" for m, o, _ in dims if m == "none"),
              "page: every face that is up is drawn whole, between tasks its dot a hollow ring; only a sleeper's face dimmed"
              # (each clause holds over the faces that carry its mark, and holds trivially over none: the line names how
              # many of each it read, so a pass shows what it judged)
              + " (read: %s)" % ", ".join(f"{sum(1 for m, _, _ in dims if m == k)} {k}" for k in ("work", "rest", "hand", "none")), dims)
        check(any(m == "work" for m, _, _ in dims) and any(m == "rest" for m, _, _ in dims),
              "page: the bar read held a face at work and a face between tasks, so both dots were judged", dims)
        # THE SLEEPERS BEHIND ONE COUNTER (roster.ts, agent-bar.ts shelfOf): no asleep face in the bar; the counter its last
        # circle, naming how many sleep, hidden with none; a tap opens them, and a face there follows its agent
        shelf = pg.evaluate("""() => ({
            inBar: [...document.querySelectorAll('#roster button[data-mark]')].map((b) => b.dataset.mark),
            listed: [...document.querySelectorAll('#sleepers button[data-mark]')].map((b) => b.getAttribute('aria-label').replace(/^Follow /, '')),
            count: document.querySelector('#roster-sleepers')?.hidden ? null : document.querySelector('#roster-sleepers')?.textContent,
            last: document.querySelector('#roster')?.lastElementChild?.id })""")
        asleep_n = sum(1 for m, _, _ in dims if m == "none")
        # (the world holds one exited session, mira: the counter is judged with a sleeper behind it, never only hidden)
        check(asleep_n >= 1, "page: the bar read held a sleeper, so the counter was judged holding one", dims)
        check("none" not in shelf["inBar"] and len(shelf["listed"]) == asleep_n and shelf["last"] == "roster-sleepers"
              and shelf["count"] == (f"z{asleep_n}" if asleep_n else None),
              f"page: the bar holds only agents up; the {asleep_n} asleep sit behind its last circle, which names them", shelf)
        if asleep_n:
            pg.click("#roster-sleepers")
            pg.wait_for_timeout(300)
            lane = shelf["listed"][-1]
            pg.click(f'#sleepers button[aria-label="Follow {lane}"]')
            pg.wait_for_timeout(300)
            check(pg.is_visible("#sleepers") and pg.evaluate("() => window.__tni.following()") == lane,
                  f"page: the counter opens the sleepers and a tap on one ({lane}) follows it", pg.evaluate("() => window.__tni.following()"))
            pg.click(f'#sleepers button[aria-label="Follow {lane}"]')
            pg.click("#roster-sleepers")
            pg.wait_for_timeout(300)
            check(pg.is_hidden("#sleepers"), "page: a second tap on the counter closes the sleepers")
        # (follow-who-is-working stands apart from the bar, at the top left, like the overlay icons at the top right)
        where = pg.evaluate("""() => { const b = document.querySelector('#follow-working'); const r = b.getBoundingClientRect();
            return [!!b.closest('#roster'), Math.round(r.left), Math.round(r.top), innerWidth, innerHeight]; }""")
        check(not where[0] and where[1] < 100 and where[2] < 100, "page: follow-who-is-working is outside the bar, at the top left", where)
        check(pg.get_attribute("#follow-working", "aria-pressed") == "false", "page: follow-who-is-working is off at load")
        pg.click("#follow-working")
        on, took = None, None
        for i in range(10):
            time.sleep(0.5)
            lane = pg.evaluate("() => window.__tni.following()")
            wd = json.load(urllib.request.urlopen(URL + "world?peek=1", timeout=10))
            at_work = {a["lane"] for a in wd["agents"] if a.get("working") and not a.get("copy")}
            if lane is not None or not at_work:
                on, took = (lane, sorted(at_work)), (i + 1) * 0.5
                break
        check(on is not None and (on[0] in on[1] or (on[0] is None and not on[1])),
              "page: follow-who-is-working follows an agent the world says is at work", (on, took))
        pg.click("#follow-working")
        time.sleep(0.4)
        check(pg.get_attribute("#follow-working", "aria-pressed") == "false" and pg.evaluate("() => window.__tni.following()") is None,
              "page: pressed again, it lets go")
        # (a face clicked while it tours takes the view by hand: the tour turns off and that agent is followed)
        pg.click("#follow-working")
        time.sleep(0.6)
        # (a face the tour is not on: a click on the followed face lets go instead)
        toured = pg.evaluate("() => window.__tni.following()")
        pick = next(lane for lane, _, _ in bar() if lane != toured)
        pg.click(f'#roster button[aria-label="Follow {pick}"]')
        time.sleep(0.6)
        check(pg.get_attribute("#follow-working", "aria-pressed") == "false" and pg.evaluate("() => window.__tni.following()") == pick,
              "page: a face clicked while it tours turns the tour off and follows that face",
              (toured, pick, pg.get_attribute("#follow-working", "aria-pressed"), pg.evaluate("() => window.__tni.following()")))
        pg.click(f'#roster button[aria-label="Follow {pick}"]')
        time.sleep(0.3)
        pg.evaluate("() => window.__tni.fit()")

        # A FACE'S OWNER COMES (src/server/faces.ts: a character's own agent before anyone who wears it): a session named
        # for the character the unnamed one is drawn as starts work. The page then draws the newcomer as that character, and
        # makes the unnamed session's body again as another character of the cast, under its own name still. Last of the
        # page's checks: a sixth agent at the machines would be in the way of the timed ones above
        if faced and faced.get("face"):
            fl, ff = faced["lane"], faced["face"]
            stranger.tool("Bash", command="git status")     # (both at work as the owner comes, so both are on the page)
            owner = Log(ff, code)
            owner.tool("Bash", command="git status")
            os.utime(projects, None)
            moved = until(lambda w: ff in w and w[ff].get("art") == ff and w[ff].get("own") is True
                          and fl in w and w[fl].get("art") not in (ff, fl) and w[fl].get("own") is True, "the owner as itself, the wearer as another", 45)
            now_as = workers().get(fl, {}).get("art")
            check(moved and now_as in characters - CAST_NAMES - {ff},
                  "page: an agent named for a worn character is drawn as it, and the session that wore it is made again as another character",
                  {l: (w.get("art"), w.get("own")) for l, w in workers().items()})
        else:
            check(False, "page: an agent named for a worn character is drawn as it, and the session that wore it is made again as another character", "no face in /world")

        # frames: what the page showed, on the server
        end = time.time() + 16
        kept = 0
        while time.time() < end and not kept:
            time.sleep(1)
            kept = json.load(urllib.request.urlopen(URL + "frames", timeout=5))["kept"]
        check(kept > 0, "server: keeps what the page showed", kept)
        jpeg = urllib.request.urlopen(URL + "frames?image=1", timeout=5).read()
        check(jpeg[:2] == b"\xff\xd8", "server: and an image of it", jpeg[:4])
        check(not errors, "page: no errors", errors[:3])
        if shots:
            pg.screenshot(path=f"{shots}/e2e-end.png")
            # (overlay 9 on: the git chart and the repo state beside it, the shop's row and its dirty station's mark)
            pg.keyboard.press("9")
            pg.wait_for_timeout(1500)
            pg.screenshot(path=f"{shots}/e2e-git-state.png")
            # (and at a phone's width, where the row and the marks must still read)
            size = pg.viewport_size
            pg.set_viewport_size({"width": 390, "height": 844})
            pg.wait_for_timeout(1500)
            pg.screenshot(path=f"{shots}/e2e-git-state-390.png")
            if size:
                pg.set_viewport_size(size)
            pg.keyboard.press("9")
        b.close()

    # the reader survives what real life does to it: a voice server that hangs (its port bound, no answer), then one that
    # crashed (its port refused); each time /state still answers, and says no voice (since stop_voice
    # closed the socket at once, only the crash was ever seen)
    def voice_lost(how):
        gone = False
        for _ in range(30):
            if state().get("voice") is None:
                gone = True
                break
            time.sleep(0.5)
        check(gone and all(state().get("voice") is None for _ in range(3)), f"server: losing the voice server is survivable ({how}), watching carries on")

    hang_voice()
    voice_lost("hung: its port bound, no answer")
    stop_voice()
    voice_lost("crashed: its port refused")
finally:
    for p_ in busy:
        p_.kill()
    srv.terminate()
    gatherer.terminate()
    stop_voice()
    shutil.rmtree(tmp, ignore_errors=True)


# (reached only when the main world ran to its end: an early exit or an error above leaves through the `finally`)
hand_scene((srv, gatherer))

print(f"{sum(results)}/{len(results)} passed")
sys.exit(0 if all(results) else 1)
