"""IS A LANE'S AGENT SHOWN WORKING WHEN ITS OWN LOG SAYS IT ISN'T? One lane, read three ways side by side: its own
session log (did its turn end in its reply, and how long since its last tool call or turn), the live gatherer (its
activity and the jobs it lists), and the live world (its place: a station, the cafe, or a bed).

    python scripts/lane_check.py <lane> [--grace 30] [--log <session .jsonl>] [--agents <url or file>] [--world <url or file>]
                                 [--now <epoch>]

Red is the symptom this was written for: a turn that ended in its reply, silent past the grace, that the gatherer still
calls working, or that the world still stands at a station though the gatherer has had it idle past the grace. Waiting
on a background run is not acting, so a shell job still running changes nothing; a call of its own still open (its turn
not over) is work, and so is a sub-agent it launched that still runs: neither is ever red.

The grace is the world's, 30 s. The station half counts it from the gatherer's idle time, as the world does, not from
the log's last word: the gatherer marks the agent idle a few seconds after that word, so a check landing between the two
would read red on a good build.

The log is found by the lane's name: the newest session log, changed in the last day, whose own name record (its
agent-name, else its title) is the lane, in TNI_CLAUDE_DIRS or every ~/.claude* folder with a projects/ in it. --log
names it instead. --agents and --world default to the gatherer's and the server's own ports on this machine; a file
holding the same JSON reads in their place.

One JSON line out. Exit: 0 green, 1 red, 2 no such lane or log, or a reader that doesn't answer."""
from __future__ import annotations

import argparse
import datetime
import json
import os
import pathlib
import sys
import time
import urllib.request

AGENTS = "http://127.0.0.1:8792/agents"
WORLD = "http://127.0.0.1:8790/world"
DAY_S = 86400


def config_dirs() -> list[pathlib.Path]:
    """TNI_CLAUDE_DIRS, else every ~/.claude* folder with a projects/ in it (the gatherer's own rule)."""
    env = os.environ.get("TNI_CLAUDE_DIRS")
    if env:
        return [pathlib.Path(d) for d in env.split(os.pathsep) if d]
    return sorted(d for d in pathlib.Path.home().glob(".claude*") if (d / "projects").is_dir())


def name_of(path: pathlib.Path) -> str | None:
    """A session log's own name: its last agent-name record, else its last title."""
    agent = title = None
    with open(path, encoding="utf-8", errors="replace") as f:
        for line in f:
            if '"agent-name"' not in line and '"custom-title"' not in line:
                continue
            try:
                r = json.loads(line)
            except ValueError:
                continue
            if r.get("type") == "agent-name" and r.get("agentName"):
                agent = r["agentName"]
            elif r.get("type") == "custom-title" and r.get("customTitle"):
                title = r["customTitle"]
    return agent or title


def find_log(lane: str, dirs: list[pathlib.Path], now: float) -> pathlib.Path | None:
    """The newest session log changed in the last day that names itself the lane (a sub-agent's log never does: those sit
    a folder deeper)."""
    logs = [p for d in dirs for p in (d / "projects").glob("*/*.jsonl")]
    recent = sorted((p for p in logs if now - p.stat().st_mtime < DAY_S), key=lambda p: p.stat().st_mtime, reverse=True)
    return next((p for p in recent if name_of(p) == lane), None)


def log_facts(lines) -> dict:
    """From its own log: whether its turn ended in its reply, and the time of its last tool call, prompt or turn end."""
    last, replied = 0.0, False
    for line in lines:
        try:
            r = json.loads(line)
        except ValueError:
            continue
        ts = r.get("timestamp")
        if not ts or r.get("isSidechain"):
            continue
        t = datetime.datetime.fromisoformat(ts.replace("Z", "+00:00")).timestamp()
        msg = r.get("message") if isinstance(r.get("message"), dict) else {}
        content = msg.get("content")
        parts = content if isinstance(content, list) else []
        if r.get("type") == "assistant":
            if any(isinstance(c, dict) and c.get("type") == "tool_use" for c in parts):
                last, replied = max(last, t), False
            elif msg.get("stop_reason") == "end_turn":
                replied = True
        elif r.get("type") == "user":
            prompt = isinstance(content, str) or any(isinstance(c, dict) and c.get("type") == "text" for c in parts)
            if prompt and not r.get("isMeta"):
                last, replied = max(last, t), False
            elif any(isinstance(c, dict) and c.get("type") == "tool_result" for c in parts):
                replied = False
        elif r.get("type") == "system" and r.get("subtype") == "turn_duration":
            last, replied = max(last, t), True
    return {"replied": replied, "last": last}


