// What a tool call touched, counted exactly as Command Bridge's fleet.py counts it (spec 005 FR2, AC3): one spelling per
// file path (`canon_path`), a command line split into its programs and first subcommand words (`normalize_command`), and
// lengths in Unicode code points, as Python's len() counts them. Harness-neutral: a second harness's adapter uses it too, so
// a command means the same thing in every adapter's events. Pure.

import ECOSYSTEMS from "./ecosystems.json";
import SUBCOMMANDS from "./subcommands.json";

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

/** EACH TOOL'S REAL SUBCOMMANDS (subcommands.json): only a word on its tool's list is ever named, so the value of an option
 * (`kubectl -n shop get pods`), a prompt (`claude -p fix`) or a name typed by mistake never is. A real one missing there
 * costs its station, and adding it is one word. */
const REAL = new Map(Object.entries(SUBCOMMANDS).map(([tool, list]) => [tool, new Set(list.split(" "))] as const));
// (the tools that have subcommands, whose stations are those: fleet.py's, and a user's own, `addTools`; anything else is one
// station, the command itself)
// (pnpm and yarn are listed for `ecoTool` alone: fleet.py counts them whole)
const SUBCOMMAND_TOOLS = new Set([...REAL.keys()].filter((t) => t !== "pnpm" && t !== "yarn"));
export const hasSubs = (tool: string) => SUBCOMMAND_TOOLS.has(tool);
/** The word as `tool`'s subcommand, or null. A user's own tool (`TNI_TOOLS`) has no list, so its subcommand is only the word
 * right after it (`first`). */
export const realSub = (tool: string, word: string | null, first: string | undefined): string | null => {
  if (word === null) return null;
  const real = REAL.get(tool);
  return (real ? real.has(word) : word === first?.toLowerCase()) ? word : null;
};
// a user's own tools, from `TNI_TOOLS` (tools.ts adds them at start; this module stays pure): more tools with subcommands,
// and a script that is a tool by another name
const ALIASES = new Map<string, string>();
export function addTools(subcommands: readonly string[], aliases: Record<string, string>): void {
  for (const t of subcommands) SUBCOMMAND_TOOLS.add(t);
  for (const [from, to] of Object.entries(aliases)) ALIASES.set(from, to);
}
// (fleet.py's lists, verbatim: how an agent looks at things, shell syntax, interpreters)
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
// (a path that needs no folder to find it: a drive, a root, or a network share)
const ABSOLUTE = /^([A-Za-z]:[\\/]|[\\/])/;
/** The folder a command runs in: its own (`env -C`), from the line's (`cd`) when it is relative; else the line's. */
export const inFolder = (line: string | null, own: string | null): string | null =>
  own && line && !ABSOLUTE.test(own) ? `${line.replace(/[\\/]+$/, "")}/${own}` : own ?? line;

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

/**
 * A WRAPPER IS NOT WHAT RUNS (a deliberate difference from fleet.py, which names the wrapper): one command's words, past
 * `timeout N`, `time`, `nice`, `nohup`, `setsid`, `sudo` and `env` with their own flags and settings, past `cmd /c`, and past a
 * shell script handed a program and its script (`bash run.sh python x.py`), which only sets the place up for it. `dir`: the
 * folder `env -C` gives that one command. A wrapper with nothing behind it (`env`, Windows' `timeout /t 5` and `time /t`)
 * stays. Both readers take it (reader.ts `parseCommands`); scripts/fleet_patches.py `open_wrappers` applies it to fleet.py.
 */
