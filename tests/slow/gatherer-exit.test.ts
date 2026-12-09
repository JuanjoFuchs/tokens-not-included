// A GATHERER A SERVER STARTED LEAVES WITH ITS LAST SERVER (src/server/servers.ts), as real programs: the gatherer built
// fresh, a throwaway home with one session, no herdr and no Command Bridge, the grace cut to 2 s (TNI_SERVERS_GRACE_S).
// The count's rules are tests/servers.test.ts; here, that the process really counts its /events streams and really goes:
// started with the flag and never followed, followed and then dropped, two followers, started without the flag; and the
// server itself, killed with no cleanup, taking the gatherer it started with it unless told the gatherer stays.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttp, get, type ClientRequest } from "node:http";
import { createServer } from "node:net";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Follower } from "../../src/server/follow";
import { FLAG } from "../../src/server/servers";
import { leftBeforeFollowed } from "../left-early";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
mkdirSync(join(REPO, ".vitest", "tmp"), { recursive: true });
const root = mkdtempSync(join(REPO, ".vitest", "tmp", "gexit-")), dist = join(root, "dist");
const GRACE_S = 2;
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const procs: ChildProcess[] = [], pids: number[] = [], streams: ClientRequest[] = [];

beforeAll(() => {
  const built = spawnSync(process.execPath, [join("scripts", "build.mjs"), "--outdir", dist], { encoding: "utf8", cwd: REPO });
  if (built.status !== 0) throw new Error(built.stderr);
  const logs = join(root, "cfg", "projects", "p");
  mkdirSync(logs, { recursive: true });
  mkdirSync(join(root, "web"), { recursive: true });
  writeFileSync(join(logs, "s1.jsonl"), [
    { type: "agent-name", agentName: "vega" },
    { type: "assistant", timestamp: new Date(Date.now() - 20_000).toISOString(), message: { content: [{ type: "tool_use", id: "toolu_1", name: "Read", input: { file_path: join(root, "a.ts") } }] } },
  ].map((o) => JSON.stringify(o) + "\n").join(""));
}, 60_000);

