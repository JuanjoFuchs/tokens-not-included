// A STAND-IN `herdr` FOR A TEST OR A RIG, ON ANY SYSTEM. TNI runs herdr without a shell, so on Windows only an .exe answers
// to the bare name: the stand-in there is node's own executable as herdr.exe, and a preload, given to every node child by
// NODE_OPTIONS, that runs `body` only when the process is herdr.exe and leaves any other node alone. The executable is a
// hard link, never a fresh copy per run: a new 80 MB executable is scanned as it starts, which blocked the gatherer's thread
// for seconds. A link can't cross volumes, so with `cache` (a folder on the stand-in's own volume) node is copied there once,
// scanned once, and every run links to that copy; `how` says which happened ("linked", "linked from the cache", "copied").
// Elsewhere a script with its own first line runs without a shell, so the stand-in is one that runs `body` in node.
// `body` is CommonJS run with herdr's own arguments from process.argv[2] on every system (`pane list` is
// process.argv.slice(2)), and must end the process itself.
//
//     node scripts/herdr_standin.mjs <dir> <body file> [<cache dir>]   prints {"dir", "env", "how"}: put dir first on the
//     child's PATH and add env
import { chmodSync, copyFileSync, existsSync, linkSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** node's executable as `to`: a link to node itself, else a link to a copy kept in `cache` (made once, for this node), else
 *  a copy. */
function placeNode(to, cache) {
  try { linkSync(process.execPath, to); return "linked"; } catch { /* (another volume) */ }
  if (cache) {
    mkdirSync(cache, { recursive: true });
    // (one copy per node build: its size and time in the name, so a node upgraded in place is copied again)
    const st = statSync(process.execPath), kept = join(cache, `node-${st.size}-${Math.floor(st.mtimeMs)}.exe`);
    if (!existsSync(kept)) copyFileSync(process.execPath, kept);
    try { linkSync(kept, to); return "linked from the cache"; } catch { /* (the cache on yet another volume) */ }
  }
  copyFileSync(process.execPath, to);
  return "copied";
}

/** Makes the stand-in in `dir`; returns `dir` (first on the child's PATH), the variables the child needs beside it, and
 *  how the executable was placed. */
export function herdrStandIn(dir, body, { cache, platform = process.platform } = {}) {
  mkdirSync(dir, { recursive: true });
  const script = join(dir, "herdr-body.cjs");
  if (platform === "win32") {
    const how = placeNode(join(dir, "herdr.exe"), cache);
    // (blocking, before node goes on to load herdr's first argument as a script. By then node has already made that
    // argument an absolute path, `pane` into `<cwd>\pane`, so its name is taken back first, and the arguments are laid out
    // as on every other system: herdr's own from process.argv[2])
    writeFileSync(script, `if (require("path").basename(process.execPath).toLowerCase() === "herdr.exe") { `
      + `process.argv = [process.argv[0], "herdr", require("path").basename(process.argv[1] ?? ""), ...process.argv.slice(2)]; ${body} }\n`);
    // (quoted, so a path with a space in it holds: NODE_OPTIONS splits on spaces outside quotes)
    return { dir, env: { NODE_OPTIONS: `--require="${script.replaceAll("\\", "/")}"` }, how };
  }
  writeFileSync(script, `${body}\n`);
  writeFileSync(join(dir, "herdr"), `#!/bin/sh\n"${process.execPath}" "${script}" "$@"\nexit $?\n`);
  chmodSync(join(dir, "herdr"), 0o755);
  return { dir, env: {}, how: "script" };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [dir, bodyFile, cache] = process.argv.slice(2);
  if (!dir || !bodyFile) {
    console.error("usage: node scripts/herdr_standin.mjs <dir> <body file> [<cache dir>]");
    process.exit(2);
  }
  console.log(JSON.stringify(herdrStandIn(dir, readFileSync(bodyFile, "utf8"), { cache })));
}
