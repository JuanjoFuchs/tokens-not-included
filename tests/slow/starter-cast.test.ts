// WHAT NPM PACKS OF THE CAST (JJ: "somebody using TNI would definitely want the high resolution art." · "I would start with
// four."): every character's base sheets, and the HD sprites of the starter four package.json's `files` lets in, no other
// character's. Asked of npm itself (`npm pack --dry-run`, no build, nothing written), since `files` is npm's to read: a
// pattern that let nothing back in, or everything, reads the same to a test of the list alone.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const starters = (JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")).files as string[])
  .filter((f) => f.startsWith("web/cast/hd/")).map((f) => f.slice("web/cast/hd/".length)).sort();

describe("the package, as npm packs it", () => {
  const r = spawnSync("npm", ["pack", "--dry-run", "--ignore-scripts", "--json"], { cwd: REPO, encoding: "utf8", shell: true, maxBuffer: 1 << 26 });
  const packed = r.status === 0 ? (JSON.parse(r.stdout)[0].files as { path: string }[]).map((f) => f.path) : [];
  const hd = packed.filter((p) => p.startsWith("web/cast/hd/"));

  it("npm lists it", () => expect(r.status, r.stderr).toBe(0));
  it("carries HD sprites for the starter four and for nobody else", () => {
    expect(starters).toHaveLength(4);
    expect([...new Set(hd.map((p) => p.split("/")[3]))].sort()).toEqual(starters);
  });
  it("every HD file the repo has of each of the four, none left behind", () => {
    for (const s of starters) {
      const own = readdirSync(join(REPO, "web", "cast", "hd", s)).map((f) => `web/cast/hd/${s}/${f}`).sort();
      expect(hd.filter((p) => p.startsWith(`web/cast/hd/${s}/`)).sort(), s).toEqual(own);
    }
  });
  it("and every character's base sheets, the four's and the others'", () => {
    const cast = JSON.parse(readFileSync(join(REPO, "web", "cast", "colony.json"), "utf8")).characters as string[];
    expect(cast.length).toBeGreaterThan(4);
    for (const c of cast) expect(packed, c).toContain(`web/cast/char-${c}.webp`);
  });
});
