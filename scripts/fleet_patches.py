r"""The two places the gatherer deliberately differs from Command Bridge's fleet.py (spec 005 AC3), applied to fleet.py so
its totals can be compared with the gatherer's, and nothing else allowed to differ:

1. A call is counted once. Claude Code writes each message again as an untimestamped `api-request-blob` record, and
   fleet.py's `_ingest_line` counts those calls a second time. Here those records are skipped.
2. A quoted word is never a program or subcommand (FR7). fleet.py's `normalize_command` splits on `;` and `|` inside
   quotes. Here quoted text is removed first, exactly as `stripQuoted` in src/server/shell.ts does: a quoted path with no
   separator in it stays (spaces closed up), anything else quoted becomes a space, a quote left open cuts the line, and an
   escaped separator (`\;`, PowerShell's backtick) is text. Before that, a variable the call operator runs (`& $v`) is
   resolved from a literal this same command assigns it (`resolve_called`), as the gatherer does, an
   assignment runs what it assigns (`run_assigned`), and a loop's or an if's body runs what it holds
   (`open_bodies`).
3. A user's own tools with subcommands (`subcommands` in the file `TNI_TOOLS` names, default `~/.tni-tools.json`, `none`
   for none, as src/server/tools.ts reads it): each of their subcommands is a box, as the gatherer has them; and its
   `contains` marks commit where the call stands, as the gatherer's mark rows do, and its `aliases` name a script as its
   tool.

Used by scripts/fleet_totals.py (AC3's golden), and by the live entity check (AC6) and the day replay (AC11), which stay
private.
Both are idempotent, so a fleet.py that already fixes them gives the same totals.
"""
import json
import os
import re


def strip_quoted(line: str) -> str:
    def one(m: re.Match) -> str:
        inner, at = m.group(0)[1:-1], m.start()
        alone = at == 0 or re.match(r"[\s&;|(]", m.string[at - 1]) is not None   # a path glued to `$v=` is a value
        return re.sub(r"\s", "_", inner) if alone and re.search(r"[\\/]", inner) and not re.search(r"[;|&\n]", inner) else " "
    closed = re.sub(r"\"[^\"]*\"|'[^']*'", one, re.sub(r"[\\`][;&|]", " ", line))   # an escaped separator is text
    # a quote left open: everything after it is inside it, as a shell reads it
    m = re.search(r"[\"']", closed)
    return closed[: m.start()] if m else closed


def resolve_called(line: str) -> str:
    """The call operator on a variable (`$v='C:\\x\\command-bridge.cmd'; & $v brief`): `& $v` becomes `& <the literal>` when
    this same command assigns `$v` one word or path, exactly as `resolveCalled` in src/server/shell.ts does."""
    vars_ = {}
    for m in re.finditer(r"\$(\w+)\s*=\s*(?:'([^']*)'|\"([^\"$`]*)\")", line):
        vars_[m.group(1).lower()] = m.group(2) if m.group(2) is not None else m.group(3)
    if not vars_:
        return line

    def one(m: re.Match) -> str:
        v = vars_.get(m.group(2).lower())
        if v is None or not v.strip() or re.search(r"[;|&\n'\"`$]", v) or (re.search(r"\s", v.strip()) and not re.search(r"[\\/]", v)):
            return m.group(0)
        return "&" + (m.group(1) or " ") + re.sub(r"\s", "_", v.strip())
    return re.sub(r"&(\s*)\$(\w+)\b", one, line)


def run_assigned(line: str) -> str:
    """An assignment runs what it assigns (`$t=Get-Date`), exactly as `runAssigned` in src/server/shell.ts does."""
    return re.sub(r"(^|[;|&\n(]\s*|^\s+)\$\w+\s*=(?!=)\s*(?=[A-Za-z&])(?![^\s;|&]*[\\/])", r"\1", line)


def open_bodies(line: str) -> str:
    """A loop's or an if's body runs what it holds (`for f in a b; do git add $f; done` is git), exactly as `openBodies` in
    src/server/shell.ts does: `do`, `then` and `else` at a segment's start go, so the command after them is read."""
    return re.sub(r"(^|&&|\|\||[;\n|])(\s*)(?:do|then|else)[ \t]+(?=\S)", r"\1\2", line)


