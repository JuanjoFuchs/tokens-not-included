"""Strip every commit hash of this repo's own history from comments and docs, keeping the quote or the reason around it:
the public repo carries a history of its own, so a hash from this one points at nothing a reader there can open.

    python scripts/strip_private_hashes.py --check [--also <repo>]... [--public <repo>]... [paths...]
    python scripts/strip_private_hashes.py --write [--also <repo>]... [--public <repo>]... [paths...]

--check lists every line still citing one, exit 1 if any; --write rewrites what it reads with certainty and lists the rest.
A hex word of 7 to 40 characters counts only when it names a commit in this repo (`git cat-file`), so a colour, an id or a
checksum stays. `--also` names another private repo whose commits count too (a sibling project's, cited in a comment),
and `--public` a clone of a public history whose commits never count, since a reader can open those. Only comment text changes, as strip_quote_dates.py reads it (`comment_spans`); a string, a test's title or
code is never touched, and a hash there is listed for a hand edit. Certain shapes: a hash after a name or a word and a comma
("(JJ, <hash>: ...)" becomes "(JJ: ...)"), a hash alone in brackets ("(<hash>)"), a hash leading a bracket's words
("(<hash>, the radio fix)" keeps the words), and "on" or "at" a hash before a colon, a comma or a bracket ("found on
<hash>:" becomes "found:"). Each file is read and written as bytes, its line endings kept; a second run
changes nothing. With no paths: every tracked file of the kinds strip_quote_dates.py reads that the public copy ships (not
the recorded fixtures, nor what the copy drops, its exclude list read when this checkout has one).
Exit: 0 nothing left, 1 lines left to edit by hand (listed), 2 bad arguments."""
import fnmatch
import re
import subprocess
import sys
from functools import lru_cache
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from strip_quote_dates import KINDS, SKIP, comment_spans  # noqa: E402  (the one reader of comments here)

REPO = Path(__file__).resolve().parents[1]
HEX = re.compile(r"(?<![0-9A-Za-z_-])[0-9a-f]{7,40}(?![0-9A-Za-z_-])")
ALSO: list[Path] = []      # other private repos whose commits count (--also)
PUBLIC: list[Path] = []    # public histories whose commits never count (--public)


def in_repo(repo: Path, word: str) -> bool:
    """Whether `word` names a commit of `repo` (a short hash must be unambiguous there)."""
    return subprocess.run(["git", "-C", str(repo), "cat-file", "-e", f"{word}^{{commit}}"], capture_output=True).returncode == 0


@lru_cache(maxsize=None)
def is_commit(word: str) -> bool:
    """Whether `word` names a private commit: one of this repo's or an --also repo's, and of no --public history."""
    return any(in_repo(r, word) for r in [REPO, *ALSO]) and not any(in_repo(r, word) for r in PUBLIC)


def hashes_in(text: str) -> list[re.Match[str]]:
    return [m for m in HEX.finditer(text) if not m.group(0).isdigit() and is_commit(m.group(0))]


def rules(h: str) -> list[tuple[re.Pattern[str], str]]:
    x = re.escape(h)
    return [
        # a name or a word, a comma, the hash, then a colon, a comma, a semicolon or a bracket: the comma and hash go
        (re.compile(rf"(?<=[A-Za-z0-9.)'\"]),\s*{x}(?=\s*[:;,)])"), ""),
        # the hash alone in brackets, a space before it: the brackets go with it
        (re.compile(rf"\s*\({x}\)"), ""),
        # the hash leading a bracket's words: the hash and its comma go, the words stay
        (re.compile(rf"(?<=\(){x},\s*"), ""),
        # "found on <hash>:", "(AC11 on <hash>)", "(cold_boot on <hash>)": the "on" and the hash go before a colon, a
        # comma, a semicolon or a bracket, so what was found, and where, stays
        # (a comma before it goes too, so "said nothing, on <hash>)" ends "said nothing)")
        (re.compile(rf",?\s+(?:on|at)\s+{x}(?=\s*[:;,)])"), ""),
    ]


def fix_text(text: str, kind: str) -> tuple[str, list[tuple[int, str]]]:
    """The text with its comments' private hashes removed by the certain shapes, and the lines still citing one."""
    eol = "\r\n" if "\r\n" in text else "\n"
    lines = text.split(eol)
    spans = comment_spans(lines, kind)
    left = []
    for i, line in enumerate(lines):
        span = spans[i]
        if span:
            a, b = span
            seg = line[a:b]
            for m in hashes_in(seg):
                for pat, rep in rules(m.group(0)):
                    seg = pat.sub(rep, seg)
            lines[i] = line = line[:a] + seg + line[b:]
        if hashes_in(line):
            left.append((i + 1, line.strip()))
    return eol.join(lines), left


def dropped() -> list[str]:
    """The globs the copy's exclude list drops (its first field; a `*` matches across folders, fnmatch's); none in a
    checkout without one, such as the public repo's."""
    f = REPO / "release" / "exclude.txt"
    if not f.exists():
        return []
    return [l.split("\t")[0].strip() for l in f.read_text(encoding="utf-8").splitlines() if l.strip() and not l.lstrip().startswith("#")]


def tracked() -> list[str]:
    """Every tracked file of the kinds read here that the public copy ships: a file it drops never reaches the public repo,
    so its hashes still point somewhere, at this repo."""
    out = subprocess.run(["git", "-C", str(REPO), "ls-files"], capture_output=True, text=True, check=True).stdout.splitlines()
    gone = dropped()
    return [p for p in out if Path(p).suffix in KINDS and not p.startswith(SKIP) and not p.startswith("release/")
            and not any(fnmatch.fnmatch(p, g) for g in gone)]


def main(argv: list[str]) -> int:
    if not argv or argv[0] not in ("--check", "--write"):
        print(__doc__, file=sys.stderr)
        return 2
    rest = argv[1:]
    for flag, into in (("--also", ALSO), ("--public", PUBLIC)):
        while flag in rest:
            i = rest.index(flag)
            if i + 1 >= len(rest) or not Path(rest[i + 1]).exists():
                print(f"{flag} wants a repo that exists", file=sys.stderr)
                return 2
            into.append(Path(rest[i + 1]))
            del rest[i:i + 2]
    write, paths = argv[0] == "--write", rest or tracked()
    found = 0
    for rel in paths:
        p = REPO / rel
        kind = KINDS.get(p.suffix)
        if not kind or not p.is_file():
            continue
        text = p.read_bytes().decode("utf-8")
        if write:
            new, left = fix_text(text, kind)
            if new != text:
                p.write_bytes(new.encode("utf-8"))
                print(f"{rel}: stripped")
        else:
            left = [(i + 1, line.strip()) for i, line in enumerate(text.split("\n")) if hashes_in(line)]
        for n, line in left:
            print(f"{rel}:{n}: {line[:160]}")
        found += len(left)
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
