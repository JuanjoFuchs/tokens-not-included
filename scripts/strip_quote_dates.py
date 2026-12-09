"""Strip the date and time from every quote or mention of the project's owner, keeping the words (the owner's ruling:
"You can quote me, but you cannot specify dates and times.").

    python scripts/strip_quote_dates.py --check [paths...]   list every line still dated, exit 1 if any
    python scripts/strip_quote_dates.py --write [paths...]   rewrite what it reads with certainty, list the rest
    python scripts/strip_quote_dates.py --message <file>     the commit-msg hook: refuse a dated mention in a message

Only comment text changes: `//` and `/* */` in .ts .mjs .js .cjs, `#` and docstrings in .py, `#` in .ps1, `<!-- -->`,
`//` and `/* */` in .html, and every line of .md. A string, a test's title or code is never touched; a dated mention
there is listed for a hand edit. Each file is read and written as bytes, its line endings kept. A second run changes
nothing. With no paths: every tracked file of those kinds but the recorded fixtures. `--name` names whose mentions it
reads (default JJ). Exit: 0 nothing left, 1 lines left to edit by hand (listed), 2 bad arguments."""
import re
import subprocess
import sys
from collections.abc import Callable
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]


def utf8_stdio() -> None:
    """Its input and output in UTF-8 whatever the system's own code page: the files and messages it reads are UTF-8, and
    on Windows without Python's UTF-8 mode a `·` or an emoji piped in came out as other characters (a stranger's clone
    failed its own tests on it, where a machine with PYTHONUTF8 set never would)."""
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")   # type: ignore[union-attr]
        except (AttributeError, ValueError):     # (replaced or closed streams: as they are)
            pass


KINDS = {".ts": "c", ".mjs": "c", ".js": "c", ".cjs": "c", ".py": "py", ".ps1": "sh", ".md": "md", ".html": "html"}
SKIP = ("tests/fixtures/", "web/fixtures/")

# a date (a year's, or a month and day), a time of day (21:59, 16:33:00, 15:51:46-15:53:23), or a date then a time
TIME = r"\d{1,2}:\d\d(?::\d\d)?(?:\.\d+)?(?:-\d{1,2}(?::\d\d){0,2})?"
DATE = r"(?:20\d\d-\d\d-\d\d|(?<![\d-])\d{1,2}-\d\d(?![\d-]))"
# a date or a range of dates (dates joined by /), its time, or a time alone; `~` for an approximate one
STAMP = rf"(?:~?(?:{DATE}(?:/{DATE})*(?:\s+{TIME})?|{TIME}))"
STAMPS = rf"{STAMP}(?:\s*,\s*{STAMP})*"
RELAY = r"(?:,?\s+via\s+[a-z]+)?"
# what stands between a stamp and the name after it
BEFORE = r"(?:;\s*|:\s*|,?\s+(?:from\s+)?)"
# the start of a comment's line, before its text: its marker and the space after it
LEAD = r"\s*(?://|#|\*(?!/)|<!--)?\s*"


def rules(name: str) -> list[tuple[re.Pattern[str], str | Callable[[re.Match[str]], str]]]:
    n = re.escape(name)
    return [
        # the name, then a date, a time, both, and a relay (`via <someone>`), before a colon, a bracket, a quote or more
        # words; a comma, a semicolon or a slash may stand between: the stamps and the relay go, the name stays
        (re.compile(rf"\b{n}(?:,|;|\s+/)?\s+{STAMPS}{RELAY}(?=[\s,:;.)\"'])"), name),
        # the name's possessive and a few words (an audit, the rulings on a mock), then its stamps, bare or bracketed
        (re.compile(rf"\b({n}'s(?:\s+[A-Za-z-]+){{1,4}}?),?\s+{STAMPS}(?=[\s,:;.)])"), r"\1"),
        (re.compile(rf"\b({n}'s(?:\s+[A-Za-z-]+){{1,4}}?)\s+\({STAMPS}\)"), r"\1"),
        # the possessive, then the stamp (the name's recording, dated)
        (re.compile(rf"\b{n}'s\s+{STAMP}\s+"), f"{name}'s "),
        # a stamp set before the name (a heading's, a list's, "<date>: the name's", "<date>, from the name"): a comma
        # before it leaves a space, a bracket or a space before it leaves nothing
        (re.compile(rf"(?:,\s+|(?<=[\s(])){STAMPS}{BEFORE}(?=\(?{n}\b)"),
         lambda m: " " if m.group(0).startswith(",") else ""),
        # a second quote later on the line, stamped on its own between two quotes
        (re.compile(rf"(?<=[\"*])(\s*·?\s*){STAMP}{RELAY}:\s*(?=\*?\")"), r"\1"),
    ]


def tidy(s: str, name: str) -> str:
    """What a removed stamp leaves: a space before punctuation, two commas, the name hard against its quote."""
    s = re.sub(r"\s+([:;)])", r"\1", s)
    s = re.sub(rf"\b({re.escape(name)}),(?=[\"*])", r"\1, ", s)
    return re.sub(r",\s*,", ",", s)


