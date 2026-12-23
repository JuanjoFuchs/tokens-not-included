"""How long a cold page takes to draw its agents, and what art it fetched first (the colony tab's cold switch, JJ:
"why does the colony take so long to render? Initially, when I switched tabs ... I have noticed it in the phone and
in the computer"; sheet-ready). Run it on two checkouts, before and after, and compare.

It starts the checkout's own built server on spare ports with a throwaway home (a gatherer of its own first, as e2e.py does,
so nothing live is read or touched), plays the scene web/fixtures/agents/cold-boot-cast.json (four of the named cast and one
session drawn as a generic look), and loads the page in a fresh browser context each run (an empty cache). Per run:
  boot_ms     the page's view exists (window.__tni)
  first_ms    the first agent is drawn
  all_ms      all five are drawn
  pictures_ms each picture the page's record took (its view's capture()), up to the end of the run and any --tail
  art_kb      art fetched by the time the first agent was drawn, and its megapixels where known
  app_ms      the page's own script (app.js) all in; app_kb what came over the wire, app_raw_kb its size unpacked
  stages      each of the page's own marks (src/web/marks.ts: run, bar, world, mounted, sheet, still, rest, agent, applied, painted, floors), in the order
              they came, with app.js's arrival first: {stage: ms}; `gaps` each one's time after the one before it, and
              `missing` any mark the page never made (an old build, or a stage that didn't happen)
Times are from navigation start, in the page's own clock.

Usage: python scripts/cold_boot.py [--checkout <dir>] [--runs 5] [--port 8788] [--agents-port 8789] [--label before] [--phone] [--live]
       --stills N [--stills-dir <dir>]: first, one untimed cold load on a 390x844 page, a picture each second for N
       seconds (<label>-01s.png ...), for looking at what appears when
       --live: the page on / reading the live world, which its own gatherer folds from session logs written for the same
       cast (`live_logs`), as the colony tab does; without it the staged scene, which asks its whole cast's sheets at the
       floors, so its art and first agent are not the live page's
       --cast N: with --live, a cast of N working agents, not 5: the cast's own agents first, then more of the named cast,
       each at one of the cast's own calls in turn, so a world of twenty or so drawn agents can be timed
       --idle: the live page with no session at all, once its floors are in and it has settled: the whole browser's memory
       (USS) and CPU, and the workers the page runs (`idle_runs`), to weigh what a page that draws nobody pays
       --phone: each run on a phone-sized page (390x844) and a phone-like link and CPU (Lighthouse mobile: 150 ms RTT,
       1.6 Mbit/s down, 750 kbit/s up, CPU 4x slower), set through CDP on its fresh context; on a local link bandwidth
       costs nothing, so a saving in bytes only shows here
       --cpu-only: the phone's 4x CPU on an unthrottled link
       --trace <file> [--trace-tail <s>]: the first run's Chromium trace, kept <s> past the last agent; read it with
       scripts/trace_readbacks.py for what read pixels back from the GPU
       --tail <s>: every run waits that long past its last agent before it is read
       --help: this text, and nothing run; any flag not named here is refused with it, nothing run either
       (the checkout must be built: npm run build there first; the script refuses a stale build)
Prints one JSON line per run and a last line with the medians."""
import json
import os
import pathlib
import shutil
import statistics
import subprocess
import sys
import tempfile
import time
import urllib.request

from browser_low import launch_browser


# (every flag the run reads: a flag it doesn't know, --help included, or a value it can't read, is answered with the usage
# and boots nothing, since a run starts a server, a gatherer and a browser, the heaviest kind of job on a shared machine;
# checked before any flag is read below, since those reads run as the script loads)
WHOLE = {"--runs", "--port", "--agents-port", "--stills", "--cast"}
SECONDS = {"--trace-tail", "--tail"}
VALUE_FLAGS = {"--checkout", "--label", "--stills-dir", "--trace"} | WHOLE | SECONDS
SWITCHES = {"--phone", "--live", "--idle", "--cpu-only"}


def flag_error(argv):
    """What is wrong with the command line, or None: an unknown flag or a stray word, a flag with no value after it, or a
    number flag whose value is not a number."""
    i = 0
    while i < len(argv):
        a = argv[i]
        if a in VALUE_FLAGS:
            if i + 1 >= len(argv) or argv[i + 1] in VALUE_FLAGS or argv[i + 1] in SWITCHES:
                return f"{a} needs a value"
            v = argv[i + 1]
            try:
                int(v) if a in WHOLE else float(v) if a in SECONDS else None
            except ValueError:
                return f"{a} needs a {'whole number' if a in WHOLE else 'number'}, not {v}"
            i += 2
        elif a in SWITCHES:
            i += 1
        else:
            return f"unknown argument {a}"
    return None


