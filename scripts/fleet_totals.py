"""The totals Command Bridge's fleet.py gives a recorded-log fixture: the independent answer AC3 holds the gatherer to.

    python scripts/fleet_totals.py [--fixture tests/fixtures/agent-logs] --cb <command-bridge checkout>   (or COMMAND_BRIDGE_REPO)

Writes <fixture>/fleet-totals.json, and fleet-totals-window.json with fleet.py's `since` at WINDOW_CUT (the totals'
window, spec 005 FR2): per agent id (a session id or a sub-agent's id) fleet.py's `files` and `commands`, from
`_read_claude_session` on its log, which folds in every transcript under its `subagents/`. A sub-agent with sub-agents of
its own is its log merged with theirs by `_merge_activity`, in fleet.py's file-name order, since fleet.py only folds into a
session. Read with `since` at the epoch, so nothing is cut by time.

The golden is fleet.py with exactly the two intended differences applied (scripts/fleet_patches.py: a call counted once
against its `api-request-blob` copy, and no quoted word read as a program); fleet.py's own reading is printed beside it,
so what the two differences change is on the record.
"""
from __future__ import annotations

import argparse
import datetime as dt
import glob
import json
import os
import shutil
import sys
import tempfile


def copy_fixture(src: str, dst: str) -> None:
    """A copy per reading: fleet.py keeps its tail state per log path."""
    for p in glob.glob(os.path.join(src, "projects", "**", "*"), recursive=True):
        if os.path.isdir(p):
            continue
        out = os.path.join(dst, os.path.relpath(p, src))
        os.makedirs(os.path.dirname(out), exist_ok=True)
        shutil.copyfile(p, out)


WINDOW_CUT = "2020-02-01T07:05:33+00:00"     # fleet-totals-window.json: fleet.py's `since` here, inside the fixture


def totals(fleet, home: str, since: dt.datetime = dt.datetime(1970, 1, 1, tzinfo=dt.timezone.utc)) -> dict:
    out: dict = {}
    for root in sorted(glob.glob(os.path.join(home, "projects", "*", "*.jsonl"))):
        act = fleet._read_claude_session(root, since)
        out[os.path.basename(root)[:-6]] = entry(act)
        sub_dir = os.path.join(root[:-6], "subagents")
        logs = sorted(glob.glob(os.path.join(sub_dir, "agent-*.jsonl")))
        parent: dict[str, str] = {}
        for log in logs:
            meta = log[:-6] + ".meta.json"
            if os.path.exists(meta):
                with open(meta, encoding="utf-8") as f:
                    m = json.load(f)
                if m.get("parentAgentId"):
                    parent[os.path.basename(log)[6:-6]] = m["parentAgentId"]
        for log in logs:
            aid = os.path.basename(log)[6:-6]
            act = fleet._read_claude_log(log, since)
            for inner in logs:                      # its own sub-agents, at any depth, in fleet.py's file order
                iid, up = os.path.basename(inner)[6:-6], None
                cur = os.path.basename(inner)[6:-6]
                while cur in parent:
                    cur = parent[cur]
                    if cur == aid:
                        up = cur
                        break
                if up:
                    act = fleet._merge_activity(act, fleet._read_claude_log(inner, since))
            out[aid] = entry(act)
    return out


def entry(act: dict) -> dict:
    """fleet.py's reading as the entities document carries it: the totals, the commit count (sub-agents' summed in), the
    log's own last commit, and where its commits landed (`commit_dirs`, sub-agents' summed in)."""
    return {"files": act["files"], "commands": act.get("commands", {}), "commits": act["counts"].get("commits", 0),
            "last_commit": act.get("last_commit_epoch"), "commit_dirs": act.get("commit_dirs", {})}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--fixture", default="tests/fixtures/agent-logs")
    ap.add_argument("--cb", default=os.environ.get("COMMAND_BRIDGE_REPO"))
    a = ap.parse_args()
    if not a.cb:
        ap.error("Command Bridge's checkout: --cb <dir> or COMMAND_BRIDGE_REPO")
    sys.path.insert(0, a.cb)
    from command_bridge import fleet
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import fleet_patches
    tmp = tempfile.mkdtemp(prefix="fleet-totals-")
    try:
        copy_fixture(a.fixture, os.path.join(tmp, "raw"))
        copy_fixture(a.fixture, os.path.join(tmp, "fixed"))
        copy_fixture(a.fixture, os.path.join(tmp, "window"))
        raw = totals(fleet, os.path.join(tmp, "raw"))
        fleet_patches.apply(fleet)
        fixed = totals(fleet, os.path.join(tmp, "fixed"))
        window = totals(fleet, os.path.join(tmp, "window"), dt.datetime.fromisoformat(WINDOW_CUT))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    for name, got in (("fleet-totals.json", fixed), ("fleet-totals-window.json", {"since": WINDOW_CUT, "totals": window})):
        with open(os.path.join(a.fixture, name), "w", encoding="utf-8", newline="\n") as f:
            json.dump(got, f, indent=1, sort_keys=True)
            f.write("\n")
    n = lambda t: sum(r["read"] + r["edit"] + r["write"] for r in t["files"].values()) + sum(r["n"] for r in t["commands"].values())
    for aid in fixed:
        extra = sorted(set(raw[aid]["commands"]) - set(fixed[aid]["commands"]))
        print(f"{aid}: {len(fixed[aid]['files'])} files, {len(fixed[aid]['commands'])} commands, {n(fixed[aid])} touches and runs; "
              f"fleet.py as it is: {n(raw[aid])}" + (f", its extra commands {extra}" if extra else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())
