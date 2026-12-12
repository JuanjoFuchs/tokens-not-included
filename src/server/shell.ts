// What a tool call touched, counted exactly as Command Bridge's fleet.py counts it (spec 005 FR2, AC3): one spelling per
// file path (`canon_path`), a command line split into its programs and first subcommand words (`normalize_command`), and
// lengths in Unicode code points, as Python's len() counts them. Harness-neutral: a second harness's adapter uses it too, so
// a command means the same thing in every adapter's events. Pure.

import ECOSYSTEMS from "./ecosystems.json";

/** Python's len(): code points, not UTF-16 units (an emoji is 1, not 2). */
export const cpLen = (s: string): number => {
  let n = 0;
  for (const _ of s) n++;
  return n;
};

const WIN_PATH = /^[A-Za-z]:[\\/]|\\/;

/** Python's ntpath.normpath, for the paths fleet.py's canon_path hands it. */
function ntNormpath(p: string): string {
  const s = p.replaceAll("/", "\\");
  if (s.startsWith("\\\\?\\") || s.startsWith("\\\\.\\")) return s;
  let drive = "", rest = s;
  if (/^[A-Za-z]:/.test(s)) { drive = s.slice(0, 2); rest = s.slice(2); }
  else {
    const unc = /^(\\\\[^\\]+\\[^\\]+)(.*)$/s.exec(s);
    if (unc) { drive = unc[1]; rest = unc[2]; }
  }
  let root = "";
  if (rest.startsWith("\\")) { root = "\\"; rest = rest.replace(/^\\+/, ""); }
  const out: string[] = [];
  for (const c of rest.split("\\")) {
    if (!c || c === ".") continue;
    if (c === "..") {
      if (out.length && out[out.length - 1] !== "..") out.pop();
      else if (!root) out.push("..");
      continue;
    }
    out.push(c);
  }
  if (!drive && !root && !out.length) out.push(".");
  return drive + root + out.join("\\");
}

/** fleet.py canon_path: a Windows path (a drive and separator, or any backslash) normalised, its drive upper-cased; any
 * other path exactly as given. Case is otherwise kept. */
export function canonPath(p: string): string {
  if (!WIN_PATH.test(p)) return p;
  const s = ntNormpath(p);
  return s.length >= 2 && s[1] === ":" ? s[0].toUpperCase() + s.slice(1) : s;
}

// fleet.py's lists, verbatim: the tools that have subcommands, how an agent looks at things, shell syntax, interpreters
const SUBCOMMAND_TOOLS = new Set(["git", "command-bridge", "herdr", "gh", "az", "npm", "pip", "uv", "docker", "kubectl", "jira", "mcporter",
  "agent-mail", "obsidian", "claude", "codex", "winget", "choco", "ngrok", "tailscale", "cargo", "go", "dotnet"]);
// a user's own tools, from `TNI_TOOLS` (tools.ts adds them at start; this module stays pure): more tools with subcommands,
// and a script that is a tool by another name
const ALIASES = new Map<string, string>();
export function addTools(subcommands: readonly string[], aliases: Record<string, string>): void {
  for (const t of subcommands) SUBCOMMAND_TOOLS.add(t);
  for (const [from, to] of Object.entries(aliases)) ALIASES.set(from, to);
}
const TRIVIAL = new Set(["cd", "echo", "sleep", "set-location", "write-host", "write-output", "cat", "ls", "dir", "head", "tail", "grep", "rg", "sed", "awk", "find",
  "wc", "sort", "uniq", "cut", "tr", "mkdir", "rm", "cp", "mv", "touch", "pwd", "true", "false", "test", "which", "where", "get-content", "get-childitem",
  "select-object", "select-string", "out-string", "convertfrom-json", "foreach-object", "where-object", "measure-object", "start-sleep", "type", "tee", "xargs",
  "diff", "printf", "export", "source", "chmod", "stat", "file", "date"]);
const KEYWORDS = new Set(["for", "if", "else", "elif", "import", "from", "print", "def", "return", "foreach", "try", "catch", "while", "with", "fi", "done", "do",
  "then", "param", "function", "end", "begin", "process", "exit", "break", "continue", "null", "the", "a", "an", "and", "to", "of", "this"]);
const INTERPRETERS = new Set(["python", "python3", "py", "pwsh", "powershell", "node", "bash", "sh"]);
const CMDNAME = /^[a-z0-9][a-z0-9._+-]*$/;
const ENVSET = /^[A-Za-z_][A-Za-z0-9_]*=\S*$/;
const SCRIPT = /\.(py|ps1|js|sh)$/i;

/** ntpath.basename after fleet.py's backslash-to-slash: the part after the last slash, any drive prefix dropped. */
const ntBase = (t: string): string => {
  const tail = t.slice(t.lastIndexOf("/") + 1);
  return t.includes("/") ? tail : tail.replace(/^[A-Za-z]:/, "");
};

