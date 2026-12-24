// A COMMENT STATES THE RULE AND ITS REASON, NEVER WHO OR WHEN (AGENTS.md): the owner's words may be quoted, never with a
// date or a time (the owner's ruling: "You can quote me, but you cannot specify dates and times."), and no agent of the
// team is named as the one who acted, found, ruled or relayed. It reads every comment in the repository's code (src,
// tests, scripts), the page's HTML, and every line of its documents and specs, so a branch merged later can't put the
// dev diary back. A name of the cast is data wherever it isn't the one who acted; a team agent's name that is no
// character is an agent wherever it appears. A fixture's recorded time with no name stays. scripts/strip_quote_dates.py
// takes the dates and times off the owner's quotes where it can read them with certainty.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");
// (the cast ships, its names may appear anywhere as data: they fail only as the one who acted)
const CAST = Object.keys(JSON.parse(readFileSync(join(ROOT, "web", "cast", "roster.json"), "utf8")));
// (the team agents that are no character of the cast: any mention of one is an agent's. Their names are private, kept in
// the release folder, which the public copy leaves out, so a public clone holds the cast alone: scripts/public_scan.py's
// team_only reads the same file)
const TEAM_FILE = join(ROOT, "release", "team-names.txt");
export const TEAM_ONLY = existsSync(TEAM_FILE)
  ? readFileSync(TEAM_FILE, "utf8").split(/\r?\n/).map((w) => w.trim().toLowerCase()).filter((w) => w && !w.startsWith("#")) : [];
