// THE HASHES OF THIS REPO'S OWN HISTORY COME OUT OF COMMENTS (scripts/strip_private_hashes.py): the public repo has a history
// of its own, so a hash from this one points at nothing there. Each certain shape is stripped and its words kept; a hex word
// that names no commit stays; a string is never touched, only listed. The commit check is stood in for, so the cases need
// no history: "abc1234" and "def5678" are commits here, "facade0" is not.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

const SCRIPTS = join(import.meta.dirname, "..", "scripts");
const fix = (text: string, kind = "c"): { text: string; left: [number, string][] } => {
  const code = `import sys, json; sys.path.insert(0, ${JSON.stringify(SCRIPTS)}); import strip_private_hashes as s
s.is_commit = lambda w: w in ("abc1234", "def5678")
t, left = s.fix_text(json.loads(sys.stdin.read()), ${JSON.stringify(kind)}); print(json.dumps({"text": t, "left": left}))`;
  const r = spawnSync(PYTHON, ["-c", code], { input: JSON.stringify(text), encoding: "utf8", timeout: 20_000 });
  if (r.status !== 0) throw new Error(`python exit ${r.status}: ${r.stderr || r.error}`);
  return JSON.parse(r.stdout);
};

describe("a comment's private hash, stripped by its shape", () => {
  it("after a name and a comma: the quote stays", () => {
    expect(fix('// RULE (JJ, abc1234: "keep the lamp on late")').text).toBe('// RULE (JJ: "keep the lamp on late")');
  });
  it("alone in brackets, and leading a bracket's words", () => {
    expect(fix("// a rule (abc1234) and more").text).toBe("// a rule and more");
    expect(fix("// a rule (abc1234, the radio fix)").text).toBe("// a rule (the radio fix)");
  });
  it("found on it, at it, or on it after a comma: what was found stays", () => {
    expect(fix("// (found on abc1234: a host gone down)").text).toBe("// (found: a host gone down)");
    expect(fix("// THE WINDOW (AC11 on def5678): the file side").text).toBe("// THE WINDOW (AC11): the file side");
    expect(fix("// said nothing, on abc1234), then the folder").text).toBe("// said nothing), then the folder");
  });
  it("in a Python comment and a docstring too", () => {
    expect(fix("x = 1  # (found on abc1234: late)", "py").text).toBe("x = 1  # (found: late)");
    expect(fix('"""A rule (abc1234)."""', "py").text).toBe('"""A rule."""');
  });
});

describe("another project's hashes: --also and --public", () => {
  // (a stand-in per repo: "here" is this repo, "sibling" another private one, "open" a public history holding "beef123")
  const counts = (word: string) => {
    const code = `import sys, json; from pathlib import Path; sys.path.insert(0, ${JSON.stringify(SCRIPTS)}); import strip_private_hashes as s
held = {"here": {"abc1234"}, "sibling": {"cafe123", "beef123"}, "open": {"beef123"}}
s.REPO = Path("here"); s.ALSO[:] = [Path("sibling")]; s.PUBLIC[:] = [Path("open")]
s.in_repo = lambda r, w: w in held[r.name]
print(json.dumps(s.is_commit(sys.argv[1])))`;
    const r = spawnSync(PYTHON, ["-c", code, word], { encoding: "utf8", timeout: 20_000 });
    if (r.status !== 0) throw new Error(`python exit ${r.status}: ${r.stderr || r.error}`);
    return JSON.parse(r.stdout);
  };
  it("a commit of this repo or of an --also repo counts; one a --public history holds never does", () => {
    expect([counts("abc1234"), counts("cafe123"), counts("beef123"), counts("facade0")]).toEqual([true, true, false, false]);
  });
});

describe("what it leaves", () => {
  it("a hex word that names no commit, and a hash in no certain shape (listed for a hand edit)", () => {
    expect(fix("// colour facade0 (facade0)").text).toBe("// colour facade0 (facade0)");
    const r = fix("// EVERY LANE TALKS BY RADIO (main abc1234): a watch");
    expect(r.text).toBe("// EVERY LANE TALKS BY RADIO (main abc1234): a watch");
    expect(r.left.map(([n]) => n)).toEqual([1]);
  });
  it("a string, never touched, only listed", () => {
    const r = fix('it("a case (abc1234)", () => {});');
    expect(r.text).toBe('it("a case (abc1234)", () => {});');
    expect(r.left.map(([n]) => n)).toEqual([1]);
  });
  it("nothing to do a second time", () => {
    const once = fix('// RULE (JJ, abc1234: "x") (def5678)').text;
    expect(fix(once).text).toBe(once);
  });
});
