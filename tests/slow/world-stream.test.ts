// THE WORLD PUSHED, END TO END: the gatherer and the server built from this checkout, on a made-up home, and two pages
// following /world/stream. Both get the same worlds in the same order from one making of each; a world goes out when it
// changed, never once per tick; a page that joins late gets the world at once. Counted in documents and events, never
// against the clock.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { get, type IncomingMessage } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { childEnv } from "../child-env";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
mkdirSync(join(REPO, ".vitest", "tmp"), { recursive: true });
const root = mkdtempSync(join(REPO, ".vitest", "tmp", "worldstream-")), dist = join(root, "dist");
const procs: ChildProcess[] = [];
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
async function until<T>(what: string, f: () => T | null | undefined | false | Promise<T | null | undefined | false>, ms = 60_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) { const v = await f(); if (v) return v; }
  throw new Error(`never: ${what}`);
}
const getJson = (url: string): Promise<any> => new Promise((ok) => get(url, (r) => { let b = ""; r.setEncoding("utf8").on("data", (c) => { b += c; }).on("end", () => { try { ok(JSON.parse(b)); } catch { ok(null); } }); }).on("error", () => ok(null)));

/** A page following the stream: every event's world time (`t`), the text of each and of its world alone (an event's
 *  `now` differs at every send, so a world sent twice is seen in `world`, never in `text`), in order. */
function follow(url: string) {
  const events: { t: number; text: string; world: string }[] = [];
  let res: IncomingMessage | null = null, buf = "";
  get(`${url}/world/stream`, (r) => {
    res = r;
    r.setEncoding("utf8").on("data", (c: string) => {
      buf += c;
      let i: number;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        if (!block.startsWith("data: ")) continue;
        const text = block.slice(6);
        const world = JSON.parse(text).world;
        events.push({ t: world.t, text, world: JSON.stringify(world) });
      }
    });
  });
  return { events, close: () => res?.destroy() };
}

/** A process of dist's, and the first `127.0.0.1:<port>` it prints. */
async function start(script: string, extra: Record<string, string>, args: string[] = []): Promise<string> {
  const env = { ...childEnv(root), TNI_CLAUDE_DIRS: join(root, "cfg"), TNI_TOOLS: "none", TNI_BRIDGE: "off", ...extra };
  const p = spawn(process.execPath, [join(dist, script), ...args], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env });
  procs.push(p);
  let out = "";
  p.stdout!.on("data", (b) => { out += b; });
  p.stderr!.resume();
  return until(`${script}'s address`, () => /http:\/\/127\.0\.0\.1:\d+/.exec(out)?.[0]);
}

let tni = "";
beforeAll(async () => {
  const built = spawnSync(process.execPath, [join("scripts", "build.mjs"), "--outdir", dist], { encoding: "utf8", cwd: REPO });
  if (built.status !== 0) throw new Error(built.stderr);
  const logs = join(root, "cfg", "projects", "p"), state = join(root, "state");
  mkdirSync(logs, { recursive: true }); mkdirSync(state);
  const at = (s: number) => new Date(Date.now() - s * 1000).toISOString();
  writeFileSync(join(logs, "s1.jsonl"), [
    { type: "agent-name", agentName: "vega" },
    { type: "assistant", timestamp: at(20), cwd: root, message: { content: [{ type: "tool_use", id: "toolu_1", name: "Read", input: { file_path: join(root, "a.ts") } }] } },
    { type: "user", timestamp: at(19), cwd: root, message: { content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "x" }] } },
  ].map((o) => JSON.stringify(o) + "\n").join(""));
  const agentState = join(state, "agents.json");
  const gatherer = await start("agents.js", { TNI_AGENTS_PORT: "0", TNI_AGENT_STATE: agentState });
  tni = await start("main.js", { TNI_GATHERER: gatherer, TNI_AGENT_STATE: agentState, TNI_SOURCE: "file" }, ["--port", "0"]);
  await until("a world", async () => (await getJson(`${tni}/world?peek=1`))?.agents?.length > 0);
}, 120_000);

afterAll(async () => {
  for (const p of procs) if (p.exitCode === null && p.signalCode === null) { p.kill(); await Promise.race([new Promise((ok) => p.once("exit", ok)), sleep(5000)]); }
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}, 60_000);

describe("/world/stream: one making of each world for every page that follows", () => {
  it("two pages get the same worlds in the same order, a world only when it changed, and a late page the world at once", async () => {
    const a = follow(tni);
    await until("the first page's first world", () => a.events.length >= 1);
    const b = follow(tni);
    // (a late page: its first event is the world of now, not the next change)
    await until("the second page's first world", () => b.events.length >= 1);
    expect(b.events[0].t).toBe(a.events.at(-1)!.t);
    // FOUR MORE WORLDS STEPPED (a document a second, file source): counted in documents, whatever the machine's load
    const t0 = b.events.at(-1)!.t;
    await until("four more worlds on the second page", () => b.events.filter((e) => e.t > t0).length >= 4, 60_000);
    // (both pages, from the second's next event on, got the same events: one making of each world, sent to both. The
    // second's first went to it alone: the first page already had that world)
    const from = a.events.findIndex((e) => e.text === b.events[1].text);
    expect(from).toBeGreaterThanOrEqual(0);
    const n = Math.min(a.events.length - from, b.events.length - 1);
    expect(a.events.slice(from, from + n).map((e) => e.text)).toEqual(b.events.slice(1, 1 + n).map((e) => e.text));
    // A WORLD ONLY WHEN IT CHANGED: never the same world twice in a row (the pump makes one every 250 ms)
    for (const page of [a, b]) for (let i = 1; i < page.events.length; i++) expect(page.events[i].world).not.toBe(page.events[i - 1].world);
    a.close(); b.close();
  }, 120_000);
});
