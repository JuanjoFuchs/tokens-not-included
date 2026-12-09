// THE SHARED FIXTURE FOR /entities?since=<seq>: a snapshot at s1, the delta from s1 to s2, and the snapshot at s2, made by
// the gatherer's own book (src/server/entities-delta.ts) from made-up agents, so Command Bridge's merge test reads exactly
// what the gatherer answers and the two sides can't drift. Made-up, so no real path, name or command leaves this repo.
// Between s1 and s2: a lead's sub-agent works (its record and its lead's totals change), one agent leaves, one arrives,
// one that left before s1 is still gone, one is unchanged.
//   npx tsx scripts/entities_delta_fixture.ts [--out tests/fixtures/entities-delta]   (--check: compare, write nothing)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deltaText, EntityBook } from "../src/server/entities-delta.js";
import type { EntitiesDoc, Entity } from "../src/server/contract.js";

const T0 = 1584172800;   // (on the fixtures' clock, a 2020 Saturday: tests/fixture-times.test.ts)
const entity = (id: string, started: number, over: Partial<Entity> = {}): Entity => ({
  id, harness: "claude", name: null, parent: null, type: null, desc: null, started, ended: null, state: "idle", since: started,
  open: true, last: null, files: {}, commands: {}, commits: 0, last_commit: null, commit_dirs: {}, open_calls: [], context: null, ...over,
});
const file = (t: number, edit = 1) => ({ read: 1, edit, write: 0, t, chars: 120 * edit, last_op: "edit" as const });
const cmd = (t: number, n = 1) => ({ cmd: "git", sub: "status", n, t, in_chars: 20 * n, out_chars: 400 * n });

const lead1 = entity("lead-1", T0, { name: "alpha", files: { "src/a.ts": file(T0 + 10) }, commands: { "git status": cmd(T0 + 11) } });
const sub1 = entity("sub-1", T0 + 5, { parent: "lead-1", type: "general-purpose", desc: "read the tests", files: { "src/a.ts": file(T0 + 10) } });
const lead2 = entity("lead-2", T0 + 1, { name: "beta", state: "working", since: T0 + 20,
  open_calls: [{ call: "c1", tool: "Bash", cmd: "npx", sub: "vitest", t: T0 + 20, bg: false }] });
const leaving = entity("lead-3", T0 + 2, { name: "gamma", ended: T0 + 30, open: false });
const gone = entity("lead-0", T0 - 100, { name: "delta" });
const arriving = entity("lead-4", T0 + 40, { name: "epsilon" });

const doc = (seq: number, t: number, agents: Entity[]): EntitiesDoc =>
  ({ schema: 1, t, seq, oldest: T0 - 3600, window_s: 86400, terminals: ["alpha", "beta"], agents });

const s0 = doc(100, T0 + 30, [gone, lead1, lead2, leaving, sub1]);
const s1 = doc(104, T0 + 31, [lead1, lead2, leaving, sub1]);
const sub1b = { ...sub1, state: "working" as const, since: T0 + 45, files: { "src/a.ts": file(T0 + 10), "src/b.ts": file(T0 + 46) } };
const lead1b = { ...lead1, files: { "src/a.ts": file(T0 + 10), "src/b.ts": file(T0 + 46) } };
const s2 = doc(111, T0 + 47, [lead1b, lead2, sub1b, arriving]);

const book = new EntityBook("1234-1584172800000");
book.publish(s0);
const p1 = book.publish(s1);
const p2 = book.publish(s2);
const files = { "s1.json": p1.text, "delta.json": deltaText(p2.index, String(s1.seq), book.run)!, "s2.json": p2.text };

const args = process.argv.slice(2), out = args.includes("--out") ? args[args.indexOf("--out") + 1] : "tests/fixtures/entities-delta";
if (args.includes("--check")) {
  const stale = Object.entries(files).filter(([n, text]) => { try { return readFileSync(join(out, n), "utf8") !== `${text}\n`; } catch { return true; } });
  console.log(JSON.stringify({ out, stale: stale.map(([n]) => n) }));
  process.exit(stale.length ? 1 : 0);
}
mkdirSync(out, { recursive: true });
for (const [n, text] of Object.entries(files)) writeFileSync(join(out, n), `${text}\n`);
console.log(JSON.stringify({ out, files: Object.keys(files) }));
