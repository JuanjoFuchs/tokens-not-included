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
   (`open_bodies`), a command behind a wrapper (timeout, time, nice, nohup, setsid, sudo, env, cmd /c, a set-up script) is
   that command (`open_wrappers`), and a shell given its commands as text runs them (`open_shells`).
   What follows a typed text (`cat > a.py <<'EOF'`, the text, then `python a.py`) runs too (`past_texts`), and a function
   the line defines for itself is no program (`own_functions`).
3. A user's own tools with subcommands (`subcommands` in the file `TNI_TOOLS` names, default `~/.tni-tools.json`, `none`
   for none, as src/server/tools.ts reads it): each of their subcommands is a box, as the gatherer has them; and its
   `contains` marks commit where the call stands, as the gatherer's mark rows do, and its `aliases` name a script as its
   tool.

4. A word after a script is its subcommand only when the script declares it as a verb (src/server/declared.ts) or the
   tools table names the script. fleet.py takes any plain word there. Here a script keeps a subcommand only when the table
   names it: fleet.py is never given the folder a call ran in, so it can't read the script, and a recorded fixture's scripts aren't on disk, which is where the gatherer gives none either.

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


def _word(tok: str) -> str:
    return re.sub(r"\.exe$", "", tok.replace("\\", "/").rsplit("/", 1)[-1].lower())


INTERPRETERS = {"python", "python3", "py", "pwsh", "powershell", "node", "bash", "sh"}
ENVSET = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=\S*$")


# (a wrapper's flags that take the next word)
WRAPPER_VALUES = {"time": r"-f|-o|--format|--output", "setsid": r"(?!)", "sudo": r"-[ugCDRThprtU]|--user|--group|--chdir|--prompt|--host"}


def _unwrapped(toks: list[str]) -> list[str]:
    """One command's words past its wrappers, exactly as `unwrapped` in src/server/shell.ts takes them."""
    while toks:
        head, i, at = _word(toks[0]), 1, lambda k: toks[k] if k < len(toks) else ""
        if head == "timeout":
            while at(i).startswith("-"):
                i += 2 if re.fullmatch(r"-k|-s|--kill-after|--signal", at(i)) else 1
            if re.fullmatch(r"\d+(\.\d+)?[smhd]?|\$\{?\w+\}?", at(i)):
                i += 1
            elif not re.match(r"[A-Za-z]", at(i)):
                break
        elif head in WRAPPER_VALUES:
            if at(1).lower() == "/t":
                break
            while at(i).startswith("-"):
                i += 2 if re.fullmatch(WRAPPER_VALUES[head], at(i)) else 1
            while ENVSET.match(at(i)):
                i += 1
        elif head == "cmd":
            while re.fullmatch(r"/{1,2}[a-z](:\w+)?", at(i), re.I) and not re.fullmatch(r"/{1,2}[ck]", at(i), re.I):
                i += 1
            if not re.fullmatch(r"/{1,2}[ck]", at(i), re.I):
                break
            i += 1
        elif head == "nice":
            i = 3 if at(1) in ("-n", "--adjustment") else 2 if re.fullmatch(r"-n?-?\d+|--adjustment=\S+", at(1)) else 1
        elif head == "env":
            while i < len(toks) and (toks[i].startswith("-") or ENVSET.match(toks[i])):
                i += 2 if toks[i] in ("-C", "--chdir", "-u", "--unset") else 1
        elif head in ("bash", "sh"):
            rest = toks[3:]
            runs = any(re.search(r"\.(py|ps1|js|sh)$", t, re.I) for t in rest if not t.startswith("-")) or "-m" in rest[:-1]
            if not re.search(r"\.sh$", at(1), re.I) or _word(at(2)) not in INTERPRETERS or not runs:
                break
            i = 2
        elif head != "nohup":
            break
        if i >= len(toks):
            break
        toks = toks[i:]
    return toks


