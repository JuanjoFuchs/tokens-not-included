"""THE NPM PACKAGE AS A STRANGER GETS IT (spec 006 AC7): the public tree packed as npm packs it, the tarball installed into an
empty folder, and `npx tokens-not-included` started there. One command, one JSON line.

    python scripts/pack_check.py --tree <public copy> [--port 0] [--wait 120] [--keep] [--report <export's report>]
    python scripts/pack_check.py --tree <public copy> --dry-run      # the refusals alone: nothing copied, packed or started

`--tree` is the tree that ships: the public repo's checkout, or the release's export of it before it is pushed (never the
private checkout, which still holds release/). It is copied into a fresh folder outside it, so the tree itself stays as it
was; there it runs `npm ci` (the lockfile's tree) and `npm pack`, whose prepack builds dist/. The tarball must hold only
the files spec 006 FR3 allows (PACK_DIRS and PACK_FILES, below), and its size and file count are the result's: the owner
rules on the size (NFR3), so the number is reported as it is, never cut to fit. Then, in a new empty folder, `npm install <tarball>` and `npx tokens-not-included --port <free>`,
with an empty home (no Claude Code logs of anyone's) and a PATH of node, git and the system alone (no `command-bridge`).
It passes when `/world` answers an empty building, the page and its script load, the gatherer it starts answers on the
port it was given (FR8: `npx` starts both), and the server's log holds no error.

Then the README's other line, `npx tokens-not-included --demo`, from the same installed folder and the same empty home, on a
port of its own: its bare page is sent (a 3xx, not followed) to the shipped scene, and the demo's answers are clone_check's
(an empty bare /world, the scene with its agents, the page and its script, a live route refused), with no gatherer started
on the port it was given and a clean log. Nothing else checked that line: clone_check's demo runs from a clone.

Everything it started is stopped at the end (the gatherer is detached: found by the run's folder on its command line), and
the folder removed unless `--keep`. Nothing is published or pushed (FR9). A heavy run: it installs twice, builds and serves,
so it takes the slot, and its children run below normal.
"""
from __future__ import annotations

import argparse
import http.client
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.parse
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from clone_check import (BELOW, DEFAULT_PORTS, DEMO_SCENE, demo_checks, demo_ok, finish, free_port, get,  # noqa: E402
                         plain_path, port_free, run, stop_run, tool, verdict)

BIN = "tokens-not-included"
MIB = 2 ** 20
# (spec 006 FR3: what the npm tarball may hold, fixed here rather than read from package.json, so a widened `files` there
# is caught instead of trusted. The one list: the release's scan reads it from here)
PACK_DIRS = ("dist", "web", "schema")
PACK_FILES = {"package.json", "README.md", "LICENSE", "ASSETS-LICENSE"}


def stray_files(paths: list[str]) -> list[str]:
    """The paths outside what FR3 allows."""
    return [f for f in paths if f not in PACK_FILES and not any(f.startswith(d + "/") for d in PACK_DIRS)]


def pack_summary(entry: dict) -> str:
    """WHAT THE TARBALL WEIGHS, IN THE SCAN'S REPORT (spec 006 AC7, NFR3: the size and file count are the owner's to rule
    on): one `npm pack --json` entry of an unbuilt tree (scripts off, so `dist/` is not in it) as its file count, packed and
    unpacked MiB, saying it is unbuilt so the number is never taken for the shipped one, which this script's run measures."""
    mib = lambda n: f"{(n or 0) / 2 ** 20:.1f} MiB"
    return (f"ran: {entry.get('entryCount', len(entry.get('files', [])))} files, {mib(entry.get('size'))} packed, "
            f"{mib(entry.get('unpackedSize'))} unpacked (not built: dist/ not counted; pack_check.py packs it built)")


def tarball_facts(entry: dict) -> dict:
    """One `npm pack --json` entry as what the report needs: its file count, packed and unpacked size, and every file
    outside what FR3 allows (`stray`)."""
    files = [f["path"] for f in entry.get("files", [])]
    stray = stray_files(files)
    return {"files": entry.get("entryCount", len(files)), "packed_mib": round((entry.get("size") or 0) / MIB, 1),
            "unpacked_mib": round((entry.get("unpackedSize") or 0) / MIB, 1), "built": any(f.startswith("dist/") for f in files),
            "stray": stray[:20], "stray_count": len(stray), "name": entry.get("filename")}


