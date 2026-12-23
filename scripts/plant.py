"""Plant each fault in a plan, run the check, and prove it goes red; then restore the source byte for byte.

    python scripts/plant.py <plan.json> -- <command ...>

The plan is a list of {"name", "file", "find", "replace"}: `find` must occur exactly once in `file` (a path from the
current directory); a "\\n" in it matches a CRLF file's "\\r\\n". The command runs once unplanted first and must pass (a plant only counts against a green base;
a red one's whole output goes to stderr, so why it was red can be read without running it again),
then once per plant, which must fail. Each file is read and written as bytes and its restore checked as bytes, so a
line-ending change can't pass for a restore. A plant may carry more edits that go in with it and come out with it
("and": [{"file", "find", "replace"}, ...]), for two rules that back each other, where taking out either alone proves
nothing; each of its finds must occur once too. Prints one JSON line:
{"base": "green", "plants": [{"name", "red"}], "restored": true}; exits 1 when the base is red, a plant stays green, a
`find` isn't there once, or a restore differs.

A plant may name the tests it must turn red ("red": ["<test file> > <describe> > <test>", ...]). It then counts as red only if
the command failed AND each named test shows on a failure line of its output ("FAIL ... <name>"); the plant's entry
lists any that didn't as "missing". A failing exit alone proves nothing about which check caught the fault: once
boot-parallel's B6 failed only through vitest's own unhandled-rejection report, every test green.
A named test is its whole name, file > describe > ... > test, and it matches only as the end of a FAIL line with no
" > " before it: a bare file name, the front of another test's name, or its tail from a word inside its describe,
matched before. A name with no " > " is refused before anything runs.

A named test's file must be one the command runs: a command that leaves it out (another config's tier, a filter)
stays green under every plant, which read as every plant surviving. So after the green base, each named file is
itself broken once (a line no language parses, added at its end), and the command must go red; still green, the run
stops with an error naming the file, before any plant. The file is restored and checked as bytes like a plant's; a
run killed mid-way can leave the line, so a named file that holds it, or isn't there, is refused before anything runs.

    python scripts/plant.py --check <plan.json>

reads a plan against the tree and runs nothing: everything a run refuses before it starts (a `find` not there once, a
name that isn't whole, a named file missing or holding a canary line), and each named red with a part, a describe or
the test, that isn't written in its test file ("unseen": renamed since the plan was written; a name a test builds as
it runs is unseen too). A plan written on one base goes stale as the base moves, and a stale plan found only by its
run costs the run. Prints {"plants": n}, with "error" or "unseen" on a fault, and exits 1 on one.
"""
import json
import re
import subprocess
import sys
from pathlib import Path


def pair(src: bytes, p: dict) -> tuple[bytes, bytes]:
    """The plan's find and replace as bytes, in the file's own line endings: a plan writes "\\n", a CRLF file holds "\\r\\n"."""
    find, replace = p["find"].encode("utf8"), p["replace"].encode("utf8")
    if b"\r\n" in src:
        find, replace = (s.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n") for s in (find, replace))
    return find, replace


def run(cmd: list[str]) -> tuple[bool, str]:
    """Whether the command passed, and what it printed (both streams)."""
    r = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, shell=sys.platform == "win32")
    return r.returncode == 0, r.stdout.decode("utf8", "replace")


def missing(names: list[str], output: str) -> list[str]:
    """The named tests that don't end a failure line of the output, as a whole name (after a space, at the line's end)."""
    fails = [line.rstrip() for line in output.splitlines() if "FAIL" in line]
    # (nothing before the name may hold a ">": the name starts at its file, never inside a longer name's describe)
    return [n for n in names if not any(re.match(r"(?:[^>]*\s)?" + re.escape(n) + r"$", line) for line in fails)]


# The line added to a named test file to see that the command runs it: no language parses it, and `CANARY_MARK` is how
# a line left by a killed run is known.
CANARY_MARK = b"plant.py canary:"
CANARY = b"\n)}] " + CANARY_MARK + b" does the command run this file? [{(\n"


def named_files(plan: list[dict]) -> list[str]:
    """Each test file a plant names a red test in, once, in the plan's order."""
    out: list[str] = []
    for p in plan:
        for n in p.get("red") or []:
            f = n.split(" > ")[0]
            if f not in out:
                out.append(f)
    return out


def unrunnable(files: list[str]) -> str | None:
    """The first named test file that isn't there, or still holds a killed run's canary, or None."""
    for f in files:
        if not Path(f).is_file():
            return f"red test file {f!r} is not a file here"
        if CANARY_MARK in Path(f).read_bytes():
            return f"red test file {f!r} still holds a killed run's canary line: restore it first"
    return None