def open_wrappers(line: str) -> str:
    """A wrapper is not what runs (`env -C /c bash run.sh python x.py` is x.py), exactly as `unwrapped` in
    src/server/shell.ts does: each command of the line past its wrappers."""
    parts = re.split(r"(&&|\|\||;|\n|\|)", line)
    for k in range(0, len(parts), 2):
        toks = [t for t in parts[k].split() if t != "&"]
        while toks and ENVSET.match(toks[0]):
            toks = toks[1:]
        inner = _unwrapped(toks)
        if inner != toks:
            lead, tail = re.match(r"\s*", parts[k]).group(0), re.search(r"\s*$", parts[k]).group(0)
            parts[k] = lead + " ".join(inner) + tail
    return "".join(parts)


HEREDOC = re.compile(r"<<-?[ \t]*(?:'([^'\n]*)'|\"([^\"\n]*)\"|([^\s;&|<>()]+))")


def _quote_end(line: str, i: int) -> int:
    """The index of the quote closing the one at `i` (the end if it never closes), as `quoteEnd` in src/server/shell.ts."""
    q, j = line[i], i + 1
    while j < len(line):
        if line[j] == q:
            return j
        if q == '"' and line[j] == "\\":
            j += 2
        elif q == '"' and line.startswith("$(", j):
            j = _subst_end(line, j + 1) + 1
        else:
            j += 1
    return len(line)


def _subst_end(line: str, i: int) -> int:
    """The index of the `)` closing the `(` at `i`, past quotes and typed texts inside it, as `substEnd` there."""
    depth, j, pending = 0, i, []
    while j < len(line):
        c = line[j]
        if c in "'\"":
            j = _quote_end(line, j) + 1
            continue
        m = HEREDOC.match(line, j) if line.startswith("<<", j) and not line.startswith("<<<", j) else None
        if m:
            pending.append(next(g for g in m.groups() if g is not None))
            j = m.end()
            continue
        if c == "\n" and pending:
            j += 1
            for d in pending:
                while j < len(line):
                    end = line.find("\n", j)
                    row, j = (line[j:], len(line)) if end < 0 else (line[j:end], end + 1)
                    if row.strip() == d:
                        break
            pending = []
            continue
        depth += (c == "(") - (c == ")")
        if c == ")" and depth == 0:
            return j
        j += 1
    return len(line)


def _sure_text(q: str, inner: str) -> bool:
    """A quoted text both bash and PowerShell end at the same place, as `sureText` in src/server/shell.ts has it."""
    if q == "'":
        return not re.search(r"[‘’‚‛]", inner)
    if re.search(r"[“”„]|[\\`]\Z|<<", inner) or inner.count("`") % 2:
        return False
    opens = re.search(r"\$[({]", inner)
    if (opens or "`" in inner) and re.search(r"['\\#]|\bcase\b", inner):
        return False
    if not opens:
        return True
    stack = []
    for i, c in enumerate(inner):
        if c == "`" or (stack and c in ")}" and stack.pop() != c):
            return False
        if c in "({" and (stack or inner[max(i - 1, 0):i] == "$"):
            stack.append(")" if c == "(" else "}")
    return not stack


def _runs_path(before: str, inner: str) -> bool:
    """Whether a quoted path where a command begins is the program it runs, as `runsPath` there has it."""
    lead = before.rstrip(" \t")
    given = re.search(r"[\"']", inner) or re.search(r"\s(/[ck]|sudo)\Z", " " + lead[-8:], re.I)
    if re.search(r"(^|[^&])&\Z", lead[-2:]) or (not given and lead and lead[-1] not in ";|&\n({=,+"):
        return True
    return _full_path(inner, False)


def _full_path(inner: str, called) -> bool:
    """A path written whole or from `./`, as `fullPath` there has it."""
    whole = re.match(r"(?:[A-Za-z]:|~|\.{1,2}|\$[\w{}:]+)?[\\/]", inner, re.A)
    return bool(whole and not re.search(r"[;|&\n]", inner) and (called or not re.search(r"[\s\"'][^\\/]*\Z", inner)))


