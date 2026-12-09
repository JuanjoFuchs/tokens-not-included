// Spec 005, the gaps after stage 1 (review): a first look at a session reads it by time, from its first record
// inside the totals' window, however far back and however long its lines. Two logs bigger than the old limits: one whose
// record at the old tail's start runs past 1 MB (the look-ahead that then skipped the log whole), and one with more than
// 8 MB inside the window (the tail that then cut it short; fleet.py's is 6 MB). Slow tier: each writes megabytes.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { Gatherer } from "../../src/server/gatherer";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCRATCH = join(REPO, ".vitest", "tmp");
mkdirSync(SCRATCH, { recursive: true });
const homes: string[] = [];
afterAll(() => { for (const h of homes) rmSync(h, { recursive: true, force: true, maxRetries: 5 }); });

const iso = (agoS: number) => new Date(Date.now() - agoS * 1000).toISOString();
const read = (id: string, path: string, agoS: number) =>
  JSON.stringify({ type: "assistant", timestamp: iso(agoS), message: { content: [{ type: "tool_use", id, name: "Read", input: { file_path: path } }] } });
const result = (id: string, agoS: number, chars: number) =>
  JSON.stringify({ type: "user", timestamp: iso(agoS), message: { content: [{ type: "tool_result", tool_use_id: id, content: "x".repeat(chars) }] } });

/** A home with one session log of these records, and a gatherer over it with the default 24 h window, caught up. */
async function gather(records: string[]) {
  const home = mkdtempSync(join(SCRATCH, "firstlook-")), proj = join(home, "projects", "p");
  homes.push(home);
  mkdirSync(proj, { recursive: true });
  writeFileSync(join(proj, "s1.jsonl"), records.join("\n") + "\n");
  const g = new Gatherer({ configDirs: [home], stateDir: join(home, "state") });
  for (let i = 0; !g.caughtUp && i < 50; i++) await g.step(Date.now() / 1000);
  return g.entities(Date.now() / 1000).agents.find((a) => a.id === "s1");
}

describe("a first look reads by time (spec 005 gaps)", { timeout: 60_000 }, () => {
  it("a record over 1 MB where the old 8 MB tail began: the log is read, not skipped", async () => {
    // 10 MB of one record, 30 h old, then five reads 2 h old: the old tail began 2 MB into that record, 8 MB from its end
    const e = await gather([read("toolu_old", "D:/r/old.md", 48 * 3600), result("toolu_old", 48 * 3600, 100),
      result("toolu_big", 30 * 3600, 10_000_000),
      ...[1, 2, 3, 4, 5].flatMap((i) => [read(`toolu_${i}`, `D:/r/f${i}.md`, 2 * 3600 - i), result(`toolu_${i}`, 2 * 3600 - i, 10)])]);
    expect(Object.keys(e?.files ?? {}).sort()).toEqual([1, 2, 3, 4, 5].map((i) => `D:\\r\\f${i}.md`));
  });

  it("more than 8 MB inside the window: every call in it counts, none before it", async () => {
    // 25 reads 2 h old with 400 KB results (10 MB), after 3 reads 2 days old
    const e = await gather([...[1, 2, 3].flatMap((i) => [read(`toolu_o${i}`, `D:/r/old${i}.md`, 2 * 86400), result(`toolu_o${i}`, 2 * 86400, 100)]),
      ...Array.from({ length: 25 }, (_, i) => [read(`toolu_${i}`, `D:/r/f${i}.md`, 2 * 3600 - i), result(`toolu_${i}`, 2 * 3600 - i, 400_000)]).flat()]);
    expect(Object.keys(e?.files ?? {}).length).toBe(25);
    expect(Object.values(e?.files ?? {}).every((f) => f.read === 1 && f.chars === 400_000)).toBe(true);
  });
});