afterAll(async () => {
  for (const s of streams) s.destroy();
  for (const p of procs) if (p.exitCode === null && p.signalCode === null) { const gone = new Promise((ok) => p.once("exit", ok)); p.kill("SIGKILL"); await gone; }
  // (a gatherer a server started is detached, no child of this test: stopped by the pid its server named)
  for (const pid of pids) try { process.kill(pid, "SIGKILL"); } catch { /* gone already, as it should be */ }
  await sleep(200);
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

async function until(cond: () => boolean | Promise<boolean>, ms: number, what: string): Promise<void> {
  for (const end = Date.now() + ms; !(await cond()); await sleep(100)) if (Date.now() > end) throw new Error(`timed out: ${what}`);
}
const sysroot = process.env.SystemRoot ?? "C:\\Windows";
/** No herdr, no Command Bridge: the system's own folder, or none where there isn't one. */
const PLAIN = process.platform === "win32" ? `${sysroot}\\System32` : ["/usr/bin", "/bin"].join(delimiter);
const env = (state: string, extra: Record<string, string> = {}) => ({ TNI_CLAUDE_DIRS: join(root, "cfg"), TNI_AGENT_STATE: join(state, "agents.json"),
  TNI_SERVERS_GRACE_S: String(GRACE_S), TNI_TOOLS: "none", PATH: PLAIN, SystemRoot: sysroot, USERPROFILE: root, HOME: root, ...extra });
const status = async (url: string) => { try { return (await fetch(url)).status; } catch { return 0; } };
async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  const port = (s.address() as { port: number }).port;
  await new Promise((ok) => s.close(ok));
  return port;
}

/** The gatherer alone, on a port the system picks; `args`: FLAG or nothing. */
function gatherer(args: string[], extra: Record<string, string> = {}) {
  const state = mkdtempSync(join(root, "state-"));
  let out = "", err = "";
  const proc = spawn(process.execPath, [join(dist, "agents.js"), ...args], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true, env: env(state, { TNI_AGENTS_PORT: "0", ...extra }) });
  procs.push(proc);
  proc.stdout!.on("data", (b) => { out += String(b); });
  proc.stderr!.on("data", (b) => { err += String(b); });
  const base = () => `http://127.0.0.1:${/127\.0\.0\.1:(\d+)\//.exec(out)?.[1]}`;
  return { proc, out: () => out, err: () => err, base,
    /** Its stream can be followed: the entities without totals answer from the stream's first step. Asked there, never
     *  at /events, which would itself be counted as a server. */
    ready: () => until(async () => out.includes("127.0.0.1:") && (await status(`${base()}/entities?totals=0`)) === 200, 60_000, "the gatherer's stream"),
    /** A server's stream: /events held open until destroyed, as a follower holds it. */
    follow: () => new Promise<ClientRequest>((ok, no) => {
      const req = get(`${base()}/events`, (r) => { if (r.statusCode !== 200) no(new Error(`/events ${r.statusCode}`)); else { r.resume(); ok(req); } });
      // (destroyed by the test later, which settles nothing; refused before any answer, the gatherer is gone: said)
      req.on("error", no);
      streams.push(req);
    }) };
}
const exited = (p: ChildProcess) => p.exitCode !== null || p.signalCode !== null;
// THAT IT GOES, NEVER HOW SOON: the waits for an exit are a minute, for a hang. The grace is the gatherer's own 2 s here,
// and "gone within the grace and 10 s" on this test's clock failed on a busy machine with the gatherer leaving as it should.
const GONE_MS = 60_000;
/** A flagged gatherer with `n` followers on it. THE FOLLOWERS MUST COME INSIDE THE GRACE, which runs from the moment its
 *  stream can be followed: on a busy machine the 2 s could pass between this test seeing it ready and its connect, and the
 *  gatherer left, as it should with no server, before the case began. That is the first test's behaviour, not a fault
 *  of this one's, and ONLY THAT start is made again (tests/left-early.ts): a follow failed with no follower on it yet,
 *  and the gatherer itself has ended by its own rule, exit 0 with its word for why. Each such start is said, so a run that needed them shows it.
 *  Anything else fails the case at once: a gatherer that left with every follower holding it, one that ended any other
 *  way, a ready or a follow that failed with the gatherer still up. Made again on any error, an early exit was hidden up
 *  to five times. */
async function followed(n: number): Promise<{ g: ReturnType<typeof gatherer>; streams: ClientRequest[] }> {
  const again: string[] = [];
  for (let tries = 1; tries <= 5; tries++) {
    const g = gatherer([FLAG]), held: ClientRequest[] = [];
    let failed: unknown = null;
    try {
      await g.ready();
      for (let i = 0; i < n; i++) held.push(await g.follow());
    } catch (e) { failed = e; }
    if (failed === null) {
      // (every follower holds it: if it has left all the same, that is the case's own fault to show, never a start to repeat)
      if (exited(g.proc)) throw new Error(`the gatherer left with ${n} follower(s) holding it, exit ${g.proc.exitCode}: ${g.out()}${g.err()}`);
      // (how many starts it took, every run, so a rate that creeps up is seen in the output before it is a red)
      console.log(`gatherer-exit: ${n} follower(s) on the gatherer at start ${tries} of at most 5`);
      return { g, streams: held };
    }
    // (a refused connect can be seen a moment before the process's own exit is: its exit is waited for, a hang's worth)
    for (const end = Date.now() + 10_000; !exited(g.proc) && Date.now() < end;) await sleep(50);
    // (with even one follower on it, a gatherer that left has left while followed: thrown, with what the test saw)
    if (!leftBeforeFollowed({ followFailed: true, held: held.length, exitCode: g.proc.exitCode, out: g.out() })) {
      throw new Error(`the gatherer was not followed, and it had not simply left unfollowed: ${held.length} of ${n} follower(s) on it, exit ${g.proc.exitCode}: ${(failed as Error).message}\n${g.out()}${g.err()}`);
    }
    again.push(`start ${tries}: left at its grace with no follower on it yet (${(failed as Error).message})`);
    console.log(`gatherer-exit: a start made again, ${again.at(-1)}`);
  }
  throw new Error(`five gatherers in a row left before a follower reached them:\n${again.join("\n")}`);
}

