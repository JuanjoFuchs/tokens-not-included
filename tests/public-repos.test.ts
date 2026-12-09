// THE DEMO SHOWS THE OWNER'S PUBLIC REPOS, AND ONLY THOSE (JJ: "not to show a shop but instead to show my public repos").
// One list, web/fixtures/public-repos.txt, that the demo's generators and the overlay scenes' test read. A release review once
// had the demo's repos bulk-renamed to invented names, and the rename rewrote the overlay test's own list too, so it stayed
// green: this test pins the list by its hash, which no text rename can follow, and asks the demo's files both ways.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { PUBLIC_REPOS_FILE as LIST, publicRepos, READS_LIST, REFUSES_OFF_LIST } from "./public-repos";

const ROOT = join(__dirname, "..");
const DEMO = join(ROOT, "web", "fixtures", "demo");

const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : /\.jsonl?$/.test(n) ? [p] : [];
});

describe("the demo's repos are the owner's public repos", () => {
  it("the list is the ruled one, unchanged (a changed list is a deliberate edit of this hash, on the owner's word)", () => {
    const text = readFileSync(LIST, "utf8").replace(/\r\n/g, "\n");
    expect(createHash("sha256").update(text).digest("hex")).toBe("b097408e742e767f2957d062570441cdc67e06bc186b5351a17db686c9f1d658");
    expect(publicRepos()).toHaveLength(7);
  });
  it("every repo a demo file names is on the list", () => {
    const listed = new Set(publicRepos()), named = new Map<string, string>();
    const all = files(DEMO);
    expect(all.length).toBeGreaterThan(20);   // (a scan of nothing finds nothing)
    for (const f of all) for (const m of readFileSync(f, "utf8").matchAll(/"repo": ?"([^"]+)"/g)) if (!named.has(m[1])) named.set(m[1], f);
    expect([...named.keys()].filter((r) => !listed.has(r))).toEqual([]);
    expect(named.size).toBeGreaterThan(3);
  });
  it("every listed repo still stands in the demo under its own name", () => {
    const text = files(DEMO).map((f) => readFileSync(f, "utf8")).join("\n");
    expect(publicRepos().filter((r) => !text.includes(`"repo": "${r}"`) && !text.includes(`D:/dev/${r}/`))).toEqual([]);
  });
  it("the demo's generators name no repo off the list", () => {
    // (the generator of an earlier recording's scenes stays out of the public copy, and its own case goes with it)
    const src = readFileSync(join(ROOT, "scripts", "overlay_world.py"), "utf8");
    expect(src).toMatch(READS_LIST);
    expect(src).toMatch(REFUSES_OFF_LIST);
    expect(new Set(publicRepos()).has("tokens-not-included")).toBe(true);
  });
});
