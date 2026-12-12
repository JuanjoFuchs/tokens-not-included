// /entities?since=<seq>&run=<run>: only the records changed after that seq, whole, and the ids gone after it; the whole
// document for a run or a seq it can't answer (src/server/entities-delta.ts). The rule tested here: a reader holding the
// snapshot at any seq this run published, given the delta from it, ends with the current snapshot, record for record.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { deltaText, EntityBook, indexText, published } from "../src/server/entities-delta";
import { entitiesAnswer } from "../src/server/entities-answer";
import { check } from "./schema-check";
import type { EntitiesDoc, Entity } from "../src/server/contract";

const RUN_ID = "1234-1584172800000";
const entity = (id: string, started: number, over: Partial<Entity> = {}): Entity => ({
  id, harness: "claude", name: null, parent: null, type: null, desc: null, started, ended: null, state: "idle", since: started,
  open: true, last: null, files: {}, commands: {}, commits: 0, last_commit: null, commit_dirs: {}, open_calls: [], context: null, held: null, ...over,
});
const doc = (seq: number, agents: Entity[], t = 1000 + seq): EntitiesDoc =>
  ({ schema: 1, t, seq, oldest: 1, window_s: 86400, terminals: null, held_rev: "a", agents });

/** What a reader does with a delta: each changed record replaces its id's, each gone id leaves, the head is the delta's;
 *  the records in the snapshot's own order (started, then id). */
function apply(held: EntitiesDoc, delta: any): EntitiesDoc {
  const by = new Map(held.agents.map((a) => [a.id, a]));
  for (const id of delta.gone) by.delete(id);
  for (const a of delta.changed) by.set(a.id, a);
  const agents = [...by.values()].sort((a, b) => a.started - b.started || (a.id < b.id ? -1 : 1));
  return { schema: delta.schema, t: delta.t, seq: delta.seq, oldest: delta.oldest, window_s: delta.window_s, terminals: delta.terminals, held_rev: delta.held_rev, agents };
}
const since = (index: Parameters<typeof deltaText>[0], s: number | string, run: string | null = RUN_ID) => deltaText(index, String(s), run);
const parsed = (index: Parameters<typeof deltaText>[0], s: number | string) => JSON.parse(since(index, s)!);

// a run of snapshots: a record changes, one is added, one leaves, one comes back, one changes and changes back
const a = entity("a", 1), b = entity("b", 2), c = entity("c", 3), d = entity("d", 4);
const RUN: EntitiesDoc[] = [
  doc(10, [a, b, c]),
  doc(12, [a, { ...b, state: "working" }, c]),
  doc(15, [a, { ...b, state: "working" }, c, d]),
  doc(19, [a, { ...b, state: "working" }, d]),                       // c leaves
  doc(20, [{ ...a, commits: 1 }, { ...b, state: "working" }, d]),
  doc(24, [{ ...a, commits: 1 }, b, c, d]),                          // c comes back as it was; b changes back
];
const bookOf = (docs: EntitiesDoc[], run = RUN_ID) => {
  const book = new EntityBook(run);
  let index = book.publish(docs[0]).index;
  for (const s of docs.slice(1)) index = book.publish(s).index;
  return index;
};

