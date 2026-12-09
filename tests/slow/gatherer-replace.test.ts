// A SERVER REPLACES A GATHERER OLDER THAN ITSELF, as real programs (src/server/replace.ts; its decisions are
// tests/replace.test.ts): the gatherer and the server built fresh into a throwaway root with one session, each run on ports
// of its own, never the live ones. The gatherer says its build at /build and leaves when asked at /leave (a POST only); a
// server whose own gatherer file was rebuilt after the running gatherer started asks it to leave and starts its own; a
// gatherer of another checkout's file is left running, and said.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
mkdirSync(join(REPO, ".vitest", "tmp"), { recursive: true });
const root = mkdtempSync(join(REPO, ".vitest", "tmp", "greplace-")), dist = join(root, "dist"), other = join(root, "other", "dist");
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const procs: ChildProcess[] = [], pids: number[] = [];

beforeAll(() => {
  const built = spawnSync(process.execPath, [join("scripts", "build.mjs"), "--outdir", dist], { encoding: "utf8", cwd: REPO });
  if (built.status !== 0) throw new Error(built.stderr);
  // (another checkout's copy of the same build: a spare's, a worktree's)
  cpSync(dist, other, { recursive: true });
  const logs = join(root, "cfg", "projects", "p");
  mkdirSync(logs, { recursive: true });
  mkdirSync(join(root, "web"), { recursive: true });
  writeFileSync(join(logs, "s1.jsonl"), JSON.stringify({ type: "agent-name", agentName: "vega" }) + "\n");
}, 60_000);

afterAll(async () => {
  for (const p of procs) if (p.exitCode === null && p.signalCode === null) { const gone = new Promise((ok) => p.once("exit", ok)); p.kill("SIGKILL"); await gone; }
  for (const pid of pids) try { process.kill(pid, "SIGKILL"); } catch { /* gone already */ }
  await sleep(200);
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

async function until(cond: () => boolean | Promise<boolean>, ms: number, what: string): Promise<void> {
  for (const end = Date.now() + ms; !(await cond()); await sleep(100)) if (Date.now() > end) throw new Error(`timed out: ${what}`);
}
const sysroot = process.env.SystemRoot ?? "C:\\Windows";
const PLAIN = process.platform === "win32" ? `${sysroot}\\System32;${dirname(process.execPath)}` : ["/usr/bin", "/bin", dirname(process.execPath)].join(delimiter);
const env = (state: string, extra: Record<string, string> = {}) => ({ TNI_CLAUDE_DIRS: join(root, "cfg"), TNI_AGENT_STATE: join(state, "agents.json"),
  TNI_TOOLS: "none", PATH: PLAIN, SystemRoot: sysroot, USERPROFILE: root, HOME: root, TNI_BRIDGE: "off", ...extra });
async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  const port = (s.address() as { port: number }).port;
  await new Promise((ok) => s.close(ok));
  return port;
}
const exited = (p: ChildProcess) => p.exitCode !== null || p.signalCode !== null;
const build = async (port: number) => { try { const r = await fetch(`http://127.0.0.1:${port}/build`); return r.ok ? (await r.json()) as { pid: number; file: string; builtMs: number } : null; } catch { return null; } };

/** A gatherer from `from` (a dist folder) on `port`. */
function gatherer(from: string, port: number) {
  const state = mkdtempSync(join(root, "state-"));
  let out = "";
  const proc = spawn(process.execPath, [join(from, "agents.js")], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true, env: env(state, { TNI_AGENTS_PORT: String(port) }) });
  procs.push(proc);
  proc.stdout!.on("data", (b) => { out += String(b); });
  return { proc, state, out: () => out, up: () => until(async () => (await build(port)) !== null, 60_000, "the gatherer's /build") };
}
/** A server from `dist` beside the gatherer on `port`, its state where the gatherer's is. */
function server(state: string, port: number) {
  let err = "";
  const proc = spawn(process.execPath, [join(dist, "main.js"), "--port", "0"], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true, env: env(state, { TNI_AGENTS_PORT: String(port) }) });
  procs.push(proc);
  proc.stderr!.on("data", (b) => {
    err += String(b);
    // (the gatherer it starts is detached, no child of this test: stopped by the pid it names)
    for (const m of err.matchAll(/started the gatherer, pid (\d+)/g)) if (!pids.includes(Number(m[1]))) pids.push(Number(m[1]));
  });
  return { proc, err: () => err };
}

describe("a gatherer says its build, and leaves when asked", () => {
  it("/build: its pid and the file it runs; /leave: a GET refused, a POST answered and the gatherer gone with 0", async () => {
    const port = await freePort(), g = gatherer(dist, port);
    await g.up();
    const b = await build(port);
    expect(b?.pid).toBe(g.proc.pid);
    expect(b?.file.toLowerCase()).toBe(join(dist, "agents.js").toLowerCase());
    expect((await fetch(`http://127.0.0.1:${port}/leave`)).status).toBe(405);
    expect((await fetch(`http://127.0.0.1:${port}/leave`, { method: "POST" })).status).toBe(202);
    await until(() => exited(g.proc), 15_000, "its exit");
    expect(g.proc.exitCode).toBe(0);
    expect(g.out()).toMatch(/asked to leave by a server of a later build/);
  }, 120_000);
});

describe("a server and the gatherer it finds", () => {
  it("its own file, rebuilt since the gatherer started: asked to leave, and the server's own takes the port", async () => {
    const port = await freePort(), g = gatherer(dist, port);
    await g.up();
    // (a rebuild: the file the server runs its gatherer from is newer than the running gatherer's start)
    const later = new Date(Date.now() + 60_000);
    utimesSync(join(dist, "agents.js"), later, later);
    const s = server(g.state, port);
    await until(() => exited(g.proc), 30_000, "the old gatherer's exit");
    expect(g.proc.exitCode).toBe(0);
    await until(async () => { const b = await build(port); return !!b && b.pid !== g.proc.pid; }, 60_000, "the server's own gatherer");
    expect(s.err()).toMatch(/from before its last build: asking it to leave/);
  }, 180_000);

  it("another checkout's gatherer: left running, and said", async () => {
    const port = await freePort(), g = gatherer(other, port);
    await g.up();
    const s = server(g.state, port);
    await until(() => /another checkout's/.test(s.err()), 30_000, "the server's line on it");
    await sleep(3000);
    expect(exited(g.proc)).toBe(false);
    expect((await build(port))?.pid).toBe(g.proc.pid);
  }, 120_000);
});