const NAME = `(?:${[...CAST, ...TEAM_ONLY].join("|")})`;
const WHO = [
  // a team agent, anywhere (an empty list would make a pattern that matches any word)
  ...(TEAM_ONLY.length ? [new RegExp(`\\b(?:${TEAM_ONLY.join("|")})\\b`, "i")] : []),
  // <name> <month>-<day>, <name>, <month>-<day>, <name> <year>-<month>-<day>, <name> <hour>:<minute>, and a possessive's:
  // <name>'s <hour>:<minute> brief, <name>'s placement <hour>:<minute>
  new RegExp(`\\b${NAME}(?:,)?\\s+(?:20\\d\\d-\\d\\d-\\d\\d|\\d{1,2}-\\d{2}\\b|\\d{1,2}:\\d\\d)`, "i"),
  new RegExp(`\\b${NAME}'s\\s+(?:[a-z-]+\\s+)?(?:20\\d\\d-\\d\\d-\\d\\d|\\d{1,2}-\\d{2}\\b|\\d{1,2}:\\d\\d)`, "i"),
  new RegExp(`\\b${NAME}'s\\s+(?:go|ruling|call|card|read|run|plant|plants|gap|design|brief|finding|catch|review|acceptance|question|reading|pre-read|rule|ask|note|word|check)\\b`, "i"),
  new RegExp(`\\b${NAME}\\s+on\\s+[0-9a-f]{7}\\b`, "i"),                            // <name> on <hash>
  new RegExp(`\\bvia\\s+${NAME}\\b`, "i"),                                          // via <name>
  new RegExp(`\\b${NAME}\\s+(?:found|measured|noticed|caught|ruled|asked|relayed|planted|verified|reviewed|traced|saw)\\b`, "i"),
  /\bthe team(?:'s)? (?:rule|lead|ruling)\b/i,
];
// (the owner as a pronoun: a public comment speaks of the user, whoever runs it; the owner's quoted words keep theirs. An
// agent is "it" in this code; a character of the cast named just before the pronoun is that character, not the owner)
const PRONOUN = /\b(?:he|his|him|himself)\b/gi;
const CAST_NAME = new RegExp(`\\b(?:${CAST.join("|")})\\b`, "i");
function owner(unquoted: string): string | null {
  for (const m of unquoted.matchAll(PRONOUN)) {
    if (!CAST_NAME.test(unquoted.slice(Math.max(0, m.index! - 60), m.index))) return m[0];
  }
  return null;
}
const DATE = String.raw`(?:20\d\d-\d\d-\d\d|(?<![\d-])\d{1,2}-\d\d(?![\d-]))`, TIME = String.raw`\b\d{1,2}:\d\d`;
// the owner's words or a mention of the owner with a date or a time within reach; a date's time anywhere
// (and a time set in brackets right after a quote: the owner's words, stamped, in a table with no name on the row)
// and a date alone, the day a rule was made or a case was seen: a comment's history, which the commit already holds.
// A moment in recorded data is written as its time or a full timestamp (01:02:03, 2020-01-01T01:02:03Z), which stays.
const WHEN = [new RegExp(`\\bJJ\\b[^\\n]{0,60}?(?:${DATE}|${TIME})`), /\b\d{1,2}-\d{2},?\s+\d{1,2}:\d{2}/,
  /‹›\*?\s*\(\d{1,2}:\d\d/, /(?<![\d\-/.:])(?:20\d\d-)?(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?![\d\-T]|:\d)/];

// A CLOCK TIME IN A COMMENT OR A DOC IS ONE OF THE FIXTURES' OWN MOMENTS, OR IT IS WHEN SOMEONE WAS WORKING: any form, with
// or without seconds, a fraction, am or pm, or a zone. A fixture's moment is matched to the second (its time of day as a
// log's timestamp or an epoch writes it, UTC); minutes alone are too coarse to be one. A quoted time is a test's data,
// and a timer's reading is no moment (DISPLAY). The tools that check or move times state their rules in made-up times
// (CLOCK_RULES). Known limit: a real time that equals a fixture moment to the second passes; the fixtures sit on their own
// weekend clock, so such a match is chance.
const CLOCK = /(?<![\w:.\-T/])(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:\s*(?:[ap]\.?m\.?|Z|UTC|GMT|E[SD]?T|C[SD]?T|M[SD]?T|P[SD]?T)\b)?(?![\w]|:\d)/gi;
const DISPLAY = new Set(["0:00"]);
// (the private tools among them, which the public copy drops, are listed in the release folder's clock-rules list,
// read where it is)
const PRIVATE_CLOCK_RULES = join(ROOT, "release", "clock-rules.txt");
export const CLOCK_RULES = new Set(["tests/comment-who-when.test.ts", "tests/strip-quote-dates.test.ts", "tests/fixture-times.test.ts",
  "scripts/strip_quote_dates.py",
  ...(existsSync(PRIVATE_CLOCK_RULES) ? readFileSync(PRIVATE_CLOCK_RULES, "utf8").split(/\r?\n/).map((l) => l.split("\t")[0].trim())
    .filter((l) => l && !l.startsWith("#")) : [])]);
/** Every moment in the fixtures, as a time of day to the second (UTC): their logs' timestamps and their epochs. */
export function fixtureSeconds(roots: string[]): Set<string> {
  const out = new Set<string>();
  const walk = (d: string): string[] => existsSync(d) ? readdirSync(d, { withFileTypes: true })
    .flatMap((e) => e.isDirectory() ? walk(join(d, e.name)) : /\.jsonl?$/.test(e.name) ? [join(d, e.name)] : []) : [];
  const add = (t: number) => out.add(new Date(t * 1000).toISOString().slice(11, 19));
  for (const f of roots.flatMap(walk)) {
    const t = readFileSync(f, "utf8");
    for (const m of t.matchAll(/\d{4}-\d\d-\d\dT(\d\d:\d\d:\d\d)/g)) out.add(m[1]);
    for (const m of t.matchAll(/(?<![\w.-])(\d{10})(?:\.\d+)?(?![\w.])/g)) add(Number(m[1]));
    for (const m of t.matchAll(/(?<![\w.-])(\d{13})(?![\w.])/g)) add(Number(m[1]) / 1000);
  }
  return out;
}
/** The first clock time in a line (its quotes already out) that is no fixture moment and no timer's reading, or null. */
export function strayClock(unquoted: string, moments: Set<string>): string | null {
  for (const m of unquoted.matchAll(CLOCK)) {
    if (DISPLAY.has(m[0])) continue;
    if (m[3] && moments.has(`${m[1].padStart(2, "0")}:${m[2]}:${m[3]}`)) continue;
    return m[0];
  }
  return null;
}
let MOMENTS: Set<string> | null = null;
const moments = () => (MOMENTS ??= fixtureSeconds([join(ROOT, "tests", "fixtures"), join(ROOT, "web", "fixtures")]));
/** The comment lines of a file, or a doc's lines, whose clock time is no fixture moment. */
function clockHits(f: string, lines: { n: number; text: string }[]): string[] {
  if (CLOCK_RULES.has(f)) return [];
  let open = false, prev = -1;
  const out: string[] = [];
  for (const { n, text } of lines) {
    const [unquoted, still] = unquote(text, open && n === prev + 1);
    const c = strayClock(unquoted, moments());
    if (c) out.push(`${f}:${n} a clock time that is no fixture moment: ${c}`);
    open = still;
    prev = n;
  }
  return out;
}

function files(dir: string, rel = ""): string[] {
  if (!existsSync(join(ROOT, dir, rel))) return [];
  return readdirSync(join(ROOT, dir, rel), { withFileTypes: true }).flatMap((e) => {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) return e.name === "fixtures" || e.name === "node_modules" ? [] : files(dir, r);
    return /\.(ts|mjs|js|cjs|py|ps1)$/.test(e.name) ? [`${dir}/${r}`] : [];
  });
}

/** The documents: every .md at the top, in specs/ and in release/, every line held to the rule. */
function docs(): string[] {
  return ["", "specs", "release"].flatMap((d) => existsSync(join(ROOT, d))
    ? readdirSync(join(ROOT, d)).filter((n) => n.endsWith(".md")).map((n) => (d ? `${d}/${n}` : n)) : []);
}

const BINARY = /\.(?:webp|png|gif|jpe?g|woff2?|ico)$/i;

/** The files git tracks that ship: all of them but the paths the release folder's exclude list drops (each line `<glob><TAB><reason>`, a
 *  glob's * matching across folders), and the release folder but for the public files the copy puts in place. In a
 *  public clone neither exists, and every tracked file ships. */
function shipped(): string[] {
  const tracked = spawnSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" }).stdout.split("\0").filter(Boolean);
  const list = join(ROOT, "release", "exclude.txt");
  return shippedOf(tracked, existsSync(list) ? readFileSync(list, "utf8") : null);
}

/** Which of `tracked` ship, given the exclude list's text (null: none, a public clone). A CLOUD RUN'S `results/` NEVER
 *  SHIPS: its handback stages the run's outputs there, and their test names and logs read as prose about the owner, so
 *  a results commit was refused by this check over an e2e test's own name. */
export function shippedOf(tracked: string[], exclude: string | null): string[] {
  const globs = exclude ? exclude.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith("#"))
    .map((l) => new RegExp(`^${l.split("\t")[0].replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`)) : [];
  const placed = (f: string) => f === "release/AGENTS.md" || f.startsWith("release/.github/") || f.startsWith("release/.githooks/");
  return tracked.filter((f) => !f.startsWith("results/") && !globs.some((g) => g.test(f)) && (!f.startsWith("release/") || placed(f)));
}

