// WHAT RUNS AFTER A TYPED TEXT IS READ, AND THE TEXT NEVER IS: `cat > a.py <<'EOF'`, the text, `EOF`, then `python a.py`
// gave no program, so its agent stayed at its last station while the script ran. Every reader stopped at the first `<<`. The
// text ends only where a shell ends it; where that can't be told, the line stays cut there, as before. The contract
// (shell.ts), the file reader (reader.ts) and fleet.py through scripts/fleet_patches.py read it the same way.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { commandOfRuns, parseCommand } from "../src/server/reader";
import { normalizeCommand, normalizeStages, ownFunctions, pastTexts, stripQuoted } from "../src/server/shell";
import { PYTHON } from "./python";

const text = (...rows: string[]) => rows.join("\n");
// (made-up paths on a drive, each made from its letter, so the text holds none for the public scan to read as a real one)
const C = "C:", D = "D:";
const PY: [string, string | null] = ["a.py", null], PUSH: [string, string | null] = ["git", "push"];
const CASES: [string, string, [string, string | null][]][] = [
  ["a quoted marker", text("cat > a.py <<'EOF'", "npm test", "EOF", "python a.py"), [PY]],
  ["a double-quoted marker", text('cat > a.py <<"EOF"', "npm test", "EOF", "python a.py"), [PY]],
  ["a bare marker", text("cat > a.py <<EOF", "npm test", "EOF", "python a.py"), [PY]],
  ["a space before the marker", text("cat > a.py << 'EOF'", "npm test", "EOF", "python a.py"), [PY]],
  ["the dash form, its end behind tabs", text("cat > a.py <<-'EOF'", "\tnpm test", "\t\tEOF", "python a.py"), [PY]],
  ["without the dash, a marker behind a tab is text", text("cat > a.py <<'EOF'", "\tEOF", "npm test", "EOF", "python a.py"), [PY]],
  ["the dash form, a marker behind spaces is text", text("cat > a.py <<-'EOF'", "  EOF", "npm test", "EOF", "python a.py"), [PY]],
  ["two texts, one after the other", text("cat > a.py <<'A'", "npm test", "A", "cat > b.md <<'B'", "cargo run", "B", "python a.py"), [PY]],
  ["two texts begun on one line", text("diff /dev/fd/3 /dev/fd/4 3<<'A' 4<<'B'", "npm test", "A", "cargo run", "B", "python a.py"), [PY]],
  ["the second's marker inside the first", text("diff /dev/fd/3 /dev/fd/4 3<<'A' 4<<'B'", "B", "npm test", "A", "cargo run", "B", "python a.py"), [PY]],
  ["the marker word inside the text", text("cat > a.py <<'EOF'", "npm test EOF", "EOF npm test", "EOF;", "xEOF", "EOF", "python a.py"), [PY]],
  ["another marker's text shown inside the text", text("cat > a.sh <<'OUT'", "cat <<'EOF'", "npm test", "EOF", "npm ci", "OUT", "python a.py"), [PY]],
  ["Windows line ends", "cat > a.py <<'EOF'\r\nnpm test\r\nEOF\r\npython a.py", [PY]],
  ["the rest of the marker's own line", text("cat <<'EOF' | python a.py", "npm test", "EOF"), [PY]],
  ["a program fed by it, then another", text("python - <<'EOF'", "import os; npm test", "EOF", "git push"), [["python", null], PUSH]],
  ["an apostrophe in the text", text("cat > a.md <<'EOF'", "one's two; npm test", "EOF", "git push"), [PUSH]],
  ["an apostrophe in a comment before it", text("# one's two", "cat > a.py <<'EOF'", "npm test", "EOF", "python a.py"), [PY]],
  ["a message typed inside a quote", text("git commit -m \"$(cat <<'EOF'", 'say "npm test"; npm ci', "EOF", ')"', "git push"), [["git", "commit"], PUSH]],
  ["a quoted message after the text, an escaped quote in it: cut there", text("cat > a.py <<'EOF'", "x", "EOF", 'git commit -m "one\'s \\"two\\"; three four"; git push'), [["git", "commit"]]],
  ["a quoted message of several lines after it", text("cat > a.py <<'EOF'", "x", "EOF", 'git commit -m "one', "zorblat; two", '"', "git push"), [["git", "commit"], PUSH]],
  ["a loop after it", text("cat > a.py <<'EOF'", "x", "EOF", "for f in a b; do python a.py $f; done"), [PY]],
  // a quoted path is still the program it names, and no word after it is one
  ["a program by its quoted Windows path", text("cat > a.py <<'EOF'", "x", "EOF", String.raw`& "${C}\Program Files\Git\bin\git.exe" push`), [PUSH]],
  ["the same before the text", text(String.raw`& "${C}\Program Files\Git\bin\git.exe" push; cat > a.py <<'EOF'`, "x", "EOF"), [PUSH]],
  ["a script by its quoted path, a word after it", text("cat > a.md <<'EOF'", "x", "EOF", String.raw`python "${D}\my shop\tools\a.py" zorblat`), [PY]],
  ["a single-quoted path", text("cat > a.md <<'EOF'", "x", "EOF", String.raw`python '${D}\my shop\a.py' zorblat`), [PY]],
  ["a quoted folder ending in a backslash, which bash reads on: cut there", text("cat > a.md <<'EOF'", "x", "EOF", String.raw`cd "${C}\my shop\"; python a.py; echo "b; zorblat"`), []],
  ["an escaped quote inside a path's quotes: cut there", text("cat > a.md <<'EOF'", "x", "EOF", String.raw`git commit -m "${C}\a \"b\"; zorblat"; git push`), [["git", "commit"]]],
  ["a shell given its commands, a quote inside them", text("cat > a.md <<'EOF'", "x", "EOF", `bash -c 'python a.py; echo "a; zorblat"'`), [PY]],
  ["a quoted path with the other quote in it, after the text", text("cat > a.md <<'EOF'", "x", "EOF", `ls "one's/two" ; python a.py; git push`), [PY, PUSH]],
  ["the other way round", text("cat > a.md <<'EOF'", "x", "EOF", `grep '"a/b' x; python a.py; git push`), [PY, PUSH]],
  ["the same over several lines", text("cat > a.md <<'EOF'", "x", "EOF", "bash -c 'python a.py", "git push'"), [PY, PUSH]],
  // the end is not there to find: nothing after the `<<` is a program
  ["no end", text("cat > a.py <<'EOF'", "npm test", "python a.py"), []],
  ["no end, a program on the marker's own line", text("cat <<'EOF' | npm test", "x"), []],
  ["cut off on a line with a program after the marker", "cat <<'EOF' | npm test", []],
  ["an end with a space after it", text("cat > a.py <<'EOF'", "npm test", "EOF ", "python a.py"), []],
  ["the first of two with no end", text("cat <<'A' <<'B'", "npm test", "B", "python a.py"), []],
  ["the second of two with no end", text("git status", "cat <<'A' <<'B'", "npm test", "A", "python a.py"), [["git", "status"]]],
  ["cut off on the marker's line", "git status; cat > a.py <<'EOF'", [["git", "status"]]],
  ["a quote left open after it", text("cat > a.py <<'EOF'", "x", "EOF", 'git commit -m "one; npm test'), [["git", "commit"]]],
  // no typed text at all
  ["a here-string", 'cat <<< "npm test"; python a.py', []],
  ["the sign inside a quote: cut there", 'echo "a << b"; git push', []],
  // the usual way to write a long message: its marker's line makes its end sure
  ["a message typed into the quotes", text(`git commit -m "$(cat <<'EOF'`, 'say \\"x\\" "; zorblat', "it's `x; zorblat`", "EOF", ')"; git push'), [["git", "commit"], PUSH]],
  ["the same, its marker behind tabs", text(`git commit -m "$(cat <<-EOF`, '"x; zorblat', "\tEOF", '\t)" && git push'), [["git", "commit"], PUSH]],
  ["one that goes on after its marker: cut there", text(`git commit -m "$(cat <<'EOF'`, "x", "EOF", 'echo "y; zorblat', "EOF", ')"; git push'), [["git", "commit"]]],
  ["one whose marker never stands alone: cut there", text(`git commit -m "$(cat <<'EOF'`, '"x; zorblat', 'EOF)"; git push'), [["git", "commit"]]],
  // a function the line defines is no program
  ["a function of its own", text("cat > a.py <<'EOF'", "x", "EOF", "t(){", "  python a.py $1", "}", "t one; t two"), [PY]],
  ["the same with no typed text", "run () { npm test; }; run; git push", [PUSH]],
];