# (what stands in front of a command's program, a wrapper, and what may follow a text in a program's place: as there)
IN_FRONT = re.compile(r"""(?:[\s&!]+|\\\r?\n|(?:do|then|else|elif|if|while|until|coproc)(?=\s)|\$\w+[ \t]*=[ \t]*(?=[A-Za-z&])|[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|[^\s"'])*(?=\s))*""", re.A)
WRAPPER = re.compile(r"(?:\S*[\\/])?(?:time|timeout|nice|nohup|setsid|sudo|env|cmd)(?:\.exe)?", re.I)
FIRST_WORD = re.compile(r"""(?:"([^"]*[\\/][^"]*)"|'([^']*[\\/][^']*)'|([^\s"'`(){}]+))(?=\s)""")
VALUE_OF, WORD_NEXT, SET_NEXT = re.compile(r"\s*\$\w+\s*=", re.A), re.compile(r"[ \t]*[\w\"'\\/]", re.A), re.compile(r"[ \t]*=")
IN_SETTING = re.compile(r"(?:^|\s)[A-Za-z_]\w*(?:\[[^\]\s]*\])?\+?=\S*\Z", re.A)
ENV_VALUE = re.compile(r"(?:^|\s)\$\{?env:\w+\}?[ \t]*[-+]?=[ \t]*\S*\Z", re.A | re.I)
COMMAND_ENDS = re.compile(r"(?:[ \t]|\\\r?\n)*(?:\Z|[;|\r\n)]|&(?!>))")


SHELL_GIVEN = re.compile(r"(?:^|[\s\\/])(?:ba)?sh(?:\.exe)?[ \t]+-[a-z]*c[ \t]+\Z")


def _is_argument(front: str, before: str, inner: str) -> bool:
    """Whether a text is an argument, as `isArgument` there: its command begins with a program that is read, and no wrapper."""
    if before and not re.search(r"[\s;|&({]\Z", before):
        return True
    if SHELL_GIVEN.search(before):              # (its commands, behind a wrapper too)
        return True
    front = front[:400]
    first = FIRST_WORD.match(front[IN_FRONT.match(front).end():])
    if not first or (re.search(r"(?:^|[\\/])py(?:thon[\d.]*)?(?:\.exe)?\Z", first.group(3) or "", re.I) and re.search(r"\s-m[ \t]*\Z", before)):
        return False
    return not WRAPPER.fullmatch(next(g for g in first.groups() if g is not None)) or bool(
        re.search(r"[\\/]", inner) and re.search(r"\s(-C|--chdir)[ \t]*\Z", before))


MESSAGE = re.compile(r"""\"\$\(cat <<(-?)[ \t]*(["']?)(\w+)\2[ \t]*\r?\n""", re.A)


def _past_message(line: str, i: int) -> int:
    """The index past a message typed as `"$(cat <<'EOF' … EOF )"` at `i`, as `pastMessage` there; 0 if none."""
    m = MESSAGE.match(line, i)
    end = m and re.search(r"(?:\A|\n)" + ("\t*" if m.group(1) else "") + m.group(3) + r"\r?\n", line[m.end():])
    close = m and end and re.match(r"\s*\)\"", line[m.end() + end.end():])
    return m.end() + end.end() + close.end() if m and end and close else 0


