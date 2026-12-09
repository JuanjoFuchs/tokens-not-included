// THE FAST TESTS THAT START PYTHON RUN IN THEIR OWN TIER, A FEW AT A TIME, AFTER THE REST (the seven
// Python-spawning files as their own vitest project, few workers, after the parallel batch). Every hook red then was one
// of these files timing out at 20 or 30 s (art-provenance, ac11-contract, truth-context-miss, power-size and the rest), while
// each passed alone in seconds: a Python process started beside ~95 parallel test files, the hook at below-normal priority
// and an antivirus scanning, waited longer for a core than its whole run takes alone. Which files they are is read from the files
// themselves, so a new one joins the tier by what it does, not by a list kept by hand.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** A test file starts Python: spawn, spawnSync, execFile or execFileSync of `PYTHON` (./python.ts) or of `python` by name,
 *  or exec or execSync of a command line that starts with it (agents-check-jumps and loop-body, among others, start it by
 *  execFileSync). */
export const STARTS_PYTHON = /\b(spawn|spawnSync|execFile|execFileSync)\(\s*(?:PYTHON\b|["']python3?["'])|\bexec(Sync)?\(\s*["'`]python3?\b/;

/** A start of Python by a name of its own instead of `PYTHON`, which macOS and most Linux would not find. */
export const BARE_PYTHON = /\b(spawn|spawnSync|execFile|execFileSync)\(\s*["']python3?["']|\bexec(Sync)?\(\s*["'`]python3?\b/;

/** The fast tier's files that start Python, as `tests/<name>`, sorted. */
export function pythonFiles(repo: string): string[] {
  const dir = join(repo, "tests");
  return readdirSync(dir).filter((n) => n.endsWith(".test.ts") && STARTS_PYTHON.test(readFileSync(join(dir, n), "utf8")))
    .map((n) => `tests/${n}`).sort();
}

/** How many of them run at once: two, so each Python start has a core while the next waits (the machine's other work
 *  keeps the rest). */
export const PYTHON_WORKERS = 2;
