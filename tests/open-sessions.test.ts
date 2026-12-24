// A SESSION THE DESKTOP APP HOLDS OPEN IS AWAKE UNTIL IT GOES COLD, FROM THE STREAM ALONE AND WITH NO TERMINALS READ (JJ:
// "I think you're confusing idle with uninstantiated"): the stream's `open_sessions` says which sessions the app holds, and
// the document's rule is the file's (agents.ts `appState`). Null is not read, never none: nobody goes to bed on it. The ids
// are for readers on this machine: no document another device may read holds them.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { apply, build, newMemory, seed, type ContractEvent } from "../src/server/builder";
import type { EntitiesDoc, GenericEvent } from "../src/server/contract";
import { deltaText, EntityBook } from "../src/server/entities-delta";
import { Fold } from "../src/server/fold";
import { Follower } from "../src/server/follow";
import { Gatherer } from "../src/server/gatherer";
import { MAY_READ } from "../src/server/lan";
import { newWorldMemory, step } from "../src/server/world";
import { AGENTS_ZERO } from "./made-agents";
import { check } from "./schema-check";

const T = 1600000000, ME = "00000000-0000-4000-8000-000000000001", MIN = 60;
const ev = (seq: number, t: number, kind: string, more: Partial<ContractEvent> = {}): ContractEvent => ({ seq, t, agent: ME, name: "vega", parent: null, kind, ...more });
const open = (seq: number, ids: string[] | null): ContractEvent => ({ seq, t: T, kind: "open_sessions", ids });
/** One short turn at T, over at T + 2, then what `said` adds; the document `quiet` seconds after. */
const after = (quiet: number, said: ContractEvent[], coldS?: number) => {
  const mem = newMemory();
  for (const e of [ev(1, T, "state", { state: "working" }), ev(2, T, "call", { tool: "Read", op: "read", path: "/x/a.ts", call: "c1", runs: [], bg: false }),
                   ev(3, T + 1, "result", { call: "c1" }), ev(4, T + 2, "message", { channel: "reply" }), ev(5, T + 22, "state", { state: "idle" }), ...said]) apply(mem, e);
  return build(mem, { now: T + 2 + quiet, bridge: null, ...(coldS ? { coldS } : {}) });
};
const up = (...a: Parameters<typeof after>) => after(...a).agents.find((x) => x.lane === "vega")?.up;

describe("awake until cold, with no terminals read", () => {
  it("held open: up for 30 minutes of silence, then in bed, idle", () => {
    expect(up(29 * MIN, [open(6, [ME])])).toBe(true);
    expect(after(31 * MIN, [open(6, [ME])]).agents[0]).toMatchObject({ up: false, activity: "idle" });
  });
  it("gone cold in the middle of a call that never ended: in bed and idle, not working", () => {
    const stuck = [open(6, [ME]), ev(7, T + 30, "state", { state: "working" }), ev(8, T + 30, "call", { tool: "Bash", op: "run", cmd: "make", sub: null, call: "c2", runs: [["make", null]], bg: false })];
    expect(after(20 * MIN, stuck).agents[0]).toMatchObject({ up: true, activity: "working" });
    expect(after(40 * MIN, stuck).agents[0]).toMatchObject({ up: false, activity: "idle" });
  });
  it("by the one setting, as the file's rule is", () => {
    expect(up(6 * MIN, [open(6, [ME])], 5 * MIN)).toBe(false);
    expect(up(59 * MIN, [open(6, [ME])], 60 * MIN)).toBe(true);
  });
  it("not read (null), never said, or held by something else: the three-hour rule stands, and nobody goes to bed on it", () => {
    for (const said of [[], [open(6, null)], [open(6, [])], [open(6, ["another"])], [open(6, [ME]), open(7, null)]]) {
      expect(up(31 * MIN, said), JSON.stringify(said)).toBe(true);
      expect(up(181 * MIN, said), JSON.stringify(said)).not.toBe(true);
    }
  });
  it("not read and none held are kept apart as they come", () => {
    const mem = newMemory();
    apply(mem, open(1, []));
    expect(mem.open).toEqual(new Set());
    apply(mem, open(2, null));
    expect(mem.open).toBeNull();
  });
  it("terminals read: they decide, as before", () => {
    const names = (n: string[]): ContractEvent => ({ seq: 7, t: T, kind: "terminals", names: n });
    expect(up(31 * MIN, [open(6, [ME]), names(["vega"])])).toBe(true);
    expect(after(5 * MIN, [open(6, [ME]), names([])]).agents.find((a) => a.lane === "vega")?.up).not.toBe(true);
  });
  it("a snapshot carries it to a reader that starts there, and one that never said it changes nothing", () => {
    const doc = { t: T, seq: 9, oldest: 1, agents: [] };
    const mem = newMemory();
    seed(mem, { ...doc, open_sessions: [ME] });
    expect([...mem.open!]).toEqual([ME]);
    seed(mem, doc);
    expect([...mem.open!]).toEqual([ME]);
    seed(mem, { ...doc, open_sessions: null });
    expect(mem.open).toBeNull();
  });
});

