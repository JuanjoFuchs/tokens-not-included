// A DEMO SERVER NEVER SHOWS REAL AGENTS (after a recording window lost ?agents= and showed real lanes
// at coffee). The real server, built, started with --demo beside a fresh agents.json full of agents and a
// gatherer of its own it could start: a bare /world is an empty building, the bare page goes to the demo scene, /agents is
// refused, and no gatherer is started.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, get, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentState } from "../../src/server/agents";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
mkdirSync(join(REPO, ".vitest", "tmp"), { recursive: true });
const root = mkdtempSync(join(REPO, ".vitest", "tmp", "demo-")), dist = join(root, "dist"), tniDir = join(root, "tni"), state = join(root, "state");
const procs: ChildProcess[] = [];
let writer: NodeJS.Timeout, tniUrl = "", stderr = "";
// A GATHERER THAT COUNTS EVERY ASK: it answers as a live one would, the agents in it, so a demo that asked
// would have real agents. Before this, the test pointed the gatherer at port 1, and the ungated warm-up's ask failed unseen.
let gatherer: Server;
const asked: string[] = [];
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
/** Wait until the server has been up `ms`, by the time its own start line names (`tni: start <time> pid ...`, stderr). */
async function upFor(ms: number): Promise<void> {
  const began = Date.parse(/^tni: start (\S+Z) pid /m.exec(stderr)?.[1] ?? "");
  if (!Number.isFinite(began)) throw new Error(`the server's start line is not in its stderr: ${stderr}`);
  while (Date.now() - began < ms) await sleep(100);
}
const getJson = (url: string): Promise<{ status: number; body: any; location?: string }> => new Promise((ok, no) => get(url, (r) => { let b = ""; const location = r.headers.location; r.setEncoding("utf8").on("data", (c) => { b += c; }).on("end", () => { try { ok({ status: r.statusCode ?? 0, body: JSON.parse(b), location }); } catch { ok({ status: r.statusCode ?? 0, body: null, location }); } }); }).on("error", no));
// (a live agent state with agents in it, kept fresh: what a server that read it would draw)
const DOC: AgentState = JSON.parse(readFileSync(join(REPO, "web", "fixtures", "agents", "leads-one-talking.json"), "utf8"))[0];

beforeAll(async () => {
  const built = spawnSync(process.execPath, [join("scripts", "build.mjs"), "--outdir", dist], { encoding: "utf8", cwd: REPO });
  if (built.status !== 0) throw new Error(built.stderr);
  // (agents.js beside it: a server that isn't a demo starts it, and says so)
  mkdirSync(tniDir); copyFileSync(join(dist, "main.js"), join(tniDir, "main.js")); copyFileSync(join(dist, "agents.js"), join(tniDir, "agents.js")); mkdirSync(state);
  const write = () => writeFileSync(join(state, "agents.json"), JSON.stringify({ ...DOC, t: Date.now() / 1000 }));
  write();
  writer = setInterval(write, 500);
  gatherer = createServer((req, res) => {
    asked.push(req.url ?? "");
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify([{ ...DOC, t: Date.now() / 1000 - 5 }]));
  });
  await new Promise<void>((ok) => gatherer.listen(0, "127.0.0.1", ok));
  const sysroot = process.env.SystemRoot ?? "C:\\Windows";
  const p = spawn(process.execPath, [join(tniDir, "main.js"), "--port", "0", "--demo"], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    env: { TNI_AGENT_STATE: join(state, "agents.json"), TNI_AGENTS_PORT: String((gatherer.address() as AddressInfo).port), TNI_SOURCE: "file",
      PATH: `${sysroot}\\System32`, SystemRoot: sysroot, USERPROFILE: root, HOME: root } });
  procs.push(p);
  p.stderr!.on("data", (b) => { stderr += b; });
  tniUrl = /http:\/\/127\.0\.0\.1:\d+/.exec(await new Promise<string>((ok) => p.stdout!.once("data", (b) => ok(String(b)))))![0];
}, 60_000);

// (a failing run starts a gatherer, and a plain kill of the server once left it running;
// the teardown kills the server's whole tree, and any gatherer the server said it started, whatever its parent now)
afterAll(async () => {
  clearInterval(writer);
  gatherer?.close();
  const said = [...stderr.matchAll(/started the gatherer, pid (\d+)/g)].map((m) => m[1]);
  for (const p of procs) if (p.pid && p.exitCode === null && p.signalCode === null) { spawnSync("taskkill", ["/PID", String(p.pid), "/T", "/F"]); await Promise.race([new Promise((ok) => p.once("exit", ok)), sleep(5000)]); }
  for (const pid of said) spawnSync("taskkill", ["/PID", pid, "/T", "/F"]);
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}, 60_000);

describe("a demo server beside a live agent state", () => {
  it("answers a bare /world with an empty building, however long it runs", async () => {
    for (let i = 0; i < 10; i++) {
      const w = await getJson(`${tniUrl}/world`);
      expect(w.status).toBe(200);
      expect(w.body.agents).toEqual([]);
      expect(w.body.floors).toEqual([]);
      expect(w.body.beds).toBe(0);
      await sleep(300);
    }
  }, 60_000);     // (3 s of looks and ten asks: under the default 5 s a busy machine ran it out with nothing wrong)
  // (main.ts's wiring of demo.ts's answer, on the built server: the URL a demo's start prints goes to the scene. That the
  // scene then draws is the release proof's, which opens that bare URL in a browser: scripts/clone_check.py --browse)
  it("sends the bare page to the demo scene", async () => {
    for (const p of ["/", "/index.html"]) {
      const r = await getJson(`${tniUrl}${p}`);
      expect([r.status, r.location], p).toEqual([302, "./?agents=demo-work"]);
    }
  });
  it("refuses the live agent state", async () => {
    expect((await getJson(`${tniUrl}/agents`)).status).toBe(404);
  });
  it("starts no gatherer", () => {
    expect(stderr).not.toMatch(/started the gatherer/);
  });
  // (the warm-up asked at start and every 250 ms until answered, and the follower connected at start)
  // COUNTED FROM THE SERVER'S OWN START, AS IT STAMPED IT (its start line on stderr), not from when this test got round to
  // looking: a wait measured on the test's side says nothing of how long the server has been up, and on a slow start it
  // looked before the server had had time to ask anything, so "asked nothing" passed for a server that would have
  it("asks a live gatherer nothing: no history, no stream", async () => {
    await upFor(3000);
    expect(asked).toEqual([]);
    expect(stderr).not.toMatch(/the file's world warmed/);
  }, 60_000);
  // (that a demo writes no world snapshot is held where it can fail: tests/demo-guard.test.ts, on the saver itself. A case
  // here waited past the saver's turn and looked for the file, but a demo server has no world to save, so it passed with the
  // saver ungated too)
});