describe("the gatherer leaves with its last server", () => {
  it("started with the flag and never followed: it exits 0 once the grace is over, and says why", async () => {
    // (not waited on to be ready first: it may leave before this test looks, and its leaving is what is waited for)
    const g = gatherer([FLAG]);
    await until(() => exited(g.proc), GONE_MS + 60_000, "its exit");
    expect(g.proc.exitCode).toBe(0);
    expect(g.out()).toMatch(/no server for \d+ s, and a server started this gatherer: leaving/);
    // (and its own end, with the code and how long it ran)
    expect(g.err()).toMatch(/tni-agents: exiting with code 0 after \d+\.\d s\n/);
  }, 180_000);

  it("followed, it stays well past the grace; its follower dropped, it goes", async () => {
    const { g, streams: [s] } = await followed(1);
    await sleep((GRACE_S + 4) * 1000);
    expect(exited(g.proc), g.out()).toBe(false);
    // (a socket destroyed, nothing said: what a killed server's end of the stream looks like)
    s.destroy();
    await until(() => exited(g.proc), GONE_MS, "its exit after the drop");
    expect(g.proc.exitCode).toBe(0);
  }, 600_000);

  it("two followers: the second holds it after the first has gone", async () => {
    const { g, streams: [a, b] } = await followed(2);
    a.destroy();
    await sleep((GRACE_S + 4) * 1000);
    expect(exited(g.proc), g.out()).toBe(false);
    b.destroy();
    await until(() => exited(g.proc), GONE_MS, "its exit after the second");
  }, 600_000);

  it("started without the flag, it stays with no server at all, the short grace set or not", async () => {
    const g = gatherer([]);
    await g.ready();
    await sleep((GRACE_S + 6) * 1000);
    expect(exited(g.proc), g.out()).toBe(false);
    const s = await g.follow();
    s.destroy();
    await sleep((GRACE_S + 4) * 1000);
    expect(exited(g.proc), g.out()).toBe(false);
  }, 120_000);
});

// A LOOP GONE IS THE GATHERER GONE, AND SAID (a live gatherer once went with nothing in its log): which loop, its code,
// how long the gatherer ran, then the process's own end with the same code. TNI_LOOP_EXIT ends one loop's thread.
describe("a loop that exits", () => {
  for (const loop of ["agent-state", "stream"]) {
    it(`the ${loop} loop ending with code 3: the gatherer exits 3 and says which loop, its code and its uptime`, async () => {
      const g = gatherer([], { TNI_LOOP_EXIT: `${loop}:3` });
      await until(() => exited(g.proc), 60_000, "its exit");
      expect(g.proc.exitCode).toBe(3);
      expect(g.err()).toMatch(new RegExp(`tni-agents: the ${loop} loop exited with code 3 after \\d+\\.\\d s: leaving\\n`));
      expect(g.err()).toMatch(/tni-agents: exiting with code 3 after \d+\.\d s\n/);
    }, 120_000);
  }
});

// THE SERVER AND THE GATHERER IT STARTS: dist/main.js beside dist/agents.js, as `npm start` runs them, on ports this test
// found free. The server is killed outright, so nothing of its own can tell the gatherer.
/** A server on a gatherer port and state folder of its own. No TNI_GATHERER: it follows the gatherer it starts, by
 *  TNI_AGENTS_PORT, as `npm start` does. */
