// WHAT THE FOLD KEEPS FOR ITS WEEK (the gatherer's memory): each call and result is kept for the totals' window as only
// the fields the totals read, and an entity whose events have all left the stream goes, as a start would never have
// folded it. Neither changes the entities document. Made-up events; the expected totals worked out by hand below.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Draft, GenericEvent } from "../src/server/contract";
import { Fold } from "../src/server/fold";
import { Gatherer } from "../src/server/gatherer";

const H = 3600, T = 1793740000;
const base = (t: number, agent: string, parent: string | null = null) => ({ t, agent, name: agent, parent });
const call = (t: number, agent: string, id: string, x: Partial<Draft>): Draft => ({ ...base(t, agent), kind: "call", call: id, msg: "m".repeat(2000), ...x } as Draft);
const result = (t: number, agent: string, id: string, chars: number): Draft => ({ ...base(t, agent), kind: "result", call: id, chars, duration_s: 1, outcome: "ok" } as Draft);

describe("the fold keeps each call and result as only what its totals read", () => {
  it("totals rebuilt as the window moves are the same: files, commands with their searches, sub-agent launches and commit places", () => {
    const f = new Fold();
    const evs = [
      // (23 h before the first look and in its window; a day and a minute before the second look at T + 120 s, out of it)
      call(T - 24 * H + 60, "a", "old", { tool: "Read", op: "read", path: "D:/w/shop/old.ts" }), result(T - 24 * H + 61, "a", "old", 700),
      call(T - H, "a", "r", { tool: "Read", op: "read", path: "D:/w/shop/a.ts" }), result(T - H + 1, "a", "r", 120),
      call(T - H + 10, "a", "n", { tool: "Bash", op: "run", runs: [["npm", "test"]], searches: ["rg"], chars: 40 }), result(T - H + 20, "a", "n", 300),
      call(T - H + 30, "a", "c", { tool: "Bash", op: "run", runs: [["git", "commit"]], commit: true, commit_dirs: ["D:/w/shop"], chars: 10 }),
      call(T - H + 40, "a", "l", { tool: "Agent", op: "launch", subagent_type: "Explore", chars: 8 }),
    ];
    for (const e of evs) f.apply(e);
    // (a read its session's exit ended, counted as a start reads the logs again: its characters are no result fleet.py counts)
    f.countOnly(call(T - H + 50, "a", "gone", { tool: "Read", op: "read", path: "D:/w/shop/b.ts" }));
    f.countOnly({ ...result(T - H + 60, "a", "gone", 999), outcome: "abandoned" } as Draft);
    // (first at the time of the last event, every one in the window; then a day on from the old one, which has left it)
    expect(f.doc(1, T - H + 41, null).agents[0].files["D:/w/shop/old.ts"]?.chars).toBe(700);
    const a = f.doc(1, T + 120, null).agents[0];
    expect(a.files).toEqual({ "D:/w/shop/a.ts": { read: 1, edit: 0, write: 0, t: T - H, chars: 120, last_op: "read" },
      "D:/w/shop/b.ts": { read: 1, edit: 0, write: 0, t: T - H + 50, chars: 0, last_op: "read" } });
    // (a line's characters shared among its boxes: 40 in, 300 out, over npm test and the rg search)
    expect(a.commands["npm test"]).toMatchObject({ n: 1, in_chars: 20, out_chars: 150 });
    expect(a.commands["search rg"]).toMatchObject({ n: 1, in_chars: 20, out_chars: 150 });
    expect(a.commands["agent Explore"]).toMatchObject({ n: 1, in_chars: 8 });
    expect([a.commits, a.commit_dirs]).toEqual([1, { "D:/w/shop": { n: 1, t: T - H + 30 } }]);
  });
});

describe("the gatherer numbers the fold's entities as it appends their events", () => {
  it("every agent with an event in the stream stays in the snapshot, its totals' window long past (the fixture's logs, days old)", async () => {
    const fix = join(__dirname, "fixtures", "agent-logs"), end = Date.parse("2026-11-05T00:00:00Z") / 1000;
    const g = new Gatherer({ configDirs: [fix], stateDir: mkdtempSync(join(tmpdir(), "tni-forget-")), since: 0, windowS: 60, clock: () => new Date(end * 1000) });
    const evs = await g.step(end);
    const inStream = [...new Set(evs.map((e) => e.agent).filter(Boolean))].sort();
    expect(inStream.length).toBeGreaterThan(0);
    expect(g.entities(end).agents.map((a) => a.id).sort()).toEqual(inStream);
  });
});

describe("an entity whose events have all left the stream", () => {
  // (each event as the stream numbers it: `seq` in order)
  const numbered = (evs: Draft[]): GenericEvent[] => evs.map((e, i) => ({ seq: i + 1, harness: "claude-code", schema: 1, ...e }) as GenericEvent);
  const week = numbered([
    call(T - 9 * 24 * H, "gone", "g", { tool: "Read", op: "read", path: "D:/w/a.ts" }), result(T - 9 * 24 * H + 1, "gone", "g", 5),
    // (a parent and its sub-agent, both gone: the parent first in the fold, so it can go only after its sub-agent)
    { ...base(T - 9 * 24 * H, "oldlead"), kind: "agent_start" } as Draft,
    { ...base(T - 9 * 24 * H + 5, "oldhelper", "oldlead"), kind: "agent_start" } as Draft,
    { ...base(T - 9 * 24 * H, "lead"), kind: "agent_start" } as Draft,
    { ...base(T - 2 * H, "helper", "lead"), kind: "agent_start" } as Draft,
    call(T - 2 * H, "helper", "h", { tool: "Read", op: "read", path: "D:/w/b.ts" }), result(T - 2 * H + 1, "helper", "h", 9),
    call(T - H, "here", "x", { tool: "Read", op: "read", path: "D:/w/c.ts" }), result(T - H + 1, "here", "x", 3),
  ]);
  const oldest = week.find((e) => e.agent === "helper")!.seq;   // (the stream now keeps from the helper's start on)
  it("goes, and the document is what a start folding only the kept stream gives; a parent stays while a sub-agent of it does", () => {
    const live = new Fold();
    for (const e of week) { live.apply(e); live.numbered([e]); }
    live.forget(oldest, T);
    const start = new Fold();
    for (const e of week.filter((e) => e.seq >= oldest)) start.apply(e);
    expect(live.docNoTotals(9, T, oldest).agents.map((a) => a.id)).toEqual(["lead", "helper", "here"]);
    expect(live.doc(9, T, oldest).agents.map((a) => a.id).sort()).toEqual(start.doc(9, T, oldest).agents.map((a) => a.id).sort());
  });
  it("stays while its totals' window still holds one of its calls, whatever the stream keeps", () => {
    const f = new Fold();
    const open = numbered([call(T - 23 * H, "busy", "b", { tool: "Bash", op: "run", runs: [["npm", "test"]], bg: true })])[0];
    f.apply(open); f.numbered([open]);
    f.forget(5, T);
    expect(f.doc(9, T, 5).agents.map((a) => [a.id, a.commands["npm test"]?.n])).toEqual([["busy", 1]]);
  });
});
