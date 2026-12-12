"""AN AGENT'S HEAT CARD, HELD, WITH A SPIKE OPENED, SHOT ON THE REAL PAIR WITH A MADE-UP LOG. A bucket is opened only
on a live page (a staged one's server has none to open), so a picture of it needs the built server and its gatherer
reading a session log. This makes the whole scene itself: a throwaway home, one generated log (an agent named vega: an
hour of small turns, then five minutes in which it reads one build log nine times and runs one test six), the build's
own server on ports of the caller's, the live page with overlay 7 on, a click on the agent (its card is held), a click
on the ringed point of the card's line (that bucket is opened), and one PAGE screenshot per size (the card is a div
over the canvas, so a picture from /frames would not have it). Nothing of the owner's real logs is read: HOME and
TNI_CLAUDE_DIRS are the throwaway home's, and every name in the picture is one this script wrote.

Usage: python scripts/spike_still.py <out dir> [--size WxH]... [--port N] [--agents-port N] [--plan]

  --size         a viewport, repeatable (default 1280x800; a phone is 390x844)
  --port         the server's port (default 8795); --agents-port its gatherer's (default 8796)
  --plan         print the scene and the stills as JSON and start nothing

Prints one JSON line: for each still its file, the held card's text line by line before a point is opened and after,
how many points of its line are ringed, the card's box and whether it is inside the window at every edge, the requests
made for a bucket, and the page's errors. Exit 1 if a card was never held, no point was ringed, the opened bucket never
listed the reread ("Read 9 times"), a card stands outside its window, or the page had an error. Every process it started
is stopped by pid, and the home removed. Needs a build (npm run build)."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from text_still import inside, record, size_of, stop_tree  # noqa: E402

REPO = Path(__file__).resolve().parent.parent
AGENT, REREAD, RERUN = "vega", "build.log", "npm test"
READS, RUNS = 9, 6
DEFAULT_SIZE, DEFAULT_PORT, DEFAULT_AGENTS = (1280, 800), 8795, 8796
# (the hour before the spike: a small turn this often, so the spike has a usual to stand over)
USUAL_EVERY_S, USUAL_FROM_S = 300, 3300
# (the spike's calls: from this long ago, this far apart, a minute in all; the last well over a minute ago, so every one
# has settled into the card's last hour by the time the page asks, and all stay inside one five minutes for two stills)
SPIKE_FROM_S, SPIKE_STEP_S = 174, 4


def iso(at: datetime) -> str:
    return at.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def said(sid: str, cwd: str, at: str, tokens: int, block: dict, stop: str) -> str:
    """An assistant's record: one block (a call, or its reply), and what the message cost."""
    return record(sid, cwd, at, type="assistant", message={
        "id": f"msg_{uuid.uuid4().hex[:20]}", "type": "message", "role": "assistant", "model": "claude-opus-5-5", "stop_reason": stop,
        "usage": {"input_tokens": tokens, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0, "output_tokens": 50, "service_tier": "standard"},
        "content": [block]})


def call(sid: str, cwd: str, at: str, tokens: int, tool: str, given: dict, done: bool = True) -> list[str]:
    """A tool call with what its message cost, and, unless it is left open, its result."""
    tid = f"toolu_{uuid.uuid4().hex[:20]}"
    lines = [said(sid, cwd, at, tokens, {"type": "tool_use", "id": tid, "name": tool, "input": given}, "tool_use")]
    if done:
        lines.append(record(sid, cwd, at, type="user", message={"role": "user", "content": [{"type": "tool_result", "tool_use_id": tid, "content": "ok"}]}))
    return lines


def scene(sid: str, cwd: str, now: datetime) -> list[str]:
    """The log: the agent's name; an hour of small turns (a prompt, one Read, a reply); then the spike, one turn in which
    it reads the build log nine times and runs the test six, the last call left open so it is still at work."""
    at = lambda ago: iso(now - timedelta(seconds=ago))
    prompt = lambda ago: record(sid, cwd, at(ago), type="user", message={"role": "user", "content": "go on"})
    lines = [json.dumps({"type": "agent-name", "agentName": AGENT, "sessionId": sid})]
    for ago in range(USUAL_FROM_S, SPIKE_FROM_S + USUAL_EVERY_S - 1, -USUAL_EVERY_S):
        lines.append(prompt(ago))
        lines += call(sid, cwd, at(ago - 5), 800, "Read", {"file_path": f"{cwd}/src/encoder.ts"})
        lines.append(said(sid, cwd, at(ago - 10), 200, {"type": "text", "text": "done"}, "end_turn"))
    lines.append(prompt(SPIKE_FROM_S))
    ago = SPIKE_FROM_S - SPIKE_STEP_S
    for i in range(READS + RUNS):
        if i < READS:
            lines += call(sid, cwd, at(ago), 9000, "Read", {"file_path": f"{cwd}/logs/{REREAD}"})
        else:
            lines += call(sid, cwd, at(ago), 3000, "Bash", {"command": RERUN})
        ago -= SPIKE_STEP_S
    lines += call(sid, cwd, at(ago), 500, "Edit", {"file_path": f"{cwd}/src/encoder.ts", "old_string": "a", "new_string": "b"}, done=False)
    return lines