/** Every JSON fixture under `root`'s tests/fixtures that ships: through git where `root` is a checkout, else by walking
 *  the folder, so a copy with no .git (a public clone's archive, a tarball) reads the fixtures' notes as the private repo
 *  does. */
export function fixtureJsons(root: string): string[] {
  if (existsSync(join(root, ".git"))) {
    const tracked = spawnSync("git", ["ls-files", "-z", "--", "tests/fixtures"], { cwd: root, encoding: "utf8" }).stdout.split("\0").filter(Boolean);
    const list = join(root, "release", "exclude.txt");
    return shippedOf(tracked, existsSync(list) ? readFileSync(list, "utf8") : null).filter((f) => f.endsWith(".json"));
  }
  const walk = (rel: string): string[] => readdirSync(join(root, rel), { withFileTypes: true })
    .flatMap((d) => (d.isDirectory() ? walk(`${rel}/${d.name}`) : d.name.endsWith(".json") ? [`${rel}/${d.name}`] : []));
  return existsSync(join(root, "tests", "fixtures")) ? walk("tests/fixtures").sort() : [];
}

/** The page's HTML files, their script and style comments read as a source file's. */
const pages = () => readdirSync(join(ROOT, "web")).filter((n) => n.endsWith(".html")).map((n) => `web/${n}`);

