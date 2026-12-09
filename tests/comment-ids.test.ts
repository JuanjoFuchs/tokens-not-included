// AN ID IN A TEST'S COMMENT IS ONE A FIXTURE HOLDS (a release review: comments named sub-agents and sessions from the
// incidents that led to a test, ids no fixture has, so a reader with the original sessions could match them). A comment may
// point at a fixture's own stand-in by its id; any other eight-hex id, with a digit and a letter in it, fails here.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");
const walk = (dir: string, keep: (n: string) => boolean): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? (n === "node_modules" ? [] : walk(p, keep)) : keep(n) ? [p] : [];
});

/** Where a line's comment starts: its first `//` outside a quote, or -1. */
export function commentAt(line: string): number {
  let q: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === "\\") i++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'" || c === "`") q = c;
    else if (c === "/" && line[i + 1] === "/") return i;
  }
  return -1;
}

/** The eight-hex ids (a digit and a letter both) in a source's line comments. */
export function commentIds(src: string): string[] {
  const out: string[] = [];
  for (const line of src.split("\n")) {
    const at = commentAt(line);
    if (at < 0) continue;
    for (const m of line.slice(at).matchAll(/\b[0-9a-f]{8}\b/g)) if (/\d/.test(m[0]) && /[a-f]/.test(m[0])) out.push(m[0]);
  }
  return out;
}

describe("an id in a test's comment is a fixture's own", () => {
  it("finds the ids in line comments only", () => {
    expect(commentIds("const x = 'a0020aed';\n  // a sub-agent's log (a0020aed, a run)\n// 12345678 and deadbeef and 4f1c2e9a")).toEqual(["a0020aed", "4f1c2e9a"]);
    // (a `//` inside a string is the string's)
    expect(commentIds('run({ "src/c.ts": "// ff8800aa" }); // and 0a1b2c3d')).toEqual(["0a1b2c3d"]);
  });
  it("every id a test's comment names is in a fixture or the test's own code", () => {
    const fixtures = [...walk(join(ROOT, "tests", "fixtures"), () => true), ...walk(join(ROOT, "web", "fixtures"), () => true)]
      .map((f) => readFileSync(f, "latin1")).join("\n");
    const tests = walk(join(ROOT, "tests"), (n) => n.endsWith(".ts")).filter((f) => !f.includes(`${join("tests", "fixtures")}`));
    expect(tests.length).toBeGreaterThan(100);
    const stray: string[] = [];
    for (const f of tests) {
      const src = readFileSync(f, "utf8");
      const code = src.split("\n").map((l) => (commentAt(l) >= 0 ? l.slice(0, commentAt(l)) : l)).join("\n");
      for (const id of commentIds(src)) if (!fixtures.includes(id) && !code.includes(id)) stray.push(`${relative(ROOT, f)}: ${id}`);
    }
    expect(stray).toEqual([]);
  });
});