def options(argv: list[str]) -> dict:
    def many(name: str) -> list[str]:
        return [argv[i + 1] for i, a in enumerate(argv[:-1]) if a == name]

    def one(name: str, default: int) -> int:
        got = many(name)
        if got and not got[-1].isdigit():
            raise SystemExit(f"{name} takes a whole number: {got[-1]!r}")
        return int(got[-1]) if got else default
    flags = {"--size", "--port", "--agents-port"}
    rest = [a for i, a in enumerate(argv) if not a.startswith("--") and (i == 0 or argv[i - 1] not in flags)]
    if len(rest) != 1:
        raise SystemExit(__doc__)
    sizes = [size_of(s) for s in many("--size")] or [DEFAULT_SIZE]
    if len(set(sizes)) != len(sizes):
        raise SystemExit("--size given twice with the same size: each still has its own file")
    return {"out": rest[0], "sizes": sizes, "port": one("--port", DEFAULT_PORT), "agents_port": one("--agents-port", DEFAULT_AGENTS), "plan": "--plan" in argv}


def still_name(w: int, h: int) -> str:
    return f"heat-spike-{w}x{h}.png"


# (the card: the page's one div over the canvas at that order that is showing and holds a rate; its text line by line, as
# its own blocks lay it out; its line's box and the ringed points on it)
CARD_JS = """() => { const c = [...document.querySelectorAll('div')].find((d) => d.style.zIndex === '6' && d.style.display === 'block' && d.textContent.includes('tokens/min'));
  if (!c) return null; const box = c.getBoundingClientRect(), s = c.querySelector('svg'), sb = s ? s.getBoundingClientRect() : null;
  return { held: c.style.pointerEvents === 'auto', lines: c.innerText.split('\\n').map((l) => l.trim()).filter(Boolean),
           box: [box.left, box.top, box.width, box.height].map(Math.round), line: sb ? [sb.left, sb.top, sb.width, sb.height] : null,
           rings: s ? [...s.querySelectorAll('circle[fill="none"]')].map((r) => [Number(r.getAttribute('cx')), Number(r.getAttribute('cy'))]) : [] }; }"""


