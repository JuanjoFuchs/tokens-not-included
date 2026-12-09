// THE GATHERER, ASKED FOR A TARGET IT CAN'T READ (src/server/request.ts): its request handler read every target with
// `new URL`, which throws on a path of two slashes (a URL with no host), and a throw there ends the process: the one writer
// of the agent state, gone on one request any page in a browser can send. The gatherer as a real program, built fresh, a
// throwaway home, no herdr and no Command Bridge, on a port the system picks. The server's own case is the serve-gzip test's.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { get } from "node:http";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
mkdirSync(join(REPO, ".vitest", "tmp"), { recursive: true });
const root = mkdtempSync(join(REPO, ".vitest", "tmp", "badpath-")), dist = join(root, "dist");
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
let proc: ChildProcess, base = "";
const status = (path: string): Promise<number> => new Promise((ok) => get(`${base}${path}`, (r) => { r.resume(); ok(r.statusCode ?? 0); }).on("error", () => ok(0)));

beforeAll(async () => {
  const built = spawnSync(process.execPath, [join("scripts", "build.mjs"), "--outdir", dist], { encoding: "utf8", cwd: REPO });
  if (built.status !== 0) throw new Error(built.stderr);
  mkdirSync(join(root, "cfg", "projects"), { recursive: true });
  const sysroot = process.env.SystemRoot ?? "C:\\Windows";
  const plain = process.platform === "win32" ? `${sysroot}\\System32` : ["/usr/bin", "/bin"].join(delimiter);
  let out = "";
  proc = spawn(process.execPath, [join(dist, "agents.js")], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
    env: { TNI_CLAUDE_DIRS: join(root, "cfg"), TNI_AGENTS_PORT: "0", TNI_AGENT_STATE: join(root, "state", "agents.json"), TNI_TOOLS: "none",
           PATH: plain, SystemRoot: sysroot, USERPROFILE: root, HOME: root } });
  proc.stdout!.on("data", (b) => { out += String(b); });
  for (const end = Date.now() + 30_000; !/127\.0\.0\.1:\d+\//.test(out); await sleep(50)) if (Date.now() > end) throw new Error("the gatherer never said its port");
  base = `http://127.0.0.1:${/127\.0\.0\.1:(\d+)\//.exec(out)![1]}`;
  // (answering at all: 503 until its first document, 200 after)
  for (const end = Date.now() + 30_000; (await status("/agents")) === 0; await sleep(100)) if (Date.now() > end) throw new Error("the gatherer never answered");
}, 90_000);

afterAll(async () => {
  if (proc && proc.exitCode === null && proc.signalCode === null) { const gone = new Promise((ok) => proc.once("exit", ok)); proc.kill(); await Promise.race([gone, sleep(5000)]); }
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}, 60_000);

describe("the gatherer, a path it can't read", () => {
  it.each(["//", "/%zz"])("%s is answered, and the gatherer is still there for the next request", async (bad) => {
    expect(await status(bad)).not.toBe(0);
    expect(await status("/agents")).not.toBe(0);
    expect(proc.exitCode).toBeNull();
  });
  it("a broken escape is a 400", async () => {
    expect(await status("/%zz")).toBe(400);
  });
});