/** Each comment line of a source file: the text after `//` or `#`, a block comment's lines, a docstring's lines. */
export function commentLines(src: string, py: boolean): { n: number; text: string }[] {
  const out: { n: number; text: string }[] = [];
  let block = false;
  for (const [i, line] of src.split(/\r?\n/).entries()) {
    const t = line.trim();
    if (block) {
      out.push({ n: i + 1, text: t });
      if (py ? /"""|'''/.test(t) : t.includes("*/")) block = false;
      continue;
    }
    if (py && /^(?:[rbu]?"""|[rbu]?''')/.test(t)) {
      out.push({ n: i + 1, text: t });
      if ((t.match(/"""|'''/g) ?? []).length < 2) block = true;
      continue;
    }
    if (!py && t.startsWith("/*")) { out.push({ n: i + 1, text: t }); block = !t.includes("*/"); continue; }
    const m = py ? /(?:^|\s)#\s?(.*)$/.exec(line) : /(?:^|[\s;,)])\/\/\s?(.*)$/.exec(line);
    if (m) out.push({ n: i + 1, text: m[1] });
  }
  return out;
}

/** A line with its quoted words taken out, and whether a quote is still open at its end. `open`: a quote begun on the
 *  line before and not yet closed, so the line's words up to its closing mark are quoted too. */