async function server(extra: Record<string, string> = {}) {
  const state = mkdtempSync(join(root, "state-")), gport = await freePort();
  let err = "", out = "";
  const proc = spawn(process.execPath, [join(dist, "main.js"), "--port", "0"], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
    env: env(state, { TNI_AGENTS_PORT: String(gport), ...extra }) });
  procs.push(proc);
  // (every gatherer it starts, the first and any later one: each is detached, and stopped at the end by its pid)
  const started = () => [...err.matchAll(/started the gatherer, pid (\d+)/g)].map((m) => Number(m[1]));
  proc.stderr!.on("data", (b) => { err += String(b); for (const p of started()) if (!pids.includes(p)) pids.push(p); });
  proc.stdout!.on("data", (b) => { out += String(b); });
  await until(() => started().length > 0, 30_000, "the server starting its gatherer");
  const gatherer = `http://127.0.0.1:${gport}`;
  // (the server's follower is on the stream: /follow says so)
  const followed = async () => { try { return (await (await fetch(`${/(http:\/\/127\.0\.0\.1:\d+)\//.exec(out)![1]}/follow`)).json()).connected === true; } catch { return false; } };
  await until(() => out.includes("http://127.0.0.1:") && followed(), 90_000, "the server following its gatherer");
  return { proc, gatherer, started, followed };
}
const kill = async (p: ChildProcess) => { const gone = new Promise((ok) => p.once("exit", ok)); p.kill("SIGKILL"); await gone; };

describe("a server killed with no cleanup", () => {
  it("its gatherer outlives the grace while the server runs, and is gone soon after the server is killed", async () => {
    const s = await server();
    await sleep((GRACE_S + 4) * 1000);
    expect(await status(`${s.gatherer}/agents`)).toBe(200);
    await kill(s.proc);
    await until(async () => (await status(`${s.gatherer}/agents`)) === 0, GONE_MS, "the gatherer gone after its server");
  }, 180_000);

  it("told the gatherer stays (TNI_GATHERER_STAYS=1, the live start's word), it is still answering long after", async () => {
    const s = await server({ TNI_GATHERER_STAYS: "1" });
    await kill(s.proc);
    await sleep((GRACE_S + 8) * 1000);
    expect(await status(`${s.gatherer}/agents`)).toBe(200);
  }, 180_000);
});

// NO GATHERER ON THE PORT WHILE A SERVER RUNS: the server starts one again (servers.ts `startsAgain`). The way there that
// can be staged is the gatherer stopped outright under a running server: the same refused port a server meets when the
// gatherer it found at its start left at the end of another server's grace.
describe("a server starts its gatherer again", () => {
  it("its gatherer stopped under it: within its ten seconds and a start, one answers again and the server follows it", async () => {
    const s = await server();
    const first = s.started()[0];
    process.kill(first, "SIGKILL");
    await until(async () => (await status(`${s.gatherer}/agents`)) === 0, 10_000, "the port refused");
    await until(async () => s.started().length > 1 && (await status(`${s.gatherer}/agents`)) === 200 && await s.followed(), 60_000, "a gatherer back and followed");
    expect(s.started()[1]).not.toBe(first);
  }, 180_000);
});

// THE FOLLOWER'S OWN WORD FOR IT: refused only when nothing holds the port, never for a gatherer that answers, whatever
// it answers. Against a closed port and a stub, on this test's own loopback.
describe("the follower says when its connect is refused", () => {
  it("a closed port: refused, dated; a gatherer answering 503 there afterwards: not refused", async () => {
    const port = await freePort();
    const f = new Follower(`http://127.0.0.1:${port}`), began = Date.now();
    f.start();
    try {
      await until(() => f.status().refused !== null, GONE_MS, "the refused connect");
      // (dated when it was refused: between the follower's start and now, however long this test took to look;
      // "within the last 20 s" was this test's pace)
      const refused = f.status().refused!;
      expect(refused >= began && refused <= Date.now(), `refused ${refused}, begun ${began}`).toBe(true);
      const stub = createHttp((_req, res) => res.writeHead(503).end());
      await new Promise<void>((ok) => stub.listen(port, "127.0.0.1", ok));
      try { await until(() => f.status().refused === null, GONE_MS, "the answer taking it back"); } finally { stub.close(); stub.closeAllConnections(); }
    } finally { f.stop(); }
  }, 180_000);
});