if __name__ == "__main__":
    if any(a in ("--help", "-h") for a in sys.argv[1:]):
        print(__doc__)
        sys.exit(0)
    _bad = flag_error(sys.argv[1:])
    if _bad:
        print(f"refused: {_bad}\n\n{__doc__}", file=sys.stderr)
        sys.exit(2)


def arg(name, default):
    return sys.argv[sys.argv.index(name) + 1] if name in sys.argv else default


CHECKOUT = pathlib.Path(arg("--checkout", pathlib.Path(__file__).resolve().parents[1])).resolve()
RUNS, PORT, APORT, LABEL = int(arg("--runs", 5)), int(arg("--port", 8788)), int(arg("--agents-port", 8789)), arg("--label", CHECKOUT.name)
PHONE = "--phone" in sys.argv
# (--stills N [--stills-dir <dir>]: before the timed runs, one cold load on a phone-sized page (390x844, the link and CPU
# as asked), a picture each second for N seconds, so what appears when can be looked at, and two builds laid side by side;
# that load is not timed and not in the medians)
STILLS, STILLS_DIR = int(arg("--stills", 0)), arg("--stills-dir", "")
STILLS_SIZE = {"width": 390, "height": 844}
# (each timed run's page: a phone run on a phone-sized page too, so it is fitted, and asks for its art, as a phone's is: the
# link and CPU alone on a desktop-sized page asked for the full stills, never the phone's)
RUN_SIZE = STILLS_SIZE if PHONE else {"width": 1920, "height": 1080}


def still_paths(folder: str, label: str, n: int) -> list[tuple[int, str]]:
    """Each picture's second after the load starts and its file: <label>-01s.png to <label>-<n>s.png, in the folder."""
    return [(s, os.path.join(folder, f"{label}-{s:02d}s.png")) for s in range(1, n + 1)]


def stills_pass(b, url: str, errors: list[str] | None = None) -> list[str]:
    """One untimed cold load on a phone-sized page, a picture each second: the files written; the page's own errors
    go on `errors`."""
    folder = STILLS_DIR or os.path.join(tempfile.gettempdir(), "cold-boot-stills")
    os.makedirs(folder, exist_ok=True)
    ctx = b.new_context(viewport=STILLS_SIZE)
    page = ctx.new_page()
    if errors is not None:
        page.on("pageerror", lambda e: errors.append(str(e)))
    if PHONE or CPU_ONLY:
        cdp = ctx.new_cdp_session(page)
        if PHONE:
            cdp.send("Network.enable")
            cdp.send("Network.emulateNetworkConditions", PHONE_LINK)
        cdp.send("Emulation.setCPUThrottlingRate", {"rate": PHONE_CPU})
    t0 = time.monotonic()
    page.goto(url, wait_until="commit")
    written = []
    for s, path in still_paths(folder, LABEL, STILLS):
        page.wait_for_timeout(max(0, (t0 + s - time.monotonic()) * 1000))
        page.screenshot(path=path)
        written.append(path)
    ctx.close()
    return written
# (--cpu-only: the phone's CPU, an unthrottled link, as on a home Wi-Fi: whether the boot is the
# network's or the CPU's, and so whether the fringe worker earns its place)
CPU_ONLY = "--cpu-only" in sys.argv and not PHONE
# (--trace <file>: the first run's Chromium trace, the timeline, the page's own marks and the JS sampling profile on one
# clock, for what holds the page between two stages; scripts/trace_readbacks.py reads it for GPU
# readbacks. --trace-tail <s>: it keeps tracing that long after all agents are drawn, so what comes just after the boot,
# the picture record's first image after the first agent included, is in it too)
TRACE = arg("--trace", None)
TRACE_TAIL_S = float(arg("--trace-tail", 0))
# (--tail <s>: every run waits that long past its last agent before it is read, so `pictures_ms` holds the record's
# pictures just after the boot; a traced run's own tail is --trace-tail)
TAIL_S = float(arg("--tail", 0))
TRACE_CATEGORIES = ["devtools.timeline", "disabled-by-default-devtools.timeline", "blink.user_timing", "v8",
                    "disabled-by-default-v8.cpu_profiler", "gpu", "disabled-by-default-devtools.timeline.frame"]