def dated(name: str) -> re.Pattern:
    """A mention of `name` with a date or time within reach, or a stamp set just before it: what's left to edit, and
    what the scan rule fails."""
    n = re.escape(name)
    return re.compile(rf"\b{n}\b[^\n]{{0,60}}?(?:{DATE}|\b{TIME})|(?:{DATE}|\b{TIME}){BEFORE}\(?{n}\b")


def split_dated(lines: list[str], name: str) -> list[int]:
    """The lines (0-based) that begin with a stamp, or whose first string opens on one, right after a line ending on
    the name: a mention broken across two lines, which a line-by-line read never sees (a string's is only listed: a
    string is never rewritten)."""
    end = re.compile(rf"\b{re.escape(name)}[,:]?\s*$")
    head = re.compile(rf"^(?:{LEAD}|[^\"'`\n]*[\"'`]){STAMPS}")
    return [i + 1 for i in range(len(lines) - 1) if end.search(lines[i]) and head.match(lines[i + 1])]


def comment_spans(lines: list[str], kind: str) -> list[tuple[int, int] | None]:
    """For each line, where its comment text starts and ends (None: no comment on it)."""
    out: list[tuple[int, int] | None] = []
    block = False  # inside a docstring
    closing = ""  # inside a block comment: what closes it
    for line in lines:
        if kind == "md":
            out.append((0, len(line)))
            continue
        if kind == "py":
            t = line.strip()
            if block:
                out.append((0, len(line)))
                if '"""' in t or "'''" in t:
                    block = False
                continue
            if re.match(r'^[rbu]?("""|\'\'\')', t):
                out.append((0, len(line)))
                if len(re.findall(r'"""|\'\'\'', t)) < 2:
                    block = True
                continue
            m = re.search(r"(?:^|\s)#", line)
            out.append((m.end(), len(line)) if m else None)
            continue
        if kind == "sh":
            m = re.search(r"(?:^|\s)#", line)
            out.append((m.end(), len(line)) if m else None)
            continue
        # c-like and html (a page's own comments, and its style and script blocks'): block comments carry across lines
        pairs = [("<!--", "-->"), ("/*", "*/")] if kind == "html" else [("/*", "*/")]
        if closing:
            end = line.find(closing)
            out.append((0, len(line) if end < 0 else end))
            if end >= 0:
                closing = ""
            continue
        found = [(line.find(o), o, c) for o, c in pairs if line.find(o) >= 0]
        start, opener, closer = min(found) if found else (-1, "", "")
        line_c = re.search(r"(?:^|[\s;,)])//", line)
        if start >= 0 and (not line_c or start < line_c.start()):
            end = line.find(closer, start + len(opener))
            out.append((start, len(line) if end < 0 else end))
            if end < 0:
                closing = closer
            continue
        out.append((line_c.end(), len(line)) if line_c else None)
    return out


def fix_text(text: str, kind: str, name: str) -> tuple[str, list[tuple[int, str]]]:
    """The text with its comments' stamps removed, and the lines still dated after it (line number, line)."""
    eol = "\r\n" if "\r\n" in text else "\n"
    lines = text.split(eol)
    left, still = [], dated(name)
    spans = comment_spans(lines, kind)
    # a mention broken across two comment lines ("... JJ" then "// <date>, \"...\""): the stamp and what follows it go
    # from the second line, and the first keeps the comma or colon that stood after the stamp
    end = re.compile(rf"\b{re.escape(name)}([,:]?)(\s*)$")
    head = re.compile(rf"^(\s*(?:\*(?!/)\s*)?){STAMPS}{RELAY}(?:(:)\s*|,\s*|\s+)")
    for i in range(len(lines) - 1):
        this, nxt = spans[i], spans[i + 1]
        if not this or not nxt:
            continue
        (a, z), (c, d) = this, nxt
        tail, m = end.search(lines[i][a:z]), head.match(lines[i + 1][c:d])
        if not tail or not m:
            continue
        lines[i + 1] = lines[i + 1][:c] + m.group(1) + lines[i + 1][c + m.end():]
        spans[i + 1] = (c, d - m.end() + len(m.group(1)))
        if not tail.group(1):
            at = a + tail.end(0) - len(tail.group(2))
            lines[i] = lines[i][:at] + (m.group(2) or ",") + lines[i][at:]
            spans[i] = (a, z + 1)
    left += [(i + 1, lines[i].strip()) for i in split_dated(lines, name)]
    reach = across_dated(name)
    across(lines, spans, reach, take=True)
    for i, span in enumerate(spans):
        line = lines[i]
        if span:
            a, b = span
            seg = line[a:b]
            # until nothing changes: taking one stamp off can bring the next one against the name
            for _ in range(5):
                before = seg
                for pat, rep in rules(name):
                    seg = pat.sub(rep, seg)
                if seg == before:
                    break
            seg = tidy(seg, name) if seg != line[a:b] else seg
            line = line[:a] + seg + line[b:]
            lines[i] = line
        if still.search(line):
            left.append((i + 1, line.strip()))
    left += [(i + 1, lines[i].strip()) for i in across(lines, spans, reach, take=False)]
    return eol.join(lines), sorted(set(left))


