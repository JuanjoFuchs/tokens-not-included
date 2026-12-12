// A FOLLOWER IS CAUGHT UP ONLY ONCE IT HAS THE HISTORY THE SNAPSHOT NAMES (the switch frame's item 7).
// Live TNI, restarted, dated two lanes "working since" its own start where the gatherer had them working hours
// earlier. Its document log: the first contract documents were built the second it started,
// every lane idle, because the follower called itself caught up 400 ms (QUIET_MS) after connecting, before the gatherer's
// replay of its kept stream (hundreds of thousands of events, read from disk) had sent the first one. That idle document became the next
// one's `prev`, and the real working state, folded a few seconds later, read as a change dated then.
//
// A stand-in gatherer: its snapshot at once, its stream only after a pause longer than QUIET_MS.
import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { build } from "../../src/server/builder";
import { Follower } from "../../src/server/follow";

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const T = 1584774000;
const base = { harness: "claude-code", schema: 1, agent: "s1", name: "castor", parent: null };
const call = (seq: number, t: number, c: string) => ({ ...base, seq, t, kind: "call", tool: "Read", op: "read", path: "D:\\x\\a.ts", cmd: null, sub: null, runs: [], chars: 1, call: c, bg: false });
const EVENTS = [{ ...base, seq: 1, t: T - 100, kind: "agent_start", type: null, desc: null },
  { ...base, seq: 2, t: T - 50, kind: "state", state: "working" },
  call(3, T - 40, "c1")];
const SNAP = { schema: 1, t: T, seq: 3, oldest: 1, totals: false, terminals: null,
  agents: [{ id: "s1", name: "castor", parent: null, started: T - 100, ended: null, state: "working", since: T - 50 }] };

let stub: Server | null = null, f: Follower | null = null;
afterEach(() => { f?.stop(); stub?.close(); f = null; stub = null; });

/** A gatherer whose stream starts `pauseMs` after the follower connects, or never (`pauseMs` null), its snapshot `snap`. */
async function gatherer(pauseMs: number | null, snap: object | null = SNAP): Promise<string> {
  stub = createServer((req, res) => {
    if (req.url!.startsWith("/entities")) { if (snap) res.writeHead(200).end(JSON.stringify(snap)); else res.writeHead(503).end("{}"); return; }
    // (connected at once, as the real gatherer is: its headers, and its `: read` comment every step, come before its replay)
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write(`: read ${T}\n\n`);
    if (pauseMs === null) return;
    setTimeout(() => { for (const e of EVENTS) res.write(`id: ${e.seq}\ndata: ${JSON.stringify(e)}\n\n`); }, pauseMs);
  });
  await new Promise<void>((ok) => stub!.listen(0, "127.0.0.1", ok));
  return `http://127.0.0.1:${(stub.address() as { port: number }).port}`;
}

describe("a follower is caught up only with the history its snapshot names", () => {
  it("a replay that starts late: not ready before its first event, ready once the snapshot's seq is in", async () => {
    f = new Follower(await gatherer(1500));
    f.start();
    await sleep(1000);                                       // (past QUIET_MS, before the replay's first event)
    expect(f.status()).toMatchObject({ ready: false, seq: 0 });
    for (let i = 0; i < 1200 && !f.status().ready; i++) await sleep(50);
    expect(f.status()).toMatchObject({ ready: true, seq: 3 });
  }, 90_000);

  it("the first document built once ready keeps the agent's real start: working since its state's own time", async () => {
    f = new Follower(await gatherer(1500));
    f.start();
    // (as main.ts does: the contract's first document is built once the follower says ready, with no prev)
    for (let i = 0; i < 1200 && !f.status().ready; i++) await sleep(50);
    const doc = build(f.mem, { now: T + 10, bridge: null, prev: null });
    expect(doc.agents.find((a) => a.lane === "castor")).toMatchObject({ activity: "working", since: T - 50 });
  }, 90_000);

  it("a hold doesn't keep it from ready: what waits behind the hold has been received", async () => {
    f = new Follower(await gatherer(1500));
    f.holdUntil(T - 45);                                     // (the call at T - 40 waits)
    f.start();
    for (let i = 0; i < 1200 && !f.status().ready; i++) await sleep(50);
    expect(f.status()).toMatchObject({ ready: true, seq: 2 });
  }, 90_000);

  it("a replay whose first event comes after more than 10 s: not ready before it, however long, ready once it's all in", async () => {
    // (a clock started at connect is the same bug on a longer fuse)
    f = new Follower(await gatherer(11_000));
    f.start();
    await sleep(10_500);
    expect(f.status()).toMatchObject({ ready: false, seq: 0, target: 3 });
    expect(f.status().since).not.toBeNull();
    for (let i = 0; i < 1200 && !f.status().ready; i++) await sleep(50);
    expect(f.status()).toMatchObject({ ready: true, seq: 3, since: null });
  }, 90_000);

  it("a replay that stalls short of the snapshot's seq stays not ready, however long, and says what it waits for", async () => {
    // (a longer silence is the same half memory; the file reader's view is served meanwhile)
    stub = createServer((req, res) => {
      if (req.url!.startsWith("/entities")) { res.writeHead(200).end(JSON.stringify(SNAP)); return; }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(`: read ${T}\n\n`);
      for (const e of EVENTS.slice(0, 2)) res.write(`id: ${e.seq}\ndata: ${JSON.stringify(e)}\n\n`);
    });
    await new Promise<void>((ok) => stub!.listen(0, "127.0.0.1", ok));
    f = new Follower(`http://127.0.0.1:${(stub.address() as { port: number }).port}`);
    f.start();
    await sleep(11_000);                                     // (past the 10 s the first fix's fallback took)
    expect(f.status()).toMatchObject({ ready: false, seq: 2, target: 3 });
  }, 90_000);

  it("with no snapshot to name a seq, the quiet rule still decides", async () => {
    f = new Follower(await gatherer(null, null));
    f.start();
    for (let i = 0; i < 1200 && !f.status().ready; i++) await sleep(50);
    expect(f.status().ready).toBe(true);
  }, 90_000);
});
