// A restart keeps the floors: the world's memory written to disk and read back (snapshot.ts, world.ts).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AgentState } from "../src/server/agents";
import { loadSnapshot, saveSnapshot } from "../src/server/snapshot";
import { newWorldMemory, restored, snapshotOf, step } from "../src/server/world";

const docs: AgentState[] = JSON.parse(readFileSync(join(__dirname, "..", "web", "fixtures", "agents", "nineteen-floors.json"), "utf8"));
const floors = (w: ReturnType<typeof step>) => w.floors.map((f) => [f.key, f.stations.map((s) => s.key)]);
const dir = () => mkdtempSync(join(tmpdir(), "tni-snap-"));

describe("a restart keeps the floors", () => {
  it("the next document after a restart furnishes the same floors, in the same order, as without one", () => {
    const kept = newWorldMemory();
    for (const d of docs.slice(0, -1)) step(kept, d);
    const path = join(dir(), "tni-world.json");
    saveSnapshot(path, kept, docs.at(-2)!.t);
    const back = loadSnapshot(path, docs.at(-1)!.t);
    const last = docs.at(-1)!;
    expect(floors(step(back, last))).toEqual(floors(step(kept, last)));
    expect(floors(step(back, last)).length).toBeGreaterThan(10);
  });
  it("without the snapshot, the same document furnishes less: what the test above holds isn't free", () => {
    const kept = newWorldMemory();
    for (const d of docs.slice(0, -1)) step(kept, d);
    const last = docs.at(-1)!;
    expect(floors(step(newWorldMemory(), last))).not.toEqual(floors(step(kept, last)));
  });
  it("a call already counted isn't counted again after the restart", () => {
    const kept = newWorldMemory();
    for (const d of docs) step(kept, d);
    const back = restored(JSON.parse(JSON.stringify(snapshotOf(kept, docs.at(-1)!.t))), docs.at(-1)!.t)!;
    const n = (m: typeof kept) => [...m.counts.repos.values()].flatMap((r) => [...r.objects.values()]).reduce((s, th) => s + th.n, 0);
    const before = n(back);
    step(back, docs.at(-1)!);
    expect(n(back)).toBe(before);
  });
});

describe("a snapshot that can't be trusted starts empty, never a crash", () => {
  it("no file: empty, and nothing logged", () => {
    const logs: string[] = [];
    expect(loadSnapshot(join(dir(), "none.json"), 0, (s) => logs.push(s)).counts.repos.size).toBe(0);
    expect(logs).toEqual([]);
  });
  it("a corrupt file: empty, and says so", () => {
    const path = join(dir(), "tni-world.json"), logs: string[] = [];
    writeFileSync(path, '{"v":1,"t":17937');
    expect(loadSnapshot(path, 0, (s) => logs.push(s)).counts.repos.size).toBe(0);
    expect(logs.join()).toMatch(/unreadable/);
  });
  it("the wrong shape, or older than a week: empty, and says so", () => {
    const path = join(dir(), "tni-world.json"), logs: string[] = [];
    writeFileSync(path, JSON.stringify({ v: 1, t: 0, repos: "x" }));
    expect(loadSnapshot(path, 0, (s) => logs.push(s)).counts.repos.size).toBe(0);
    const kept = newWorldMemory();
    step(kept, docs[0]);
    saveSnapshot(path, kept, docs[0].t);
    expect(loadSnapshot(path, docs[0].t + 8 * 24 * 3600, (s) => logs.push(s)).counts.repos.size).toBe(0);
    expect(logs.length).toBe(2);
  });
  it("is written whole: no temp file left behind", () => {
    const path = join(dir(), "tni-world.json");
    saveSnapshot(path, newWorldMemory(), 1);
    expect(existsSync(`${path}.tmp`)).toBe(false);
    expect(JSON.parse(readFileSync(path, "utf8")).v).toBe(1);
  });
  it("a write that fails part way leaves the last snapshot whole (written beside it, then renamed over)", () => {
    const path = join(dir(), "tni-world.json"), kept = newWorldMemory();
    step(kept, docs[0]);
    saveSnapshot(path, kept, docs[0].t);
    const before = readFileSync(path, "utf8");
    mkdirSync(`${path}.tmp`);                          // (the write beside it can't happen)
    expect(() => saveSnapshot(path, newWorldMemory(), docs[0].t + 1)).toThrow();
    expect(readFileSync(path, "utf8")).toBe(before);
  });

  // A `slots` entry that wasn't an array passed, then every document threw in assignSlots
  const good = () => { const m = newWorldMemory(); for (const d of docs) step(m, d); return JSON.parse(JSON.stringify(snapshotOf(m, docs.at(-1)!.t))); };
  const t = docs.at(-1)!.t;
  const broken: [string, (s: any) => void][] = [
    ["a slots entry that isn't an array", (s) => { s.slots[0][1] = "x"; }],
    ["a slot that isn't a key", (s) => { s.slots[0][1] = [3]; }],
    ["an order entry that isn't a floor's key", (s) => { s.order = [1]; }],
    ["a station's score that isn't a number", (s) => { s.repos[0][1].objects[0].f = "high"; }],
    ["a station's shares that aren't counts", (s) => { s.repos[0][1].objects[0].shares = { a: "x" }; }],
    ["a station with no kind", (s) => { delete s.repos[0][1].objects[0].kind; }],
    ["a counted call's time that isn't a number", (s) => { s.counted[0][1] = null; }],
  ];
  for (const [what, spoil] of broken) {
    it(`${what}: empty, and the next document steps`, () => {
      const s = good();
      spoil(s);
      expect(restored(s, t)).toBeNull();
      const path = join(dir(), "tni-world.json"), logs: string[] = [];
      writeFileSync(path, JSON.stringify(s));
      const mem = loadSnapshot(path, t, (l) => logs.push(l));
      expect(() => step(mem, docs.at(-1)!)).not.toThrow();
      expect(logs.length).toBe(1);
    });
  }
  it("one dated after now: empty", () => {
    expect(restored(good(), t)).not.toBeNull();
    expect(restored({ ...good(), t: t + 3600 }, t)).toBeNull();
  });
});
