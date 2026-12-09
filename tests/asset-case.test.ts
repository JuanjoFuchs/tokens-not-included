// EVERY ASSET'S NAME IS LOWERCASE, so a name the page builds from a lowercase key finds its file on any system: Windows and
// macOS forgive a wrong case and Linux serves a 404, so a mismatch shows only there. The page builds its art names from
// colony.json's keys and the roster's names, all lowercase.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const WEB = join(__dirname, "..", "web");

function names(dir: string, rel = ""): string[] {
  return readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? names(dir, `${rel}${e.name}/`) : [`${rel}${e.name}`]);
}

describe("asset names", () => {
  it.each(["art", "cast"])("web/%s: every file's path is lowercase", (folder) => {
    expect(names(join(WEB, folder)).filter((n) => n !== n.toLowerCase())).toEqual([]);
  });
  it("the keys the page builds names from are lowercase: colony.json's characters and the roster's names", () => {
    const keys = [...JSON.parse(readFileSync(join(WEB, "cast", "colony.json"), "utf8")).characters,
      ...Object.keys(JSON.parse(readFileSync(join(WEB, "cast", "roster.json"), "utf8")))];
    expect(keys.filter((k: string) => k !== k.toLowerCase())).toEqual([]);
  });
});