REPORT_LINE = "- npm pack:"


def built_line(result: dict) -> str:
    """THE SHIPPED SIZE IN THE REPORT THE OWNER READS (spec 006 AC7, NFR3): this run's tarball, built, as one report line,
    in place of the export's unbuilt count, and whether the stranger's install and start passed."""
    t = result.get("tarball")
    if not t:
        return f"{REPORT_LINE} failed before the tarball was made: {result.get('error', 'no tarball')}"
    run = "passed" if result.get("ok") else f"FAILED ({result.get('error') or 'see pack_check output'})"
    return (f"{REPORT_LINE} built, {t['files']} files, {t['tarball_mib']} MiB tarball ({t['packed_mib']} MiB packed, "
            f"{t['unpacked_mib']} MiB unpacked), {t['stray_count']} stray; installed and started as a stranger: {run}")


def with_built(report: str, line: str) -> str:
    """The export's report with its npm pack line replaced by the built one; a report with no such line is refused, so a
    report that never shows the built size can't pass for one that does."""
    lines = report.split("\n")
    at = [i for i, l in enumerate(lines) if l.startswith(REPORT_LINE)]
    if len(at) != 1:
        raise ValueError(f"the report has {len(at)} lines starting {REPORT_LINE!r}, not one")
    lines[at[0]] = line
    return "\n".join(lines)


def world_checks(base: str, fetch=get) -> dict:
    """What an installed TNI on an empty home must answer: /world an empty building, the page and its script."""
    code, body = fetch(f"{base}/world")
    agents = None
    if code == 200:
        try:
            w = json.loads(body)
            w = w[-1] if isinstance(w, list) and w else w
            agents = w.get("agents") if isinstance(w, dict) else None
        except ValueError:
            pass
    return {"world": code, "world_empty": agents == [], "page": fetch(f"{base}/")[0], "script": fetch(f"{base}/app.js")[0]}


def pack_ok(facts: dict, checks: dict, gatherer_up: bool, errors: list[str]) -> bool:
    """Whether the run passed: a built tarball of only the allowed files, and the installed server's answers, its gatherer
    up, its log clean."""
    return (facts.get("built") is True and facts.get("stray_count", 1) == 0 and checks.get("world") == 200
            and checks.get("world_empty") is True and checks.get("page") == 200 and checks.get("script") == 200
            and gatherer_up and not errors)


def head(url: str) -> tuple[int, str]:
    """A GET whose redirect is NOT followed: its status and its Location ("" when none), (0, "") when nothing answers."""
    u = urllib.parse.urlsplit(url)
    try:
        c = http.client.HTTPConnection(u.hostname or "127.0.0.1", u.port, timeout=5)
        c.request("GET", u.path or "/")
        r = c.getresponse()
        return r.status, r.getheader("Location") or ""
    except OSError:
        return 0, ""


def sent_to_scene(status: int, location: str) -> bool:
    """Whether the demo's bare page sends the browser on to the shipped scene, as the README's `--demo` line promises."""
    return 300 <= status < 400 and f"agents={DEMO_SCENE}" in location


def demo_leg_ok(checks: dict, redirect: tuple[int, str], gatherer_started: bool, errors: list[str]) -> bool:
    """Whether `npx tokens-not-included --demo` passed: clone_check's demo answers, the bare page sent to the scene, no
    gatherer on the port it was given, a clean log."""
    return sent_to_scene(*redirect) and demo_ok(checks, gatherer_started, errors)


def listening(port: int) -> bool:
    """Whether anything answers a connect on 127.0.0.1:`port`: a server or gatherer still running there. Never a bind test:
    on Linux a stopped server's port is kept in TIME_WAIT for longer than a stop is given, so a bind is refused with
    nothing running, and a stop that worked read as one that missed."""
    with socket.socket() as c:
        c.settimeout(1)
        return c.connect_ex(("127.0.0.1", port)) == 0