def read_json(source: str):
    if source.startswith(("http://", "https://")):
        with urllib.request.urlopen(source, timeout=10) as r:
            return json.load(r)
    return json.loads(pathlib.Path(source).read_text(encoding="utf-8"))


def place_of(at) -> str:
    """A world place in words: the station's name, the cafe, or a bed."""
    if isinstance(at, dict) and "station" in at:
        return f"station {at['station']}"
    if isinstance(at, dict) and "bed" in at:
        return f"bed {at['bed']}"
    return str(at)


def verdict(facts: dict, agent: dict, world_agent: dict, now: float, grace: float) -> dict:
    silent = now - facts["last"]
    at = world_agent.get("at")
    at_station = isinstance(at, dict) and "station" in at
    jobs = agent.get("jobs") or []
    # (a sub-agent it launched, still running after its reply, is work: only a shell job is waiting)
    launched = any(j.get("tool") in ("Agent", "Task") for j in jobs)
    working = agent.get("activity") != "idle"
    idle_s = now - agent["since"] if not working and isinstance(agent.get("since"), (int, float)) else None
    stands = at_station and idle_s is not None and idle_s > grace
    red = facts["replied"] and not launched and silent > grace and (working or stands)
    why = ("its turn ended in its reply and it has been silent past the grace, yet "
           + " and ".join(w for w, on in (("the gatherer calls it " + str(agent.get("activity")), working),
                                         ("the world stands it at a station, idle past the grace", stands)) if on)) if red else None
    return {"replied": facts["replied"], "silent_s": round(silent), "activity": agent.get("activity"),
            "idle_s": None if idle_s is None else round(idle_s), "jobs": [j.get("command") or j.get("tool") for j in jobs],
            "place": place_of(at), "red": red, "why": why}


def main(argv: list[str]) -> int:
    p = argparse.ArgumentParser(prog="lane_check.py", description=(__doc__ or "").split("\n\n")[0])
    p.add_argument("lane")
    p.add_argument("--grace", type=float, default=30.0)
    p.add_argument("--log")
    p.add_argument("--agents", default=AGENTS)
    p.add_argument("--world", default=WORLD)
    # (the moment the check is made, as an epoch: a test names it, so ages read the same however long the script took to start)
    p.add_argument("--now", type=float)
    a = p.parse_args(argv)
    now = time.time() if a.now is None else a.now
    log = pathlib.Path(a.log) if a.log else find_log(a.lane, config_dirs(), now)
    if log is None or not log.is_file():
        print(json.dumps({"lane": a.lane, "error": "no session log names itself this lane in the last day (--log names one)"}))
        return 2
    try:
        agents, world = read_json(a.agents)["agents"], read_json(a.world)["agents"]
    except (OSError, ValueError, KeyError) as e:
        print(json.dumps({"lane": a.lane, "error": f"a reader didn't answer: {e}"}))
        return 2
    agent = next((x for x in agents if x.get("lane") == a.lane), None)
    world_agent = next((x for x in world if x.get("lane") == a.lane), None)
    if agent is None or world_agent is None:
        print(json.dumps({"lane": a.lane, "error": "the gatherer or the world has no such lane"}))
        return 2
    with open(log, encoding="utf-8", errors="replace") as f:
        facts = log_facts(f)
    out = {"lane": a.lane, "log": str(log), **verdict(facts, agent, world_agent, now, a.grace)}
    print(json.dumps(out))
    return 1 if out["red"] else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