# ACROSS A LINE BREAK ONLY A DATE THAT CAN BE ONE (a month and a day), so a range carried over, "20-40 s", is never taken
REAL_DATE = r"(?:20\d\d-\d\d-\d\d|(?<![\d-])(?:0?[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?![\d-]))"
REAL_STAMP = rf"(?:~?(?:{REAL_DATE}(?:\s+{TIME})?|{TIME}))"
# a stamp inside a comment line's text, a space before it: what a mention carried over a line break leaves there
MID_STAMP = re.compile(rf"\s+{REAL_STAMP}(?:\s*,\s*{REAL_STAMP})*{RELAY}(?=[\s,:;.)\"'])")


def across_dated(name: str) -> re.Pattern[str]:
    """The name, then within reach a real date or a time: a mention whose stamp may stand past a line break."""
    return re.compile(rf"\b{re.escape(name)}\b[^\n]{{0,60}}?(?:{REAL_DATE}|\b{TIME})")


def across(lines: list[str], spans: list[tuple[int, int] | None], still: re.Pattern[str], take: bool) -> list[int]:
    """A MENTION CARRIED OVER A COMMENT'S LINE BREAK ("... JJ approved the" then "switch <time> \"...\""): each comment
    line read joined to the one before it, so the name on one line and its stamp on the next are one mention. With `take`,
    the stamp leaves the second line; either way, the lines (0-based) still dated across a break."""
    hit = []
    for i in range(len(lines) - 1):
        this, nxt = spans[i], spans[i + 1]
        if not this or not nxt:
            continue
        (a, z), (c, d) = this, nxt
        seg, after = lines[i][a:z], lines[i + 1][c:d]
        k = len(seg) + 1
        m = next((m for m in still.finditer(f"{seg} {after}") if m.start() < len(seg) and m.end() > k), None)
        if not m:
            continue
        s = next((s for s in MID_STAMP.finditer(after) if s.start() < m.end() - k), None) if take else None
        if not s:
            hit.append(i + 1)
            continue
        after = after[:s.start()] + after[s.end():]
        lines[i + 1] = lines[i + 1][:c] + after + lines[i + 1][d:]
        spans[i + 1] = (c, c + len(after))
    return hit


def targets(paths: list[str]) -> list[Path]:
    if paths:
        return [Path(p).resolve() for p in paths]
    listed = subprocess.run(["git", "ls-files"], cwd=REPO, capture_output=True, text=True, check=True).stdout.split("\n")
    return [REPO / f for f in listed if f and Path(f).suffix in KINDS and not f.startswith(SKIP)]


def main(argv: list[str]) -> int:
    utf8_stdio()
    name = "JJ"
    if "--name" in argv:
        i = argv.index("--name")
        name = argv[i + 1]
        del argv[i:i + 2]
    if argv and argv[0] == "--message" and len(argv) == 2:
        # (the commit-msg hook: a message that quotes or mentions the owner with a date or time is refused, as a comment is)
        text = Path(argv[1]).read_text(encoding="utf-8")
        bad = [l for l in text.splitlines() if not l.startswith("#") and dated(name).search(l)]
        for l in bad:
            print(f"commit message: {l.strip()[:160]}", file=sys.stderr)
        if bad:
            print(f"refused: {name}'s words may be quoted, never with a date or a time (scripts/strip_quote_dates.py)", file=sys.stderr)
        return 1 if bad else 0
    mode = argv[0] if argv and argv[0] in ("--check", "--write") else None
    if not mode:
        print((__doc__ or "").split("\n\n")[1], file=sys.stderr)
        return 2
    DATED = dated(name)
    left_all, changed = [], 0
    for p in targets(argv[1:]):
        kind = KINDS.get(p.suffix)
        if not kind or not p.is_file():
            continue
        text = p.read_bytes().decode("utf-8")
        if mode == "--check":
            # (every dated line as the file stands, fixable or not)
            lines = text.splitlines()
            split = set(split_dated(lines, name))
            left = [(i + 1, l.strip()) for i, l in enumerate(lines) if DATED.search(l) or i in split]
        else:
            new, left = fix_text(text, kind, name)
            if new != text:
                p.write_bytes(new.encode("utf-8"))
                changed += 1
        rel = p.relative_to(REPO).as_posix() if REPO in p.parents else str(p)
        left_all += [f"{rel}:{n}: {s[:160]}" for n, s in left]
    if mode == "--write":
        print(f"rewrote {changed} file(s)")
    for s in left_all:
        print(s)
    if left_all:
        print(f"{len(left_all)} line(s) still carry a date or time with {name}'s name: edit them by hand", file=sys.stderr)
    return 1 if left_all else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
