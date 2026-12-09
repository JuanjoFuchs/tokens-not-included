// A TEST'S DATA NEVER CARRIES THE OWNER'S REAL WORDS (scripts/public_scan.py, the quote check): the owner's quotes may
// stand undated in a comment or a doc, but a test's cases are made up, and a real quote among them would sit beside a
// made-up date, or the real one. Found when the stripper's own cases held real quotes with their real dates.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

const SCRIPTS = join(__dirname, "..", "scripts");

/** The quote check's hits, as [file, line], over a tree made of `files`: each file through the scan's own file reader. */
function hits(files: Record<string, string>): [string, number][] {
  const code = `import json, sys; sys.path.insert(0, ${JSON.stringify(SCRIPTS)}); import public_scan as s
files = json.loads(sys.stdin.read())
shipped = s.owner_quotes(files)
print(json.dumps([[r, n] for r, t in files.items() for n, c in s.file_hits(r, t.encode(), shipped) if c == "quote"]))`;
  const r = spawnSync(PYTHON, ["-c", code], { input: JSON.stringify(files), encoding: "utf8", timeout: 30_000 });
  if (r.status !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout);
}

// (a made-up ruling of the owner's, shipped in a rule the way a real one is)
const SHIPPED = { "AGENTS.md": '- **One set.** JJ: *"these are pieces of the product."*\n' };

describe("the owner's real words in a test's data", () => {
  it("a test case that carries the owner's shipped words, dated, is a hit by file and line", () => {
    const test = "it.each([\n  ['// JJ, 2026-01-12 09:14, via aide: \"these are pieces\"', '// JJ: \"these are pieces\"'],\n]);\n";
    expect(hits({ ...SHIPPED, "tests/strip.test.ts": test })).toEqual([["tests/strip.test.ts", 2]]);
  });
  it("the whole quote, or any part of three words or more, matches; two words don't", () => {
    const test = 'const a = "these are pieces of the product";\nconst b = "pieces of the";\nconst c = "these are";\n';
    expect(hits({ ...SHIPPED, "tests/a.test.ts": test })).toEqual([["tests/a.test.ts", 1], ["tests/a.test.ts", 2]]);
  });
  it("made-up words pass, and the owner's words in a test's comment pass: a comment may quote the owner", () => {
    const test = '// the rule (JJ: "these are pieces of the product")\nconst a = "these are props of the show";\n';
    expect(hits({ ...SHIPPED, "tests/a.test.ts": test })).toEqual([]);
  });
  it("a quote counts as the owner's only on a line that names the owner, and the fixtures' data is never read", () => {
    const files = { "README.md": 'Run it: "npm run the build".\n', "tests/a.test.ts": 'const a = "npm run the build";\n',
      ...SHIPPED, "tests/fixtures/x.jsonl": '{"text": "these are pieces of the product"}\n' };
    expect(hits(files)).toEqual([]);
  });
});