describe("what runs after a typed text", () => {
  it.each(CASES)("%s", (_, line, runs) => {
    expect(normalizeCommand(line)).toEqual(runs);
  });

  it("the file reader names the same program as the contract", () => {
    for (const [name, line] of CASES) expect(parseCommand(line)?.cmd ?? null, name).toBe(commandOfRuns(normalizeCommand(line))?.cmd ?? null);
  });

  it("a pipe out of the text is one pipe: its program starts it", () => {
    expect(normalizeStages(text("cat <<'EOF' | python a.py | npm test", "x", "EOF", "git push")).tails).toEqual([1]);
  });

  it("a line with no typed text, no comment and no escape is given back as it is", () => {
    for (const line of ["git status; ls | wc -l", "a 'b' \"c\" d"]) expect(pastTexts(line)).toBe(line);
  });

  it("the shell's own words are no station: a wait, a loop's test, a setting", () => {
    for (const line of ["wait", "set -e", "eval x", "case a in a) ls;; esac", "alias g=ls", "until x; do sleep 1; done"]) expect(commandOfRuns(normalizeCommand(line)), line).toBeNull();
    for (const line of ["wait", "set -e", "eval x", "case a in a) ls;; esac", "alias g=ls", "until x; do sleep 1; done"]) expect(parseCommand(line), line).toBeNull();
  });

  it("fleet.py reads it the same way through the parity patch (spec 005 AC3)", () => {
    const py = String.raw`
import json, sys
sys.path.insert(0, sys.argv[1])
from fleet_patches import own_functions, past_texts, strip_quoted
print(json.dumps([[past_texts(l), sorted(own_functions(past_texts(l))), strip_quoted(past_texts(l))] for l in json.loads(sys.argv[2])]))`;
    const out = JSON.parse(execFileSync(PYTHON, ["-c", py, join(__dirname, "..", "scripts"), JSON.stringify(CASES.map(([, l]) => l))], { encoding: "utf8" }));
    expect(out).toEqual(CASES.map(([, l]) => [pastTexts(l), [...ownFunctions(pastTexts(l))].sort(), stripQuoted(pastTexts(l))]));
  });
});
