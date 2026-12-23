// EVERY PLACE THE SERVER TOUCHES THE DISK OR STARTS A PROGRAM IS ON THIS LIST, WITH WHERE ITS PATH COMES FROM, because a path
// out of a log may name a network share and is looked at only through src/server/logged-path.ts. A call added anywhere in
// src/server changes its file's count and fails here, whoever adds it, so the question is asked each time: did this path
// come from a log? If it did, use logged-path.ts. If it is TNI's own, raise the count and say what it is.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..", "src", "server");
/** file: [calls, where their paths come from]. */
const OWN: Record<string, [number, string]> = {
  "agents-main.ts": [2, "its own bundle; herdr"],
  "agents.ts": [5, "the agent state document"],
  "claude-code.ts": [2, "Claude Code's session records, listed from its own folder"],
  "codex.ts": [4, "the Codex homes, and rollouts listed in them"],
  "contract-fixture.ts": [12, "the repository's fixtures"],
  "declared.ts": [4, "a logged script: each after isNetworkPath and throughLink; and the drive table's query"],
  "doclog.ts": [3, "its own log"],
  "fscache.ts": [3, "the session folders, listed"],
  "gatherer.ts": [10, "session logs listed from their folders; its own cursor"],
  "gitguard.ts": [1, "every git the server runs, in a repository gitRoot passed or on a config file it judged"],
  "held.ts": [1, "a session's log"],
  "lan.ts": [4, "its own token"],
  "logged-path.ts": [7, "THE LOGGED PATHS, each opened as `judged` returned it; and its own lstat and readlink, which open no target"],
  "main.ts": [15, "the page's files, the roster, its own bundles and logs"],
  "peer.ts": [7, "the desktop app's records, listed from its own folders"],
  "program.ts": [1, "the folders of the user's PATH"],
  "reader.ts": [10, "session logs listed from their folders; the config folders; herdr"],
  "replace-machine.ts": [1, "the process list"],
  "rules.ts": [1, "its own sources"],
  "snapshot.ts": [4, "its own snapshot"],
  "static.ts": [4, "the page's files"],
  "stream.ts": [11, "its own stream's files"],
  "text.ts": [1, "a session's log"],
  "tools.ts": [2, "the user's TNI_TOOLS file"],
  "voice.ts": [2, "Command Bridge's command"],
};

const IMPORTED = /(?:import|const)\s*\{([^}]*)\}\s*(?:from|=\s*await import\()\s*["'](?:node:)?(?:fs|fs\/promises|child_process)["']/g;
/** (these take an open file, not a path) */
const BY_HANDLE = new Set(["closeSync", "fstatSync", "ftruncateSync", "readSync", "writeSync"]);
// (a source without its comments: line ones first, since a path like `projects/*/x` in one opens no block; then block ones, so
// code after one on its line still counts)
const codeOf = (src: string): string => src.split("\n").filter((l) => !/^\s*\/\//.test(l)).map((l) => l.replace(/\s\/\/ .*$/, "")).join("\n").replace(/(^|\s)\/\*[\s\S]*?\*\//g, "$1");
/** Whether a source reaches node:fs or node:child_process any way but by naming what it takes, in an import the count reads. */
export const reachesRound = (src: string): boolean =>
  /["'`](?:node:)?(?:fs|fs\/promises|child_process)["'`]|getBuiltinModule|createRequire/.test(codeOf(src.replace(IMPORTED, "")));
/** How many times a source uses a call it imported from node:fs or node:child_process: called, or handed on. */
export function diskCalls(src: string): number {
  const names = [...src.matchAll(IMPORTED)].flatMap((m) => m[1].split(",")).map((s) => s.trim()).filter((s) => s && !s.startsWith("type "))
    .map((s) => s.split(/\s+as\s+|\s*:\s*/).at(-1)!).filter((n) => !BY_HANDLE.has(n) && !/^[A-Z]/.test(n));
  const code = codeOf(src.replace(IMPORTED, ""));
  return names.reduce((n, name) => n + (code.match(new RegExp(`(?<![.\\w])${name}\\b`, "g"))?.length ?? 0), 0);
}
const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((n) => n.endsWith(".ts")).map((n) => n.replaceAll("\\", "/"));
const read = (n: string) => readFileSync(join(SRC, n), "utf8").replaceAll("\r\n", "\n");

describe("every call that touches the disk or starts a program is reviewed", () => {
  it("each file's count is the list's: a new call says where its path comes from, and a logged one goes through logged-path.ts", () => {
    const found = Object.fromEntries(files.map((n) => [n, diskCalls(read(n))]).filter(([, n]) => n));
    expect(found).toEqual(Object.fromEntries(Object.entries(OWN).map(([n, [count]]) => [n, count])));
  });
  it("no file reaches node:fs or node:child_process a way the count can't see into", () => {
    // (voice.ts's guard is a program of its own, given to node as text: it starts and stops Command Bridge's command)
    const known = (n: string) => (n === "voice.ts" ? read(n).replace('const cp=require("child_process")', "") : read(n));
    expect(files.filter((n) => reachesRound(known(n)))).toEqual([]);
  });
  it.each(['import * as fs from "node:fs";', 'import fs from "fs";', 'const fs = await import("node:fs");', '(await import("node:fs")).statSync(p);', 'export { statSync } from "node:fs";',
    'const fs=require("fs");', 'process.getBuiltinModule("fs").statSync(p);', 'const get = createRequire(import.meta.url);'])("and one that did would be seen: %s", (line) => {
    expect(reachesRound(line)).toBe(true);
  });
  it("the count sees a call, one handed on, a renamed one and one imported late; never a comment, a handle or another's method", () => {
    const head = 'import { existsSync, readSync, statSync as st, type Stats } from "node:fs";\n';
    expect(diskCalls(head + "existsSync(p);\npaths.map(existsSync);\nst(p);")).toBe(3);
    expect(diskCalls(head + "/* why */ existsSync(p);")).toBe(1);
    expect(diskCalls(head + "// (projects/*/a.jsonl)\nexistsSync(p);\n/** why */\nst(p);")).toBe(2);
    expect(diskCalls('const { execFile } = await import("node:child_process");\nexecFile("git", [root]);')).toBe(1);
    expect(diskCalls(head + "// existsSync(p)\n/** st(p)\n * existsSync */\nreadSync(fd);\nthis.existsSync(p); // st(p)\nlet s: Stats;")).toBe(0);
  });
});