# a phone's link and CPU, as Lighthouse's mobile profile (bytes a second for CDP)
PHONE_LINK = {"offline": False, "latency": 150, "downloadThroughput": 1.6e6 / 8, "uploadThroughput": 750e3 / 8}
PHONE_CPU = 4
SCENE, LANES = "cold-boot-cast", 5
# (--live: the page on `/`, no fixture, reading the live world its own gatherer folds from session logs written for the
# same cast (`live_logs`): what the colony tab does. A staged scene asks its whole cast's sheets at the floors (colony.ts
# castReady), the live page each agent's still first, so the staged numbers do not measure the tab)
LIVE = "--live" in sys.argv
# (--cast N: the live cast widened to N working agents, `widen`; the probe's "all drawn" waits for all N)
CAST_N = int(arg("--cast", 0))
if CAST_N:
    if not LIVE or CAST_N < 1:
        print("refused: --cast N needs --live and N of 1 or more; nothing run", file=sys.stderr)
        sys.exit(2)
    LANES = CAST_N
# (--idle: the live page with no session at all, measured once settled: `idle_runs`)
IDLE, IDLE_SETTLE_S = "--idle" in sys.argv, 3


def widen(doc, n, names):
    """THE CAST AT ANOTHER SIZE: the cast document's first `n` agents, and past its own, more of the named cast (`names`,
    those the document doesn't use, in order), each at one of the document's own calls in turn. Each added agent is a
    character with art of its own, so the page fetches a still for each, as on the owner's world. Pure."""
    own = doc["agents"]
    spare = [m for m in names if m not in {a["lane"] for a in own}]
    if n > len(own) + len(spare):
        raise ValueError(f"--cast {n}: the cast has {len(own) + len(spare)} characters")
    extra = [{**own[i % len(own)], "lane": spare[i]} for i in range(max(0, n - len(own)))]
    return {**doc, "agents": (own + extra)[:n]}


def live_logs(doc, root, now):
    """THE CAST AS LIVE SESSIONS: for each agent of a cast document, the session log a live gatherer would read for it, by
    file name under `<root>/cfg/projects/p`: its name, then its tool on its target, a few seconds old, so each is working.
    A target `<drive>/work/<repo>/<rest>` becomes `<root>/<repo>/<rest>`; `repos` are those folders, to be made git repositories,
    as the cast's are. A lane the cast has no art for is drawn as a generic look, live as staged."""
    logs, repos = {}, set()
    for i, a in enumerate(doc["agents"]):
        d = a.get("doing") or {}
        parts = (d.get("target") or "").replace("\\", "/").split("/")
        if len(parts) < 4 or parts[1] != "work":
            raise ValueError(f"{a['lane']}: a target under <drive>/work/<repo>/ is needed, not {d.get('target')!r}")
        repo, rest = parts[2], parts[3:]
        repos.add(repo)
        path = str(pathlib.Path(root, repo, *rest))
        inp = {"file_path": path, **({"old_string": "a", "new_string": "b"} if d["tool"] == "Edit" else {})}
        stamp = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(now - 5 + i * 0.1)) + "Z"
        logs[f"{a['lane']}-session.jsonl"] = [
            {"type": "agent-name", "agentName": a["lane"]},
            {"type": "assistant", "timestamp": stamp, "cwd": str(pathlib.Path(root, repo)),
             "message": {"usage": {"output_tokens": 50}, "content": [{"type": "tool_use", "id": f"toolu_cold_{i}", "name": d["tool"], "input": inp}]}}]
    return logs, sorted(repos)
# (in the page, from its first script: when the view exists, when the first and the last agent of the scene are drawn)
# (and each picture the page's record takes, `pictures`: the view's capture() wrapped the moment the view exists, which the
# record calls through that same object; the live proof that it waits for the first agent)
PROBE = """(() => { const m = window.__cold = { boot: null, first: null, all: null, pictures: [] };
  const tick = () => { const t = window.__tni; if (t && m.boot === null) { m.boot = performance.now();
      if (typeof t.capture === "function") { const cap = t.capture.bind(t); t.capture = () => { m.pictures.push(performance.now()); return cap(); }; } }
    const n = t && t.snapshot ? t.snapshot().workers.length : 0;
    if (n > 0 && m.first === null) m.first = performance.now();
    if (n >= %d && m.all === null) m.all = performance.now();
    if (m.all === null) requestAnimationFrame(tick); };
  requestAnimationFrame(tick); })();""" % LANES