describe("entities-delta > the book", () => {
  it("publishes each document's text byte for byte as JSON.stringify writes it, with its run before its agents", () => {
    const book = new EntityBook(RUN_ID);
    for (const s of RUN) {
      const { text, index } = book.publish(s);
      expect(text).toBe(JSON.stringify(published(s, RUN_ID)));
      expect(indexText(index)).toBe(text);
      const back = JSON.parse(text);
      expect(back.run).toBe(RUN_ID);
      expect(Object.keys(back).at(-1)).toBe("agents");
    }
  });

  it("brings a reader holding any published snapshot to the current one, record for record", () => {
    const book = new EntityBook(RUN_ID);
    const held: EntitiesDoc[] = [];
    for (const s of RUN) {
      const { index } = book.publish(s);
      held.push(s);
      for (const h of held) expect(apply(h, parsed(index, h.seq))).toEqual(s);
    }
  });

  it("a change made by time alone (state, since, open, open_calls, context; no event on the record) reaches the reader", () => {
    // (the book compares what was published, record by record: it never asks what wrote to the record)
    const quiet = entity("q", 5, { state: "working", since: 100, open_calls: [{ call: "c", tool: "Bash", cmd: "sleep", sub: null, t: 100, bg: true }] });
    const s1 = doc(30, [a, quiet]);
    const aged = { ...quiet, state: "idle" as const, since: 160, open: false, open_calls: [], context: { used: 1, model: null, t: 160 } };
    const delta = parsed(bookOf([s1, doc(31, [a, aged])]), 30);
    expect(delta.changed).toEqual([aged]);
    expect(apply(s1, delta).agents).toEqual([a, aged]);
  });

  it("sends only the records whose published text changed, and the ids gone", () => {
    const index = bookOf(RUN);
    const from19 = parsed(index, 19);
    expect(from19.changed.map((e: Entity) => e.id)).toEqual(["a", "b", "c"]);
    expect(from19.gone).toEqual([]);
    expect(parsed(index, 20).changed.map((e: Entity) => e.id)).toEqual(["b", "c"]);
    expect(parsed(index, 24)).toMatchObject({ changed: [], gone: [], seq: 24, since: 24, run: RUN_ID });
  });

  it("an entity that leaves and comes back round-trips: gone to a reader from before it came back, changed to one from after it left", () => {
    const left = bookOf(RUN.slice(0, 4));                                 // through 19, c gone
    const gone = parsed(left, 15);
    expect(gone.gone).toEqual(["c"]);
    expect(apply(RUN[2], gone).agents.map((e) => e.id)).toEqual(["a", "b", "d"]);
    const index = bookOf(RUN);                                            // through 24, c back
    const back = parsed(index, 19);
    expect(back.gone).toEqual([]);
    expect(back.changed.map((e: Entity) => e.id)).toContain("c");
    expect(apply(RUN[3], back)).toEqual(RUN[5]);
    const across = parsed(index, 15);                                    // held c before it left: it is back, not gone
    expect(across.gone).toEqual([]);
    expect(apply(RUN[2], across)).toEqual(RUN[5]);
  });
});

describe("entities-delta > what it can't answer", () => {
  const index = bookOf(RUN);

  it("a restarted gatherer whose first snapshot shares its seq with the last run's final one answers the whole document", () => {
    // (no event between the two runs: the stream's seq is the same, 40, the records are not: the new run made them)
    const lastRun = bookOf([doc(40, [{ ...a, state: "working", since: 30 }])], "1111-1584774000000");
    const restarted = bookOf([doc(40, [{ ...a, state: "idle", since: 45 }], 1100)], "2222-1584784000000");
    expect(deltaText(restarted, "40", lastRun.run)).toBeNull();
    // (its own run's reader at the same seq is answered: nothing changed for it)
    expect(JSON.parse(deltaText(restarted, "40", restarted.run)!)).toMatchObject({ changed: [], gone: [] });
  });

  it("a reader that names no run gets the whole document", () => {
    expect(deltaText(index, "20", null)).toBeNull();
    expect(deltaText(index, "20", "")).toBeNull();
  });

  it("a stale seq (before this run's first snapshot) gets the whole document", () => {
    expect(since(index, 9)).toBeNull();
    expect(since(index, 0)).toBeNull();
  });

  it("a seq after the current one (a restarted gatherer behind its reader) gets the whole document", () => {
    expect(since(index, 25)).toBeNull();
  });

  it("a seq that isn't a whole number gets the whole document", () => {
    for (const s of ["", "x", "12.5", "-3"]) expect(since(index, s)).toBeNull();
  });

  it("the route: the current tag still answers 304; a stale seq answers the whole document with its tag", () => {
    const tag = '"24-1024"';
    const whole = indexText(index);
    const stale = entitiesAnswer(since(index, 9) ?? whole, true, tag, undefined);
    expect(stale.status).toBe(200);
    expect(stale.body).toBe(whole);
    expect(JSON.parse(stale.body).agents).toHaveLength(4);
    expect(entitiesAnswer(since(index, 20) ?? whole, true, tag, tag).status).toBe(304);
  });
});