export function unwrapped(words: readonly string[]): { toks: string[]; dir: string | null } {
  let toks = [...words], dir: string | null = null;
  const name = (t: string | undefined) => ntBase((t ?? "").replaceAll("\\", "/")).toLowerCase().replace(/\.exe$/, "");
  for (;;) {
    const head = name(toks[0]);
    let i = 1, to: string | null = null;
    if (head === "timeout") {
      while (toks[i]?.startsWith("-")) i += /^(-k|-s|--kill-after|--signal)$/.test(toks[i]) ? 2 : 1;
      // (a limit held in a variable is one too; in quotes it is gone by now, and the program stands in its place)
      if (/^(\d+(\.\d+)?[smhd]?|\$\{?\w+\}?)$/.test(toks[i] ?? "")) i += 1;
      else if (!/^[A-Za-z]/.test(toks[i] ?? "")) break;
    } else if (head === "time" || head === "setsid" || head === "sudo") {
      if (/^\/t$/i.test(toks[1] ?? "")) break;
      while (toks[i]?.startsWith("-")) i += WRAPPER_VALUES[head].test(toks[i]) ? 2 : 1;
      while (ENVSET.test(toks[i] ?? "")) i += 1;
    } else if (head === "cmd") {
      while (/^\/{1,2}[a-z](:\w+)?$/i.test(toks[i] ?? "") && !/^\/{1,2}[ck]$/i.test(toks[i])) i += 1;
      if (!/^\/{1,2}[ck]$/i.test(toks[i] ?? "")) break;
      i += 1;
    } else if (head === "nice") {
      if (/^(-n|--adjustment)$/.test(toks[1] ?? "")) i = 3;
      else if (/^(-n?-?\d+|--adjustment=\S+)$/.test(toks[1] ?? "")) i = 2;
    } else if (head === "env") {
      for (; i < toks.length && (toks[i].startsWith("-") || ENVSET.test(toks[i])); i += 1) {
        if (/^(-C|--chdir)$/.test(toks[i])) to = toks[(i += 1)] ?? null;
        else if (toks[i].startsWith("--chdir=")) to = toks[i].slice("--chdir=".length);
        else if (/^(-u|--unset)$/.test(toks[i])) i += 1;
      }
    } else if (head === "bash" || head === "sh") {
      const inner = name(toks[2]);
      if (!/\.sh$/i.test(toks[1] ?? "") || !INTERPRETERS.has(inner) || programOf(inner, toks.slice(3)).name === inner) break;
      i = 2;
    } else if (head !== "nohup") break;
    if (i >= toks.length) break;
    toks = toks.slice(i);
    if (to) dir = to;
  }
  return { toks, dir };
}
// (a wrapper's flags that take the next word)
const WRAPPER_VALUES: Record<string, RegExp> = { time: /^(-f|-o|--format|--output)$/, setsid: /^$/, sudo: /^(-[ugCDRThprtU]|--user|--group|--chdir|--prompt|--host)$/ };

/**
 * A SHELL GIVEN ITS COMMANDS AS TEXT RUNS THEM (a deliberate difference from fleet.py): `bash -c 'python x.py'` is x.py. The
 * line with that text in the shell's place, before quoted words are dropped. Only where the shell itself is what runs, past
 * its wrappers: behind any other program (`docker exec x bash -c '…'`, `ssh host`) the text runs elsewhere. Text that only
 * looks (`bash -c 'cat x'`), or that the shell would first fill in (`"…$x…"`), stays closed, and so does one with a `cd` when
 * more follows, whose folder it would change. scripts/fleet_patches.py `open_shells` applies the same to fleet.py.
 */