# the page's marks (src/web/marks.ts STAGES), and how a run's are split (where the ~10 s
# from app.js in to the first agent goes)
STAGES = ("run", "bar", "world", "mounted", "sheet", "still", "rest", "agent", "applied", "painted", "floors")
MARKS_JS = "() => Object.fromEntries(performance.getEntriesByType('mark').filter((m) => m.name.startsWith('tni:')).map((m) => [m.name.slice(4), m.startTime]))"


def split(marks, app_end):
    """A run's stages in the order they came, app.js's arrival first, each with its time and its gap after the one before."""
    at = {"app": app_end} if app_end is not None else {}
    at.update({s: marks[s] for s in STAGES if s in marks})
    order = sorted(at, key=lambda s: at[s])
    gaps, prev = {}, 0
    for s in order:
        gaps[s] = round(at[s] - prev)
        prev = at[s]
    return {"stages": {s: round(at[s]) for s in order}, "gaps": gaps, "missing": [s for s in STAGES if s not in marks]}


# each sheet's own parts (src/web/marks.ts sheetSpan): `tni:<part>:<file>` measures, read as [part, file, start, duration]
SHEET_PARTS = ("fetch", "clean", "decode")
SPANS_JS = """() => performance.getEntriesByType('measure').filter((m) => /^tni:(fetch|clean|decode):/.test(m.name))
    .map((m) => { const [, part, ...file] = m.name.split(':'); return [part, file.join(':'), m.startTime, m.duration]; })"""


def sheets(spans, agent_at):
    """What the sheets cost, per part: how many, their median and longest, the longest's file, and the parts done before the
    first agent was placed (agent_at, the page's clock), with when the last of those ended: what the first agent waited for."""
    out = {}
    for part in SHEET_PARTS:
        mine = [s for s in spans if s[0] == part]
        if not mine:
            continue
        before = [s for s in mine if agent_at is not None and s[2] + s[3] <= agent_at]
        longest = max(mine, key=lambda s: s[3])
        out[part] = {"n": len(mine), "median_ms": round(statistics.median(s[3] for s in mine)), "max_ms": round(longest[3]),
                     "max_file": longest[1], "before_agent": len(before),
                     "last_end_before_agent": round(max(s[2] + s[3] for s in before)) if before else None}
    return out


def tree_cost(root_pid):
    """The memory (USS, MB) and CPU time (ms) of every process under `root_pid`: this script's browser, all of it, the GPU
    process included, since a worker's canvas costs there too."""
    import psutil
    mb = cpu = 0.0
    for p in psutil.Process(root_pid).children(recursive=True):
        try:
            mb += p.memory_full_info().uss / 2**20
            t = p.cpu_times()
            cpu += (t.user + t.system) * 1000
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            pass
    return mb, cpu


def idle_runs(url):
    """THE PAGE WITH NOBODY IN IT (--idle): what a page that draws no agent costs once its floors are in and it has settled
    IDLE_SETTLE_S, in memory and CPU across the whole browser, and how many workers it runs. A page with no agent cleans no
    sheet, so before the fringe worker was warmed it made none; the difference between two checkouts' medians is what the
    warm-up adds to every such page."""
    from playwright.sync_api import sync_playwright
    rows = []
    with sync_playwright() as p:
        b = launch_browser(p)
        for i in range(RUNS):
            ctx = b.new_context(viewport={"width": 1920, "height": 1080})
            page = ctx.new_page()
            _, cpu0 = tree_cost(os.getpid())
            page.goto(url)
            page.wait_for_function("performance.getEntriesByName('tni:floors', 'mark').length > 0 || !!window.__fatal", timeout=120_000)
            page.wait_for_timeout(IDLE_SETTLE_S * 1000)
            mb, cpu1 = tree_cost(os.getpid())
            heap = page.evaluate("performance.memory ? performance.memory.usedJSHeapSize : null")
            row = {"label": LABEL, "idle": True, "run": i + 1, "workers": len(page.workers), "browser_uss_mb": round(mb, 1),
                   "cpu_ms": round(cpu1 - cpu0), "page_heap_mb": round(heap / 2**20, 1) if heap else None}
            rows.append(row)
            print(json.dumps(row), flush=True)
            ctx.close()
        b.close()
    med = {k: statistics.median(r[k] for r in rows) for k in ("workers", "browser_uss_mb", "cpu_ms")}
    print(json.dumps({"label": LABEL, "idle": True, "runs": RUNS, "median": med}))
    return 0