describe("entities-delta > a delta is never taken for a document", () => {
  it("says kind delta and its run, and has no agents list", () => {
    const delta = parsed(bookOf(RUN.slice(0, 1)), 10);
    expect(delta.kind).toBe("delta");
    expect(delta.run).toBe(RUN_ID);
    expect(delta).not.toHaveProperty("agents");
  });
});

describe("entities-delta > the shared fixture", () => {
  // (Command Bridge's merge test reads these same three files: scripts/entities_delta_fixture.ts makes them, --check
  // says whether they are current)
  const read = (n: string) => JSON.parse(readFileSync(new URL(`./fixtures/entities-delta/${n}`, import.meta.url), "utf8"));
  it("s1 plus the delta is s2, with a sub-agent's change, one gone and one new, all in one run", () => {
    const s1 = read("s1.json"), delta = read("delta.json"), s2 = read("s2.json");
    expect(delta).toMatchObject({ kind: "delta", run: s1.run, since: s1.seq, seq: s2.seq, t: s2.t, gone: ["lead-3"] });
    expect(s2.run).toBe(s1.run);
    expect(delta.changed.map((e: Entity) => e.id).sort()).toEqual(["lead-1", "lead-4", "sub-1"]);
    const { run: _, ...rest } = s2;
    expect(apply(s1, delta)).toEqual(rest);
  });
});

describe("entities-delta > the published document keeps the contract", () => {
  // (the fast tier checked the fold's document against the schema, never the one the gatherer publishes, which carries
  // `run`: the schema refused it and only the slow tier's live gatherer saw it)
  const SCHEMA = JSON.parse(readFileSync(new URL("../schema/gatherer.schema.json", import.meta.url), "utf8"));
  it("the whole document as published validates against the schema's entities", () => {
    const book = new EntityBook(RUN_ID);
    const { text } = book.publish(doc(10, [a, b]));
    expect(check(SCHEMA, SCHEMA.$defs.entities, JSON.parse(text))).toEqual([]);
  });
  it("a delta as answered validates against the schema's entitiesDelta, with changed and gone both filled", () => {
    const delta = parsed(bookOf(RUN), 15);
    expect(delta.changed.length).toBeGreaterThan(0);
    expect(delta.gone.length + delta.changed.length).toBeGreaterThan(1);
    expect(check(SCHEMA, SCHEMA.$defs.entitiesDelta, delta)).toEqual([]);
    const withGone = parsed(bookOf(RUN.slice(0, 4)), 15);
    expect(withGone.gone.length).toBeGreaterThan(0);
    expect(check(SCHEMA, SCHEMA.$defs.entitiesDelta, withGone)).toEqual([]);
  });
  it("the schema tells a delta from a document: neither validates as the other", () => {
    const book = new EntityBook(RUN_ID);
    const { text, index } = book.publish(doc(10, [a, b]));
    expect(check(SCHEMA, SCHEMA.$defs.entitiesDelta, JSON.parse(text))).not.toEqual([]);
    expect(check(SCHEMA, SCHEMA.$defs.entities, JSON.parse(deltaText(index, "10", RUN_ID)!))).not.toEqual([]);
  });
});

describe("entities-delta > the route", () => {
  it("agents-main answers /entities?since with the reader's run, from the book the stream loop keeps", () => {
    const src = readFileSync(new URL("../src/server/agents-main.ts", import.meta.url), "utf8");
    expect(src).toMatch(/deltaText\(index, since, url\.searchParams\.get\("run"\)\)/);
    expect(src).toMatch(/book\.publish\(p\.doc\)/);
    expect(src).toMatch(/new EntityBook\(`\$\{process\.pid\}-\$\{Date\.now\(\)\}`\)/);
  });
});