/**
 * WHAT IS QUOTED IS TEXT, NEVER A NAME (spec 005 FR7, a deliberate difference from fleet.py): fleet.py splits a line on
 * `;` and `|` inside quotes too, so `git commit -m "fix; private words"` ran a program called `private`. A quoted string
 * goes before the split; one that is a path with no separator in it (`& "C:\Program Files\Git\bin\git.exe"`) stays, its
 * spaces closed up, since it can be the program itself. scripts/fleet_patches.py applies the same to fleet.py.
 */
export function stripQuoted(line: string): string {
  // an escaped separator (bash's `\;`, PowerShell's `` `; ``) is text: the word after it is no program
  // a quoted path stays only standing as a word of its own (a program); glued to something (`$v='C:\x\y'`) it is a value
  // and goes, as fleet.py's split leaves `$v=` there (its last folder had become a program)
  const closed = line.replace(/[\\`][;&|]/g, " ").replace(/"[^"]*"|'[^']*'/g, (q, at: number, all: string) => {
    const inner = q.slice(1, -1), alone = at === 0 || /[\s&;|(]/.test(all[at - 1]);
    return alone && /[\\/]/.test(inner) && !/[;|&\n]/.test(inner) ? inner.replace(/\s/g, "_") : " ";
  });
  // a quote left open (a message cut off, a stray apostrophe): everything after it is inside it, as a shell reads it
  const open = closed.search(/["']/);
  return open < 0 ? closed : closed.slice(0, open);
}

/**
 * THE CALL OPERATOR ON A VARIABLE (TNI's stage 4 smoke; a deliberate difference from fleet.py, which runs no
 * program here either): `$v='C:\x\command-bridge.cmd'; & $v brief` ran nothing, since the quoted path is a value, glued to
 * `$v=`, and `$v` is no name. So one agent's brief to another was no note. `& $v` becomes `& <the path>` when this same command
 * assigns `$v` a literal: one word or path, single-quoted or double-quoted with nothing expanded in it. From there it is
 * read as any program is: only the path's last part, the program's name, reaches an event (FR7). Anything else assigned is
 * left alone, so `& $v` stays no program. `& 'path'` needs nothing here: a quoted path standing alone is kept by
 * `stripQuoted`. scripts/fleet_patches.py applies the same to fleet.py.
 */
export function resolveCalled(line: string): string {
  const vars = new Map<string, string>();
  for (const m of line.matchAll(/\$(\w+)\s*=\s*(?:'([^']*)'|"([^"$`]*)")/g)) vars.set(m[1].toLowerCase(), m[2] ?? m[3]);
  if (!vars.size) return line;
  return line.replace(/&(\s*)\$(\w+)\b/g, (all, sp: string, name: string) => {
    const v = vars.get(name.toLowerCase());
    if (v === undefined || !v.trim() || /[;|&\n'"`$]/.test(v) || (/\s/.test(v.trim()) && !/[\\/]/.test(v))) return all;
    return `&${sp || " "}${v.trim().replace(/\s/g, "_")}`;
  });
}

/**
 * AN ASSIGNMENT RUNS WHAT IT ASSIGNS (stage 4's paired run; a deliberate difference from fleet.py): PowerShell's
 * `$t=Get-Date; $r=Invoke-WebRequest …` gave no runs, its first word being `$t=Get-Date`. At the start of a segment `$x=`
 * goes when what follows starts with a word or `&`; a value (a number, another variable, a path, which is what a quoted one
 * leaves) runs nothing. scripts/fleet_patches.py applies the same to fleet.py.
 */
export const runAssigned = (line: string): string => line.replace(/(^|[;|&\n(]\s*|^\s+)\$\w+\s*=(?!=)\s*(?=[A-Za-z&])(?![^\s;|&]*[\\/])/g, "$1");

/**
 * A LOOP'S OR AN IF'S BODY RUNS WHAT IT HOLDS (a deliberate difference from fleet.py, which
 * drops the segment): `for f in a b; do git add $f; done` ran no git, the segment `do git add $f` starting with a keyword.
 * `do`, `then` and `else` at a segment's start always open a command, so they go. `if`, `while` and `until` stay: a test
 * follows them (`while read line`). The file reader (reader.ts `parseCommand`) takes the same; scripts/fleet_patches.py
 * applies it to fleet.py.
 */
export const openBodies = (line: string): string => line.replace(/(^|&&|\|\||[;\n|])(\s*)(?:do|then|else)[ \t]+(?=\S)/g, "$1$2");

/** fleet.py normalize_command: a shell command line -> the (program, subcommand) pairs it runs, noise dropped. A chained
 * segment each counts; an inline code body is cut off first; an interpreter running a script is the script; a subcommand
 * is only kept for a tool that has them (or a script). A variable the call operator runs is resolved first
 * (`resolveCalled`), then quoted text is gone (`stripQuoted`). */
/**
 * THE PROGRAM AN INTERPRETER RUNS, ONE RULE FOR EVERY READER (AC11 chunk 5: `python -m pytest` was `pytest` in
 * the contract and `python` in the file, two readers of one rule). `head` is the first word, lowercased, its .exe gone:
 * an interpreter's program is its script by name, else its `-m` module, else itself. `rest`: the words after the program.
 */
export const isInterpreter = (head: string) => INTERPRETERS.has(head);
export function programOf(head: string, rest: string[]): { name: string; rest: string[]; script?: string } {
  if (!INTERPRETERS.has(head)) return { name: head, rest };
  const script = rest.filter((t) => !t.startsWith("-")).find((t) => SCRIPT.test(t));
  if (script !== undefined) return { name: ntBase(script.replaceAll("\\", "/")).toLowerCase(), rest: rest.slice(rest.indexOf(script) + 1), script };
  const i = rest.indexOf("-m");
  if (i >= 0 && i + 1 < rest.length) return { name: rest[i + 1].toLowerCase(), rest: rest.slice(i + 2) };
  return { name: head, rest };
}

/**
 * THE TOOL A RUN STARTED, AND ITS ECOSYSTEM (JJ: "show specifics about what's going on at that station. Maybe we make
 * Python and its related tool in a whole floor" · "the same with npm tooling and stuff that is canonical"): `head` is the
 * line's first word as typed (lowercased, its .exe gone), `rest` the words after it, `inline` whether the line feeds Python
 * code in (`-c`). A launcher is read through to what it launches (npx, pnpm dlx, bunx, uvx, uv run, npm run, npm exec,
 * python -m); Python code run inline or from stdin is "inline"; a script is its file name. Only the canonical public tools
 * of ecosystems.json count, and a script by its extension: anything else is null and stays where it was. For display only:
 * `runs` (fleet.py's rule, the totals) never read it.
 */
export type Eco = { eco: "python" | "node"; tool: string; sub?: string };
// A SCRIPT'S OWN SUBCOMMAND IS ITS THIRD LEVEL (JJ: "we want to have full detail of what things of within Python are being
// run" · "two, three levels deep"): python, then the script, then the word right after the script when it names a command
// (`python tools/notes.py search` is notes.py's search). Only the word in that place, and only a plain lowercase name, so a path,
// a flag or a flag's value is never taken for one; and never deeper than that
const SUBCOMMAND = /^[a-z][a-z0-9-]*$/;
const scriptSub = (after: readonly string[]): string | undefined => (after[0] !== undefined && SUBCOMMAND.test(after[0]) ? after[0] : undefined);
const ECO_OF = new Map(Object.entries(ECOSYSTEMS).flatMap(([eco, tools]) => tools.map((t) => [t, eco as Eco["eco"]] as const)));
// (a launcher's flags that take a value, so `npm --prefix web run build` reads run, not web, as its verb)
// (npm's -w names a workspace; pnpm's -w is the workspace root and takes nothing)
const PACKAGE_VALUE_FLAGS = ["--prefix", "-C", "--cwd", "--dir", "--filter", "-F", "--workspace"];
const VALUE_FLAGS: Record<string, ReadonlySet<string>> = {
  npm: new Set([...PACKAGE_VALUE_FLAGS, "-w"]),
  pnpm: new Set(PACKAGE_VALUE_FLAGS),
  yarn: new Set(PACKAGE_VALUE_FLAGS),
  npx: new Set(["-p", "--package"]),
  uv: new Set(["--directory", "--project", "--python", "-p", "--with", "--with-requirements", "--package", "--config-file", "--env-file", "--index", "--extra", "--group"]),
};
const words = (rest: readonly string[], valued: ReadonlySet<string> = new Set()) =>
  rest.filter((t, i) => !t.startsWith("-") && !valued.has(rest[i - 1]));
// (a versioned interpreter is its interpreter: python3.12 is python3, pip3.12 is pip3)
const unversioned = (name: string) => name.replace(/^(python|pip)(\d+)(?:\.\d+)+$/, "$1$2");
// (a Python tool that ships on npm too, so npx runs it)
const ON_NPM = new Set(["pyright"]);
const RUN_SCRIPT = /^[a-z0-9][a-z0-9._:+-]*$/;
// (Node's own launchers: named after pnpm or yarn they are a verb of theirs, never a binary run)
const LAUNCHERS = new Set(["node", "npm", "npx", "pnpm", "yarn"]);
export function ecoTool(head: string, rest: readonly string[], inline: boolean): Eco | null {
  // (`after`: the words after a script, for its own subcommand)
  const tool = (t: string | undefined, after: readonly string[] = []): Eco | null => {
    if (!t) return null;
    const name = unversioned(ntBase(t.replaceAll("\\", "/")).toLowerCase().replace(/\.(exe|cmd)$/, ""));
    const sub = scriptSub(after);
    if (/\.py$/.test(name)) return { eco: "python", tool: name, ...(sub ? { sub } : {}) };
    if (/\.(js|mjs|cjs|ts)$/.test(name)) return { eco: "node", tool: name, ...(sub ? { sub } : {}) };
    const eco = ECO_OF.get(name);
    return eco ? { eco, tool: name } : null;
  };
  head = unversioned(head);
  // (own keys only: a command named like an Object method, constructor or toString, has no flags here)
  const w = words(rest, Object.hasOwn(VALUE_FLAGS, head) ? VALUE_FLAGS[head] : undefined);
  if (head === "python" || head === "python3" || head === "py") {
    // (`-m` before a script word: the word is the module's argument, `python -m py_compile x.py` runs py_compile)
    const m = rest.indexOf("-m");
    const script = w.find((t) => SCRIPT.test(t));
    if (script && (m < 0 || rest.indexOf(script) < m)) return tool(script, rest.slice(rest.indexOf(script) + 1));
    if (m >= 0 && m + 1 < rest.length) return tool(rest[m + 1]) ?? { eco: "python", tool: "python" };
    // (code comes in only by -c, by stdin as "-", or with no words at all; a flag alone, --version, -V, a bare -m, runs no code of the call's)
    return { eco: "python", tool: inline || !rest.length || rest.includes("-") ? "inline" : "python" };
  }
  if (head === "node") {
    const script = w.find((t) => SCRIPT.test(t));
    return tool(script, script ? rest.slice(rest.indexOf(script) + 1) : []) ?? { eco: "node", tool: "node" };
  }
  if (head === "npx" || head === "bunx" || head === "uvx") {
    const t = tool(w[0]);
    return t && (t.eco === (head === "uvx" ? "python" : "node") || (head !== "uvx" && ON_NPM.has(t.tool))) ? t : null;
  }
  if ((head === "pnpm" || head === "yarn") && w[0] === "dlx") return tool(w[1]);
  if (head === "uv") {
    if (w[0] !== "run") return { eco: "python", tool: w[0] ? `uv ${w[0]}` : "uv" };
    const runsPython = w[1] !== undefined && ["python", "python3"].includes(unversioned(w[1]));
    return runsPython ? ecoTool("python", rest.slice(rest.indexOf(w[1]) + 1), inline) : tool(w[1]) ?? null;
  }
  if (head === "npm" || head === "pnpm" || head === "yarn") {
    if (w[0] === "run" || w[0] === "run-script") return w[1] && RUN_SCRIPT.test(w[1].toLowerCase()) ? { eco: "node", tool: w[1].toLowerCase() } : null;
    if (w[0] === "exec" || w[0] === "x") return tool(w[1]);
    if (w[0] === "test" || w[0] === "t") return { eco: "node", tool: "test" };
    // (pnpm and yarn run a package's own binary by its name, npm never does: yarn vitest is vitest)
    const bin = head !== "npm" && !LAUNCHERS.has(w[0]) ? tool(w[0]) : null;
    if (bin?.eco === "node") return bin;
    return { eco: "node", tool: w[0] && CMDNAME.test(w[0]) ? `${head} ${w[0]}` : head };
  }
  return tool(head, rest);
}

export function normalizeCommand(whole: string): [string, string | null][] {
  return normalizeStages(whole).runs;
}

/** `normalizeCommand`'s programs (`runs`, unchanged: fleet.py's, for the totals) and which of them come after a `|`
 * (`tails`, indexes into `runs`). A PIPE GOES TO ITS FIRST COMMAND (JJ, "I see some commands like select or
 * others that hint to me that TNI is showing ... the last command in a chain of piped commands"): `runs` drops a first stage
 * that only looks (fleet.py's TRIVIAL), so a consumer placing a call needs to know a tail from a first stage. `ecos`: each
 * run's `ecoTool`, by the same index, for display; `runs` stay fleet.py's. */
export function normalizeStages(whole: string): { runs: [string, string | null][]; tails: number[]; ecos: (Eco | null)[] } {
  // (a loop's or an if's body is read: `do`, `then` and `else` open a command, `openBodies`)
  const line = openBodies(runAssigned(stripQuoted(resolveCalled(whole))));
  const out: [string, string | null][] = [], tails: number[] = [], ecos: (Eco | null)[] = [];
  const inline = /\b(python3?|py)\s+-c\s/.test(line);
  const headPart = line.split(/\s-c\s|<<|\s-Command\s/)[0];
  // (split keeping each separator: a segment after a lone `|` is a pipe's later stage; `||` is a chain, not a pipe)
  // A TAIL FOLLOWS ONE OF ITS OWN PIPE'S RUNS: `runs` drops a stage that only looks, so after
  // `cat x | python foo.py` the script is the pipe's first run and no tail, and in `git status; cat x | python foo.py` it
  // isn't taken for git's. A consumer reads each run that isn't a tail as a pipe's start, its tails after it
  const parts = headPart.split(/(&&|\|\||;|\n|\|)/);
  let pipeRan = false;
  for (let i = 0; i < parts.length; i += 2) {
    const seg = parts[i], piped = i > 0 && parts[i - 1] === "|";
    if (!piped) pipeRan = false;
    const toks = seg.replaceAll('"', " ").replaceAll("'", " ").split(/\s+/).filter((t) => t && t !== "&");
    while (toks.length && (ENVSET.test(toks[0]) || toks[0].startsWith("$env:"))) toks.shift();
    if (!toks.length) continue;
    let head = ntBase(toks[0].replaceAll("\\", "/")).toLowerCase();
    for (const suf of [".exe", ".cmd", ".bat"]) if (head.endsWith(suf)) head = head.slice(0, -suf.length);
    let rest = toks.slice(1);
    // (the tool it started, read from the words as typed, before an interpreter's script or module stands in for it)
    const eco = ecoTool(head, rest, inline);
    const push = (r: [string, string | null]) => { if (piped && pipeRan) tails.push(out.length); out.push(r); ecos.push(eco); pipeRan = true; };
    const prog = programOf(head, rest);
    // (inline code, with no script to run: before a module, as it always was)
    if (prog.script === undefined && inline && (head === "python" || head === "python3" || head === "py")) {
      push([head, "-c (inline)"]);
      continue;
    }
    ({ name: head, rest } = prog);
    head = ALIASES.get(head) ?? head;
    if (KEYWORDS.has(head) || TRIVIAL.has(head) || !CMDNAME.test(head)) continue;
    let sub: string | null = null;
    if (SUBCOMMAND_TOOLS.has(head) || /\.(py|ps1|js|sh)$/.test(head)) {
      for (const t of rest) {
        if (t.startsWith("-") || t.startsWith("$") || [..."/\\:>&="].some((ch) => t.includes(ch)) || !CMDNAME.test(t.toLowerCase())) continue;
        sub = t.toLowerCase();
        break;
      }
    }
    push([head, sub]);
  }
  return { runs: out, tails, ecos };
}

// WHERE EACH COMMIT LANDED: fleet.py's `commits_in` and the shell parser
// under it (`_parse_shell`, `_head`, `_join`), ported line for line, so a commit lands in the directory Command Bridge says
// it does. Its rule: the words of the line, not the text "git commit", which missed every `git -C` commit.
const HEREDOC = /<<-?[ \t]*(?:'([^'\n]*)'|"([^"\n]*)"|([^\s;&|<>()]+))/y;
const CD = new Set(["cd", "set-location", "sl", "pushd", "chdir", "push-location"]);
const POPD = new Set(["popd", "pop-location"]);
const GIT_VALUE_OPTS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path"]);
const ENV_ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/;

const heredocAt = (s: string, i: number): RegExpExecArray | null => { HEREDOC.lastIndex = i; return HEREDOC.exec(s); };
const delimOf = (m: RegExpExecArray): string => m[1] ?? m[2] ?? m[3];

/** From `i` (just after a newline), the index past the body lines of each pending heredoc in turn. */
function heredocSkip(s: string, i: number, delims: string[]): number {
  for (const d of delims) {
    while (i < s.length) {
      const nl = s.indexOf("\n", i), line = nl < 0 ? s.slice(i) : s.slice(i, nl);
      i = nl < 0 ? s.length : nl + 1;
      if (line.trim() === d) break;
    }
  }
  return i;
}

/** The index of the quote closing the one at `i` (the end if it never closes); a double quote may hold `\"` and `$( )`. */
function quoteEnd(s: string, i: number): number {
  const q = s[i];
  let j = i + 1;
  while (j < s.length) {
    const c = s[j];
    if (c === q) return j;
    if (q === '"' && c === "\\") { j += 2; continue; }
    if (q === '"' && c === "$" && s[j + 1] === "(") { j = substEnd(s, j + 1) + 1; continue; }
    j += 1;
  }
  return s.length;
}

/** The index of the `)` closing the `(` at `i`, past quotes and heredoc bodies inside it. */
function substEnd(s: string, i: number): number {
  let depth = 0, j = i, pending: string[] = [];
  while (j < s.length) {
    const c = s[j];
    if (c === "'" || c === '"') { j = quoteEnd(s, j) + 1; continue; }
    if (c === "<" && s.startsWith("<<", j) && !s.startsWith("<<<", j)) {
      const m = heredocAt(s, j);
      if (m) { pending.push(delimOf(m)); j = HEREDOC.lastIndex; continue; }
    }
    if (c === "\n" && pending.length) { j = heredocSkip(s, j + 1, pending); pending = []; continue; }
    if (c === "(") depth += 1;
    else if (c === ")") { depth -= 1; if (depth === 0) return j; }
    j += 1;
  }
  return s.length;
}

// (the flag that hands an interpreter code: bash's or sh's -c, also in a short-flag cluster like -lc or -ec,
// python's -c, pwsh's -c or -Command, node's -e; only on an interpreter, so git's -qac is text)
const CODE_FLAG = /(^|\s)(-[A-Za-z]*c[A-Za-z]*|-[Cc]ommand|-e)\s*$/;
// (the segment's program, past the wrappers that run it: timeout N, nohup, nice, env and VAR=value, uv run, wsl -e,
// docker exec <container>, start /b: an interpreter behind one hands over code too)
const WRAPPERS = String.raw`(?:(?:timeout\s+\S+|nohup|nice(?:\s+-n\s*-?\d+)?|env|[A-Za-z_]\w*=\S*|uv\s+run|wsl(?:\s+-e)?|docker\s+exec(?:\s+-\w+)*\s+[\w.-]+|start\s+\/b)\s+)*`;
const FED = new RegExp(String.raw`^\s*(?:&\s*)?` + WRAPPERS + String.raw`\S*?\b(python3?|py|node|bash|sh|pwsh|powershell)(\.exe)?\b`, "i");

/**
 * WHAT A LINE RUNS, NOT WHAT IT SAYS (a background commit read as a wait, its message saying "wait on
 * /health"): the line with its text blanked, for a rule that reads a line's words. Quoted text goes, as `stripQuoted` has it
 * (a quoted path standing alone stays, its spaces closed up); so do a heredoc's body and a PowerShell here-string. Code handed
 * to an interpreter is no text: a quoted `-c`, `-Command` or `-e` argument, or a heredoc fed to an interpreter, is `bodies`,
 * each a line of its own to read.
 */
export function codeOf(line: string): { code: string; bodies: string[] } {
  const s = line ?? "", bodies: string[] = [];
  let out = "", i = 0, pending: { delim: string; fed: boolean }[] = [];
  while (i < s.length) {
    const c = s[i];
    if (c === "@" && (s[i + 1] === "'" || s[i + 1] === '"') && s.slice(i + 2, i + 4).replace(/^\r+/, "").slice(0, 1) === "\n") {
      const re = new RegExp("^" + s[i + 1] + "@", "mg");
      re.lastIndex = s.indexOf("\n", i) + 1;
      const m = re.exec(s);
      out += " ";
      i = m ? m.index + m[0].length : s.length;
      continue;
    }
    if (c === "'" || c === '"') {
      const j = quoteEnd(s, i), inner = s.slice(i + 1, j), before = s.slice(0, i);
      const alone = i === 0 || /[\s&;|(]/.test(s[i - 1]);
      const seg = out.slice(Math.max(out.lastIndexOf("\n"), out.lastIndexOf(";"), out.lastIndexOf("|"), out.lastIndexOf("&&")) + 1);
      if (CODE_FLAG.test(before) && FED.test(seg)) { bodies.push(inner); out += " "; }
      else out += alone && /[\\/]/.test(inner) && !/[;|&\n]/.test(inner) ? inner.replace(/\s/g, "_") : " ";
      i = j + 1;
      continue;
    }
    if (c === "<" && s.startsWith("<<", i) && !s.startsWith("<<<", i)) {
      const m = heredocAt(s, i);
      if (m) {
        const seg = out.slice(Math.max(out.lastIndexOf("\n"), out.lastIndexOf(";"), out.lastIndexOf("|"), out.lastIndexOf("&&")) + 1);
        pending.push({ delim: delimOf(m), fed: FED.test(seg) });
        out += " ";
        i = HEREDOC.lastIndex;
        continue;
      }
    }
    if (c === "\n" && pending.length) {
      let k = i + 1;
      for (const p of pending) {
        const start = k;
        k = heredocSkip(s, k, [p.delim]);
        if (p.fed) bodies.push(s.slice(start, k));
      }
      pending = [];
      out += "\n";
      i = k;
      continue;
    }
    out += c;
    i += 1;
  }
  return { code: out, bodies };
}

/** fleet.py `_parse_shell`: a shell line as commands -> pipeline stages -> words. Separators count only outside quotes; a
 * quoted word, `$( )`, a heredoc body or a PowerShell here-string is one word; backslash is no escape outside quotes. */
export function parseShell(cmd: string): string[][][] {
  const cmds: string[][][] = [], stages: string[][] = [], words: string[] = [];
  let cur: string | null = null, pending: string[] = [];
  const endWord = () => { if (cur !== null) { words.push(cur); cur = null; } };
  const endStage = () => { endWord(); if (words.length) { stages.push([...words]); words.length = 0; } };
  const endCmd = () => { endStage(); if (stages.length) { cmds.push([...stages]); stages.length = 0; } };
  const add = (text: string) => { cur = (cur ?? "") + text; };
  const s = cmd ?? "", n = s.length;
  let i = 0;
  while (i < n) {
    const c = s[i];
    if (c === "@" && (s[i + 1] === "'" || s[i + 1] === '"') && s.slice(i + 2, i + 4).replace(/^\r+/, "").slice(0, 1) === "\n") {
      const q = s[i + 1], start = s.indexOf("\n", i) + 1;
      const re = new RegExp("^" + q + "@", "mg");
      re.lastIndex = start;
      const m = re.exec(s), end = m ? m.index : n;
      add(s.slice(start, end).replace(/[\r\n]+$/, ""));
      i = m ? m.index + m[0].length : n;
      continue;
    }
    if (c === "'" || c === '"') { const j = quoteEnd(s, i); add(s.slice(i + 1, j)); i = j + 1; continue; }
    if (c === "$" && s[i + 1] === "(") { const j = substEnd(s, i + 1); add(s.slice(i, j + 1)); i = j + 1; continue; }
    if (c === "<" && s.startsWith("<<", i) && !s.startsWith("<<<", i)) {
      const m = heredocAt(s, i);
      if (m) { endWord(); pending.push(delimOf(m)); i = HEREDOC.lastIndex; continue; }
    }
    if (c === "\n") {
      if (pending.length) {
        endWord();
        const start = i + 1;
        i = heredocSkip(s, start, pending);
        words.push(s.slice(start, i));
        pending = [];
      } else i += 1;
      endCmd();
      continue;
    }
    if (s.startsWith("&&", i) || s.startsWith("||", i)) { endCmd(); i += 2; continue; }
    if (c === ";") { endCmd(); i += 1; continue; }
    if (c === "|") { endStage(); i += 1; continue; }
    if (/\s/.test(c)) { endWord(); i += 1; continue; }
    add(c);
    i += 1;
  }
  endCmd();
  return cmds;
}

/** fleet.py `_prog` and `_head`: (program, its arguments), past `&` and `NAME=value`; the program with no quotes, no
 * directory, no `.exe`, lower case. */
function headOf(toks: string[]): [string, string[]] {
  let k = 0;
  while (k < toks.length && (toks[k] === "&" || ENV_ASSIGN.test(toks[k]))) k += 1;
  if (k >= toks.length) return ["", []];
  const t = toks[k].replaceAll("/", "\\"), base = t.slice(t.lastIndexOf("\\") + 1).replace(/^[A-Za-z]:/, "").toLowerCase();
  return [base.endsWith(".exe") ? base.slice(0, -4) : base, toks.slice(k + 1)];
}

// THE SEARCHES A SHELL LINE RUNS, fleet.py `shell_searches` (its newer command boxes, found regenerating AC3's golden):
// a pipeline stage counts when it starts with one of these; after a pipe only Select-String does (PowerShell's way to search
// files), a grep after a pipe filtering another command's output
const SEARCH_NAMES: Record<string, string> = { rg: "rg", grep: "grep", find: "find", findstr: "findstr", "select-string": "select-string", sls: "select-string" };
const PIPED_SEARCH = new Set(["select-string"]);
export function shellSearches(cmd: string): string[] {
  const out: string[] = [];
  for (const stages of parseShell(cmd)) stages.forEach((stage, i) => {
    const name = SEARCH_NAMES[headOf(stage)[0]];
    if (name && (i === 0 || PIPED_SEARCH.has(name))) out.push(name);
  });
  return out;
}

/** len(json.dumps(v)) in Python, as fleet.py sizes a non-shell tool's input: `, ` and `: ` between items, and every
 * character past ASCII escaped (\uXXXX, a pair for one past the BMP). */
export function pyJsonLen(v: unknown): number {
  // (ensure_ascii: every code unit from DEL up is \uXXXX, DEL included: `json.dumps('\x7f')` is 8 characters)
  const str = (s: string) => JSON.stringify(s).replace(/[\u007f-￿]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")).length;
  const len = (x: unknown): number => {
    if (x === null || x === undefined) return 4;
    if (typeof x === "string") return str(x);
    // (ACCEPTED: a float can differ by a few characters from Python's repr, `1.0` here `1`; tool inputs carry
    // floats rarely, and a box's size is a share of the bar, not a count)
    if (typeof x === "number") return String(x).length;
    if (typeof x === "boolean") return x ? 4 : 5;
    if (Array.isArray(x)) return 2 + x.reduce((n: number, y) => n + len(y), 0) + Math.max(0, x.length - 1) * 2;
    const es = Object.entries(x as object);
    return 2 + es.reduce((n, [k, y]) => n + str(k) + 2 + len(y), 0) + Math.max(0, es.length - 1) * 2;
  };
  return len(v);
}

/** fleet.py `_join`: a path against the directory the line stands in. A variable stays as written; with no base, null.
 * A DELIBERATE DIFFERENCE (FR7): a command substitution (`$(git rev-parse --show-toplevel)`) is
 * command text, never a path, so it leaves as null (no directory known), where fleet.py keeps it as written. */
function joinDir(base: string | null, path: string, sep = "\\"): string | null {
  if (path.startsWith("$(")) return null;
  if (path.startsWith("$")) return path;
  if (path.startsWith("\\") || path.startsWith("/") || /^[A-Za-z]:/.test(path)) return path;
  if (!base) return null;
  return /[\\/:]$/.test(base) ? base + path : base + sep + path;
}

/** fleet.py `commits_in`, for any git subcommand: the directory each `git ... <sub>` in a line ran in, in order: its `-C`
 * (against where the line stands), else where an earlier `cd` / Set-Location moved to, else `cwd`. Options before the
 * subcommand are skipped; `commit-tree` and a quoted mention are not `commit`. Null where no directory is known. */
export function gitSubIn(cmd: string, cwd: string | null, sub: string): (string | null)[] {
  const out: (string | null)[] = [], dirs: (string | null)[] = [];
  let cur = cwd;
  for (const stages of parseShell(cmd)) {
    const [prog, args] = headOf(stages[0]);
    if (POPD.has(prog)) { if (dirs.length) cur = dirs.pop()!; continue; }
    if (CD.has(prog)) {
      const target = args.find((a) => !a.startsWith("-"));
      if (target) {
        if (prog === "pushd" || prog === "push-location") dirs.push(cur);
        cur = joinDir(cur, target);
      }
      continue;
    }
    if (prog !== "git") continue;
    let where = cur, i = 0;
    while (i < args.length) {
      const a = args[i];
      if (GIT_VALUE_OPTS.has(a) && i + 1 < args.length) { if (a === "-C") where = joinDir(where, args[i + 1]); i += 2; continue; }
      if (a.startsWith("-")) { i += 1; continue; }
      if (a === sub) out.push(where);
      break;
    }
  }
  return out;
}

// LOOKING AT A FILE WITH THE SHELL IS READING IT (the overlay-8 placement gaps: `grep -n x file`,
// `sed -n 1,30p file`, `cat file` had no station, so what they cost landed on the agent's next call)
const LOOKERS = new Set(["cat", "head", "tail", "grep", "rg", "sed", "awk", "less", "wc", "get-content", "gc", "type", "select-string", "sls"]);
/** The words a line's looking commands (each command's first stage) name, as paths against where the line stands (its
 * `cd`s followed, as `gitSubIn`): candidates, a pattern or a script among them; the caller keeps those that are files. */
export function lookedPaths(cmd: string, cwd: string | null): string[] {
  return commandsIn(cmd, cwd).flatMap((c) => (LOOKERS.has(c.prog) ? c.paths : []));
}
// WHAT A COMMAND PUT IN FRONT OF ITS AGENT: the files a line shows with these, whole or only some of their lines; not what a
// search matched, nor a file edited in place, nor what went to another file
const SHOW_WHOLE = new Set(["cat", "type", "get-content", "gc"]), SHOW_PART = new Set(["head", "tail", "sed", "awk", "less"]);
const COUNTS = new Set(["wc", "measure-object", "measure", "md5sum", "sha1sum", "sha256sum"]), SEARCHES = new Set(["grep", "rg"]);
/** The words a line's showing commands name, as `lookedPaths` gives them, each `part` when only some of it is shown (a
 * command that shows some, or one whose output another filters). */
export function shownFiles(cmd: string, cwd: string | null): { path: string; part: boolean }[] {
  return commandsIn(cmd, cwd).flatMap((c) => {
    if (!SHOW_WHOLE.has(c.prog) && !SHOW_PART.has(c.prog)) return [];
    if (c.stages.some((s) => s.some((w) => /^(?:1?>|&>)/.test(w))) || (c.prog === "sed" && c.args.some((a) => /^(?:-i|--in-place)/.test(a)))) return [];
    // (nor one its output's reader only counted or weighed)
    if (c.stages.slice(1).some((s) => { const [prog, args] = headOf(s); return COUNTS.has(prog) || (SEARCHES.has(prog) && args.some((a) => /^(?:-[A-Za-z]*[cq][A-Za-z]*|--count|--quiet)$/.test(a))); })) return [];
    const some = SHOW_PART.has(c.prog) || c.stages.length > 1 || c.args.some((a) => /^-(?:totalcount|tail|head|first|last)\b/i.test(a));
    return c.paths.map((path) => ({ path, part: some }));
  });
}
/** A line's commands but its folder changes, each with its program, arguments and pipeline, and its arguments as paths
 * against where the line stands by then. */
function commandsIn(cmd: string, cwd: string | null): { prog: string; args: string[]; stages: string[][]; paths: string[] }[] {
  const out: { prog: string; args: string[]; stages: string[][]; paths: string[] }[] = [], dirs: (string | null)[] = [];
  let cur = cwd;
  for (const stages of parseShell(cmd)) {
    const [prog, args] = headOf(stages[0]);
    if (POPD.has(prog)) { if (dirs.length) cur = dirs.pop()!; continue; }
    if (CD.has(prog)) {
      const target = args.find((a) => !a.startsWith("-"));
      if (target) {
        if (prog === "pushd" || prog === "push-location") dirs.push(cur);
        cur = joinDir(cur, target, cur?.startsWith("/") ? "/" : "\\");
      } else cur = null;      // (home, or back where it was: not known here, so a plain name after it names no file)
      continue;
    }
    // (a file looked for on disk, so joined as the folder's own system joins: a POSIX folder with `/`, since `/tmp/x` and a
    // backslash name no file on Linux or macOS. The commit directories keep fleet.py's backslash, `gitSubIn`, which only
    // names a directory, so the two count the same)
    const sep = cur?.startsWith("/") ? "/" : "\\", at = cur;
    const paths = args.filter((a) => !a.startsWith("-") && !a.startsWith("$") && !/[*?\n]/.test(a)).flatMap((a) => joinDir(at, a, sep) || []);
    out.push({ prog, args, stages, paths });
  }
  return out;
}

/** fleet.py _input_len: characters a file tool WROTE, from its input. NotebookEdit counts 0, as there. */
export function inputLen(tool: string, inp: any): number {
  const s = (v: unknown) => (typeof v === "string" ? cpLen(v) : 0);
  if (tool === "Write") return s(inp?.content);
  if (tool === "Edit") return s(inp?.new_string);
  if (tool === "MultiEdit") return (Array.isArray(inp?.edits) ? inp.edits : []).reduce((n: number, e: any) => n + (e && typeof e === "object" ? s(e.new_string) : 0), 0);
  return 0;
}

/** fleet.py _result_len: characters of a tool result, a string or a list of text blocks. */
export function resultLen(content: unknown): number {
  if (typeof content === "string") return cpLen(content);
  if (Array.isArray(content)) return content.reduce((n: number, x: any) => n + (x && typeof x === "object" && typeof x.text === "string" ? cpLen(x.text) : 0), 0);
  return 0;
}
