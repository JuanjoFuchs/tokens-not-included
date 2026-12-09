// THE GATHERER'S OWN TALLIES (gatherer.ts, tallies.ts): its start replays the kept stream, and counts each station and run in
// that same pass, so a server takes them from /tallies and never reads the week itself. And WHO IS WHO comes first: the
// last run's names (agents-main.ts reads them before its entities.json gives way to the start's marker), so a session's
// calls before its name record count for its name, as a server's own counter did from the snapshot it read before its
// replay; without them those calls count as "other", and every share bar's colour changes.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Gatherer, namesKnown } from "../src/server/gatherer";

const ROOT = "D:/dev/repo/";
const files = (p: string) => (p.startsWith(ROOT) ? { repo: "repo", note: null, rel: p.slice(ROOT.length) } : { repo: null, note: null });
const NOW = Date.now() / 1000 - 60;
const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
// (s1's calls carry no name: its name record comes later in its log, after the window kept)
const read = (seq: number, file: string) => ({ seq, t: NOW + seq, harness: "claude-code", schema: 1, agent: "s1", name: null, parent: null, kind: "call",
  tool: "Read", op: "read", path: `${ROOT}${file}`, cmd: null, sub: null, runs: [], chars: 1, call: `c${seq}`, bg: false });

/** A state folder whose kept stream is today's day file of `evs`. */
function kept(evs: object[]): string {
  const dir = mkdtempSync(join(tmpdir(), "tni-gatherer-tallies-"));
  mkdirSync(join(dir, "events"), { recursive: true });
  writeFileSync(join(dir, "events", `${day(new Date(NOW * 1000))}.jsonl`), evs.map((e) => JSON.stringify(e)).join("\n") + "\n");
  return dir;
}
const shares = (g: Gatherer) => g.tallies.doc().repos.flatMap(([, r]) => r.objects.map((th) => [th.id, th.shares]));

describe("the gatherer's tallies", () => {
  it("its start replay counts the kept stream into them", () => {
    const g = new Gatherer({ configDirs: [], stateDir: kept([read(1, "src/a.ts"), read(2, "src/b.ts"), read(3, "src/b.ts")]), files });
    const doc = g.tallies.doc();
    expect(doc.seq).toBe(3);
    expect(doc.repos.flatMap(([, r]) => r.objects.map((th) => [th.id, th.n])).sort()).toEqual([["src/a.ts", 1], ["src/b.ts", 2]]);
  });
  it("with who the last run knew, a session's calls before its name record count for its name; without, as other", () => {
    const evs = [read(1, "src/a.ts")];
    expect(shares(new Gatherer({ configDirs: [], stateDir: kept(evs), files, names: [{ id: "s1", name: "vega", parent: null }] }))).toEqual([["src/a.ts", { vega: 1 }]]);
    expect(shares(new Gatherer({ configDirs: [], stateDir: kept(evs), files }))).toEqual([["src/a.ts", { other: 1 }]]);
  });
  // (a start after one that died while rebuilding: entities.json holds only the marker, so nobody is named first; the name
  // later in the kept stream still takes over the calls before it)
  it("with nobody named first, a name later in the kept stream takes over the session's calls before it", () => {
    const evs = [read(1, "src/a.ts"), { ...read(2, "src/b.ts"), name: "vega" }];
    expect(shares(new Gatherer({ configDirs: [], stateDir: kept(evs), files, names: [] })).sort()).toEqual([["src/a.ts", { vega: 1 }], ["src/b.ts", { vega: 1 }]]);
  });
});

describe("who the last run knew, from its entities document", () => {
  const doc = (body: string) => { const d = mkdtempSync(join(tmpdir(), "tni-names-")); writeFileSync(join(d, "entities.json"), body); return join(d, "entities.json"); };
  it("each agent with its name and who launched it", () => {
    expect(namesKnown(doc(JSON.stringify({ schema: 1, agents: [{ id: "s1", name: "vega", parent: null }, { id: "a1", name: null, parent: "s1" }] }))))
      .toEqual([{ id: "s1", name: "vega", parent: null }, { id: "a1", name: null, parent: "s1" }]);
  });
  it("nobody from the start's rebuilding marker, a file that isn't there, or one that doesn't read", () => {
    expect(namesKnown(doc(JSON.stringify({ schema: 1, status: "rebuilding", progress: 0 })))).toEqual([]);
    expect(namesKnown(join(tmpdir(), "tni-no-such-folder", "entities.json"))).toEqual([]);
    expect(namesKnown(doc("{ not json"))).toEqual([]);
  });
});
