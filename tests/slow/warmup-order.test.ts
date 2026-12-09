// THE WARM-UP'S SECONDS SEE THE STREAM AS OF EACH SECOND, WHATEVER ORDER IT CAME IN (the switch frame's item 2; JJ approved
// the switch "after both fixes"). The gatherer's stream is in `seq` order, which is the order it read the logs: one
// log after another, so an agent read late has events dated long before the last one sent. The warm-up built a document
// a second up to each event's time as it came; one agent's run took the warm-up's clock to its end, and every later agent's
// earlier events were folded with no second left to date them. AC11 chunk 2 (fr2): four agents first
// appear in the contract's warm-up documents in its last 5 s, and one reads "working since" 575 s after the file reader's.
//
// A stand-in gatherer: agent A's whole log first, then agent B's, whose work began before A's last event.
import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { build } from "../../src/server/builder";
import type { AgentState } from "../../src/server/agents";
import { Follower } from "../../src/server/follow";

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
let stub: Server | null = null, f: Follower | null = null;
afterEach(() => { f?.stop(); stub?.close(); f = null; stub = null; });

function events(T: number) {
  const who = (agent: string) => ({ harness: "claude-code", schema: 1, agent, name: agent, parent: null });
  const call = (agent: string, seq: number, t: number, c: string) => ({ ...who(agent), seq, t, kind: "call", tool: "Read", op: "read", path: "D:\\x\\a.ts", cmd: null, sub: null, runs: [], chars: 1, call: c, bg: false });
  const a = [{ ...who("castor"), seq: 1, t: T - 300, kind: "agent_start", type: null, desc: null },
    { ...who("castor"), seq: 2, t: T - 290, kind: "state", state: "working" },
    call("castor", 3, T - 280, "a1"), call("castor", 4, T - 20, "a2")];
  // (read after castor's whole log: working since T - 200, long before castor's last event)
  const b = [{ ...who("vega"), seq: 5, t: T - 250, kind: "agent_start", type: null, desc: null },
    { ...who("vega"), seq: 6, t: T - 200, kind: "state", state: "working" },
    call("vega", 7, T - 190, "b1")];
  const snap = { schema: 1, t: T, seq: 7, oldest: 1, totals: false, terminals: null,
    agents: [{ id: "castor", name: "castor", parent: null, started: T - 300, ended: null, state: "working", since: T - 290 },
             { id: "vega", name: "vega", parent: null, started: T - 250, ended: null, state: "working", since: T - 200 }] };
  return { stream: [...a, ...b], snap };
}

/** A follower warming up as main.ts's does: a document a second, each the next's `prev`; the last one built. */
async function warmed(): Promise<{ last: AgentState; firstSeen: Map<string, number>; T: number }> {
  const T = Math.floor(Date.now() / 1000);
  const { stream, snap } = events(T);
  stub = createServer((req, res) => {
    if (req.url!.startsWith("/entities")) { res.writeHead(200).end(JSON.stringify(snap)); return; }
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write(`: read ${T}\n\n`);
    for (const e of stream) res.write(`id: ${e.seq}\ndata: ${JSON.stringify(e)}\n\n`);
  });
  await new Promise<void>((ok) => stub!.listen(0, "127.0.0.1", ok));
  let last: AgentState | null = null;
  const firstSeen = new Map<string, number>();
  f = new Follower(`http://127.0.0.1:${(stub.address() as { port: number }).port}`, (s) => {
    if (last && s <= last.t) return;
    last = build(f!.mem, { now: s, bridge: null, prev: last });
    for (const a of last.agents) if (!firstSeen.has(a.lane)) firstSeen.set(a.lane, s);
  });
  f.start();
  for (let i = 0; i < 1200 && !f.status().ready; i++) await sleep(50);
  expect(f.status().ready).toBe(true);
  return { last: last!, firstSeen, T };
}

describe("the warm-up dates each agent by its own events, whatever order the stream sent them in", () => {
  it("an agent read after another's whole log is in the warm-up's documents from its own first call", async () => {
    // (a document lists an agent from its first call, the second after it)
    const { firstSeen, T } = await warmed();
    expect(firstSeen.get("castor")).toBe(T - 280);
    expect(firstSeen.get("vega")).toBe(T - 190);
  }, 90_000);

  it("and its working since is its own state's time, not the warm-up's end", async () => {
    const { last, T } = await warmed();
    expect(last.agents.find((a) => a.lane === "vega")).toMatchObject({ activity: "working", since: T - 200 });
    expect(last.agents.find((a) => a.lane === "castor")).toMatchObject({ activity: "working", since: T - 290 });
  }, 90_000);
});
