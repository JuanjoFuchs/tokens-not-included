// A FILE TSC DOESN'T CHECK STILL NAMES NOTHING IT DOESN'T HAVE (found in the integration's colony.ts merge,
// "union complete by tsc with nocheck lifted"). colony.ts is @ts-nocheck, so a merge that drops an import, or a
// rename that misses a use, compiles and only fails in the page, at the line that runs it. Each @ts-nocheck file under src/
// is compiled here as tsc would with the pragma lifted, keeping only "cannot find name" (TS2304, TS2552, TS18004): its types stay
// unchecked, as the pragma asks, but a name it uses must exist.
//
// Through tsc's command line: this repo's TypeScript is 7, the native compiler, which has no JavaScript API. So src/ is
// copied to a throwaway folder inside the repo (node_modules resolves from there), the file lifted in the copy, and tsc
// compiles that one file with the repo's own options.
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");
// (its launcher by path: the package's exports don't name bin/tsc)
const TSC = join(dirname(createRequire(join(ROOT, "package.json")).resolve("typescript/package.json")), "bin", "tsc");
// (a name used as an object's shorthand, `{ name }`, has an error of its own, TS18004)
const UNRESOLVED = /\((\d+),\d+\): error TS(?:(?:2304|2552): Cannot find name|18004: No value exists in scope for the shorthand property) '([^']+)'/;
mkdirSync(join(ROOT, ".vitest", "tmp"), { recursive: true });
const made: string[] = [];
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

/** The names `file` (under src/) uses that nothing declares or imports, as "name (line n)", with its text `text`, the
 *  @ts-nocheck lifted. */
function unresolved(file: string, text: string): string[] {
  const dir = mkdtempSync(join(ROOT, ".vitest", "tmp", "names-"));
  made.push(dir);
  cpSync(join(ROOT, "src"), join(dir, "src"), { recursive: true });
  const rel = relative(ROOT, file);
  writeFileSync(join(dir, rel), text.replace(/^\/\/ @ts-nocheck.*$/m, ""));
  const { compilerOptions } = JSON.parse(readFileSync(join(ROOT, "tsconfig.json"), "utf8"));
  writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions, files: [rel.replace(/\\/g, "/")] }));
  const r = spawnSync(process.execPath, [TSC, "-p", join(dir, "tsconfig.json"), "--pretty", "false"], { cwd: dir, encoding: "utf8", timeout: 120_000 });
  if (r.error) throw r.error;
  const mine = rel.replace(/\\/g, "/");
  return (r.stdout + r.stderr).split(/\r?\n/).filter((l) => l.replace(/\\/g, "/").startsWith(mine))
    .map((l) => UNRESOLVED.exec(l)).filter((m): m is RegExpExecArray => !!m).map((m) => `${m[2]} (line ${m[1]})`);
}

const nocheck = ["web", "server"].flatMap((d) => readdirSync(join(ROOT, "src", d)).filter((f) => f.endsWith(".ts")).map((f) => join(ROOT, "src", d, f)))
  .filter((p) => readFileSync(p, "utf8").includes("@ts-nocheck"));
const COLONY = join(ROOT, "src", "web", "colony.ts");

describe("a file tsc doesn't check uses only names it has", { timeout: 120_000 }, () => {
  it("has colony.ts among them", () => expect(nocheck).toContain(COLONY));
  for (const p of nocheck) it(p.split(/[\\/]/).slice(-2).join("/"), () => expect(unresolved(p, readFileSync(p, "utf8"))).toEqual([]));
  // the plant this check exists for: a merge's import block that lost a name its body uses (the integration's union)
  it("is red when an import the body uses is dropped", () => {
    const text = readFileSync(COLONY, "utf8");
    const dropped = text.replace(/^import \{ LookBook \} from "\.\/looks";\r?\n/m, "");
    expect(dropped).not.toBe(text);
    expect(unresolved(COLONY, dropped).some((u) => u.startsWith("LookBook "))).toBe(true);
  });
  it("is red when a name that isn't there is used as an object's shorthand", () => {
    const text = readFileSync(COLONY, "utf8");
    expect(unresolved(COLONY, `${text}\nexport const planted = () => ({ notInReach });\n`).some((u) => u.startsWith("notInReach "))).toBe(true);
  });
});
