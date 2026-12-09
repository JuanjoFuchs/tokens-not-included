// A CLASSIFIER CHANGE MEASURED BOTH WAYS, ON REAL LOGS: every background shell call in a set of Claude Code session logs,
// read with the listener rule before a change and after it (the reader's `listens`: a background call that only waits is
// no job), and counted by what the change did to it: cleared (work before, a wait now), flipped (a wait before, work now),
// or the same. A change is reported with both lists, never the side it meant to move alone.
//
//   npx esbuild <reader.ts before> --bundle --platform=node --format=esm --outfile=<tmp>/before.mjs
//   npx esbuild src/server/reader.ts --bundle --platform=node --format=esm --outfile=<tmp>/after.mjs
//   npx esbuild scripts/classify_compare.ts --bundle --platform=node --format=esm --outfile=<tmp>/cc.mjs
//   node <tmp>/cc.mjs --before <tmp>/before.mjs --after <tmp>/after.mjs [--days 7] [--examples 3] [--report <file>]
//
// The logs are TNI_CLAUDE_DIRS, else every ~/.claude* folder with a projects/ in it, each session's own log changed in
// the last `--days`. The commands are the owner's own: the report goes to `--report`, a file outside every repository
// (one inside a git work tree is refused before anything is read), and stdout carries the counts alone.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** A classifier: true when a background command only waits. */
export type Listens = (command: string) => boolean;

export interface Comparison {
  calls: number;
  same: { waits: number; work: number };
  cleared: { count: number; examples: string[] };
  flipped: { count: number; examples: string[] };
}

/** The background shell calls of one log's lines: each tool call run in the background, its command. */
export function backgroundCommands(lines: Iterable<string>): string[] {
  const out: string[] = [];
  for (const line of lines) {
    if (!line.includes('"run_in_background"')) continue;
    let r: any;
    try { r = JSON.parse(line); } catch { continue; }
    const content = r?.message?.content;
    if (r?.type !== "assistant" || !Array.isArray(content)) continue;
    for (const c of content) {
      const inp = c?.input;
      if (c?.type === "tool_use" && (inp?.run_in_background === true || inp?.run_in_background === "true") && typeof inp?.command === "string")
        out.push(inp.command);
    }
  }
  return out;
}

/** Every command read both ways: what the change cleared, what it flipped, and what it left alone, with up to
 *  `examples` distinct commands of each moved kind, cut to `width` characters. */
export function compare(commands: Iterable<string>, before: Listens, after: Listens, examples = 3, width = 120): Comparison {
  const out: Comparison = { calls: 0, same: { waits: 0, work: 0 }, cleared: { count: 0, examples: [] }, flipped: { count: 0, examples: [] } };
  const keep = (list: string[], command: string) => {
    const short = command.replace(/\s+/g, " ").trim().slice(0, width);
    if (list.length < examples && !list.includes(short)) list.push(short);
  };
  for (const command of commands) {
    out.calls++;
    const was = before(command), is = after(command);
    if (was === is) { if (is) out.same.waits++; else out.same.work++; }
    else if (is) { out.cleared.count++; keep(out.cleared.examples, command); }
    else { out.flipped.count++; keep(out.flipped.examples, command); }
  }
  return out;
}

/** The session logs changed in the last `days` under each config folder's projects/ (a session's own log only: a
 *  sub-agent's sits a folder deeper). */
export function recentLogs(dirs: string[], days: number, now = Date.now()): string[] {
  const out: string[] = [];
  for (const d of dirs) {
    const projects = join(d, "projects");
    if (!existsSync(projects)) continue;
    for (const p of readdirSync(projects)) {
      let names: string[];
      try { names = readdirSync(join(projects, p)); } catch { continue; }
      for (const n of names) {
        if (!n.endsWith(".jsonl")) continue;
        const f = join(projects, p, n);
        // (a log removed while this reads, a session cleaned up, is skipped)
        let mtime: number;
        try { mtime = statSync(f).mtimeMs; } catch { continue; }
        if (now - mtime < days * 86_400_000) out.push(f);
      }
    }
  }
  return out;
}

/** Whether a path would be inside a git work tree: the report holds the owner's own commands, so it never lands where a
 *  commit could take it. Asked of git in the nearest folder of it that exists. */
export function inWorkTree(path: string): boolean {
  let dir = dirname(resolve(path));
  while (!existsSync(dir) && dirname(dir) !== dir) dir = dirname(dir);
  // (without the caller's GIT_* settings: inside a hook, GIT_DIR would answer for the hook's repository, not this folder)
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
  const r = spawnSync("git", ["-C", dir, "rev-parse", "--is-inside-work-tree"], { encoding: "utf8", env });
  return r.status === 0 && r.stdout.trim() === "true";
}

function configDirs(): string[] {
  const env = process.env.TNI_CLAUDE_DIRS;
  if (env) return env.split(delimiter).filter(Boolean);
  return readdirSync(homedir()).filter((n) => n.startsWith(".claude")).map((n) => join(homedir(), n)).filter((d) => existsSync(join(d, "projects")));
}

function report(c: Comparison, logs: number, days: number): string {
  const list = (xs: string[]) => xs.map((x) => `  - \`${x}\``).join("\n") || "  - none";
  return [`# A classifier change, both ways: ${c.calls} background shell calls in ${logs} logs of the last ${days} days`, "",
    `- same: ${c.same.waits} waits, ${c.same.work} work`, `- cleared (work before, a wait now): ${c.cleared.count}`, list(c.cleared.examples),
    `- flipped (a wait before, work now): ${c.flipped.count}`, list(c.flipped.examples), ""].join("\n");
}

async function main(argv: string[]): Promise<number> {
  const arg = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : undefined; };
  const beforePath = arg("--before"), afterPath = arg("--after");
  if (!beforePath || !afterPath) {
    console.error("usage: --before <module exporting listens> --after <module> [--days 7] [--examples 3] [--report <file>]");
    return 2;
  }
  const out = arg("--report");
  if (out && inWorkTree(out)) {
    console.error(`refused: --report ${out} is inside a git work tree; the report holds real commands, so write it outside every repository`);
    return 2;
  }
  const load = async (p: string): Promise<Listens> => (await import(pathToFileURL(p).href)).listens;
  const [before, after] = [await load(beforePath), await load(afterPath)];
  const days = Number(arg("--days") ?? 7), logs = recentLogs(configDirs(), days);
  const commands = logs.flatMap((f) => backgroundCommands(readFileSync(f, "utf8").split("\n")));
  const c = compare(commands, before, after, Number(arg("--examples") ?? 3));
  if (out) writeFileSync(out, report(c, logs.length, days));
  console.log(JSON.stringify({ logs: logs.length, days, calls: c.calls, same: c.same, cleared: c.cleared.count, flipped: c.flipped.count }));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2)).then((code) => process.exit(code));
