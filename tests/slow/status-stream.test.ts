// COMMAND BRIDGE'S STATUS FROM ITS STREAM, END TO END: the gatherer built from this checkout, pointed (TNI_BRIDGE) at a
// stand-in Command Bridge that answers `/status` and pushes `/status/stream`. Once the stream is open, the gatherer's
// documents carry what the stream pushes and no `/status` is asked while they are written; when the stream ends, the
// gatherer polls again and opens a new one. Counted in documents written and requests made, never against the clock.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, get, type ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { childEnv } from "../child-env";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
mkdirSync(join(REPO, ".vitest", "tmp"), { recursive: true });
const root = mkdtempSync(join(REPO, ".vitest", "tmp", "statusstream-")), dist = join(root, "dist");
const procs: ChildProcess[] = [];
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const getJson = (url: string): Promise<any> => new Promise((ok) => get(url, (r) => { let b = ""; r.setEncoding("utf8").on("data", (c) => { b += c; }).on("end", () => { try { ok(JSON.parse(b)); } catch { ok(null); } }); }).on("error", () => ok(null)));
async function until<T>(what: string, f: () => Promise<T | null | undefined | false>, ms = 60_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) { const v = await f(); if (v) return v; }
  throw new Error(`never: ${what}`);
}

/** The stand-in: its status, how often each path was asked, and the streams it holds open. */
const status = { service: "command-bridge", server_id: "s1", lane: "vega", lanes: ["vega"], liaisons: {}, lane_states: { vega: "speaking" } as Record<string, string> };
const asked = { status: 0, stream: 0 };
const streams: ServerResponse[] = [];
const push = () => { for (const s of streams) s.write(`data: ${JSON.stringify(status)}\n\n`); };
const stub = createServer((req, res) => {
  const path = (req.url ?? "").split("?")[0];
  if (path === "/status/stream") {
    asked.stream++;
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write(`data: ${JSON.stringify(status)}\n\n`);
    streams.push(res);
    return;
  }
  if (path === "/status") asked.status++;
  res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(status));
});

let gatherer = "";
/** vega as the gatherer's newest document has it, with that document's time. */
const vega = async () => {
  const doc = await getJson(`${gatherer}/agents`);
  const a = doc?.agents?.find((x: { lane: string }) => x.lane === "vega");
  return doc && a ? { t: doc.t as number, voice: a.voice ?? null } : null;
};
/** Waits for `n` documents written after the one at `t`: work done, whatever the machine's load. */
async function documentsAfter(t: number, n: number) {
  let seen = t, count = 0;
  await until(`${n} documents after ${t}`, async () => { const v = await vega(); if (v && v.t > seen) { seen = v.t; count++; } return count >= n; });
  return seen;
}

beforeAll(async () => {
  const built = spawnSync(process.execPath, [join("scripts", "build.mjs"), "--outdir", dist], { encoding: "utf8", cwd: REPO });
  if (built.status !== 0) throw new Error(built.stderr);
  await new Promise<void>((ok) => stub.listen(0, "127.0.0.1", ok));
  mkdirSync(join(root, "cfg", "projects"), { recursive: true }); mkdirSync(join(root, "state"));
  writeFileSync(join(root, "state", ".keep"), "");
  const env = { ...childEnv(root), TNI_CLAUDE_DIRS: join(root, "cfg"), TNI_TOOLS: "none", TNI_AGENTS_PORT: "0",
    TNI_AGENT_STATE: join(root, "state", "agents.json"), TNI_BRIDGE: `http://127.0.0.1:${(stub.address() as { port: number }).port}/?token=x` };
  const p = spawn(process.execPath, [join(dist, "agents.js")], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env });
  procs.push(p);
  let out = "";
  p.stdout!.on("data", (b) => { out += b; });
  p.stderr!.resume();
  gatherer = await until("the gatherer's address", async () => /http:\/\/127\.0\.0\.1:\d+/.exec(out)?.[0]);
}, 120_000);

afterAll(async () => {
  for (const s of streams) s.end();
  stub.close();
  for (const p of procs) if (p.exitCode === null && p.signalCode === null) { p.kill(); await Promise.race([new Promise((ok) => p.once("exit", ok)), sleep(5000)]); }
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}, 60_000);

describe("the gatherer reads Command Bridge's status from its stream", () => {
  it("streams once open, asks /status no more while documents are written, takes a pushed change, and polls again once it ends", async () => {
    const first = await until("vega speaking in a document", async () => { const v = await vega(); return v?.voice === "speaking" ? v : null; });
    await until("the stream opened", async () => asked.stream === 1 && streams.length === 1);
    // (one more document, so the stream's first snapshot is what it read from)
    const t = await documentsAfter(first.t, 1);
    const polls = asked.status;
    // THREE DOCUMENTS, A SECOND APART, NO /status: before the stream it asked once a document
    const t2 = await documentsAfter(t, 3);
    expect(asked.status, "a /status asked while the stream was up").toBe(polls);
    // A CHANGE PUSHED: in a later document, still with no /status
    status.lane_states = { vega: "idle" };
    push();
    await until("vega no longer speaking", async () => { const v = await vega(); return v && v.t > t2 && v.voice !== "speaking"; });
    expect(asked.status).toBe(polls);
    expect(asked.stream).toBe(1);
    // THE STREAM ENDS (Command Bridge going down): a poll, and a new stream
    for (const s of streams.splice(0)) s.end();
    await until("a poll after the stream ended", async () => asked.status > polls);
    await until("a new stream", async () => asked.stream === 2);
  }, 120_000);
});
