// A SERVER FOLLOWS ONLY THE STREAM'S LAST HOURS (follow.ts `fromS`): its counts and runs come whole from the gatherer's
// tallies, so its follower asks for the stream from a time (`since_t`), never for the kept week (`since=0`), 324 MB read at
// every start. A stand-in gatherer records what it was asked; the first stream it opens closes at once with nothing sent,
// as a gatherer restarting would, so the retry, still before any event, is seen too.
import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { Follower } from "../../src/server/follow";

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const NOW = 1584774000, HOURS = 6 * 3600;
const SNAP = { schema: 1, t: NOW, seq: 0, oldest: 1, totals: false, terminals: null, agents: [] };

let stub: Server | null = null, f: Follower | null = null;
afterEach(() => { f?.stop(); stub?.close(); f = null; stub = null; });

describe("the follower asks for the stream's last hours", () => {
  it("by time, at its first connect and at a retry before any event; never from seq 0", async () => {
    const asked: string[] = [];
    stub = createServer((req, res) => {
      if (req.url!.startsWith("/entities")) { res.writeHead(200).end(JSON.stringify(SNAP)); return; }
      asked.push(req.url!);
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      if (asked.length === 1) res.end();
    });
    await new Promise<void>((ok) => stub!.listen(0, "127.0.0.1", ok));
    f = new Follower(`http://127.0.0.1:${(stub.address() as { port: number }).port}`);
    f.now = () => NOW;
    f.fromS = HOURS;
    f.start();
    for (let i = 0; i < 100 && asked.length < 2; i++) await sleep(50);
    expect(asked).toEqual([`/events?since_t=${NOW - HOURS}`, `/events?since_t=${NOW - HOURS}`]);
  }, 30_000);
});
