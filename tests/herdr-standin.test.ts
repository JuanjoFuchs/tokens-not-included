// THE STAND-IN HERDR (scripts/herdr_standin.mjs), RUN AS TNI RUNS HERDR: by its bare name, with no shell, from the first
// folder on PATH. Its body sees herdr's own arguments from process.argv[2] on every system: on Windows node has already
// made the first one an absolute path before the preload runs, and a body that looked for "pane" found nothing and
// answered nothing, so a scene that needed herdr's word never got it.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-ignore (a plain module the browser check runs with node too, no types of its own)
import { herdrStandIn } from "../scripts/herdr_standin.mjs";

describe("the stand-in herdr", () => {
  it("answers by its bare name with no shell, and its body reads herdr's own arguments from argv[2]", () => {
    const dir = mkdtempSync(join(tmpdir(), "tni-herdr-standin-"));
    const made = herdrStandIn(join(dir, "bin"), `process.stdout.write(JSON.stringify(process.argv.slice(2))); process.exit(0);`,
      { cache: join(dir, "cache") });
    // (run from another folder, so a first argument made absolute would name that folder)
    const out = execFileSync("herdr", ["pane", "list"], { cwd: dir, encoding: "utf8", timeout: 20_000,
      env: { ...process.env, ...made.env, PATH: [made.dir, process.env.PATH ?? ""].join(delimiter) } });
    expect(JSON.parse(out)).toEqual(["pane", "list"]);
  });
  it("leaves any other node alone: a plain node run beside it runs its own script", () => {
    const dir = mkdtempSync(join(tmpdir(), "tni-herdr-standin-"));
    const made = herdrStandIn(join(dir, "bin"), `process.stdout.write("herdr"); process.exit(0);`, { cache: join(dir, "cache") });
    const own = join(dir, "own.js");
    writeFileSync(own, `process.stdout.write("own");`);
    const out = execFileSync(process.execPath, [own], { encoding: "utf8", timeout: 20_000, env: { ...process.env, ...made.env } });
    expect(out).toBe("own");
  });
});