def past_texts(line: str) -> str:
    """The line with each heredoc's text out, so what runs after it is read, exactly as `pastTexts` in src/server/shell.ts
    does: a text ends only at a line that is its marker and nothing else (tabs before it for `<<-` alone); one that ends
    nowhere leaves the line cut at its `<<`. And the line is cut where its quotes are no longer sure."""
    out, i, pending, front, around = "", 0, [], "", []

    def put(text: str) -> None:                   # (`front`: the command being read, its first characters alone)
        nonlocal out, front
        out += text
        front += text if len(front) < 400 else ""
    while i < len(line):
        before = line[max(i - 200, 0):i]          # (what stands just before it: a long line is read in one pass)
        c, last, after = line[i], line[i - 1] if i else "\n", line[i + 1:i + 2]
        if c == '"' and (past := _past_message(line, i)):
            put('""')
            i = past
        elif c in "'\"":
            j = line.find(c, i + 1)
            inner = line[i + 1:j]
            here = last == "@" and re.fullmatch(r"[ \t]*\r?\n([\s\S]*\n)?", inner) and line[j + 1:j + 2] == "@"
            if j < 0 or last == "$" or (last == "@" and not here) or not _sure_text(c, inner):
                return out
            if (last.strip() and IN_SETTING.search(front)) or ENV_VALUE.search(front):          # (part of a setting's value, whatever it is joined to: `X=$HOME"/my notes/a.py"`)
                put('""')
                i = j + 1
                continue
            if re.search(r"[\s;|&]", inner) and not _is_argument(front, before[-40:], inner) and not _full_path(inner, re.search(r"(^|[^&])&[ \t]*\Z", before)):
                if not COMMAND_ENDS.match(line, j + 1):
                    return out
                put('""')
                i = j + 1
                continue
            follows = WORD_NEXT if VALUE_OF.match(front) else SET_NEXT if re.match(r"[\s&]*\$", front) else None
            if follows and follows.match(line, j + 1):
                return out
            if re.search(r"[;|&\n]", inner):
                put(line[i:j + 1] if re.search(r"\s-[a-z]*c[ \t]*\Z", before[-40:]) else '""')
            elif not re.search(r"[\\/]", inner):
                put(line[i:j + 1])
            else:
                put(c + re.sub(r"[\"']", "_", inner) + c if _runs_path(before, inner) else '""')
            i = j + 1
        elif c == "#" and re.match(r"[\s;&|()]", last):
            end = line.find("\n", i)
            i = len(line) if end < 0 else end
        elif (c == "#" and last in "{}<>,=`" and line[max(i - 2, 0):i - 1] != "$") or (c in "\\`" and after and after in "\"'`#") \
                or c in "“”„‘’‚‛" or (c == "(" and last == "=" and re.search(r"(^|[\s;&|])\w+\+?=\Z", before[-80:], re.A)):
            return out
        elif c in "\\`" and after and after in ";&|":
            put("  ")
            i += 2
        elif after == "\n" and (c == "\\" or (c == "`" and last in " \t")):
            put("  ")
            i += 2
        elif line.startswith("<<<", i):
            put("<<<")
            i += 3
        elif c == "<" and (m := HEREDOC.match(line, i)):
            pending.append((next(g for g in m.groups() if g is not None), m.group(0).startswith("<<-"), len(out)))
            put(" ")
            i = m.end()
        elif c == "\n" and pending:
            at = i + 1
            for delim, dash, cut in pending:
                while True:
                    if at >= len(line):
                        return out[:cut] + "<<"
                    end = line.find("\n", at)
                    end = len(line) if end < 0 else end
                    row, at = line[at:end].removesuffix("\r"), end + 1
                    if (row.lstrip("\t") if dash else row) == delim:
                        break
            pending, out, front, i = [], out + "\n", "", at
        else:
            put(c)
            i += 1
            if c in "({":                         # (a bracket opens a command of its own; the one around it goes on after)
                around.append(front)
                front = ""
            elif c in ")}":
                front = around.pop() + c if around else c
            elif c in ";|&\n":
                front = ""
    return out[: pending[0][2]] + "<<" if pending else out


def own_functions(line: str) -> set[str]:
    """The shell functions a line defines, by name: no program, exactly as `ownFunctions` in src/server/shell.ts."""
    return {m.lower() for m in re.findall(r"(?:^|[\s;&|{(])([A-Za-z_][\w.-]*)[ \t]*\([ \t]*\)\s*[{(]", line)}


SHELL_TEXT = re.compile(r"""(^|[;&|\n])([ \t]*)((?:[^\s"'`;&|<>()]+[ \t]+)*?)(?:[^\s"'`;&|<>()]*[\\/])?(?:ba)?sh(?:\.exe)?[ \t]+-[a-z]*c[ \t]+"""
                        r"""(?:'([^']*)'|"([^"\\$`]*)")(?=[ \t]*(?:\Z|[;&|\n]|\d?>))""")