def unnamed(plan: list[dict]) -> str | None:
    """The first named red that isn't a whole test name (file > ... > test), or None."""
    for p in plan:
        for n in p.get("red") or []:
            if " > " not in n:
                return f"{p['name']}: red test {n!r} is not a whole name (file > describe > test)"
    return None


def edits(p: dict) -> list[dict]:
    """A plant's edits: its own, then each it carries with it (`and`)."""
    return [p, *p.get("and", [])]


def misfound(plan: list[dict]) -> str | None:
    """The first plant with a `find` (its own or one it carries) not in its file exactly once, or None."""
    for p in plan:
        for e in edits(p):
            if not Path(e["file"]).is_file():
                return f"{p['name']}: {e['file']} is not a file here"
            src = Path(e["file"]).read_bytes()
            n = src.count(pair(src, e)[0])
            if n != 1:
                return f"{p['name']}: find occurs {n} times in {e['file']}"
    return None


def refused(plan: list[dict]) -> str | None:
    """Why this plan can't be run on this tree, read from the files alone, or None: what a run checks before it starts."""
    return unnamed(plan) or unrunnable(named_files(plan)) or misfound(plan)


def unseen(plan: list[dict]) -> list[str]:
    """The named reds with a part (a describe, the test) that isn't written in their test file: renamed since the plan was.
    Written means as a whole string, between quotes: a describe's name inside a longer test's name is not that describe."""
    out: list[str] = []
    for p in plan:
        for n in p.get("red") or []:
            file, *parts = n.split(" > ")
            text = Path(file).read_text(encoding="utf8", errors="replace")
            if n not in out and not all(re.search("[\"'`]" + re.escape(part) + "[\"'`]", text) for part in parts):
                out.append(n)
    return out


def check(plan: list[dict]) -> int:
    """`--check`: the plan read against this tree, nothing run and nothing written. One JSON line; exits 1 on any fault."""
    out: dict = {"plants": len(plan)}
    bad = refused(plan)
    if bad:
        out["error"] = bad
    else:
        gone = unseen(plan)
        if gone:
            out["unseen"] = gone
    print(json.dumps(out))
    return 1 if len(out) > 1 else 0


def main(argv: list[str]) -> int:
    if len(argv) == 2 and argv[0] == "--check":
        return check(json.loads(Path(argv[1]).read_text(encoding="utf8")))
    if "--" not in argv or argv.index("--") != 1:
        print(__doc__, file=sys.stderr)
        return 2
    plan = json.loads(Path(argv[0]).read_text(encoding="utf8"))
    cmd = argv[2:]
    out = {"base": None, "plants": [], "restored": True}
    files = named_files(plan)
    bad = refused(plan)
    if bad:
        out["error"] = bad
        print(json.dumps(out))
        return 1
    ok, text = run(cmd)
    out["base"] = "green" if ok else "red"
    if out["base"] != "green":
        # (what the command said goes to stderr, whole: a red base with nothing kept had to be run again to be read)
        sys.stderr.write(text if text.endswith("\n") else text + "\n")
        print(json.dumps(out))
        return 1
    for name in files:
        f = Path(name)
        before = f.read_bytes()
        try:
            f.write_bytes(before + CANARY)
            ok = run(cmd)[0]
        finally:
            f.write_bytes(before)
            if f.read_bytes() != before:
                out["restored"] = False
        if ok or not out["restored"]:
            if ok:
                out["error"] = f"{name}: the command stays green with this file broken, so it runs none of its tests"
            print(json.dumps(out))
            return 1
    for p in plan:
        # (every file the plant touches, as it was, before any of its edits: two edits in one file come out together)
        saved: dict[Path, bytes] = {}
        try:
            for e in edits(p):
                f = Path(e["file"])
                now = f.read_bytes()
                saved.setdefault(f, now)
                find, replace = pair(now, e)
                f.write_bytes(now.replace(find, replace, 1))
            ok, text = run(cmd)
            entry = {"name": p["name"], "red": not ok}
            if p.get("red"):
                gone = missing(p["red"], text)
                if gone:
                    entry.update(red=False, missing=gone)
            out["plants"].append(entry)
        finally:
            for f, before in saved.items():
                f.write_bytes(before)
                if f.read_bytes() != before:
                    out["restored"] = False
    print(json.dumps(out))
    return 0 if out["restored"] and all(x["red"] for x in out["plants"]) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
