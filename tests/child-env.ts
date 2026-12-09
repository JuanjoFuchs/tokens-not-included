// WHAT A TEST'S CHILD PROCESS GETS, ON ANY SYSTEM: a PATH that holds the system's own folder and nothing a developer
// installed (no real `command-bridge`, no `herdr`, no `git` of the user's), and stand-in commands a test puts first on
// it. A harness that wrote `C:\Windows\System32` and a `.cmd` file tested nothing anywhere else: the gatherer looks for
// `command-bridge` there, with no extension, and never found the stand-in.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { delimiter, join } from "node:path";

const WIN = process.platform === "win32";
const SYSROOT = process.env.SystemRoot ?? "C:\\Windows";

/** The system's own folders for a child's PATH, after any folder of the test's (`first`). */
export const childPath = (...first: string[]): string =>
  [...first, ...(WIN ? [`${SYSROOT}\\System32`] : ["/usr/bin", "/bin"])].join(delimiter);

/** The variables every child is given beside its own: that PATH, and `home` as the user's folder. */
export const childEnv = (home: string, ...first: string[]): Record<string, string> =>
  ({ PATH: childPath(...first), ...(WIN ? { SystemRoot: SYSROOT } : {}), USERPROFILE: home, HOME: home });

/** A command named `name` in `dir` that runs the node script `script` with its arguments: a `.cmd` on Windows, a shell script elsewhere.
 * The script runs as the shell's child, never in its place, so a caller that must stop the whole tree is tested on one. */
export function standIn(dir: string, name: string, script: string): string {
  mkdirSync(dir, { recursive: true });
  if (WIN) writeFileSync(join(dir, `${name}.cmd`), `@"${process.execPath}" "${script}" %*\r\n`);
  else {
    writeFileSync(join(dir, name), `#!/bin/sh\n"${process.execPath}" "${script}" "$@"\nexit $?\n`);
    chmodSync(join(dir, name), 0o755);
  }
  return dir;
}

/** A command named `name` in `dir` that never answers and never ends by itself, and can be asked whether it is running:
 * it listens on a port of its own and writes which, so a connection to that port is accepted for exactly as long as the
 * process lives. The same on every system (a list of the machine's processes is a different program on each), and a busy
 * process still accepts. `state`: "not started" until it has said its port, then "alive" or "gone". */
export function hungStandIn(dir: string, name: string): { dir: string; state: () => Promise<"not started" | "alive" | "gone"> } {
  mkdirSync(dir, { recursive: true });
  const script = join(dir, "hang.cjs"), at = join(dir, "port");
  writeFileSync(script, `const s = require("net").createServer().listen(0, "127.0.0.1", () => require("fs").writeFileSync(${JSON.stringify(at)}, String(s.address().port)));\n`);
  standIn(dir, name, script);
  const state = (): Promise<"not started" | "alive" | "gone"> => new Promise((ok) => {
    if (!existsSync(at) || !readFileSync(at, "utf8")) { ok("not started"); return; }
    const c = connect(Number(readFileSync(at, "utf8")), "127.0.0.1");
    c.once("connect", () => { c.destroy(); ok("alive"); }).once("error", () => ok("gone"));
  });
  return { dir, state };
}

/** A `command-bridge` in `dir` whose `status` says, after `seconds`, that Command Bridge is at `url`: the one line the
 * server's search reads. Node keeps the delay to the tenth of a second on every system, so a test can set it on either
 * side of a deadline. Returns `dir`, for `childPath`. It also writes how long it waited, by its own clock from its own
 * start, to `waited-ms` in `dir`: a timer never fires early, so that holds the delay whatever the machine's load, where a
 * test's clock also counts the process's start. */
export function bridgeStandIn(dir: string, url: string, seconds: number): string {
  mkdirSync(dir, { recursive: true });
  const script = join(dir, "find.cjs");
  writeFileSync(script, `const t0 = performance.now();\n`
    + `setTimeout(() => { require("node:fs").writeFileSync(${JSON.stringify(join(dir, "waited-ms"))}, String(performance.now() - t0)); `
    + `console.log(JSON.stringify({ url: ${JSON.stringify(url)} })); }, ${Math.round(seconds * 1000)});\n`);
  return standIn(dir, "command-bridge", script);
}