export function unquote(text: string, open = false): [string, boolean] {
  // (a docstring's marks open no quote; a `code` span is a name in the code, not prose about anyone)
  let t = text.replace(/"""|'''/g, "").replace(/`[^`]*`/g, "‹code›");
  if (open) {
    const end = t.search(/["”]/);
    if (end < 0) return ["", true];
    t = t.slice(end + 1);
  }
  t = t.replace(/\*"[^"]*"\*|"[^"]*"|“[^”]*”/g, "‹›");
  const start = t.search(/["“]/);
  return start < 0 ? [t, false] : [t.slice(0, start), true];
}

/** Why a line breaks the rule, or null. A name inside a quote is the owner's word, not an attribution; `unquoted` is the line
 *  with its quotes out, those carried over from the line before included. */
export function who(text: string, unquoted = unquote(text)[0]): string | null {
  for (const re of WHO) if (re.test(unquoted)) return `names who: ${re.exec(unquoted)![0]}`;
  const he = owner(unquoted);
  if (he) return `names who: ${he}`;
  for (const re of WHEN) if (re.test(unquoted)) return `a date or time: ${re.exec(unquoted)![0]}`;
  // (the owner's name on a line, and a clock time anywhere on it outside a quote: a time set after a quote dates it too)
  if (/\bJJ\b/.test(text) && /\b\d{1,2}:\d\d/.test(unquoted)) return `a time on his line: ${/\b\d{1,2}:\d\d\S*/.exec(unquoted)![0]}`;
  return null;
}

/** A MENTION OF THE OWNER THAT A LINE BREAK CUTS IN TWO, the name above it, a date or time below: a line read alone never
 *  sees it. `before`, `unquoted`: the two lines with their
 *  quotes out; the stamp, if the mention reaches it. */
// (only a date that can be one, a month and a day, so a range carried over a break, "20-40 s", is no date)
const REAL_DATE = String.raw`(?:20\d\d-\d\d-\d\d|(?<![\d-])(?:0?[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?![\d-]))`;
const ACROSS = new RegExp(String.raw`\bJJ\b[^\n]{0,60}?(?:${REAL_DATE}|${TIME}(?::\d\d)?)`, "g");
export function acrossBreak(before: string, unquoted: string): string | null {
  const k = before.length + 1;
  for (const m of `${before} ${unquoted}`.matchAll(ACROSS)) {
    if (m.index! < before.length && m.index! + m[0].length > k) return m[0].slice(m[0].search(new RegExp(`(?:${REAL_DATE}|${TIME}(?::\\d\\d)?)$`)));
  }
  return null;
}

/** The lines that break the rule, a quote left open on one line carried to the next line that follows it directly, and
 *  each line read joined to the one before it (acrossBreak). */
export function lineHits(lines: { n: number; text: string }[]): { n: number; why: string }[] {
  const hits: { n: number; why: string }[] = [];
  let open = false, prev = -1, before = "";
  for (const { n, text } of lines) {
    const next = n === prev + 1;
    const [unquoted, still] = unquote(text, open && next);
    const stamp = next ? acrossBreak(before, unquoted) : null;
    const why = who(text, unquoted) ?? (stamp ? `a date or time across a line break: ${stamp}` : null);
    if (why) hits.push({ n, why });
    open = still;
    prev = n;
    before = unquoted;
  }
  return hits;
}

describe("a comment names no one who acted, and quotes the owner with no date or time", () => {
  it.each([
    // (counting words, never a sentence: what is tested is where a name and a stamp stand)
    ["// (vela 01-01 10:00: one)", true], ["// one lyra's plant two", true], ["# one deneb on abcdef0 two", true],
    ["// one (via magnus)", true], ["// one 01-01 10:00, two", true], ["// rigel, 01-01: one", true],
    ["// vela found one", true], ["// one orion asked two", true], ["// (the team rule)", true],
    ["// one two his three", true], ["// HIS one, two", true],
    ["// (one, vela 2026-01-01 10:00)", true], ["// (one; vela's anchor 10:00)", true],
    ["// one magnus's 10:00:00 two three", true], ["// one: two vela 10:00", true],
    ["// one: JJ: \"two\" (10:00:00)", true], ["// | one | *\"Two three.\"* (10:00:00-30) |", true], ["// JJ: \"one 10:00\"", false],
    ["// one the user's two", false], ["// one vega two 01:02:03", false],
    ["// one until he two", true], ["// one two, unless his three", true],
    ["// kepler one 0.7 two his", false], ["// one OURS. `his` two", false], ["// (JJ: \"one he two\")", false],
    ["// JJ 01-01 10:00: \"One, two.\"", true], ["// (JJ 10:00: \"one\")", true],
    ["// JJ 01-01: \"One, two.\"", true], ["// (JJ, 2026-01-01: \"one two\")", true],
    ["// JJ: \"One, two.\"", false], ["// (JJ: \"One two three.\")", false],
    ["// one two vega three", false], ["// vela's one two", false],
    ["// (abcdef0, 01-01) one", true], ["// (abcdef0) one", false], ["// one 03:04:05.678 two", false],
    ["// ONE TWO THREE (01-01, four 1):", true], ["// (2026-01-01, one two three)", true],
    ["// 01-01: one two three", true],
    ["// 2020-01-01T01:02:03.456Z one two", false], ["// one 30 to 40 two", false],
  ])("%s → flagged %s", (line, bad) => {
    const [c] = commentLines(line, line.startsWith("#"));
    expect(who(c.text) !== null).toBe(bad);
  });

  it("reads a docstring's and a block comment's lines, and not a string that holds `//`", () => {
    expect(commentLines('"""Doc\nvela 01-01: x\n"""\nx = "a // b"\n', true).map((c) => c.n)).toEqual([1, 2, 3]);
    expect(commentLines("/* one\n * lyra's plant\n */\nconst u = \"http://x\";\n", false).map((c) => c.n)).toEqual([1, 2, 3]);
  });

  // (the private list's names are read from its file, never written here: a team agent is flagged with no acting word)
  it.skipIf(!TEAM_ONLY.length)("a team agent that is no character is flagged wherever it is named", () => {
    expect(who(`// one two ${TEAM_ONLY[0]} three`)).not.toBeNull();
    expect(who("// one two vega three")).toBeNull();
  });

  it("a quote that runs on to the next comment line keeps its words there too", () => {
    const src = "# One. JJ: \"two his three;\n# four his five\". Six his seven\n";
    expect(lineHits(commentLines(src, true))).toEqual([{ n: 2, why: "names who: his" }]);
    expect(lineHits(commentLines("# JJ: \"one,\n# two his three\"\n", true))).toEqual([]);
    // (a docstring's opening marks are no quote: the line after them is read)
    expect(lineHits(commentLines('"""One (\nvela 2026-01-01 10:00). Two\n"""\n', true)).map((h) => h.n)).toEqual([2]);
  });

  it("the owner's name ending one comment line and a date or time on the next are one mention, read across the break", () => {
    const src = "// JJ one\n// two three 10:00:00 four\n";
    expect(lineHits(commentLines(src, false))).toEqual([{ n: 2, why: "a date or time across a line break: 10:00:00" }]);
    expect(lineHits(commentLines("// one JJ two\n// three 01-01\n", false)).map((h) => h.n)).toEqual([2]);
    expect(lineHits(commentLines("# one JJ two\n# three 01-01\n", true)).map((h) => h.n)).toEqual([2]);
    // (with the stamp gone it holds; a time with no name before it stays, a recorded moment; a range is no date)
    expect(lineHits(commentLines("// JJ one\n// two three four\n", false))).toEqual([]);
    expect(lineHits(commentLines("// JJ one\n// two 30-45 three\n", false))).toEqual([]);
    expect(lineHits(commentLines("// one\n// two 10:00:00 three\n", false))).toEqual([]);
  });

  it("holds for every comment in the repository's code and its page", () => {
    const hits = [...files("src"), ...files("tests"), ...files("scripts"), ...pages()]
      .flatMap((f) => lineHits(commentLines(readFileSync(join(ROOT, f), "utf8"), f.endsWith(".py") || f.endsWith(".ps1")))
        .map((x) => `${f}:${x.n} ${x.why}`));
    expect(hits).toEqual([]);
  });

  // (a test's title is prose too: it is what a run prints)
  it("holds for every test's title", () => {
    const TITLE = /\b(?:it|describe|test)(?:\.(?:each\([^)]*\)|skipIf\([^)]*\)|runIf\([^)]*\)|only|skip|concurrent))*\(\s*(["'`])((?:\\.|(?!\1).)*)\1/g;
    const hits = files("tests").filter((f) => f !== "tests/comment-who-when.test.ts" && f !== "tests/strip-quote-dates.test.ts")
      .flatMap((f) => readFileSync(join(ROOT, f), "utf8").split(/\r?\n/).flatMap((line, i) =>
        [...line.matchAll(TITLE)].map((m) => ({ n: i + 1, why: who(m[2]) })).filter((x) => x.why).map((x) => `${f}:${x.n} ${x.why}`)));
    expect(hits).toEqual([]);
  });

  // (every other text file that ships is read whole, data included: a dated note in an asset's JSON or a config's comment
  // publishes the development schedule as surely as a code comment does. The recorded logs in tests/fixtures are left out:
  // their times are recorded moments, shifted, as a fixture's time with no name may be. It needs git to know what ships,
  // so without .git it skips: the public repository's CI runs it in a checkout with .git, and that is where it holds)
  it.skipIf(!existsSync(join(ROOT, ".git")))("holds for every line of every other text file the repository ships", () => {
    const read = new Set([...files("src"), ...files("tests"), ...files("scripts"), ...pages(), ...docs()]);
    // (in JSON a quote is a string, never the owner's words: every value is read as written, its quotes left in)
    const data = (f: string) => readFileSync(join(ROOT, f), "utf8").split(/\r?\n/)
      .flatMap((text, i) => { const why = who(text, text); return why ? [{ n: i + 1, why }] : []; });
    const hits = shipped().filter((f) => !read.has(f) && !f.startsWith("tests/fixtures/") && !BINARY.test(f))
      .flatMap((f) => (/\.jsonl?$/.test(f) ? data(f) : lineHits(readFileSync(join(ROOT, f), "utf8").split(/\r?\n/).map((text, i) => ({ n: i + 1, text }))))
        .map((x) => `${f}:${x.n} ${x.why}`));
    expect(hits).toEqual([]);
  });

  it("lists the JSON fixtures in a copy with no .git by walking tests/fixtures, so the fixture prose is read there too", () => {
    const root = mkdtempSync(join(tmpdir(), "tni-fixtures-"));
    try {
      for (const [f, text] of [["tests/fixtures/a/b.json", "{}"], ["tests/fixtures/c.json", "{}"], ["tests/fixtures/d.jsonl", ""], ["src/e.json", "{}"]]) {
        mkdirSync(join(root, f, ".."), { recursive: true });
        writeFileSync(join(root, f), text);
      }
      expect(fixtureJsons(root)).toEqual(["tests/fixtures/a/b.json", "tests/fixtures/c.json"]);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it("leaves a cloud run's results/ out of what ships, staged or not, in the private tree and a public clone alike", () => {
    const tracked = ["results/e2e.out", "results/summary.md", "src/a.ts", "release/AGENTS.md", "release/exclude.txt", "scripts/x.py"];
    expect(shippedOf(tracked, "scripts/x.py\tprivate tool\n")).toEqual(["src/a.ts", "release/AGENTS.md"]);
    expect(shippedOf(tracked, null)).toEqual(["src/a.ts", "release/AGENTS.md", "scripts/x.py"]);
  });

  // (the recorded fixtures' own prose is read too: a JSON fixture's note on what it is or how it was measured is written by
  // whoever made it, and dated it once; their data, recorded and shifted, stays unread)
  it("holds for the prose of every JSON fixture in tests/fixtures: its about, note, measured, description and why", () => {
    const PROSE = new Set(["about", "note", "notes", "measured", "description", "why"]);
    const prose = (v: unknown, at: string): [string, string][] => Array.isArray(v) ? v.flatMap((x, i) => prose(x, `${at}[${i}]`))
      : v && typeof v === "object" ? Object.entries(v as Record<string, unknown>).flatMap(([k, x]) =>
          PROSE.has(k) && typeof x === "string" ? [[`${at}.${k}`, x] as [string, string]] : prose(x, `${at}.${k}`)) : [];
    const json = fixtureJsons(ROOT);
    expect(json.length).toBeGreaterThan(10);
    const hits = json.flatMap((f) => prose(JSON.parse(readFileSync(join(ROOT, f), "utf8")), "")
      .flatMap(([at, text]) => { const why = who(text, text); return why ? [`${f} ${at} ${why}`] : []; }));
    expect(hits).toEqual([]);
  });

  it("holds for every line of its documents and specs", () => {
    const hits = docs().flatMap((f) => lineHits(readFileSync(join(ROOT, f), "utf8").split(/\r?\n/)
      .map((text, i) => ({ n: i + 1, text }))).map((x) => `${f}:${x.n} ${x.why}`));
    expect(hits).toEqual([]);
  });
});

describe("a clock time in a comment or a doc is one of the fixtures' own moments", () => {
  // (made-up moments: the set a fixture would give, and lines written in each form a person writes a time)
  const FIX = new Set(["01:02:03", "03:04:05"]);
  it.each([
    ["one 11:11:11 two", "11:11:11"], ["11:11:11Z one", "11:11:11Z"], ["one two 4:44 pm", "4:44 pm"], ["08:08 ET", "08:08 ET"],
    ["one 7:07", "7:07"], ["09:09: one", "09:09"], ["one, 03:04:07.9", "03:04:07.9"], ["2:22am", "2:22am"],
  ])("%s → refused (%s)", (line, time) => expect(strayClock(line, FIX)).toBe(time));
  it.each([
    "one 01:02:03 two", "03:04:05.678", "2020-01-01T01:02:03.456Z one", "one 0:00", "one 30 to 40", "5:4 one", "30-45 s",
  ])("%s → stays", (line) => expect(strayClock(line, FIX)).toBeNull());
  it("reads a fixture's moments from its logs' timestamps and its epochs, to the second, UTC", () => {
    const dir = mkdtempSync(join(tmpdir(), "tni-fixture-seconds-"));
    writeFileSync(join(dir, "a.jsonl"), '{"timestamp":"2020-01-04T01:02:03.120Z"}\n{"t":1577934245.5,"ms":1577934246000}\n');
    expect([...fixtureSeconds([dir])].sort()).toEqual(["01:02:03", "03:04:05", "03:04:06"]);
    rmSync(dir, { recursive: true, force: true });
  });
  it("holds for every comment of the code and every line of the documents, but the tools that state the rules", () => {
    const code = [...files("src"), ...files("tests"), ...files("scripts"), ...pages()]
      .flatMap((f) => clockHits(f, commentLines(readFileSync(join(ROOT, f), "utf8"), f.endsWith(".py") || f.endsWith(".ps1"))));
    const text = docs().flatMap((f) => clockHits(f, readFileSync(join(ROOT, f), "utf8").split(/\r?\n/).map((t, i) => ({ n: i + 1, text: t }))));
    expect([...code, ...text]).toEqual([]);
  });
});
