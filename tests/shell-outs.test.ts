// NO SHELL-OUT ASSUMES WINDOWS WITHOUT ITS POSIX BRANCH (spec 006 FR6(e)). TNI runs from a clone on Windows and
// Linux, so a shipped file that starts a process and names something only Windows has (a `.cmd` launcher, SystemRoot,
// taskkill, tasklist, wmic, ComSpec, cmd.exe, powershell) must test the platform in the same definition and take
// another way elsewhere. Read from the files themselves, so a new shell-out is held to it by what it does.
//
// The rule, mechanically: in every shipped source file that starts a process (spawn/exec in TypeScript, subprocess or
// os.system in Python), each code line holding a Windows-only name sits in a top-level definition that also reads the
// platform (`process.platform`, `os.name`, `sys.platform`, `platform.system()`). Comments and docstrings don't count.
// No file is exempt: the e2e tier once built its PATH from SystemRoot alone, and was given its POSIX branch instead.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const REPO = join(__dirname, "..");

/** A Windows-only name a shell-out could lean on. A bare ".cmd" (a suffix in a list of them) is not one: only a named
 *  launcher, `"something.cmd"`. */
export const WINDOWS_ONLY = /\b(SystemRoot|SYSTEMROOT|taskkill|tasklist|wmic|ComSpec|powershell)\b|\bcmd\.exe\b|["'`][\w.-]+\.cmd["'`]/i;

/** The file starts a process. The reader's parsing of other agents' command lines names the same programs and starts
 *  nothing, so it is not held to the rule. */
export const STARTS_A_PROCESS = /\b(spawn|spawnSync|execFile|execFileSync|execSync|fork)\(|\bsubprocess\.\w+\(|\bos\.system\(|\bPopen\(/;

/** The definition reads which system it runs on. */
export const READS_PLATFORM = /process\.platform|\bos\.name\b|\bsys\.platform\b|\bplatform\.system\(\)/;

/** A top-level definition starts here (column 0). */
const UNIT_START = /^(?:export\s|async\s|function\s|const\s|let\s|class\s|def\s|@)/;

/** The code lines of `text`: comment lines and Python docstrings blanked, so line numbers hold. */
export function codeLines(text: string, python: boolean): string[] {
  let doc: string | null = null;
  return text.split(/\r?\n/).map((line) => {
    const t = line.trim();
    if (python) {
      if (doc) { if (t.includes(doc)) doc = null; return ""; }
      const q = /^[rbuf]*("""|''')/i.exec(t)?.[1];
      if (q) { if (t.indexOf(q, t.indexOf(q) + 3) < 0) doc = q; return ""; }
      return t.startsWith("#") ? "" : line;
    }
    return t.startsWith("//") || t.startsWith("*") || t.startsWith("/*") ? "" : line;
  });
}

/** Each Windows-only line of a file that starts a process and whose definition never reads the platform, as
 *  `<file>:<line>`. */
export function unbranched(file: string, text: string): string[] {
  const python = file.endsWith(".py");
  const lines = codeLines(text, python);
  if (!STARTS_A_PROCESS.test(lines.join("\n"))) return [];
  // (a line inside an open template string is the string's text, not a definition: voice.ts's guard script is one, its
  // `const kill=` line at column 0 and its platform read three lines up)
  let inTemplate = false;
  const starts = lines.map((l, i) => {
    const start = !inTemplate && UNIT_START.test(l) ? i : -1;
    if (!python && (l.match(/(?<!\\)`/g)?.length ?? 0) % 2 === 1) inTemplate = !inTemplate;
    return start;
  }).filter((i) => i >= 0);
  const out: string[] = [];
  lines.forEach((line, i) => {
    if (!WINDOWS_ONLY.test(line) || /^import .* from /.test(line)) return;   // (an import starts nothing: its use is read where it stands)
    const from = Math.max(0, ...starts.filter((s) => s <= i)), to = starts.find((s) => s > i) ?? lines.length;
    if (!READS_PLATFORM.test(lines.slice(from, to).join("\n"))) out.push(`${file}:${i + 1}`);
  });
  return out;
}

/** What the public copy leaves out, from the private tree's list of it (`*` matches across folders). The public copy has
 *  no such list and nothing to leave out, since the export already dropped those files, so there it skips nothing. */
export function excluded(repo = REPO): RegExp[] {
  const list = join(repo, "release", "exclude.txt");
  if (!existsSync(list)) return [];
  return readFileSync(list, "utf8").split(/\r?\n/)
    .filter((l) => l.trim() && !l.startsWith("#")).map((l) => l.split("\t")[0])
    .map((g) => new RegExp(`^${g.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*")}$`));
}

/** Every shipped source file of the server, the gatherer, the reader and the scripts a clone runs, repo-relative; `skip`
 *  is what the copy leaves out. */
export function shippedSources(skip = excluded()): string[] {
  const walk = (dir: string): string[] => readdirSync(join(REPO, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) return e.name === "node_modules" ? [] : walk(rel);
    return /\.(ts|mjs|cjs|js|py)$/.test(e.name) ? [rel] : [];
  });
  return [...walk("src"), ...walk("scripts")].filter((f) => !skip.some((g) => g.test(f))).sort();
}

describe("no shell-out assumes Windows without a POSIX branch", () => {
  it("a Windows-only name in a definition that starts a process and never reads the platform is caught", () => {
    const ts = `import { spawn } from "node:child_process";\nexport function stop(pid: number) {\n  spawn("taskkill", ["/PID", String(pid)]);\n}\n`;
    expect(unbranched("src/x.ts", ts)).toEqual(["src/x.ts:3"]);
    const py = `import subprocess\n\ndef stop(pid):\n    subprocess.run(["taskkill", "/PID", str(pid)])\n`;
    expect(unbranched("scripts/x.py", py)).toEqual(["scripts/x.py:4"]);
    expect(unbranched("src/y.ts", `const launcher = "command-bridge.cmd";\nspawn(launcher, ["status"]);\n`)).toEqual(["src/y.ts:1"]);
    expect(unbranched("src/y.ts", `const root = process.env.SystemRoot;\nexecFileSync(root, []);\n`)).toEqual(["src/y.ts:1"]);
  });

  it("the same with the platform read in its definition passes, and so does a file that starts nothing", () => {
    const ts = `export function stop(pid: number) {\n  if (process.platform === "win32") spawn("taskkill", ["/PID", String(pid)]);\n  else process.kill(pid);\n}\n`;
    expect(unbranched("src/x.ts", ts)).toEqual([]);
    const py = `import os, subprocess\n\ndef stop(pid):\n    if os.name == "nt":\n        subprocess.run(["taskkill", "/PID", str(pid)])\n    else:\n        os.kill(pid, 9)\n`;
    expect(unbranched("scripts/x.py", py)).toEqual([]);
    expect(unbranched("src/shell.ts", `const INTERPRETERS = new Set(["pwsh", "powershell", "node"]);\n`)).toEqual([]);
  });

  it("a comment or a docstring naming one is not a shell-out", () => {
    expect(unbranched("src/x.ts", `// taskkill here once\nspawn("git", ["log"]);\n`)).toEqual([]);
    expect(unbranched("scripts/x.py", `import subprocess\n"""Stops it with taskkill on\nWindows."""\nsubprocess.run(["git"])\n`)).toEqual([]);
    expect(unbranched("src/x.ts", ` * the \`command-bridge.cmd\` launcher\nspawn("git", ["log"]);\n`)).toEqual([]);
  });

  it("a script held in a template string is one definition with its platform read, not a new one per line", () => {
    const ts = "const GUARD = `const w=process.platform===\"win32\";\nconst kill=()=>{if(w)cp.execFileSync(\"taskkill\",[]);else process.kill(-1)};`;\n"
      + "export function find() {\n  spawn(process.execPath, [\"-e\", GUARD]);\n}\n";
    expect(unbranched("src/v.ts", ts)).toEqual([]);
    // (and with no platform read in it, the script's Windows line is caught)
    expect(unbranched("src/v.ts", ts.replace('const w=process.platform==="win32";', "const w=true;"))).toEqual(["src/v.ts:2"]);
  });

  it("a definition's platform read covers only that definition, not the next", () => {
    const ts = `export function a() {\n  if (process.platform === "win32") return;\n}\nexport function b() {\n  spawn("taskkill", []);\n}\n`;
    expect(unbranched("src/x.ts", ts)).toEqual(["src/x.ts:5"]);
  });

  it("in the public copy, which has no list of what it left out, nothing is skipped and nothing throws", () => {
    const copy = mkdtempSync(join(tmpdir(), "tni-no-list-"));
    try {
      expect(excluded(copy)).toEqual([]);
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  });

  it("every shipped file holds to it, with no exemption", () => {
    const files = shippedSources();
    // (the tools the copy leaves out are out of scope: where the list exists it drops some of these sources, and none of
    // them is read)
    const skip = excluded(), dropped = shippedSources([]).filter((f) => skip.some((g) => g.test(f)));
    if (skip.length) expect(dropped.length).toBeGreaterThan(0);
    expect(files.filter((f) => dropped.includes(f))).toEqual([]);
    const hits = files.flatMap((f) => unbranched(f, readFileSync(join(REPO, f), "utf8")));
    expect(hits).toEqual([]);
  });

  it("the scope is real: the shipped files that do shell out with a Windows name are among those it reads", () => {
    const named = shippedSources().filter((f) => {
      const lines = codeLines(readFileSync(join(REPO, f), "utf8"), f.endsWith(".py"));
      return STARTS_A_PROCESS.test(lines.join("\n")) && lines.some((l) => WINDOWS_ONLY.test(l));
    });
    expect(named).toEqual(expect.arrayContaining(["scripts/clone_check.py", "scripts/e2e.py", "src/server/voice.ts"]));
  });
});
