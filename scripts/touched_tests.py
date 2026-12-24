"""The fast tests a change can turn red, found before the full pre-commit check finds them: those that import a changed file,
through other modules too, or name it; those changed themselves; and those that sweep the whole repo (a rule about every
comment, every disk call, every process start). The nearest test files are not the set: a source check can hold a line of a
file it never imports. A renamed file counts under both its names.

    python3 scripts/touched_tests.py          list them, for what is staged against HEAD
    python3 scripts/touched_tests.py --run    run them, two files at a time on one worker; exit 1 if any is red, 2 if a
                                              tracked file has changes not staged (the run would read those too)

Not followed: one Python script importing another. It never replaces the full check, which every commit still runs.
tests/slow/ is left out: it starts real programs.
"""
import argparse
import pathlib
import posixpath
import re
import subprocess
import sys

REPO = pathlib.Path(__file__).resolve().parent.parent
# a test that lists folders or git's files reads more than it names
SWEEPS = re.compile(r"\breaddirSync\(|\bls-files\b")
# a module named by its relative path: an import, a dynamic one, a mock
RELATIVE = re.compile(r"""["'`](\.{1,2}/[^"'`\s]+)["'`]""")


def imports(path: str, text: str) -> set[str]:
    """PURE. The files a TypeScript file at `path` names by a relative path, from the repo's root, with and without `.ts`."""
    found = {posixpath.normpath(posixpath.join(posixpath.dirname(path), m)) for m in RELATIVE.findall(text)}
    return found | {f + ".ts" for f in found}


def names(text: str, path: str) -> bool:
    """PURE. Whether a test's text names the file at `path` by its file name, or a Python script by an import of it."""
    p = pathlib.PurePosixPath(path)
    if re.search(r"(?<![\w.-])" + re.escape(p.name) + r"(?![\w-])", text):
        return True
    stem = re.escape(p.stem)
    return p.suffix == ".py" and re.search(rf"\bimport [\w, ]*\b{stem}\b|\bfrom {stem} import\b", text) is not None


def touched(changed: list[str], tests: dict[str, str], modules: dict[str, str]) -> list[str]:
    """PURE. The tests that a change to the files `changed` can turn red, sorted; none for no change. `tests` and `modules`
    (the source and the tests' helpers) are path -> text."""
    if not changed:
        return []
    uses = {m: imports(m, text) for m, text in modules.items()}

    def reaching(start: set[str]) -> set[str]:
        """These files and every module that imports one of them, however far."""
        seen = set(start)
        while more := {m for m, used in uses.items() if m not in seen and used & seen}:
            seen |= more
        return seen

    moved = reaching(set(changed))
    # (a helper of the tests that sweeps makes a sweep of each test using it; the source listing a folder does not)
    sweeping = {m for m, text in modules.items() if m.startswith("tests/") and SWEEPS.search(text)}
    return sorted(t for t, text in tests.items() if t in changed or SWEEPS.search(text)
                  or imports(t, text) & (moved | sweeping) or any(names(text, c) for c in changed))


def git_files(*args: str) -> list[str]:
    """The files a `git diff` names, a renamed one under both its names."""
    out = subprocess.run(["git", "diff", "--name-only", "--no-renames", "-z", *args], cwd=REPO, capture_output=True, text=True, encoding="utf-8", check=True).stdout
    return [f for f in out.split("\0") if f]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--run", action="store_true")
    a = ap.parse_args()
    changed = git_files("--cached")
    if not changed:
        print("nothing is staged: stage the change first", file=sys.stderr)
        return 2
    if a.run and (loose := git_files()):
        print(f"changed and not staged, so a run would not test what is staged: {', '.join(loose)}", file=sys.stderr)
        return 2
    read = {p.relative_to(REPO).as_posix(): p.read_text(encoding="utf-8") for d in ("src", "tests") for p in (REPO / d).rglob("*.ts")}
    tests = {p: t for p, t in read.items() if re.fullmatch(r"tests/[^/]+\.test\.ts", p)}
    found = touched(changed, tests, {p: t for p, t in read.items() if not p.endswith(".test.ts")})
    print(f"{len(found)} of {len(tests)} test files, for {len(changed)} staged files")
    if not a.run:
        print("\n".join(found))
        return 0
    vitest = ["node", str(REPO / "node_modules" / "vitest" / "vitest.mjs"), "run", "--maxWorkers=1", "--passWithNoTests"]
    red = []
    for i in range(0, len(found), 2):
        pair = found[i:i + 2]
        # (each file belongs to one of the two fast tiers, and the other passes it by)
        for config in ("vitest.config.ts", "vitest.python.config.ts"):
            r = subprocess.run([*vitest, "--config", config, *pair], cwd=REPO, capture_output=True, text=True, encoding="utf-8")
            if r.returncode:
                red += pair
                print(r.stdout + r.stderr)
    print(f"RED, one or both of each pair: {', '.join(red)}" if red else "all green")
    return 1 if red else 0


if __name__ == "__main__":
    sys.exit(main())
