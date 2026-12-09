// AFTER A TNI RESTART THE FILE'S WORLD KNOWS WHAT THE CONTRACT'S DOES (the switch frame; AC11
// chunk 2). TNI's server steps the contract's world through the follower's warm-up, a document a second over the stream's
// last 10 minutes, but the file's only from the documents it reads after it starts: the gatherer's own warm-up of the file
// side made one a second too, and kept only the newest. So a lane whose last station was minutes back, now at work with no
// call (thinking), went back to that station in the contract's world and stayed at the cafe in the file's. The file's
// world is what the page shows whenever the contract isn't served (the fallback), so it matters after the switch too.
//
// A real gatherer and TNI's server on a throwaway home, both started after the logs are written, as at a restart: an Edit
// 200 s back, its turn over, then a prompt 30 s back with no call since.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { get } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { boundPort } from "../gatherer-port";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
mkdirSync(join(REPO, ".vitest", "tmp"), { recursive: true });
const root = mkdtempSync(join(REPO, ".vitest", "tmp", "filewarm-")), dist = join(root, "dist"), tniDir = join(root, "tni"), state = join(root, "state");
const SID = "11111111-2222-4333-8444-555555555555", logs = join(root, "cfg", "projects", "p"), repo = join(root, "shop");
const procs: ChildProcess[] = [];
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const getJson = (url: string): Promise<any> => new Promise((ok, no) => get(url, (r) => { let b = ""; r.setEncoding("utf8").on("data", (c) => { b += c; }).on("end", () => { try { ok(JSON.parse(b)); } catch (e) { no(e); } }); }).on("error", no));
async function until<T>(what: string, f: () => Promise<T | null | undefined | false>, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    try { const v = await f(); if (v) return v; } catch { /* not up yet */ }
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
}
let gport = 0;
const sysroot = process.env.SystemRoot ?? "C:\\Windows";
const env = () => ({ TNI_CLAUDE_DIRS: join(root, "cfg"), TNI_AGENTS_PORT: String(gport), TNI_AGENT_STATE: join(state, "agents.json"), TNI_GATHERER: `http://127.0.0.1:${gport}`,
  TNI_SOURCE: "file", PATH: `${sysroot}\\System32`, SystemRoot: sysroot, USERPROFILE: root, HOME: root });
function start(file: string, ...args: string[]) {
  const proc = spawn(process.execPath, [file, ...args], { env: env(), stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  procs.push(proc);
  return { proc, out: new Promise<string>((ok) => proc.stdout!.once("data", (b) => ok(String(b)))) };
}

beforeAll(async () => {
  const built = spawnSync(process.execPath, [join("scripts", "build.mjs"), "--outdir", dist], { encoding: "utf8", cwd: REPO });
  if (built.status !== 0) throw new Error(built.stderr);
  mkdirSync(tniDir); copyFileSync(join(dist, "main.js"), join(tniDir, "main.js"));
  mkdirSync(logs, { recursive: true }); mkdirSync(join(repo, ".git"), { recursive: true }); mkdirSync(state);
  const now = Date.now() / 1000, iso = (t: number) => new Date(t * 1000).toISOString();
  const use = (t: number, id: string, name: string, input: object) => ({ type: "assistant", timestamp: iso(t), sessionId: SID,
    message: { model: "claude-opus-5-5", role: "assistant", content: [{ type: "tool_use", id, name, input }], usage: { input_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 1 } } });
  const res = (t: number, id: string) => ({ type: "user", timestamp: iso(t), message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } });
  writeFileSync(join(logs, `${SID}.jsonl`), [
    { type: "agent-name", agentName: "worker-a", sessionId: SID },
    { type: "user", timestamp: iso(now - 210), message: { role: "user", content: "go" } },
    use(now - 200, "toolu_000000000000000000000001", "Edit", { file_path: join(repo, "notes.md"), old_string: "a", new_string: "b" }), res(now - 199, "toolu_000000000000000000000001"),
    { type: "assistant", timestamp: iso(now - 198), message: { role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text: "done" }] } },
    { type: "system", subtype: "turn_duration", timestamp: iso(now - 197.5), durationMs: 12000 },
    // (at work again, thinking: a prompt and nothing since)
    { type: "user", timestamp: iso(now - 30), message: { role: "user", content: "and now" } },
  ].map((o) => JSON.stringify(o)).join("\n") + "\n");
  // (the gatherer binds 0 and says what it got, so no freed port waits to be taken: ../gatherer-port.ts)
  gport = boundPort(await start(join(dist, "agents.js")).out);
  await start(join(tniDir, "main.js"), "--port", "0").out.then((o) => { (globalThis as any).tniUrl = /http:\/\/127\.0\.0\.1:\d+/.exec(o)![0]; });
}, 60_000);

afterAll(async () => {
  for (const p of procs) if (p.exitCode === null && p.signalCode === null) { p.kill(); await Promise.race([new Promise((ok) => p.once("exit", ok)), sleep(5000)]); }
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}, 60_000);

describe("after a TNI restart, the file's world has the same 10 minutes as the contract's", () => {
  it("a lane thinking now, its last station minutes back: the same place in both worlds", async () => {
    const tni = (globalThis as any).tniUrl as string;
    const both = await until("a pair with worker-a working in both", async () => {
      const b = await getJson(`${tni}/both`);
      const w = (s: "file" | "contract") => b.worlds?.[s]?.agents?.find((a: any) => a.lane === "worker-a");
      return w("file") && w("contract") && b.contract.agents.find((a: any) => a.lane === "worker-a")?.activity === "working" && b;
    });
    const at = (s: "file" | "contract") => both.worlds[s].agents.find((a: any) => a.lane === "worker-a").at;
    // (the contract's, warmed: back at its last station, notes.md, not the cafe)
    expect(at("contract")).not.toBe("cafe");
    expect(at("file")).toEqual(at("contract"));
  }, 60_000);
});
