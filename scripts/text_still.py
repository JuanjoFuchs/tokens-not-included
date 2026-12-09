"""THE TEXT PLATE, SHOT ON THE REAL PAIR WITH A MADE-UP LOG. The plate (the text of the file a followed agent is at)
never shows on a staged page, and a demo server has no /text, so a picture of it needs the built server and its
gatherer reading a session log. This makes the whole scene itself: a throwaway home, one generated log (an agent named
vega with a Write left open, its content numbered made-up lines), the build's own server on ports of the caller's,
the live page at /?text=1 with vega followed by her roster button, and one PAGE screenshot per size (the plate is a
div over the canvas, so a picture from /frames would not have it). Nothing of the owner's real logs is read: HOME and
TNI_CLAUDE_DIRS are the throwaway home's, and every line in the picture is one this script wrote.

Usage: python scripts/text_still.py <out dir> [--size WxH]... [--port N] [--agents-port N] [--lines N] [--wide] [--plan]

  --size         a viewport, repeatable (default 1280x800; a phone is 390x844, and 844x390 on its side)
  --port         the server's port (default 8795); --agents-port its gatherer's (default 8796)
  --lines        how many lines the written file has (default 55: the plate shows the last of them and says how many
                 are above)
  --wide         each line about 150 characters, so the plate's cut of a long line is in the picture
  --plan         print the scene and the stills as JSON and start nothing

Prints one JSON line: for each still its file, how tall the follow drew the agent, the plate's box and whether it is
inside the window at every edge, its head, its line count, whether a line is wider than the plate (and so cut), the font
it is set in and whether that is one the page ships and has loaded, the requests made to /text, and the page's
errors. Exit 1 if a plate never showed, stands outside its window, or is not set in the shipped font. Every process it started is stopped by pid, and the
home removed. Needs a build (npm run build)."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
import uuid
from datetime import datetime, timezone
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
AGENT, FILE = "vega", "encoder_07.ts"
DEFAULT_SIZE, DEFAULT_PORT, DEFAULT_AGENTS, DEFAULT_LINES = (1280, 800), 8795, 8796, 55
# (the agent goes idle a grace after its last record: the open call is written again this often while a still waits)
AGAIN_S = 20


def made_up(lines: int = DEFAULT_LINES, wide: bool = False) -> str:
    """The written file's content: `lines` numbered lines of made-up TypeScript, each about 150 characters if `wide`."""
    tail = ", ".join(f"arg{j}" for j in range(14)) if wide else "arg"
    return "\n".join(f"// line {i:02d} of {lines}: const value_{i:02d} = encodeTheNextBlockOfMadeUpData({tail});" for i in range(1, lines + 1))


def record(sid: str, cwd: str, at: str, **kw) -> str:
    """One line of a session log, as the program that writes them does: the session, where, when, and what."""
    return json.dumps({"sessionId": sid, "cwd": cwd, "timestamp": at, "uuid": str(uuid.uuid4()), "isSidechain": False,
                       "userType": "external", "entrypoint": "cli", "version": "2.1.295", "gitBranch": "main", **kw})


def open_write(sid: str, cwd: str, at: str, target: str, content: str) -> str:
    """An assistant's record with one Write of `content` to `target`, and no result after it: the call stays open."""
    return record(sid, cwd, at, type="assistant", message={
        "id": f"msg_{uuid.uuid4().hex[:20]}", "type": "message", "role": "assistant", "model": "claude-opus-5-5", "stop_reason": "tool_use",
        "content": [{"type": "tool_use", "id": f"toolu_{uuid.uuid4().hex[:20]}", "name": "Write", "input": {"file_path": target, "content": content}}]})


def scene(sid: str, cwd: str, at: str, target: str, content: str) -> list[str]:
    """The log's first lines: the agent's name, a prompt, and the Write left open."""
    return [json.dumps({"type": "agent-name", "agentName": AGENT, "sessionId": sid}),
            record(sid, cwd, at, type="user", message={"role": "user", "content": "write the encoder"}),
            open_write(sid, cwd, at, target, content)]


