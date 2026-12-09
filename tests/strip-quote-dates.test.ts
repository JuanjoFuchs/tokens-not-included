// THE OWNER'S WORDS, NEVER THEIR DATE OR TIME (scripts/strip_quote_dates.py; the owner's ruling: "You can quote me, but you
// cannot specify dates and times"): the rewrite takes the date and time off every quote or mention of the owner in
// comment text and keeps every word; a string or code is never touched, only listed; line endings are kept; a second
// run changes nothing. Every case is made up: made-up words, dates and times in the shapes real comments had, never a
// real quote or the moment it was said.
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
    ['// (JJ 01-07: "the parts should line up")', '// (JJ: "the parts should line up")'],
    ['// JJ, 2026-01-12 09:14:00-20, via aide: "these are props"', '// JJ: "these are props"'],
    ["// (JJ 01-15 on a phone)", "// (JJ on a phone)"],
    ["// (JJ 2026-01-16, the first proof: a stranger's session)", "// (JJ, the first proof: a stranger's session)"],
    ['// (JJ 01-08 09:28: "I saw it fly")', '// (JJ: "I saw it fly")'],
    ["// the bar (JJ 01-19), so it holds", "// the bar (JJ), so it holds"],
    ['// (JJ\'s audit, 01-07: "it ran a while")', '// (JJ\'s audit: "it ran a while")'],
    // a date set before the name, as a heading's or a list's
    ['// 01-07 (JJ: "is it so?"): a lane', '// (JJ: "is it so?"): a lane'],
    ['// A TEARDOWN, 01-07 (JJ: "lifting their arms")', '// A TEARDOWN (JJ: "lifting their arms")'],
    ['// (01-08; JJ: "lengths")', '// (JJ: "lengths")'],
    ['// hitting it; 01-20, JJ "on click")', '// hitting it; JJ "on click")'],
    ["// it stayed (01-19: JJ's sketch wants a bird)", "// it stayed (JJ's sketch wants a bird)"],
    ["// A FIT (2026-01-16, from JJ: the page shows whole)", "// A FIT (JJ: the page shows whole)"],
    // a second quote later on the line, stamped on its own
    ['// JJ: *"the reader."* · 08:41:06: *"Do the long way."*', '// JJ: *"the reader."* · *"Do the long way."*'],
    ['// JJ: "first." · 07:12:30-48 via aide: "second"', '// JJ: "first." · "second"'],
    ['// JJ: "a page." 06:50: "Each room"', '// JJ: "a page." "Each room"'],
    // other ways a stamp sits by the name
    ["// (JJ; 01-10. This is the one table)", "// (JJ. This is the one table)"],
    ["// (one art set, JJ 2026-01-11/01-13: a lane)", "// (one art set, JJ: a lane)"],
    ["// JJ's 01-12 recording: a page", "// JJ's recording: a page"],
    ["// (JJ 02-03's stacked bar)", "// (JJ's stacked bar)"],
    ["// else, JJ's option b (01-17), the floor's", "// else, JJ's option b, the floor's"],
    ['// (JJ / 05:16:49 via aide: "mocked")', '// (JJ: "mocked")'],
    ['// (JJ ~06:02:30: "speed it up")', '// (JJ: "speed it up")'],
    ['// (JJ 01-10,"climbing the rope")', '// (JJ, "climbing the rope")'],
    // one stamp's removal brings the next against the name
    ["// the work (JJ 01-06; 01-10). */", "// the work (JJ). */"],
    ['// (JJ 01-21 / 05:16:49 via aide: "a" · "b"', '// (JJ: "a" · "b"'],
  ])("%s", (before, after) => {
    const [text, left] = fix(before, "c");
    expect(text).toBe(after);
    expect(left).toEqual([]);
  });

  it("every language's comments, and every line of a markdown document", () => {
    expect(fix('x = 1  # (JJ 01-07: "a")', "py")[0]).toBe('x = 1  # (JJ: "a")');
    expect(fix('"""Doc\n(JJ 2026-01-08: "b")\n"""', "py")[0]).toBe('"""Doc\n(JJ: "b")\n"""');
    expect(fix("/* one\n * (JJ: c)\n */", "c")[0]).toBe("/* one\n * (JJ: c)\n */");
    expect(fix("A rule (JJ 2026-01-21 06:33:22: d).", "md")[0]).toBe("A rule (JJ: d).");
    expect(fix("<!-- (JJ 01-07: e) -->", "html")[0]).toBe("<!-- (JJ: e) -->");
    // a style block's comments in a page
    expect(fix("<style>\n  /* A RULE (JJ: f) */\n  a { b: c }\n</style>", "html")[0])
      .toBe("<style>\n  /* A RULE (JJ: f) */\n  a { b: c }\n</style>");
    expect(fix("  /* A RULE (JJ: \"g\n  h\") */", "html")[0]).toBe("  /* A RULE (JJ: \"g\n  h\") */");
  });

  it("a mention broken across two lines: the stamp leaves the second, the first keeps its comma or colon", () => {
    expect(fix('// after it: JJ\n// 01-12, "Sure, swap it.")', "c")).toEqual(['// after it: JJ,\n// "Sure, swap it.")', []]);
    expect(fix('"""A RULE (JJ\n2026-01-21: "the layer goes on top"); this"""', "py"))
      .toEqual(['"""A RULE (JJ:\n"the layer goes on top"); this"""', []]);
    expect(fix("// NEVER SKIPS ONE (JJ,\n// 2026-01-21 06:58, the log scene: \"entries\")", "c"))
      .toEqual(["// NEVER SKIPS ONE (JJ,\n// the log scene: \"entries\")", []]);
    expect(fix("/* one, JJ\n * 01-07: c */", "c")[0]).toBe("/* one, JJ:\n * c */");
  });

  it("a mention carried over a comment's line break, its stamp inside the next line: the stamp leaves, the words stay", () => {
    const text = "// (the toggle frame's item 3; JJ approved the\n// toggle 06:45:12 \"after the two fixes\"). The reader reads";
    expect(fix(text, "c")).toEqual(["// (the toggle frame's item 3; JJ approved the\n// toggle \"after the two fixes\"). The reader reads", []]);
    expect(fix("# (JJ approved\n# the toggle 01-21 \"after\")", "py")).toEqual(["# (JJ approved\n# the toggle \"after\")", []]);
    // (a time on the next line with no name before it is a recorded moment, and stays)
    expect(fix("// the run\n// at 06:45:12 in the fixture", "c")).toEqual(["// the run\n// at 06:45:12 in the fixture", []]);
    // (and a range is no date: "20-40 s" stays)
    const range = "// (JJ's audit: \"a whole check\n// the true [state]\"). A lane working 20-40 s turns";
    expect(fix(range, "c")).toEqual([range, []]);
  });

  it("lists a broken mention it can't touch, in a string", () => {
    const text = '// asked by JJ\nconst b = "01-12 is the day";';
    expect(fix(text, "c")).toEqual([text, [[2, 'const b = "01-12 is the day";']]]);
  });

  it("never touches a string or code, and lists a dated one for a hand edit", () => {
    const line = 'it("keeps JJ 01-07 rule", () => {});';
    const [text, left] = fix(line, "c");
    expect(text).toBe(line);
    expect(left).toEqual([[1, line]]);
  });

  it("keeps CRLF line endings, and a second run changes nothing", () => {
    const once = fix('// (JJ 01-07: "a")\r\nconst x = 1;\r\n', "c")[0];
    expect(once).toBe('// (JJ: "a")\r\nconst x = 1;\r\n');
    expect(fix(once, "c")[0]).toBe(once);
  });

  it("lists a mention it can't read with certainty, unchanged", () => {
    const line = "// JJ asked for it on 01-07, where the bar was";
    const [text, left] = fix(line, "c");
    expect(text).toBe(line);
    expect(left.map(([n]) => n)).toEqual([1]);
  });

  it("the commit-msg hook's check: refuses a message that dates the owner's words, passes one that doesn't, skips git's own lines", () => {
    const dir = mkdtempSync(join(tmpdir(), "tni-msg-")), msg = (s: string) => { const f = join(dir, `m${Math.random()}`); writeFileSync(f, s); return f; };
    const run = (f: string) => spawnSync(PYTHON, [join(SCRIPTS, "strip_quote_dates.py"), "--message", f], { encoding: "utf8", timeout: 30_000 });
    expect(run(msg('A rule\n\nPrompt: JJ 01-22 05:20:32: "cite me"\n')).status).toBe(1);
    expect(run(msg('A rule\n\nPrompt: JJ: "cite me"\n# JJ 01-22 in a git comment line\n')).status).toBe(0);
  });

  it("leaves a date that isn't about him", () => {
    expect(fix("// (01-19: recorded for a post)", "c")).toEqual(["// (01-19: recorded for a post)", []]);
  });
});
