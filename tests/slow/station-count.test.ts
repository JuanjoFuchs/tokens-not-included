// STATION COUNTING THROUGH THE REAL FOLLOWER (the wiring test): a stand-in gatherer's snapshot and
// stream, TNI's own Follower and StationCounter wired as main.ts wires them, and no /world asked until the stream is in.
// The floor's order is the stream's, though no page asked while its calls came, and none is listed by a document.
import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import type { FileFacts } from "../../src/server/agents";
import { countFollowed, StationCounter } from "../../src/server/counts";
import { Follower } from "../../src/server/follow";
import { newWorldMemory, step } from "../../src/server/world";

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const T = 1795000000, ROOT = "D:/dev/repo/";
const files: FileFacts = (p) => (p.startsWith(ROOT) ? { repo: "repo", note: null, rel: p.slice(ROOT.length) } : { repo: null, note: null });
const base = { harness: "claude-code", schema: 1, agent: "s1", name: "vega", parent: null };
const read = (seq: number, t: number, file: string) =>
  ({ ...base, seq, t, kind: "call", tool: "Read", op: "read", path: `${ROOT}${file}`, cmd: null, sub: null, runs: [], chars: 1, call: `c${seq}`, bg: false });
const EVENTS = [read(1, T, "src/b.ts"), read(2, T + 1, "src/z.ts"), read(3, T + 2, "src/z.ts"), read(4, T + 3, "src/z.ts")];
const SNAP = { schema: 1, t: T + 5, seq: 4, oldest: 1, totals: false, terminals: null,
  agents: [{ id: "s1", name: "vega", parent: null, started: T, ended: null, state: "idle", since: T + 4 }] };

let stub: Server | null = null, f: Follower | null = null;
afterEach(() => { f?.stop(); stub?.close(); f = null; stub = null; });

async function gatherer(): Promise<string> {
  stub = createServer((req, res) => {
    if (req.url!.startsWith("/entities")) { res.writeHead(200).end(JSON.stringify(SNAP)); return; }
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const e of EVENTS) res.write(`id: ${e.seq}\ndata: ${JSON.stringify(e)}\n\n`);
  });
  await new Promise<void>((ok) => stub!.listen(0, "127.0.0.1", ok));
  return `http://127.0.0.1:${(stub.address() as { port: number }).port}`;
}

describe("the stream orders the floor with no page asking", () => {
  it("calls the follower read, counted as they came, order the next world: no document listed them", async () => {
    const mem = newWorldMemory();
    f = new Follower(await gatherer());
    const counting = countFollowed(f, new StationCounter(mem.counts, files));
    f.start();
    for (let i = 0; i < 1200 && !f.status().ready; i++) await sleep(50);
    expect(f.status().ready).toBe(true);
    await counting.idle();                                   // (counted in slices after the handler: SLICE_MS)
    // (the first world asked for, ten minutes on: no document lists any of those calls)
    const w = step(mem, { t: T + 600, agents: [{ lane: "vega", up: true, lead: null, leads: false, activity: "idle", since: T + 4, doing: null, recent: [], voice: null, briefing: null, jobs: [] }] });
    expect(w.floors.find((x) => x.key === "repo")?.stations.map((s) => s.key.split("|").pop())).toEqual(["src/z.ts", "src/b.ts"]);
    expect(mem.counts.seq).toBe(4);
  }, 90_000);

  it("unwired, the same stream furnishes nothing: what the test above holds is the counter's", async () => {
    const mem = newWorldMemory();
    f = new Follower(await gatherer());
    f.start();
    for (let i = 0; i < 1200 && !f.status().ready; i++) await sleep(50);
    // (the stream was read through, as above: a follower that never got ready furnishes nothing either, and proved nothing)
    expect(f.status().ready).toBe(true);
    expect(f.status().seq).toBe(4);
    const w = step(mem, { t: T + 600, agents: [] });
    expect(w.floors.find((x) => x.key === "repo")).toBeUndefined();
  }, 90_000);
});