def size_of(text: str) -> tuple[int, int]:
    """`WxH` as two whole numbers of at least 100, or SystemExit saying what was given."""
    w, _, h = text.lower().partition("x")
    if not (w.isdigit() and h.isdigit() and int(w) >= 100 and int(h) >= 100):
        raise SystemExit(f"--size takes WxH, each at least 100: {text!r}")
    return int(w), int(h)


def inside(plate: list[float], w: int, h: int) -> bool:
    """The plate's box (left, top, width, height) is within a `w` x `h` window at every edge, and has some size."""
    x, y, pw, ph = plate
    return pw > 0 and ph > 0 and x >= 0 and y >= 0 and x + pw <= w and y + ph <= h


def options(argv: list[str]) -> dict:
    def many(name: str) -> list[str]:
        return [argv[i + 1] for i, a in enumerate(argv[:-1]) if a == name]

    def one(name: str, default: int) -> int:
        got = many(name)
        if got and not got[-1].isdigit():
            raise SystemExit(f"{name} takes a whole number: {got[-1]!r}")
        return int(got[-1]) if got else default
    flags = {"--size", "--port", "--agents-port", "--lines"}
    rest = [a for i, a in enumerate(argv) if not a.startswith("--") and (i == 0 or argv[i - 1] not in flags)]
    if len(rest) != 1:
        raise SystemExit(__doc__)
    sizes = [size_of(s) for s in many("--size")] or [DEFAULT_SIZE]
    if len(set(sizes)) != len(sizes):
        raise SystemExit("--size given twice with the same size: each still has its own file")
    return {"out": rest[0], "sizes": sizes, "port": one("--port", DEFAULT_PORT), "agents_port": one("--agents-port", DEFAULT_AGENTS),
            "lines": one("--lines", DEFAULT_LINES), "wide": "--wide" in argv, "plan": "--plan" in argv}


def still_name(w: int, h: int) -> str:
    return f"text-plate-{w}x{h}.png"


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


PLATE_JS = """() => { const pre = [...document.querySelectorAll('pre')].find((p) => p.offsetParent && p.textContent.includes('line'));
  if (!pre) return null; const cs = getComputedStyle(pre), box = pre.parentElement.getBoundingClientRect();
  return { textOverflow: cs.textOverflow, cut: pre.scrollWidth > pre.clientWidth, lines: pre.textContent.split('\\n').length,
           font: cs.fontFamily, font_in: [...document.fonts].some((f) => f.status === 'loaded' && cs.fontFamily.includes(f.family.replaceAll('"', ''))),
           first: pre.textContent.split('\\n')[0].slice(0, 60), head: pre.previousElementSibling?.textContent ?? null,
           plate: [box.left, box.top, box.width, box.height].map(Math.round) }; }"""


def stop_tree(pid: int) -> None:
    import psutil
    try:
        root = psutil.Process(pid)
        procs = root.children(recursive=True) + [root]
    except psutil.Error:
        return
    for p in procs:
        try:
            p.kill()
        except psutil.Error:
            pass
    psutil.wait_procs(procs, timeout=10)


