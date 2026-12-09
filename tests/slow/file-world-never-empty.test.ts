// THE FILE'S WORLD IS NEVER EMPTY WHILE ITS WARM-UP WAITS: held back until the gatherer gave its last
// 10 minutes, the file's world drew nothing for up to 15 s after a restart on the default source, where it had drawn at
// once. Now it is stepped as before meanwhile, and made again from its starting memory once the history comes.
//
// TNI's server with a stand-in gatherer that answers /agents?since= 503 until the test lets the history go, and then with
// no history, and an agents.json the test keeps fresh.
// THE HISTORY IS HELD BY THE TEST, NOT BY A CLOCK: it was held for 6 s counted from before the server was started, and on
// a busy machine node alone took 9 s to come up, so the history had come before the test looked and "still waiting"
// failed with nothing wrong. Now the stand-in answers 503 until the test has seen the agents drawn, so "before the
// history comes" is an order the test makes. (The server's own wait for a history is 15 s from its start: the one clock
// left, and the server's.)
// THE TEST WRITES THAT FILE AS THE GATHERER DOES, WHOLE (agents.ts writeAgentState: a file beside it, then a rename): written
// in place every half second, the file was empty for an instant at each write, and a /world asked for in that instant was
// a 503 with no agents (the file "can't be read"), so the last read here failed with nothing wrong in the server.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, get, type Server } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { writeAgentState, type AgentState } from "../../src/server/agents";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
mkdirSync(join(REPO, ".vitest", "tmp"), { recursive: true });
const root = mkdtempSync(join(REPO, ".vitest", "tmp", "fileempty-")), dist = join(root, "dist"), tniDir = join(root, "tni"), state = join(root, "state");
/** The stand-in's history: held (503) until the test lets it go; `refused`, how many asks for it were turned away. */
const history = { held: true, refused: 0 };
const procs: ChildProcess[] = [];
let stub: Server, tniUrl = "", stderr = "", writeFailed = "", writing = true, fresh: Promise<void> = Promise.resolve();
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const getJson = (url: string): Promise<{ status: number; body: any }> => new Promise((ok, no) => get(url, (r) => { let b = ""; r.setEncoding("utf8").on("data", (c) => { b += c; }).on("end", () => { try { ok({ status: r.statusCode ?? 0, body: JSON.parse(b) }); } catch { ok({ status: r.statusCode ?? 0, body: null }); } }); }).on("error", no));
const DOC: AgentState = JSON.parse(readFileSync(join(REPO, "web", "fixtures", "agents", "leads-one-talking.json"), "utf8"))[0];

beforeAll(async () => {
  const built = spawnSync(process.execPath, [join("scripts", "build.mjs"), "--outdir", dist], { encoding: "utf8", cwd: REPO });
  if (built.status !== 0) throw new Error(built.stderr);
  // (no agents.js beside it: it never starts a gatherer of its own)
  mkdirSync(tniDir); copyFileSync(join(dist, "main.js"), join(tniDir, "main.js")); mkdirSync(state);
  const write = () => writeAgentState(join(state, "agents.json"), JSON.stringify({ ...DOC, t: Date.now() / 1000 }));
  await write();
  // ONE WRITE AT A TIME, half a second after the last has ended: the writer's file beside it has one name for the whole
  // process, so a write begun while another still waited on its rename would take that file from under it. (A write
  // that gave up is said at the test's end.)
  fresh = (async () => { while (writing) { await sleep(500); if (writing) await write(); } })().catch((e) => { writeFailed = String(e); });
  stub = createServer((req, res) => {
    if (req.url!.startsWith("/agents?since=")) { if (history.held) { history.refused++; res.writeHead(503).end(); } else res.writeHead(200, { "Content-Type": "application/json" }).end("[]"); return; }
    res.writeHead(503).end();
  });
  await new Promise<void>((ok) => stub.listen(0, "127.0.0.1", ok));
  const sysroot = process.env.SystemRoot ?? "C:\\Windows";
  const p = spawn(process.execPath, [join(tniDir, "main.js"), "--port", "0"], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    env: { TNI_AGENT_STATE: join(state, "agents.json"), TNI_GATHERER: `http://127.0.0.1:${(stub.address() as { port: number }).port}`, TNI_SOURCE: "file",
      PATH: `${sysroot}\\System32`, SystemRoot: sysroot, USERPROFILE: root, HOME: root } });
  procs.push(p);
  p.stderr!.on("data", (b) => { stderr += b; });
  tniUrl = /http:\/\/127\.0\.0\.1:\d+/.exec(await new Promise<string>((ok) => p.stdout!.once("data", (b) => ok(String(b)))))![0];
}, 60_000);

afterAll(async () => {
  writing = false; await fresh; stub?.close();
  for (const p of procs) if (p.exitCode === null && p.signalCode === null) { p.kill(); await Promise.race([new Promise((ok) => p.once("exit", ok)), sleep(5000)]); }
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}, 60_000);

describe("the file's world while its warm-up waits", () => {
  it("draws its agents at once, before the history comes, and goes on drawing them after", async () => {
    // AT ONCE, IN ASKS: the first /world the server answers has them, with no wait for anything
    const w = await getJson(`${tniUrl}/world`);
    expect(w.status, JSON.stringify(w.body)).toBe(200);
    expect(w.body.agents.map((a: { lane: string }) => a.lane).sort()).toEqual(DOC.agents.map((a) => a.lane).sort());
    // (drawn while the history was still held: no answer but 503 has left the stand-in, so the warm-up cannot be over)
    expect(stderr).not.toMatch(/the file's world warmed/);
    // (and let go only once the warm-up has asked and been turned away, so the wait it tests did happen)
    for (const end = Date.now() + 10_000; history.refused < 1 && Date.now() < end;) await sleep(20);
    expect(history.refused).toBeGreaterThanOrEqual(1);
    history.held = false;
    // (that it comes, not how soon: the server asks again every 250 ms; a minute is only for a hang)
    for (const end = Date.now() + 60_000; !/the file's world (not )?warmed/.test(stderr) && Date.now() < end;) await sleep(100);
    // AND IT WAS STEPPED MEANWHILE, the documents it read kept and counted: at least the one the first ask drew
    const warmed = /the file's world warmed after \d+ ms: 0 documents of history, (\d+) read meanwhile/.exec(stderr);
    expect(warmed, stderr).not.toBeNull();
    expect(Number(warmed![1])).toBeGreaterThanOrEqual(1);
    const after = await getJson(`${tniUrl}/world`);
    // (its status first: an answer that is no world says so itself, instead of failing on a world's fields)
    expect(after.status, JSON.stringify(after.body)).toBe(200);
    expect(after.body.agents.length).toBe(DOC.agents.length);
    expect(writeFailed).toBe("");
  }, 120_000);
});
