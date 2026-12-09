// TNI ON A MACHINE WITH NO COMMAND BRIDGE, END TO END: the gatherer and the server, both sources, built from this checkout
// and run on a made-up home with no `command-bridge` and no herdr on PATH. Every agent of the logs is placed, and neither
// process ever starts a search for Command Bridge.
//
// The search is caught by a tripwire: a folder on PATH holds `command-bridge.cmd`, which writes a mark when run, while
// PATHEXT names only `.EXE`, so the command is not on PATH as the machine resolves a bare name. A search started anyway
// (`command-bridge.cmd status`, an explicit name) runs it and leaves the mark. Windows only: the tripwire is cmd's.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { get } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
mkdirSync(join(REPO, ".vitest", "tmp"), { recursive: true });
const root = mkdtempSync(join(REPO, ".vitest", "tmp", "nobridge-")), dist = join(root, "dist"), trap = join(root, "trap"), mark = join(root, "searched");
const procs: ChildProcess[] = [];
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const getJson = (url: string): Promise<{ status: number; body: any }> => new Promise((ok) => get(url, (r) => { let b = ""; r.setEncoding("utf8").on("data", (c) => { b += c; }).on("end", () => { try { ok({ status: r.statusCode ?? 0, body: JSON.parse(b) }); } catch { ok({ status: r.statusCode ?? 0, body: null }); } }); }).on("error", () => ok({ status: 0, body: null })));
const sysroot = process.env.SystemRoot ?? "C:\\Windows";
const env = (extra: Record<string, string>) => ({ PATH: [trap, `${sysroot}\\System32`].join(";"), PATHEXT: ".EXE", SystemRoot: sysroot,
  USERPROFILE: root, HOME: root, TNI_CLAUDE_DIRS: join(root, "cfg"), TNI_TOOLS: "none", ...extra });

/** A process of dist's, and the first `127.0.0.1:<port>` it prints. */
async function start(script: string, extra: Record<string, string>, args: string[] = []): Promise<string> {
  const p = spawn(process.execPath, [join(dist, script), ...args], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: env(extra) });
  procs.push(p);
  let out = "";
  p.stdout!.on("data", (b) => { out += b; });
  p.stderr!.resume();
  for (let i = 0; i < 300 && !/127\.0\.0\.1:\d+/.test(out); i++) await sleep(100);
  return /http:\/\/127\.0\.0\.1:\d+/.exec(out)![0];
}

let gatherer = "", fileTni = "", contractTni = "";
beforeAll(async () => {
  const built = spawnSync(process.execPath, [join("scripts", "build.mjs"), "--outdir", dist], { encoding: "utf8", cwd: REPO });
  if (built.status !== 0) throw new Error(built.stderr);
  mkdirSync(trap);
  writeFileSync(join(trap, "command-bridge.cmd"), `@echo searched> "${mark}"\r\n`);
  const logs = join(root, "cfg", "projects", "p"), state = join(root, "state");
  mkdirSync(logs, { recursive: true }); mkdirSync(state);
  const at = (s: number) => new Date(Date.now() - s * 1000).toISOString();
  writeFileSync(join(logs, "s1.jsonl"), [
    { type: "agent-name", agentName: "vega" },
    { type: "assistant", timestamp: at(20), cwd: root, message: { content: [{ type: "tool_use", id: "toolu_1", name: "Read", input: { file_path: join(root, "a.ts") } }] } },
    { type: "user", timestamp: at(19), cwd: root, message: { content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "x" }] } },
  ].map((o) => JSON.stringify(o) + "\n").join(""));
  const agentState = join(state, "agents.json");
  gatherer = await start("agents.js", { TNI_AGENTS_PORT: "0", TNI_AGENT_STATE: agentState });
  fileTni = await start("main.js", { TNI_GATHERER: gatherer, TNI_AGENT_STATE: agentState, TNI_SOURCE: "file" }, ["--port", "0"]);
  contractTni = await start("main.js", { TNI_GATHERER: gatherer, TNI_AGENT_STATE: agentState, TNI_SOURCE: "contract" }, ["--port", "0"]);
}, 120_000);

afterAll(async () => {
  for (const p of procs) if (p.exitCode === null && p.signalCode === null) { p.kill(); await Promise.race([new Promise((ok) => p.once("exit", ok)), sleep(5000)]); }
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}, 60_000);

describe.runIf(process.platform === "win32")("TNI with no Command Bridge and no herdr", () => {
  it("places every agent of the logs on both sources, and never searches for Command Bridge", async () => {
    const placed = async (tni: string) => {
      for (let i = 0; i < 300; i++) {
        const w = await getJson(`${tni}/world`);
        if (w.status === 200 && w.body?.agents?.some((a: { lane: string }) => a.lane === "vega")) return true;
        await sleep(100);
      }
      return false;
    };
    expect(await placed(fileTni), "the file source").toBe(true);
    expect(await placed(contractTni), "the contract source").toBe(true);
    // (past the first searches every reader made before: 15 s, the old retry, and a little more)
    await sleep(17_000);
    expect(existsSync(mark), "a reader ran command-bridge").toBe(false);
  }, 120_000);
});
