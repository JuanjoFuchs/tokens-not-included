// THE OWNER'S WORDS, NEVER THEIR DATE OR TIME (scripts/strip_quote_dates.py; the owner's ruling: "You can quote me, but you
// cannot specify dates and times"): the rewrite takes the date and time off every quote or mention of the owner in
// comment text and keeps every word; a string or code is never touched, only listed; line endings are kept; a second
// run changes nothing. Every case is made up, its words, dates and times.
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

const SCRIPTS = join(__dirname, "..", "scripts");

/** fix_text on `text` as a file of `kind`: [the text after, the lines still dated]. */
function fix(text: string, kind: string): [string, [number, string][]] {
  const code = `import json, sys; sys.path.insert(0, ${JSON.stringify(SCRIPTS)}); import strip_quote_dates as s
s.utf8_stdio()   # (as its main does first: the text piped in is UTF-8, whatever the system's code page)
t, k = json.loads(sys.stdin.read()); print(json.dumps(s.fix_text(t, k, "JJ")))`;
  const r = spawnSync(PYTHON, ["-c", code], { input: JSON.stringify([text, kind]), encoding: "utf8", timeout: 30_000 });
  if (r.status !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout);
}

describe("stripping the date and time from the owner's quotes", () => {
  it.each([
    // (counting words, never a sentence: what is tested is where a stamp stands and what its removal leaves)
    ['// (JJ 01-01: "one two")', '// (JJ: "one two")'],
    ['// JJ, 2026-01-01 10:00:00-30, via aide: "one"', '// JJ: "one"'],
    ["// (JJ 01-01 one two)", "// (JJ one two)"],
    ["// (JJ 2026-01-01, one: two)", "// (JJ, one: two)"],
    ['// (JJ 01-01 10:00: "one")', '// (JJ: "one")'],
    ["// one (JJ 01-01), two", "// one (JJ), two"],
    ['// (JJ\'s one, 01-01: "two")', '// (JJ\'s one: "two")'],
    // a date set before the name, as a heading's or a list's
    ['// 01-01 (JJ: "one"): two', '// (JJ: "one"): two'],
    ['// ONE, 01-01 (JJ: "two")', '// ONE (JJ: "two")'],
    ['// (01-01; JJ: "one")', '// (JJ: "one")'],
    ['// one; 01-01, JJ "two")', '// one; JJ "two")'],
    ["// one (01-01: JJ's two)", "// one (JJ's two)"],
    ["// ONE (2026-01-01, from JJ: two)", "// ONE (JJ: two)"],
    // a second quote later on the line, stamped on its own
    ['// JJ: *"one."* · 10:00:00: *"Two."*', '// JJ: *"one."* · *"Two."*'],
    ['// JJ: "one." · 10:00:00-30 via aide: "two"', '// JJ: "one." · "two"'],
    ['// JJ: "one." 10:00: "Two"', '// JJ: "one." "Two"'],
    // other ways a stamp sits by the name
    ["// (JJ; 01-01. One)", "// (JJ. One)"],
    ["// (one, JJ 2026-01-01/01-01: two)", "// (one, JJ: two)"],
    ["// JJ's 01-01 one: two", "// JJ's one: two"],
    ["// (JJ 01-02's one)", "// (JJ's one)"],
    ["// one JJ's two (01-01), three", "// one JJ's two, three"],
    ['// (JJ / 10:00:00 via aide: "one")', '// (JJ: "one")'],
    ['// (JJ ~10:00:00: "one")', '// (JJ: "one")'],
    ['// (JJ 01-01,"one")', '// (JJ, "one")'],
    // one stamp's removal brings the next against the name
    ["// one (JJ 01-01; 01-01). */", "// one (JJ). */"],
    ['// (JJ 01-01 / 10:00:00 via aide: "a" · "b"', '// (JJ: "a" · "b"'],
  ])("%s", (before, after) => {
    const [text, left] = fix(before, "c");
    expect(text).toBe(after);
    expect(left).toEqual([]);
  });

  it("every language's comments, and every line of a markdown document", () => {
    expect(fix('x = 1  # (JJ 01-01: "a")', "py")[0]).toBe('x = 1  # (JJ: "a")');
    expect(fix('"""Doc\n(JJ 2026-01-01: "b")\n"""', "py")[0]).toBe('"""Doc\n(JJ: "b")\n"""');
    expect(fix("/* one\n * (JJ: c)\n */", "c")[0]).toBe("/* one\n * (JJ: c)\n */");
    expect(fix("One (JJ 2026-01-01 10:00:00: d).", "md")[0]).toBe("One (JJ: d).");
    expect(fix("<!-- (JJ 01-01: e) -->", "html")[0]).toBe("<!-- (JJ: e) -->");
    // a style block's comments in a page
    expect(fix("<style>\n  /* A RULE (JJ: f) */\n  a { b: c }\n</style>", "html")[0])
      .toBe("<style>\n  /* A RULE (JJ: f) */\n  a { b: c }\n</style>");
    expect(fix("  /* A RULE (JJ: \"g\n  h\") */", "html")[0]).toBe("  /* A RULE (JJ: \"g\n  h\") */");
  });

  it("a mention broken across two lines: the stamp leaves the second, the first keeps its comma or colon", () => {
    expect(fix('// one: JJ\n// 01-01, "two")', "c")).toEqual(['// one: JJ,\n// "two")', []]);
    expect(fix('"""ONE (JJ\n2026-01-01: "two"); three"""', "py")).toEqual(['"""ONE (JJ:\n"two"); three"""', []]);
    expect(fix("// ONE (JJ,\n// 2026-01-01 10:00, two: \"three\")", "c")).toEqual(["// ONE (JJ,\n// two: \"three\")", []]);
    expect(fix("/* one, JJ\n * 01-01: c */", "c")[0]).toBe("/* one, JJ:\n * c */");
  });

  it("a mention carried over a comment's line break, its stamp inside the next line: the stamp leaves, the words stay", () => {
    expect(fix("// JJ one\n// two three 10:00:00 four", "c")).toEqual(["// JJ one\n// two three four", []]);
    expect(fix("# one JJ two\n# three 01-01 four", "py")).toEqual(["# one JJ two\n# three four", []]);
    // (a time on the next line with no name before it is a recorded moment, and stays)
    expect(fix("// one\n// two 10:00:00 three", "c")).toEqual(["// one\n// two 10:00:00 three", []]);
    // (and a range is no date: "30-45" stays)
    expect(fix("// JJ one\n// two 30-45 three", "c")).toEqual(["// JJ one\n// two 30-45 three", []]);
  });

  it("lists a broken mention it can't touch, in a string", () => {
    const text = '// one JJ\nconst b = "01-01 two";';
    expect(fix(text, "c")).toEqual([text, [[2, 'const b = "01-01 two";']]]);
  });

  it("never touches a string or code, and lists a dated one for a hand edit", () => {
    const line = 'it("JJ 01-01 one", () => {});';
    const [text, left] = fix(line, "c");
    expect(text).toBe(line);
    expect(left).toEqual([[1, line]]);
  });

  it("keeps CRLF line endings, and a second run changes nothing", () => {
    const once = fix('// (JJ 01-01: "a")\r\nconst x = 1;\r\n', "c")[0];
    expect(once).toBe('// (JJ: "a")\r\nconst x = 1;\r\n');
    expect(fix(once, "c")[0]).toBe(once);
  });

  it("lists a mention it can't read with certainty, unchanged", () => {
    const line = "// JJ one two 01-01, three";
    const [text, left] = fix(line, "c");
    expect(text).toBe(line);
    expect(left.map(([n]) => n)).toEqual([1]);
  });

  it("the commit-msg hook's check: refuses a message that dates the owner's words, passes one that doesn't, skips git's own lines", () => {
    const dir = mkdtempSync(join(tmpdir(), "tni-msg-")), msg = (s: string) => { const f = join(dir, `m${Math.random()}`); writeFileSync(f, s); return f; };
    const run = (f: string) => spawnSync(PYTHON, [join(SCRIPTS, "strip_quote_dates.py"), "--message", f], { encoding: "utf8", timeout: 30_000 });
    expect(run(msg('One\n\nPrompt: JJ 01-01 10:00:00: "two"\n')).status).toBe(1);
    expect(run(msg('One\n\nPrompt: JJ: "two"\n# JJ 01-01 three\n')).status).toBe(0);
  });

  it("leaves a date that isn't about him", () => {
    expect(fix("// (01-01: one)", "c")).toEqual(["// (01-01: one)", []]);
  });
});