def still_answering(ports: list[int], answers=listening, wait_s: float = 10) -> list[int]:
    """The ports among `ports` still answered after a stop, given `wait_s` to let go: a live server or gatherer the stop
    missed."""
    t0 = time.monotonic()
    while True:
        held = [p for p in ports if answers(p)]
        if not held or time.monotonic() - t0 >= wait_s:
            return held
        time.sleep(0.5)


def run_ok(live_ok: bool, live_left: list[int], demo_answered: bool, demo_ok_: bool) -> bool:
    """Both legs passed, and the live leg's server and gatherer were really gone before the demo started: once the demo
    takes over, `finish` tracks only the demo's server, so a live one the stop missed would otherwise pass unseen."""
    return live_ok and not live_left and demo_answered and demo_ok_


def log_errors(path: Path) -> list[str]:
    text = path.read_text(encoding="utf-8", errors="replace")
    return [l for l in text.splitlines() if "error" in l.lower() or "refused" in l.lower()]


def main() -> int:
    ap = argparse.ArgumentParser(description=(__doc__ or "").split("\n")[0])
    ap.add_argument("--tree", required=True, help="the tree that ships: the public repo's checkout, or the release's export")
    ap.add_argument("--port", type=int, default=0, help="the installed server's port (default 0: a free one, picked for the run)")
    ap.add_argument("--wait", type=float, default=120, help="seconds to wait for /world")
    ap.add_argument("--keep", action="store_true", help="leave the run's folder for a look")
    ap.add_argument("--dry-run", action="store_true", help="check the tree and the port and stop: copy, pack and start nothing")
    ap.add_argument("--report", help="the export's scan report: its npm pack line becomes this run's built one")
    a = ap.parse_args()
    report = Path(a.report) if a.report else None
    if report is not None:
        try:
            with_built(report.read_text(encoding="utf-8"), REPORT_LINE)
        except (OSError, ValueError) as e:
            print(f"--report {report}: {e}", file=sys.stderr)
            return 1
    tree = Path(a.tree).resolve()
    if not (tree / "package.json").exists():
        print(f"--tree {tree} has no package.json: give the public copy", file=sys.stderr)
        return 1
    if (tree / ".git").exists() and (tree / "release").is_dir():
        print(f"--tree {tree} is a checkout, not the public copy: it still holds release/; give the tree that ships", file=sys.stderr)
        return 1
    if a.port in DEFAULT_PORTS:
        print(f"--port {a.port} is a default port of TNI or Command Bridge; pick another", file=sys.stderr)
        return 1
    if a.port and not port_free(a.port):
        print(f"--port {a.port} is in use; pick a free one", file=sys.stderr)
        return 1
    if a.dry_run:
        print(json.dumps({"ok": True, "dry_run": True, "tree": str(tree), "port": a.port}))
        return 0
    port = a.port or free_port()

    base = Path(tempfile.mkdtemp(prefix="tni-pack-"))
    work, app, home = base / "tree", base / "app", base / "home"
    steps: list[dict] = []
    result: dict = {"tree": str(tree), "port": port, "folder": str(base)}
    server, log = None, None
    try:
        shutil.copytree(tree, work, ignore=shutil.ignore_patterns("node_modules", ".git"))
        for d in (app, home):
            d.mkdir()
        env = {k: v for k, v in os.environ.items() if not k.startswith(("TNI_", "GIT_", "COMMAND_BRIDGE", "CLAUDE", "npm_"))}
        env.update(PATH=plain_path(), HOME=str(home), USERPROFILE=str(home), npm_config_cache=str(base / "npm-cache"))
        run("npm ci", ["npm", "ci", "--no-audit", "--no-fund"], work, env, steps)
        t0 = time.monotonic()
        r = subprocess.run(tool(["npm", "pack", "--json", "--pack-destination", str(base)], env), cwd=work, env=env,
                           capture_output=True, text=True, creationflags=BELOW)
        steps.append({"step": "npm pack", "ok": r.returncode == 0, "s": round(time.monotonic() - t0, 1)})
        if r.returncode != 0:
            raise RuntimeError(f"npm pack failed ({r.returncode}): {(r.stderr or r.stdout)[-800:]}")
        # (prepack's build prints before the JSON: the JSON is the last top-level array in the output)
        entry = json.loads(r.stdout[r.stdout.rindex("\n[") + 1:] if "\n[" in r.stdout else r.stdout)[0]
        facts = tarball_facts(entry)
        tgz = base / entry["filename"]
        facts["tarball_mib"] = round(tgz.stat().st_size / MIB, 1)
        result["tarball"] = facts
        run("npm install <tarball>", ["npm", "install", "--no-audit", "--no-fund", str(tgz)], app, env, steps)
        agents_port = free_port()
        senv = {**env, "TNI_AGENTS_PORT": str(agents_port)}
        log = (base / "server.log").open("w", encoding="utf-8")
        url = f"http://127.0.0.1:{port}"
        server = subprocess.Popen(tool(["npx", "--no-install", BIN, "--port", str(port)], senv), cwd=app, env=senv,
                                  stdout=log, stderr=subprocess.STDOUT, creationflags=BELOW)
        t0, answered = time.monotonic(), None
        while time.monotonic() - t0 < a.wait and answered is None:
            if get(f"{url}/world")[0] == 200:
                answered = round(time.monotonic() - t0, 1)
            else:
                time.sleep(1)
        checks = world_checks(url)
        # (FR8: npx starts the gatherer too; given its port, it answers there)
        t0 = time.monotonic()
        while time.monotonic() - t0 < 30 and port_free(agents_port):
            time.sleep(1)
        gatherer_up = not port_free(agents_port)
        log.close()
        errors = log_errors(base / "server.log")
        result.update(answered_s=answered, checks=checks, gatherer_up=gatherer_up, agents_port=agents_port, log_errors=errors[:5])
        live_ok = answered is not None and pack_ok(facts, checks, gatherer_up, errors)

        # THE README'S OTHER LINE: `npx tokens-not-included --demo`, the same installed folder and empty home. The live
        # server and the gatherer it left detached go first (both found by the run's folder), so neither answers for it.
        result["stopped_live"] = stop_run(server, base)
        server = None
        live_left = still_answering([port, agents_port])
        result["live_left"] = live_left
        demo_port, demo_agents = free_port(), free_port()
        denv = {**env, "TNI_AGENTS_PORT": str(demo_agents)}
        log = (base / "demo.log").open("w", encoding="utf-8")
        durl = f"http://127.0.0.1:{demo_port}"
        server = subprocess.Popen(tool(["npx", "--no-install", BIN, "--demo", "--port", str(demo_port)], denv), cwd=app,
                                  env=denv, stdout=log, stderr=subprocess.STDOUT, creationflags=BELOW)
        t0, dans = time.monotonic(), None
        while time.monotonic() - t0 < a.wait and dans is None:
            if get(f"{durl}/world")[0] == 200:
                dans = round(time.monotonic() - t0, 1)
            else:
                time.sleep(1)
        redirect = head(f"{durl}/")
        dchecks = demo_checks(durl)
        # (a demo starts nothing live: the gatherer port it was given must still be free once it has answered)
        dgatherer = listening(demo_agents)
        log.close()
        derrors = log_errors(base / "demo.log")
        result["demo"] = {"port": demo_port, "answered_s": dans, "redirect": list(redirect), "checks": dchecks,
                          "gatherer_started": dgatherer, "log_errors": derrors[:5]}
        result["ok"] = run_ok(live_ok, live_left, dans is not None, demo_leg_ok(dchecks, redirect, dgatherer, derrors))
    except Exception as e:  # a step's failure is the result, said in one line
        result.update(ok=False, error=str(e))
    finally:
        result["steps"] = steps
        result.update(finish(base, server, base, log, a.keep))
        result["ok"] = verdict(result)
    if report is not None:
        report.write_text(with_built(report.read_text(encoding="utf-8"), built_line(result)), encoding="utf-8")
    print(json.dumps(result))
    return 0 if result.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