def open_shells(line: str, runs) -> str:
    """A shell given its commands as text runs them (`bash -c 'python x.py'` is x.py), exactly as `openShells` in
    src/server/shell.ts does. `runs`: what a line runs, by this same reading; text that runs nothing stays closed."""
    def one(m: re.Match) -> str:
        lead, text = line[: m.start()], m.group(4) if m.group(4) is not None else m.group(5)
        if re.search(r"[\"']", re.sub(r"\"[^\"]*\"|'[^']*'", "", lead)) or "<<" in lead:
            return m.group(0)
        text = past_texts(text)
        words = m.group(3).split()
        while words and ENVSET.match(words[0]):
            words = words[1:]
        if _unwrapped([*words, "bash", "-c"])[0] != "bash" or any(w == "-C" or w.startswith("--chdir") for w in words):
            return m.group(0)
        if re.search(r"\b(cd|chdir|pushd)\b", text) and line[m.end():].strip():
            return m.group(0)
        return m.group(1) + m.group(2) + text if runs(text) else m.group(0)
    return SHELL_TEXT.sub(one, line)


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


SCRIPT = re.compile(r"\.(py|ps1|js|sh)$")


# (each tool's real subcommands: only a word on its tool's list is one, never an option's value or a prompt; the list is TNI's)
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src", "server", "subcommands.json"), encoding="utf-8") as _f:
    REAL_SUBS = {tool: set(words.split()) for tool, words in json.load(_f).items()}


def right_after(cmd: str, sub: str, line: str) -> bool:
    """Whether `sub` stands right after the program `cmd` somewhere on the line."""
    return re.search(rf"(?<![^\s\\/\"']){re.escape(cmd)}(\.(exe|cmd|bat))?[\"']?\s+{re.escape(sub)}(?!\S)", line, re.I) is not None


def script_sub(cmd, sub, table) -> tuple:
    """Patch 4: a script's subcommand kept only when the tools table names the script, and any other tool's only when real."""
    if cmd in REAL_SUBS and sub not in REAL_SUBS[cmd]:
        return (cmd, None)
    return (cmd, sub if sub is None or not cmd or not SCRIPT.search(cmd) or cmd in table else None)


def apply(fleet) -> None:
    if getattr(fleet, "_spec005_patched", False):
        return
    ingest, normalize = fleet._ingest_line, fleet.normalize_command
    # (any further arguments passed through: Command Bridge's fleet.py has since gained its own `spec005` flag)
    fleet._ingest_line = lambda line, st, since, *a, **k: None if '"api-request-blob"' in line[:300] else ingest(drop_session_ended(line), st, since, *a, **k)
    # (a user's own script alias, as the gatherer reads it: fleet.py knows only its own one)
    # (and the script that is one of them by another name, which fleet.py would else take for a script with no verb)
    named = {a for a, tool in ALIASES_ADDED.items() if tool in SUBCOMMAND_TOOLS_ADDED}
    fleet._SUBCOMMAND_TOOLS = set(fleet._SUBCOMMAND_TOOLS) | SUBCOMMAND_TOOLS_ADDED | named
    # (4: a script's word only when the table names the script)
    def patched(line, *a, **k):
        opened = open_shells(past_texts(line), lambda text: patched(text, *a, **k))
        read = open_wrappers(open_bodies(run_assigned(strip_quoted(resolve_called(opened)))))
        own = own_functions(read)
        runs = [(c, ALIASES_ADDED.get(c, c), s) for c, s in normalize(read, *a, **k) if c not in own]
        # (a user's own tool has no list, so its subcommand is only the word right after it)
        return [script_sub(t, None if s and t in SUBCOMMAND_TOOLS_ADDED and t not in REAL_SUBS and not right_after(c, s, read) else s,
                           fleet._SUBCOMMAND_TOOLS) for c, t, s in runs]
    fleet.normalize_command = patched
    # (a user's own commit tool, a `contains` mark in the tools file, commits where the call stands, as the gatherer's
    # mark rows do; fleet.py's own text fallback names one tool only)
    commits = fleet.commits_in
    fleet.commits_in = lambda cmd, cwd: commits(cmd, cwd) or ([cwd] if any(m in cmd for m in COMMIT_MARKS_ADDED) else [])
    fleet._spec005_patched = True