def shoot(o: dict) -> dict:
    # (Playwright and psutil only for the run itself: the tests read this module's scene with neither started)
    import psutil
    from playwright.sync_api import sync_playwright
    from browser_low import LOW, launch_browser, no_text
    if not (REPO / "dist" / "main.js").exists():
        raise SystemExit("no build here: npm run build")
    out = Path(o["out"])
    out.mkdir(parents=True, exist_ok=True)
    home = Path(tempfile.mkdtemp(prefix="tni-spike-still-"))
    repo, sid = home / "work" / "shop", str(uuid.uuid4())
    (repo / "src").mkdir(parents=True)
    subprocess.run(["git", "init", "-q", str(repo)], check=True)
    log = home / "cfg" / "projects" / "p" / f"{sid}.jsonl"
    log.parent.mkdir(parents=True)
    cwd = str(repo).replace("\\", "/")
    log.write_text("\n".join(scene(sid, cwd, datetime.now(timezone.utc))) + "\n", encoding="utf-8")

    def again() -> None:
        # (the open call written again, so the agent stays at work while a still waits; it costs next to nothing)
        with open(log, "a", encoding="utf-8") as f:
            f.write(call(sid, cwd, iso(datetime.now(timezone.utc)), 10, "Edit", {"file_path": f"{cwd}/src/encoder.ts", "old_string": "a", "new_string": "b"}, done=False)[0] + "\n")
    env = {k: v for k, v in os.environ.items() if not k.startswith("TNI_")}
    env.update(TNI_CLAUDE_DIRS=str(home / "cfg"), HOME=str(home), USERPROFILE=str(home), TNI_AGENTS_PORT=str(o["agents_port"]),
               TNI_AGENT_STATE=str(home / "state" / "agents.json"), TNI_HERDR="off", TNI_BRIDGE="off", TNI_TOOLS="none")
    kw = {"creationflags": LOW} if os.name == "nt" else {}
    with open(out / "spike-still-server.txt", "w", encoding="utf-8") as srv_log:
        srv = subprocess.Popen(["node", "dist/main.js", "--port", str(o["port"])], cwd=REPO, env=env, stdout=srv_log, stderr=subprocess.STDOUT, **kw)
        gatherers, stills = [], []
        try:
            url = f"http://127.0.0.1:{o['port']}/"
            for _ in range(120):
                try:
                    urllib.request.urlopen(url + "build", timeout=2)
                    break
                except Exception:
                    time.sleep(0.5)
            else:
                raise SystemExit(f"the server never answered on {o['port']}: see {out / 'spike-still-server.txt'}")
            gatherers = [c.pid for c in psutil.net_connections("tcp") if c.laddr and c.status == "LISTEN" and c.laddr.port == o["agents_port"] and c.pid is not None and c.pid != srv.pid]
            with sync_playwright() as pw:
                b = launch_browser(pw)
                for w, h in o["sizes"]:
                    pg = b.new_page(viewport={"width": w, "height": h})
                    errors, asked = [], []
                    pg.on("pageerror", lambda e, errors=errors: errors.append(str(e)))
                    pg.on("request", lambda r, asked=asked: asked.append(r.url.split("/")[-1]) if "/heat?" in r.url and "bucket=" in r.url else None)
                    pg.goto(no_text(url))
                    # (followed by its roster button, so the camera has it on screen at any size; then overlay 7)
                    btn = pg.locator(f'button[aria-label="Follow {AGENT}"]')
                    btn.wait_for(timeout=60000)
                    pg.wait_for_timeout(1500)
                    btn.click()
                    pg.wait_for_timeout(2500)
                    pg.keyboard.press("7")
                    held = opened = None
                    box = pg.locator("canvas").first.bounding_box()
                    for i in range(30):
                        pg.wait_for_timeout(1000)
                        again()
                        tint = next((t for t in pg.evaluate("window.__tni.heatDebug()")["tints"] if t["id"] == f"agent|{AGENT}"), None)
                        me = next((d for d in pg.evaluate("window.__tni.drawnDebug()") if d["lane"] == AGENT and d["inScene"] and d["visible"]), None)
                        if not (tint and me and box):
                            continue
                        # (a click on its chest: its card is held; its last hour comes a moment after)
                        pg.mouse.click(box["x"] + me["x"], box["y"] + me["y"])
                        pg.wait_for_timeout(1500)
                        held = pg.evaluate(CARD_JS)
                        if held and held["held"] and held["line"]:
                            break
                    if held and held["held"] and held["line"] and held["rings"]:
                        # (a click on the ringed point of its line, the tallest if there are two: that bucket is opened)
                        ring = min(held["rings"], key=lambda r: r[1])
                        pg.mouse.click(held["line"][0] + ring[0], held["line"][1] + ring[1])
                        for _ in range(20):
                            pg.wait_for_timeout(500)
                            opened = pg.evaluate(CARD_JS)
                            if opened and any("Where they went" in line for line in opened["lines"]):
                                break
                    shot = out / still_name(w, h)
                    pg.screenshot(path=str(shot))
                    lines = (opened or {}).get("lines", [])
                    stills.append({"size": [w, h], "file": str(shot), "held": bool(held and held["held"]), "rings": len((held or {}).get("rings", [])),
                                   "before": (held or {}).get("lines", []), "after": lines,
                                   "reread": any(REREAD in line for line in lines) and any(f"Read {READS} times" in line for line in lines),
                                   "box": (opened or held or {}).get("box"), "inside": bool(opened) and inside(opened["box"], w, h),
                                   "asked": asked, "errors": errors[:5]})
                    pg.close()
                b.close()
        finally:
            stop_tree(srv.pid)
            for g in gatherers:
                stop_tree(g)
    shutil.rmtree(home, ignore_errors=True)
    ok = bool(stills) and all(s["held"] and s["rings"] and s["reread"] and s["inside"] and not s["errors"] for s in stills)
    return {"ok": ok, "ports": [o["port"], o["agents_port"]], "stills": stills}


def main(argv: list[str]) -> int:
    o = options(argv)
    if o["plan"]:
        # (the plan's scene written as of a made-up moment on the fixtures' 2020 weekend clock, never a real one)
        lines = [json.loads(line) for line in scene("SESSION", "HOME/work/shop", datetime(2020, 3, 21, 12, 0, 0, tzinfo=timezone.utc))]
        calls = [b for rec in lines for b in ((rec.get("message") or {}).get("content") or []) if isinstance(b, dict) and b.get("type") == "tool_use"]
        spike = [rec for rec in lines if rec.get("timestamp", "") > "2020-03-21T11:55:00"]
        print(json.dumps({"agent": AGENT, "log_lines": len(lines), "prompts": sum(1 for rec in lines if rec.get("type") == "user" and isinstance(rec["message"]["content"], str)),
                          "reads_of_the_log": sum(1 for c in calls if c["name"] == "Read" and c["input"]["file_path"].endswith("/" + REREAD)),
                          "runs_of_the_test": sum(1 for c in calls if c["name"] == "Bash" and c["input"]["command"] == RERUN),
                          "spike_tokens": sum(rec["message"]["usage"]["input_tokens"] for rec in spike if rec.get("type") == "assistant"),
                          "spike_from": min(rec["timestamp"] for rec in spike), "spike_to": max(rec["timestamp"] for rec in spike),
                          "first": lines[1]["timestamp"], "ports": [o["port"], o["agents_port"]],
                          "stills": [still_name(w, h) for w, h in o["sizes"]], "sizes": o["sizes"]}))
        return 0
    res = shoot(o)
    print(json.dumps(res))
    return 0 if res["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