const SHELL_TEXT = /(^|[;&|\n])([ \t]*)((?:[^\s"'`;&|<>()]+[ \t]+)*?)(?:[^\s"'`;&|<>()]*[\\/])?(?:ba)?sh(?:\.exe)?[ \t]+-[a-z]*c[ \t]+(?:'([^']*)'|"([^"\\$`]*)")(?=[ \t]*(?:$|[;&|\n]|\d?>))/g;
export const openShells = (line: string): string => line.replace(SHELL_TEXT, (all: string, sep: string, gap: string, before: string, one: string | undefined, two: string | undefined, at: number) => {
  const lead = line.slice(0, at), text = pastTexts(one ?? two ?? "");
  if (/["']/.test(lead.replace(/"[^"]*"|'[^']*'/g, "")) || lead.includes("<<")) return all;     // (inside other text itself)
  const words = before.split(/\s+/).filter(Boolean);
  while (words.length && ENVSET.test(words[0])) words.shift();
  const { toks, dir } = unwrapped([...words, "bash", "-c"]);
  if (toks[0] !== "bash" || dir) return all;
  if (/\b(cd|chdir|pushd)\b/.test(text) && line.slice(at + all.length).trim()) return all;
  return normalizeCommand(text).length ? sep + gap + text : all;
});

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
// (`python tools/notes.py search` is notes.py's search). Only the word in that place, only a plain lowercase name, and only a
// verb the script declares (declared.ts) or a tool the table names: only command names leave the reader. With no
// check given, a script has no subcommand
const SUBCOMMAND = /^[a-z][a-z0-9-]*$/;
/** Whether `word` is a verb the script `script` (as typed) declares; declared.ts `declaresIn` reads it off the file. */
export type Declares = (script: string, word: string) => boolean;
const scriptSub = (script: string, name: string, after: readonly string[], declares?: Declares): string | undefined => {
  const w = after[0];
  if (w === undefined || !SUBCOMMAND.test(w)) return undefined;
  return SUBCOMMAND_TOOLS.has(name) || declares?.(script, w) ? w : undefined;
};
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
/** The script `run` runs: the first word after it, past flags known to take no value. Behind any other flag it may be that
 * flag's value, so none is named. */
const scriptRun = (after: readonly string[]): string | null => {
  const t = after.find((x) => !/^(-s|-q|--silent|--quiet|--if-present|--no-color|--[a-z-]+=.*)$/.test(x))?.toLowerCase();
  return t && RUN_SCRIPT.test(t) ? t : null;
};
// (Node's own launchers: named after pnpm or yarn they are a verb of theirs, never a binary run)
const LAUNCHERS = new Set(["node", "npm", "npx", "pnpm", "yarn"]);
export function ecoTool(head: string, rest: readonly string[], inline: boolean, declares?: Declares): Eco | null {
  // (`after`: the words after a script, for its own subcommand)
  const tool = (t: string | undefined, after: readonly string[] = []): Eco | null => {
    if (!t) return null;
    const name = unversioned(ntBase(t.replaceAll("\\", "/")).toLowerCase().replace(/\.(exe|cmd)$/, ""));
    const sub = scriptSub(t, name, after, declares);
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
    const verb = realSub(head, w[0] ?? null, w[0]);
    if (w[0] !== "run") return { eco: "python", tool: verb ? `uv ${verb}` : "uv" };
    const runsPython = w[1] !== undefined && ["python", "python3"].includes(unversioned(w[1]));
    return runsPython ? ecoTool("python", rest.slice(rest.indexOf(w[1]) + 1), inline, declares) : tool(w[1]) ?? null;
  }
  if (head === "npm" || head === "pnpm" || head === "yarn") {
    if (w[0] === "run" || w[0] === "run-script") {
      const script = scriptRun(rest.slice(rest.indexOf(w[0]) + 1));
      return script ? { eco: "node", tool: script } : null;
    }
    if (w[0] === "exec" || w[0] === "x") return tool(w[1]);
    if (w[0] === "test" || w[0] === "t") return { eco: "node", tool: "test" };
    // (pnpm and yarn run a package's own binary by its name, npm never does: yarn vitest is vitest)
    const bin = head !== "npm" && !LAUNCHERS.has(w[0]) ? tool(w[0]) : null;
    if (bin?.eco === "node") return bin;
    const verb = realSub(head, w[0] ?? null, w[0]);
    return { eco: "node", tool: verb ? `${head} ${verb}` : head };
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
/** THE SHELL FUNCTIONS A LINE DEFINES (`t() { … }`): a name that is a program nowhere, so calling one runs none by that name.
 * A deliberate difference from fleet.py, which counts one; scripts/fleet_patches.py `own_functions` applies it there. */
export const ownFunctions = (line: string): Set<string> =>
  new Set([...line.matchAll(/(?:^|[\s;&|{(])([A-Za-z_][\w.-]*)[ \t]*\([ \t]*\)\s*[{(]/g)].map((m) => m[1].toLowerCase()));
export function normalizeStages(whole: string, declares?: Declares): { runs: [string, string | null][]; tails: number[]; ecos: (Eco | null)[] } {
  // (a loop's or an if's body is read: `do`, `then` and `else` open a command, `openBodies`)
  const line = openBodies(runAssigned(stripQuoted(resolveCalled(openShells(pastTexts(whole))))));
  const out: [string, string | null][] = [], tails: number[] = [], ecos: (Eco | null)[] = [], defined = ownFunctions(line);
  const inline = /\b(python3?|py)\s+-c\s/.test(line);
  const headPart = line.split(/\s-c\s|<<|\s-Command\s/)[0];
  // (split keeping each separator: a segment after a lone `|` is a pipe's later stage; `||` is a chain, not a pipe)
  // A TAIL FOLLOWS ONE OF ITS OWN PIPE'S RUNS: `runs` drops a stage that only looks, so after
  // `cat x | python foo.py` the script is the pipe's first run and no tail, and in `git status; cat x | python foo.py` it
  // isn't taken for git's. A consumer reads each run that isn't a tail as a pipe's start, its tails after it
  const parts = headPart.split(/(&&|\|\||;|\n|\|)/);
  let pipeRan = false;
  // A CD EARLIER ON THE LINE is where a relative script is, as the file reader finds it (reader.ts parseCommands), so both
  // readers ask the same file for its verbs; the cd's own run is unchanged
  let dir: string | null = null;
  for (let i = 0; i < parts.length; i += 2) {
    const seg = parts[i], piped = i > 0 && parts[i - 1] === "|";
    if (!piped) pipeRan = false;
    const typed = seg.replaceAll('"', " ").replaceAll("'", " ").split(/\s+/).filter((t) => t && t !== "&");
    while (typed.length && (ENVSET.test(typed[0]) || typed[0].startsWith("$env:"))) typed.shift();
    if (!typed.length) continue;
    const { toks, dir: own } = unwrapped(typed);
    if (CD.has(toks[0].toLowerCase())) { const to = toks.slice(1).find((x) => !/^-\w+$|^\/[a-z]$/i.test(x)); if (to) dir = to; }
    const from = inFolder(dir, own);
    const here: Declares | undefined = declares && ((s, w) => declares(from && !ABSOLUTE.test(s) ? `${from.replace(/[\\/]+$/, "")}/${s}` : s, w));
    let head = ntBase(toks[0].replaceAll("\\", "/")).toLowerCase();
    for (const suf of [".exe", ".cmd", ".bat"]) if (head.endsWith(suf)) head = head.slice(0, -suf.length);
    let rest = toks.slice(1);
    // (the tool it started, read from the words as typed, before an interpreter's script or module stands in for it)
    const eco = ecoTool(head, rest, inline, here);
    const push = (r: [string, string | null]) => { if (piped && pipeRan) tails.push(out.length); out.push(r); ecos.push(eco); pipeRan = true; };
    const prog = programOf(head, rest);
    // (the script as typed, run by an interpreter or by its own name, for the verbs it declares)
    const scriptTyped = prog.script ?? (SCRIPT.test(toks[0]) ? toks[0] : undefined);
    // (inline code, with no script to run: before a module, as it always was)
    if (prog.script === undefined && inline && (head === "python" || head === "python3" || head === "py")) {
      push([head, "-c (inline)"]);
      continue;
    }
    ({ name: head, rest } = prog);
    head = ALIASES.get(head) ?? head;
    if (KEYWORDS.has(head) || TRIVIAL.has(head) || !CMDNAME.test(head) || defined.has(head)) continue;
    let sub: string | null = null;
    const isScript = /\.(py|ps1|js|sh)$/.test(head);
    if (SUBCOMMAND_TOOLS.has(head)) {
      for (const t of rest) {
        if (t.startsWith("-") || t.startsWith("$") || [..."/\\:>&="].some((ch) => t.includes(ch)) || !CMDNAME.test(t.toLowerCase())) continue;
        sub = realSub(head, t.toLowerCase(), rest[0]);
        break;
      }
    } else if (isScript && scriptTyped) {
      // (a script's subcommand is only the word right after it, as `scriptSub` takes it, so a flag's value never is one,
      // and only a verb the script declares)
      const w = rest[0];
      if (w !== undefined && SUBCOMMAND.test(w) && here?.(scriptTyped, w)) sub = w;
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

/** A quoted text both bash and PowerShell end at the same place, by the characters between its quotes. */
function sureText(q: string, inner: string): boolean {
  if (q === "'") return !/[‘’‚‛]/.test(inner);
  // (`\"` ends a Windows folder and goes on in bash; `` `" `` the other way round; a quote inside `$( )`, `${ }` or an odd
  // `` ` `` opens a text of its own in bash, and ends this one in PowerShell)
  if (/[“”„]|[\\`]$|<</.test(inner) || (inner.split("`").length - 1) % 2) return false;
  const opens = /\$[({]/.test(inner);
  if ((opens || inner.includes("`")) && /['\\#]|\bcase\b/.test(inner)) return false;
  if (!opens) return true;
  // (each `$( )` and `${ }` closes in turn; a bracket outside one is a letter: `1) $(date)`)
  const open: string[] = [];
  for (let i = 0; i < inner.length; i += 1) {
    const c = inner[i];
    if (c === "`" || (open.length && /[)}]/.test(c) && open.pop() !== c)) return false;
    if (/[({]/.test(c) && (open.length || inner[i - 1] === "$")) open.push(c === "(" ? ")" : "}");
  }
  return !open.length;
}
/** Whether a quoted path where a command begins is the program it runs: after the call operator any, else one written as a
 * full path or from `./`, its name with no space. PowerShell prints any other (`"fix a/b first" | git commit -F -`). A text
 * with a quote in it, or one a wrapper is given, is held to the same: `cmd /c 'git commit -m "see a/b first"'`. */
function runsPath(before: string, inner: string): boolean {
  const lead = before.replace(/[ \t]+$/, "");
  const given = /["']/.test(inner) || /\s(\/[ck]|sudo)$/i.test(` ${lead.slice(-8)}`);
  if (/(^|[^&])&$/.test(lead.slice(-2)) || (!given && !/(^|[;|&\n({=,+])$/.test(lead.slice(-1)))) return true;
  return fullPath(inner, false);
}
/** A path written whole or from `./`; its name has no space, unless the call operator runs it. */
function fullPath(inner: string, called: boolean): boolean {
  return /^(?:[A-Za-z]:|~|\.{1,2}|\$[\w{}:]+)?[\\/]/.test(inner) && !/[;|&\n]/.test(inner) && (called || !/[\s"'][^\\/]*$/.test(inner));
}
/** What stands in front of a command's program: settings (`X=1`) and shell words (`do`). */
const IN_FRONT = /^(?:[\s&!]+|\\\r?\n|(?:do|then|else|elif|if|while|until|coproc)(?=\s)|\$\w+[ \t]*=[ \t]*(?=[A-Za-z&])|[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|[^\s"'])*(?=\s))*/;
const WRAPPER = /^(?:\S*[\\/])?(?:time|timeout|nice|nohup|setsid|sudo|env|cmd)(?:\.exe)?$/i;
const SHELL_GIVEN = /(?:^|[\s\\/])(?:ba)?sh(?:\.exe)?[ \t]+-[a-z]*c[ \t]+$/;
/** Whether a text is an argument: `front`, its command's first characters, begins with a program that is read, and no wrapper.
 * WHATEVER ELSE STANDS IN FRONT, not understood or cut short, THE TEXT IS IN A PROGRAM'S PLACE. */
function isArgument(front: string, before: string, inner: string): boolean {
  if (before && !/[\s;|&({]$/.test(before)) return true;     // (it goes on a word: `--message="a b"`)
  if (SHELL_GIVEN.test(before)) return true;                  // (its commands, behind a wrapper too: `openShells` reads them)
  const words = front.slice(0, 400).replace(IN_FRONT, "");
  const first = /^(?:"([^"]*[\\/][^"]*)"|'([^']*[\\/][^']*)'|([^\s"'`(){}]+))(?=\s)/.exec(words);
  // (`python -m` takes the next word as the program)
  if (!first || (/(?:^|[\\/])py(?:thon[\d.]*)?(?:\.exe)?$/i.test(first[3] ?? "") && /\s-m[ \t]*$/.test(before))) return false;
  return !WRAPPER.test(first[1] ?? first[2] ?? first[3]) || (/[\\/]/.test(inner) && /\s(-C|--chdir)[ \t]*$/.test(before));
}
// (what may follow such a text: the command's end. A word there would be read as the program)
// (a variable's value, and a word after it that would be read as what it runs: `$a = "a b" word`)
const VALUE_OF = /^\s*\$\w+\s*=/, WORD_NEXT = /[ \t]*[\w"'\\/]/y, SET_NEXT = /[ \t]*=/y;
// (part of a setting's value, whatever it is joined to: `X=$HOME"/my notes/a.py"`)
const IN_SETTING = /(?:^|\s)[A-Za-z_]\w*(?:\[[^\]\s]*\])?\+?=\S*$/;
// (PowerShell's `$env:X=` holds a value, never a program, spaces beside its `=` or none; `$p="C:/x.ps1"; & $p` runs its text, so
// a plain variable is not taken here)
const ENV_VALUE = /(?:^|\s)\$\{?env:\w+\}?[ \t]*[-+]?=[ \t]*\S*$/i;
const COMMAND_ENDS = /(?:[ \t]|\\\r?\n)*(?:$|[;|\r\n)]|&(?!>))/y;
/** The index past a message typed as `"$(cat <<'EOF' … EOF )"` at `i`, whose end its marker's own line makes sure; 0 if none. */
function pastMessage(line: string, i: number): number {
  MESSAGE.lastIndex = i;
  const m = MESSAGE.exec(line);
  if (!m) return 0;
  const rest = line.slice(MESSAGE.lastIndex), end = new RegExp(`(?:^|\n)${m[1] ? "\t*" : ""}${m[3]}\r?\n`).exec(rest);
  const close = end && /^\s*\)"/.exec(rest.slice(end.index + end[0].length));
  return close ? MESSAGE.lastIndex + end.index + end[0].length + close[0].length : 0;
}
const MESSAGE = /"\$\(cat <<(-?)[ \t]*(["']?)(\w+)\2[ \t]*\r?\n/y;

/**
 * WHAT RUNS AFTER A TYPED TEXT IS READ TOO (a deliberate difference from fleet.py, which reads a line up to its first `<<`):
 * `cat > a.py <<'EOF'`, the text, then `python a.py` ran nothing, so its agent stayed at its last station while the script
 * ran. The line with each heredoc's text out: the marker's own line stays (`cat <<EOF | python x.py`), and so does what
 * follows the text. THE TEXT ENDS ONLY WHERE A SHELL ENDS IT: at a line that is the marker and nothing else, tabs before it
 * allowed for `<<-` alone. One that ends nowhere leaves the line cut at its `<<`, so nothing in it is read as a program.
 * AND THE LINE IS READ ONLY AS FAR AS ITS QUOTES ARE SURE. Whoever reads a line next pairs each quote with the nearest one,
 * so where a text ends elsewhere (`git commit -m "say \"x; private words\""`) a word of it was read as a program. Rather
 * than know every form of quoting, this one FAILS CLOSED: the line is cut at the first quote, comment or escape that bash
 * and PowerShell could read apart, or that never closes, or at a bash list (`a=(x`), whose words are no programs, and
 * nothing after it is read. An agent then stays at the station it has, which costs little; a word of a text let out can't
 * be taken back. A comment (`# x; private words`) goes, and the line goes on after it. Every reader takes the line from
 * here, and so does the text a shell is given (`openShells`); scripts/fleet_patches.py `past_texts` applies it to fleet.py.
 */
export function pastTexts(line: string): string {
  let out = "", i = 0, front = "", around: string[] = [], pending: { delim: string; dash: boolean; at: number }[] = [];
  // (`front`: the command being read, its first characters alone, so a long line isn't copied at each text)
  const put = (s: string) => { out += s; if (front.length < 400) front += s; };
  // (what stands just before, from the line itself: a long one is read in one pass)
  const before = (n: number) => line.slice(Math.max(0, i - n), i);
  while (i < line.length) {
    const c = line[i], last = line[i - 1] ?? "\n", next = line[i + 1] ?? "";
    const past = c === '"' ? pastMessage(line, i) : 0;
    if (past) {
      put('""');
      i = past;
    } else if (c === "'" || c === '"') {
      const j = line.indexOf(c, i + 1), inner = line.slice(i + 1, j);
      // (PowerShell's here-string ends at a line's start; with no quote inside, that is where bash ends it too)
      const here = last === "@" && /^[ \t]*\r?\n([^]*\n)?$/.test(inner) && line[j + 1] === "@";
      if (j < 0 || last === "$" || (last === "@" && !here) || !sureText(c, inner)) return out;
      if ((/\S/.test(last) && IN_SETTING.test(front)) || ENV_VALUE.test(front)) {
        put('""');
        i = j + 1;
        continue;
      }
      // (A TEXT WITH A SPACE IN IT IS NO PROGRAM'S NAME, unless written as a full path or from `./`: `nohup "see a/b first"`.
      // Whatever follows one but the command's end would stand in its place, so the line is cut there)
      if (/[\s;|&]/.test(inner) && !isArgument(front, before(40), inner) && !fullPath(inner, /(^|[^&])&[ \t]*$/.test(before(200)))) {
        COMMAND_ENDS.lastIndex = j + 1;
        if (!COMMAND_ENDS.test(line)) return out;
        put('""');
        i = j + 1;
        continue;
      }
      const next = VALUE_OF.test(front) ? WORD_NEXT : /^[\s&]*\$/.test(front) ? SET_NEXT : null;
      if (next) {
        next.lastIndex = j + 1;
        if (next.test(line)) return out;
      }
      // (inside a path the other kind of quote is a letter of it, which read as a text left open)
      // (a text with a separator in it is no program and no path; a shell's own is opened next)
      put(/[;|&\n]/.test(inner) ? (/\s-[a-z]*c[ \t]*$/.test(before(40)) ? line.slice(i, j + 1) : '""')
        : !/[\\/]/.test(inner) ? line.slice(i, j + 1) : runsPath(before(200), inner) ? c + inner.replace(/["']/g, "_") + c : '""');
      i = j + 1;
    } else if (c === "#" && /[\s;&|()]/.test(last)) {
      while (i < line.length && line[i] !== "\n") i += 1;
    } else if ((c === "#" && /[{}<>,=`]/.test(last) && line[i - 2] !== "$") || (/[\\`]/.test(c) && /["'`#]/.test(next)) || /[“”„‘’‚‛]/.test(c)
      || (c === "(" && last === "=" && /(^|[\s;&|])\w+\+?=$/.test(before(80)))) {
      return out;
    } else if (/[\\`]/.test(c) && /[;&|]/.test(next)) {
      put("  ");                    // (an escaped separator is text: the word after it is no program, and no quote moves)
      i += 2;
    } else if (next === "\n" && (c === "\\" || (c === "`" && /[ \t]/.test(last)))) {
      put("  ");                      // (the line goes on, a typed text's marker line too: what follows is no command)
      i += 2;
    } else if (line.startsWith("<<<", i)) {
      put("<<<");
      i += 3;
    } else if (c === "<" && next === "<" && heredocAt(line, i)) {
      const m = heredocAt(line, i)!;
      pending.push({ delim: delimOf(m), dash: m[0].startsWith("<<-"), at: out.length });
      put(" ");
      i += m[0].length;
    } else if (c === "\n" && pending.length) {
      let at = i + 1;
      for (const p of pending) {
        for (;;) {
          if (at >= line.length) return out.slice(0, p.at) + "<<";
          const nl = line.indexOf("\n", at), end = nl < 0 ? line.length : nl, row = line.slice(at, end).replace(/\r$/, "");
          at = end + 1;
          if ((p.dash ? row.replace(/^\t+/, "") : row) === p.delim) break;
        }
      }
      pending = [];
      out += "\n";
      front = "";
      i = at;
    } else {
      put(c);
      // (a bracket opens a command of its own, and the one around it goes on after it: `X=$(date) python a.py`)
      if (c === "(" || c === "{") { around.push(front); front = ""; } else if (c === ")" || c === "}") front = around.length ? around.pop()! + c : c;
      else if (/[;|&\n]/.test(c)) front = "";
      i += 1;
    }
  }
  return pending.length ? out.slice(0, pending[0].at) + "<<" : out;
}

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
// THE FILES A LINE READS, for the stream (`reads`): what its looking commands name, less what they don't read. A redirect's
// target is written, not read (`cat a.md > b.md`); `sed -i` edits; and the first word a search or an editor takes is its
// pattern or its program, not a file, unless a flag carries that (`grep -e x a.md`). Where a look places its agent stays
// `lookedPaths`'s
const PATTERN_FIRST = new Set(["grep", "rg", "select-string", "sls", "sed", "awk"]);
// (a POSIX tool's by exact case, as its value flags below: awk's -F is a separator, -f its program's file; PowerShell's
// -Pattern in any case, as it reads it)
const PATTERN_FLAG = /^(?:-e|--regexp|-f|--file|--expression|-E?e|-[Pp][Aa][Tt][Tt][Ee][Rr][Nn])$/, REDIRECT = /^(?:\d?>>?|&>>?|>)(.*)$/;
// (each program's flags whose next word is their value, never a file or the pattern: `head -n 5`, `grep -A 3 x`. A POSIX
// tool's by their exact case, since grep's -A takes a count and -a takes none; PowerShell's lowercased, as it reads them)
const COUNT = ["-n", "-c", "--lines", "--bytes"], PS_VALUES = ["-totalcount", "-tail", "-head", "-first", "-last", "-encoding", "-delimiter", "-readcount", "-context"];
const READ_VALUE_FLAGS: Record<string, Set<string>> = {
  head: new Set(COUNT), tail: new Set(COUNT),
  grep: new Set(["-A", "-B", "-C", "-m", "--after-context", "--before-context", "--context", "--max-count", "--label", "--include", "--exclude"]),
  rg: new Set(["-A", "-B", "-C", "-m", "-g", "-t", "-T", "--glob", "--type", "--type-not", "--max-count", "--after-context", "--before-context", "--context"]),
  awk: new Set(["-F", "-v"]),
};
const PS_VALUE_FLAGS = new Set(PS_VALUES), PS_LOOKERS = new Set(["get-content", "gc", "type", "select-string", "sls"]);
const takesValue = (prog: string, flag: string) => !!READ_VALUE_FLAGS[prog]?.has(flag) || (PS_LOOKERS.has(prog) && PS_VALUE_FLAGS.has(flag.toLowerCase()));
/** The words a line's looking commands name as files they read, as paths against where the line stands. */
export function readPaths(cmd: string, cwd: string | null): string[] {
  return commandsIn(cmd, cwd).flatMap((c) => {
    if (!LOOKERS.has(c.prog)) return [];
    if (c.prog === "sed" && c.args.some((a) => /^(?:-i|--in-place)/.test(a))) return [];
    const words: string[] = [];
    let flagged = false;
    for (let i = 0; i < c.args.length; i++) {
      const r = REDIRECT.exec(c.args[i]);
      if (r) { if (!r[1]) i++; continue; }        // (the operator, and its target with it or as the next word)
      // (a pattern given by its flag: the flag's own word is the pattern, never a file)
      if (PATTERN_FIRST.has(c.prog) && PATTERN_FLAG.test(c.args[i])) { flagged = true; i++; continue; }
      if (takesValue(c.prog, c.args[i])) { i++; continue; }
      words.push(c.args[i]);
    }
    const positional = words.filter((a) => !a.startsWith("-") && !a.startsWith("$") && !/[*?\n]/.test(a));
    const files = PATTERN_FIRST.has(c.prog) && !flagged ? positional.slice(1) : positional;
    const sep = c.dir?.startsWith("/") ? "/" : "\\";
    return files.flatMap((a) => joinDir(c.dir, a, sep) || []);
  });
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
function commandsIn(cmd: string, cwd: string | null): { prog: string; args: string[]; stages: string[][]; paths: string[]; dir: string | null }[] {
  const out: { prog: string; args: string[]; stages: string[][]; paths: string[]; dir: string | null }[] = [], dirs: (string | null)[] = [];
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
    out.push({ prog, args, stages, paths, dir: at });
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