def shoot(o: dict) -> dict:
    # (Playwright and psutil only for the run itself: the tests read this module's scene with neither started)
    import psutil
    from playwright.sync_api import sync_playwright
    sys.path.insert(0, str(REPO / "scripts"))
    from browser_low import LOW, launch_browser
    if not (REPO / "dist" / "main.js").exists():
        raise SystemExit("no build here: npm run build")
    out = Path(o["out"])
    out.mkdir(parents=True, exist_ok=True)
    cell_h = json.loads((REPO / "web" / "art" / "colony.json").read_text(encoding="utf-8"))["cell"][1]
    home = Path(tempfile.mkdtemp(prefix="tni-text-still-"))
    repo, sid = home / "work" / "shop", str(uuid.uuid4())
    (repo / "src").mkdir(parents=True)
    subprocess.run(["git", "init", "-q", str(repo)], check=True)
    log = home / "cfg" / "projects" / "p" / f"{sid}.jsonl"
    log.parent.mkdir(parents=True)
    target, content = str(repo / "src" / FILE), made_up(o["lines"], o["wide"])
    log.write_text("\n".join(scene(sid, str(repo), now_iso(), target, content)) + "\n", encoding="utf-8")

    def again() -> None:
        with open(log, "a", encoding="utf-8") as f:
            f.write(open_write(sid, str(repo), now_iso(), target, content) + "\n")
    env = {k: v for k, v in os.environ.items() if not k.startswith("TNI_")}
    env.update(TNI_CLAUDE_DIRS=str(home / "cfg"), HOME=str(home), USERPROFILE=str(home), TNI_AGENTS_PORT=str(o["agents_port"]),
               TNI_AGENT_STATE=str(home / "state" / "agents.json"), TNI_HERDR="off", TNI_BRIDGE="off", TNI_TOOLS="none")
    kw = {"creationflags": LOW} if os.name == "nt" else {}
    with open(out / "text-still-server.txt", "w", encoding="utf-8") as srv_log:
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
                raise SystemExit(f"the server never answered on {o['port']}: see {out / 'text-still-server.txt'}")
            gatherers = [c.pid for c in psutil.net_connections("tcp") if c.laddr and c.status == "LISTEN" and c.laddr.port == o["agents_port"] and c.pid is not None and c.pid != srv.pid]
            with sync_playwright() as pw:
                b = launch_browser(pw)
                for w, h in o["sizes"]:
                    pg = b.new_page(viewport={"width": w, "height": h})
                    errors, asked = [], []
                    pg.on("pageerror", lambda e, errors=errors: errors.append(str(e)))
                    pg.on("request", lambda r, asked=asked: asked.append(r.url) if "/text" in r.url else None)
                    pg.goto(url + "?text=1")
                    btn = pg.locator(f'button[aria-label="Follow {AGENT}"]')
                    btn.wait_for(timeout=60000)
                    pg.wait_for_timeout(1500)
                    btn.click()
                    seen = None
                    for i in range(90):
                        if i % AGAIN_S == AGAIN_S - 1:
                            again()
                        pg.wait_for_timeout(1000)
                        seen = pg.evaluate(PLATE_JS)
                        if seen:
                            break
                    pg.wait_for_timeout(1500)
                    seen = pg.evaluate(PLATE_JS) or seen
                    # (how tall the follow drew her: the page asks for text only from a height up, so a plate that
                    # never shows says here whether the follow's zoom is why)
                    k = pg.evaluate("() => window.__tni?.camera?.().view?.k ?? null")
                    shot = out / still_name(w, h)
                    pg.screenshot(path=str(shot))
                    stills.append({"size": [w, h], "file": str(shot), "shown": bool(seen), **(seen or {}),
                                   "agent_px": None if k is None else round(cell_h * k, 1),
                                   "inside": bool(seen) and inside(seen["plate"], w, h), "text_requests": len(asked), "errors": errors[:5]})
                    pg.close()
                    again()
                b.close()
        finally:
            stop_tree(srv.pid)
            for g in gatherers:
                stop_tree(g)
    shutil.rmtree(home, ignore_errors=True)
    # (and set in the font the page ships: one the page declared, named by the plate, and loaded)
    return {"ok": bool(stills) and all(s["shown"] and s["inside"] and s.get("font_in") for s in stills), "ports": [o["port"], o["agents_port"]], "stills": stills}


def main(argv: list[str]) -> int:
    o = options(argv)
    if o["plan"]:
        lines = scene("SESSION", "HOME/work/shop", "NOW", f"HOME/work/shop/src/{FILE}", made_up(o["lines"], o["wide"]))
        written = json.loads(lines[2])["message"]["content"][0]["input"]["content"].split("\n")
        print(json.dumps({"agent": AGENT, "file": FILE, "log_lines": len(lines), "kinds": [json.loads(l)["type"] for l in lines],
                          "written_lines": len(written), "longest": max(map(len, written)), "first": written[0], "last": written[-1],
                          "ports": [o["port"], o["agents_port"]], "stills": [still_name(w, h) for w, h in o["sizes"]], "sizes": o["sizes"]}))
        return 0
    res = shoot(o)
    print(json.dumps(res))
    return 0 if res["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