def own_subcommands(env: str | None = os.environ.get("TNI_TOOLS"), home: str = os.path.expanduser("~")) -> set[str]:
    """The tools file's `subcommands`, read the way src/server/tools.ts reads it; an unreadable file adds none."""
    if env == "none":
        return set()
    path = env or os.path.join(home, ".tni-tools.json")
    try:
        with open(path, encoding="utf-8") as f:
            subs = json.load(f).get("subcommands", [])
        return {s for s in subs if isinstance(s, str)}
    except (OSError, ValueError, AttributeError):
        return set()


SUBCOMMAND_TOOLS_ADDED = own_subcommands()


def own_marks(env: str | None = os.environ.get("TNI_TOOLS"), home: str = os.path.expanduser("~")) -> list[str]:
    """The tools file's `contains` commit marks, read the way src/server/tools.ts reads them; an unreadable file adds none."""
    if env == "none":
        return []
    path = env or os.path.join(home, ".tni-tools.json")
    try:
        with open(path, encoding="utf-8") as f:
            marks = json.load(f).get("marks", [])
        return [m["contains"] for m in marks if isinstance(m, dict) and isinstance(m.get("contains"), str)]
    except (OSError, ValueError, AttributeError):
        return []


COMMIT_MARKS_ADDED = own_marks()


def own_aliases(env: str | None = os.environ.get("TNI_TOOLS"), home: str = os.path.expanduser("~")) -> dict[str, str]:
    """The tools file's `aliases` (a script that is a tool by another name), read the way src/server/tools.ts reads them."""
    if env == "none":
        return {}
    path = env or os.path.join(home, ".tni-tools.json")
    try:
        with open(path, encoding="utf-8") as f:
            aliases = json.load(f).get("aliases", {})
        return {k: v for k, v in aliases.items() if isinstance(k, str) and isinstance(v, str)}
    except (OSError, ValueError, AttributeError):
        return {}


ALIASES_ADDED = own_aliases()

SESSION_ENDED = "[Tool call interrupted: the session ended before"


def drop_session_ended(line: str) -> str:
    """A result the harness writes, on its return, for a call its session ended under is no output: the gatherer ends that
    call `abandoned` at the exit (spec 005, duration) and counts nothing of it. Here its block is removed the same way."""
    if SESSION_ENDED not in line:
        return line
    try:
        o = json.loads(line)
    except ValueError:
        return line
    content = o.get("message", {}).get("content") if isinstance(o.get("message"), dict) else None
    if not isinstance(content, list):
        return line
    def text(b) -> str:
        c = b.get("content")
        return c if isinstance(c, str) else "".join(x.get("text", "") for x in c if isinstance(x, dict)) if isinstance(c, list) else ""
    o["message"]["content"] = [b for b in content if not (isinstance(b, dict) and b.get("type") == "tool_result" and text(b).lstrip().startswith(SESSION_ENDED))]
    return json.dumps(o)


def apply(fleet) -> None:
    if getattr(fleet, "_spec005_patched", False):
        return
    ingest, normalize = fleet._ingest_line, fleet.normalize_command
    # (any further arguments passed through: Command Bridge's fleet.py has since gained its own `spec005` flag)
    fleet._ingest_line = lambda line, st, since, *a, **k: None if '"api-request-blob"' in line[:300] else ingest(drop_session_ended(line), st, since, *a, **k)
    # (a user's own script alias, as the gatherer reads it: fleet.py knows only its own one)
    fleet.normalize_command = lambda line, *a, **k: [(ALIASES_ADDED.get(c, c), s) for c, s in
                                                      normalize(open_bodies(run_assigned(strip_quoted(resolve_called(line)))), *a, **k)]
    fleet._SUBCOMMAND_TOOLS = set(fleet._SUBCOMMAND_TOOLS) | SUBCOMMAND_TOOLS_ADDED
    # (a user's own commit tool, a `contains` mark in the tools file, commits where the call stands, as the gatherer's
    # mark rows do; fleet.py's own text fallback names one tool only)
    commits = fleet.commits_in
    fleet.commits_in = lambda cmd, cwd: commits(cmd, cwd) or ([cwd] if any(m in cmd for m in COMMIT_MARKS_ADDED) else [])
    fleet._spec005_patched = True