def live_ready(url, lanes, seconds):
    """Whether the live world at `url` came to hold `lanes` agents within `seconds`."""
    end = time.time() + seconds
    while time.time() < end:
        try:
            if len(json.loads(urllib.request.urlopen(url, timeout=5).read()).get("agents") or []) >= lanes:
                return True
        except (OSError, ValueError):
            pass
        time.sleep(0.5)
    return False


def stale(checkout):
    dist = [checkout / "dist" / "main.js", checkout / "dist" / "agents.js", checkout / "web" / "app.js"]
    if not all(p.exists() for p in dist):
        return "not built"
    oldest = min(p.stat().st_mtime for p in dist)
    newer = [p for p in (checkout / "src").rglob("*.ts") if p.stat().st_mtime > oldest]
    return f"the build is older than {len(newer)} source file(s)" if newer else None


def rig_env(tmp, base):
    """The environment the rig's server and gatherer run in: its own home and logs, its own gatherer port, and no herdr or
    Command Bridge of the machine's. A RIG NEVER TOUCHES A LIVE SERVER: `TNI_BRIDGE` is `off` whatever the shell
    says, so no running Command Bridge is asked."""
    return {**base, "TNI_CLAUDE_DIRS": str(pathlib.Path(tmp) / "cfg"), "USERPROFILE": str(tmp), "HOME": str(tmp),
            "TNI_AGENTS_PORT": str(APORT), "TNI_HERDR": "off", "TNI_BRIDGE": "off"}


