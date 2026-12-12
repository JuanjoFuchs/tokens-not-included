// AC11 CHUNK 1, LAYER 2 (the world against its record), samples on two lanes, each traced to its cause. The
// engine's cases are here; the ones where the judge (a live check kept private) read wrong stay private with it:
// (1) a lane's `Push-Location <repo>; uv run python x.py | Select-String ...; Pop-Location` read as a three-stage chain: the look
//     list had `cd` and `set-location`, not their push and pop;
// (3) a lane's background `python <vault>/scripts/watch.py watch` (a wait: `waits: other`) was still its `doing` and in
//     its `recent`, so the record and the world placed a call that only waits (the bg-wait rule: it places nothing).
import { describe, expect, it } from "vitest";
import type { FileFacts } from "../src/server/agents";
import { apply, build, newMemory, type ContractEvent } from "../src/server/builder";
import { normalizeStages } from "../src/server/shell";
import { newWorldMemory, step } from "../src/server/world";

const T = 1584774000;
const base = (seq: number, t: number) => ({ seq, t, agent: "s1", name: "vega", parent: null });
const shell = (seq: number, t: number, runs: [string, string | null][], extra: Partial<ContractEvent> = {}): ContractEvent =>
  ({ ...base(seq, t), kind: "call", tool: "PowerShell", op: "run", path: null, cmd: runs[0]?.[0] ?? null, sub: runs[0]?.[1] ?? null, runs, call: `c${seq}`, bg: false, ...extra });
const VAULT = "D:/dev/notes";
const files: FileFacts = (p) => (p.startsWith(`${VAULT}/`) ? { repo: "notes", note: null, rel: p.slice(VAULT.length + 1) } : { repo: null, note: null });

function record(events: ContractEvent[], now: number) {
  const mem = newMemory();
  apply(mem, { ...base(0, T - 30), kind: "state", state: "working" });
  for (const e of events) apply(mem, e);
  return build(mem, { now, bridge: null, files });
}

describe("(1) a directory pushed and popped is no stop on the walk", () => {
  it("vega's line is one command, uv's, with no chain", () => {
    const line = "Push-Location D:\\dev\\some-repo; uv run python C:\\x\\usage_078.py 2>&1 | Select-String -NotMatch 'pyarrow'; Pop-Location";
    const { runs, tails } = normalizeStages(line);
    const d = record([shell(1, T, runs, tails.length ? { tails } : {})], T + 1).agents.find((a) => a.lane === "vega")!.doing!;
    expect(d.chain).toBeUndefined();
    expect(d.command).toBe("uv");
  });
  it("pushd and popd too", () => {
    const d = record([shell(1, T, [["pushd", null], ["npm", "test"], ["popd", null]])], T + 1).agents.find((a) => a.lane === "vega")!.doing!;
    expect(d.chain).toBeUndefined();
    expect(d).toMatchObject({ command: "npm", sub: "test" });
  });
});

describe("(3) a background call that only waits is no doing and places nothing", () => {
  const edit: ContractEvent = { ...base(1, T), kind: "call", tool: "Edit", op: "edit", path: `${VAULT}/Notes.md`, runs: [], call: "c1", bg: false };
  const done: ContractEvent = { ...base(2, T + 0.5), kind: "result", call: "c1" };
  const watch: ContractEvent = shell(3, T + 1, [["watch.py", "watch"]], { bg: true, waits: "other", ran: `${VAULT}/scripts/watch.py` });
  const receipt: ContractEvent = { ...base(4, T + 1.5), kind: "result", call: "c3", job: "started" };
  it("after an edit, its doing stays the edit, and its recent leaves the wait out", () => {
    const a = record([edit, done, watch, receipt], T + 2).agents.find((x) => x.lane === "vega")!;
    expect(a.doing).toMatchObject({ tool: "Edit", target: `${VAULT}/Notes.md` });
    expect(a.recent.map((d) => d.tool)).toEqual(["Edit"]);
  });
  it("the world has it at the edit's file, never the waiting script's", () => {
    const doc = record([edit, done, watch, receipt], T + 2);
    const w = step(newWorldMemory(), doc).agents.find((x) => x.lane === "vega")!;
    expect(JSON.stringify(w.at)).not.toContain("watch.py");
    expect(w.at).toMatchObject({ floor: "notes" });
  });
  it("only a wait left: no doing", () => {
    const a = record([watch, receipt], T + 2).agents.find((x) => x.lane === "vega")!;
    expect(a.doing).toBeNull();
    expect(a.recent).toEqual([]);
  });
  // (Command Bridge's own watch in the background is a wait too, and stays: the world's listen loop reads it from `recent`)
  it("Command Bridge's background watch stays in recent", () => {
    const cb = shell(5, T + 1, [["command-bridge", "watch"]], { bg: true, waits: "person" });
    const a = record([cb, { ...base(6, T + 1.2), kind: "result", call: "c5", job: "started" }], T + 2).agents.find((x) => x.lane === "vega")!;
    expect(a.recent.map((d) => d.command)).toEqual(["command-bridge"]);
  });
});