describe("the gatherer says it", () => {
  const FIX = join(__dirname, "fixtures", "agent-logs"), END = AGENTS_ZERO + 28800;
  const SCHEMA = JSON.parse(readFileSync(join(__dirname, "..", "schema", "gatherer.schema.json"), "utf8"));
  const said = (evs: GenericEvent[]) => evs.filter((e) => e.kind === "open_sessions").map((e) => e.ids);
  it("when the set changes and only for sessions in the stream; null apart from empty; kept across a restart; valid by the schema", async () => {
    const opts = { configDirs: [FIX], stateDir: mkdtempSync(join(tmpdir(), "open-sessions-")), since: 0, windowS: END }, g = new Gatherer(opts);
    expect(said(await g.step(END, null, null))).toEqual([]);
    expect("open_sessions" in g.entities(END)).toBe(false);
    const id = g.entities(END).agents.find((a) => a.parent === null)!.id;
    const first = await g.step(END + 1, null, new Set([id, "a-session-the-stream-never-saw"]));
    expect(said(first)).toEqual([Array.of(id)]);
    const e = first.find((x) => x.kind === "open_sessions")!;
    expect(Object.keys(e).sort()).toEqual(["harness", "ids", "kind", "rules", "schema", "seq", "t"]);
    expect(check(SCHEMA, SCHEMA, e)).toEqual([]);
    expect(said(await g.step(END + 2, null, new Set([id])))).toEqual([]);
    expect(new Gatherer(opts).entities(END + 2).open_sessions).toEqual([id]);
    expect(said(await g.step(END + 3, null, new Set()))).toEqual([[]]);
    expect(said(await g.step(END + 4, null, null))).toEqual([null]);
    const doc = g.entities(END + 4);
    expect(doc.open_sessions).toBeNull();
    expect(check(SCHEMA, SCHEMA.$defs.entities, doc)).toEqual([]);
  });
  it("an event with no agent, of a kind the fold doesn't know, makes no agent: a later version's, before a return to this", () => {
    const f = new Fold();
    f.apply({ t: T, kind: "a_kind_of_later", ids: [ME] } as never);
    expect(f.doc(1, T, 1).agents).toEqual([]);
  });
  it("a reader brought up by a delta gets it too", () => {
    const doc = (seq: number, ids: string[] | null) => ({ schema: 1, t: seq, seq, oldest: 1, window_s: 1, terminals: null, open_sessions: ids, held_rev: "a", agents: [] }) as EntitiesDoc;
    const book = new EntityBook("run");
    book.publish(doc(1, null));
    const { index, text } = book.publish(doc(2, [ME]));
    expect(JSON.parse(text).open_sessions).toEqual([ME]);
    expect(JSON.parse(deltaText(index, "1", "run")!).open_sessions).toEqual([ME]);
  });
});

describe("a reader that doesn't know a kind", () => {
  it("TNI's own passes it by: nothing logged, nothing changed, the events after it folded", () => {
    const f = new Follower("http://unused"), logs: string[] = [];
    f.log = (s) => logs.push(s);
    const priv = f as unknown as { st: { ready: boolean }; message: (ev: string, data: string) => void };
    priv.st.ready = true;
    const now = Math.floor(Date.now() / 1000), head = { harness: "claude-code", schema: 1 };
    priv.message("message", JSON.stringify({ ...head, seq: 1, t: now, kind: "a_kind_of_later", ids: [ME] }));
    priv.message("message", JSON.stringify({ ...head, seq: 2, t: now, kind: "open_sessions", ids: [ME] }));
    priv.message("message", JSON.stringify({ ...head, ...ev(3, now, "state", { state: "working" }) }));
    expect(logs).toEqual([]);
    expect(f.status().seq).toBe(3);
    expect([...f.mem.minds.keys()]).toEqual([ME]);
    expect([...f.mem.open!]).toEqual([ME]);
  });
});

describe("the ids stay on this machine", () => {
  it("the world, which another device may read, holds none of them, nor the document it is made from", () => {
    const doc = after(5 * MIN, [open(6, [ME, "00000000-0000-4000-8000-00000000000f"])]);
    const world = step(newWorldMemory(), doc, []);
    expect(world.agents.map((a) => a.lane)).toEqual(["vega"]);
    for (const text of [JSON.stringify(world), JSON.stringify(doc)]) expect(text).not.toMatch(/00000000-0000-4000-8000|open_sessions/);
  });
  it("and it may read no address that gives the stream or its snapshot", () => {
    const all = [...MAY_READ.exact, ...MAY_READ.under].join(" ");
    expect(all).not.toMatch(/entities|events|agents|gatherer/);
  });
});