def main():
    why = stale(CHECKOUT)
    if why:
        print(f"refused: {CHECKOUT}: {why}. Run npm run build there first.", file=sys.stderr)
        return 2
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="tni-cold-"))
    (tmp / "cfg" / "projects").mkdir(parents=True)
    if LIVE:
        cast = json.loads((CHECKOUT / "web" / "fixtures" / "agents" / f"{SCENE}.json").read_text(encoding="utf-8"))
        first = widen(cast[0], CAST_N, sorted(p.name[5:-5] for p in (CHECKOUT / "web" / "cast").glob("char-*.webp"))) if CAST_N else cast[0]
        logs, repos = live_logs(first, tmp, time.time())
        for r in repos:
            (tmp / r).mkdir()
            subprocess.run(["git", "init", "-q", str(tmp / r)], check=True)
        (tmp / "cfg" / "projects" / "p").mkdir()
        for name, recs in logs.items():
            (tmp / "cfg" / "projects" / "p" / name).write_text("".join(json.dumps(r) + "\n" for r in recs), encoding="utf-8")
    env = rig_env(tmp, os.environ)
    node = shutil.which("node")
    if not node:
        print("refused: no node on PATH", file=sys.stderr)
        return 2
    procs = []
    try:
        g = subprocess.Popen([node, str(CHECKOUT / "dist" / "agents.js")], env=env, stdout=subprocess.PIPE, text=True, cwd=CHECKOUT)
        procs.append(g)
        if f"127.0.0.1:{APORT}" not in (g.stdout.readline() if g.stdout else ""):
            print(f"refused: the gatherer couldn't take {APORT} (one left from another run?)", file=sys.stderr)
            return 2
        s = subprocess.Popen([node, str(CHECKOUT / "dist" / "main.js"), "--port", str(PORT)], env=env, stdout=subprocess.PIPE, text=True, cwd=CHECKOUT)
        procs.append(s)
        first = s.stdout.readline() if s.stdout else ""
        if f":{PORT}/" not in first:
            print(f"refused: the server didn't come up on {PORT}: {first.strip()}", file=sys.stderr)
            return 2
        if IDLE:
            return idle_runs(f"http://127.0.0.1:{PORT}/")
        if LIVE:
            # (the live world with the whole cast in it before any run: the gatherer's first fold and the server's, not timed)
            url = f"http://127.0.0.1:{PORT}/"
            # (`peek`: asked without being served, so no walk or move is dated from this look, src/server/main.ts)
            if not live_ready(f"http://127.0.0.1:{PORT}/world?peek=1", LANES, 60):
                print(f"refused: the live world never had the cast's {LANES} agents in 60 s", file=sys.stderr)
                return 2
        else:
            url = f"http://127.0.0.1:{PORT}/?agents={SCENE}"
            urllib.request.urlopen(f"http://127.0.0.1:{PORT}/world?agents={SCENE}", timeout=30).read()   # (the server's own first fold, not timed)
        rows = []
        # (Playwright only for the run itself: the tests import this module's timing rules with only psutil installed)
        from playwright.sync_api import sync_playwright
        with sync_playwright() as p:
            b = launch_browser(p)
            if STILLS:
                still_errors: list[str] = []
                print(json.dumps({"label": LABEL, "stills": stills_pass(b, url, still_errors), "page_errors": still_errors}), flush=True)
            for i in range(RUNS):
                ctx = b.new_context(viewport=RUN_SIZE)   # (a fresh context: nothing cached)
                page = ctx.new_page()
                # (the page's own errors: a throw inside a draw skips what comes after it, and the timings alone can't say so)
                page_errors: list[str] = []
                page.on("pageerror", lambda e: page_errors.append(str(e)))
                if PHONE or CPU_ONLY:   # (a phone: Lighthouse mobile; its CPU alone with --cpu-only)
                    cdp = ctx.new_cdp_session(page)
                    if PHONE:
                        cdp.send("Network.enable")
                        cdp.send("Network.emulateNetworkConditions", PHONE_LINK)
                    cdp.send("Emulation.setCPUThrottlingRate", {"rate": PHONE_CPU})
                page.add_init_script(PROBE)
                if TRACE and i == 0:
                    b.start_tracing(page=page, path=TRACE, categories=TRACE_CATEGORIES)
                page.goto(url)
                page.wait_for_function("window.__cold && window.__cold.all !== null || !!window.__fatal", timeout=300_000 if PHONE or CPU_ONLY else 120_000)
                if TRACE and i == 0:
                    if TRACE_TAIL_S > 0:
                        page.wait_for_timeout(TRACE_TAIL_S * 1000)
                    b.stop_tracing()
                elif TAIL_S > 0:
                    page.wait_for_timeout(TAIL_S * 1000)
                m = page.evaluate("window.__cold")
                art = page.evaluate("""(t) => performance.getEntriesByType('resource')
                    .filter((e) => /\\.webp(\\?|$)/.test(e.name) && e.responseEnd <= t)
                    .map((e) => ({ name: e.name.split('/').pop(), kb: Math.round((e.encodedBodySize || e.transferSize) / 1024) }))""", m["first"])
                # (the page's own script: when its bytes were all in, and how many came over the wire:
                # a phone's cold boot spent ~17 s before any art, the same in both builds)
                app = page.evaluate("""() => { const e = performance.getEntriesByType('resource').find((r) => /\\/app\\.js(\\?|$)/.test(r.name));
                    return e ? { end: e.responseEnd, kb: Math.round((e.transferSize || e.encodedBodySize) / 1024), raw_kb: Math.round(e.decodedBodySize / 1024) } : null; }""")
                row = {"label": LABEL, "live": LIVE, "phone": PHONE, "cpu_only": CPU_ONLY, "run": i + 1, "boot_ms": round(m["boot"]), "first_ms": round(m["first"]), "all_ms": round(m["all"]),
                       "pictures_ms": [round(x) for x in m.get("pictures") or []],
                       "app_ms": round(app["end"]) if app else None, "app_kb": app["kb"] if app else None, "app_raw_kb": app["raw_kb"] if app else None,
                       "art_kb": sum(a["kb"] for a in art), "art_files": len(art), "art": sorted(art, key=lambda a: -a["kb"]), "generic_looks": sorted({a["name"] for a in art if a["name"].startswith(("workers-", "move-", "talk-"))}),
                       **split(page.evaluate(MARKS_JS), app["end"] if app else None)}
                row["sheets"] = sheets(page.evaluate(SPANS_JS), row["stages"].get("agent"))
                row["page_errors"] = page_errors
                rows.append(row)
                print(json.dumps(row), flush=True)
                ctx.close()
            b.close()
        med = {k: round(statistics.median(r[k] for r in rows)) for k in ("boot_ms", "first_ms", "all_ms", "art_kb", "art_files")
               if all(r[k] is not None for r in rows)}
        med.update({k: round(statistics.median(r[k] for r in rows)) for k in ("app_ms", "app_kb") if all(r[k] is not None for r in rows)})
        med["gaps"] = {s: round(statistics.median(r["gaps"][s] for r in rows)) for s in ("app", *STAGES) if all(s in r["gaps"] for r in rows)}
        print(json.dumps({"label": LABEL, "live": LIVE, "runs": RUNS, "median": med}))
        return 0
    finally:
        for pr in procs:
            pr.terminate()
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
