// THE TEXT SHOWN IS THE CALL'S AT THE STATION THE AGENT STANDS AT, THROUGH A RUN OF CALLS (src/server/text-station.ts): the
// real gatherer and the real page's server on a throwaway home, a generated log. An agent reads a.ts, reads b.ts, runs git
// and edits c.ts in one go; the world plays them one at a time, so it stands at a.ts while its log's newest call is already
// the edit. Asked for its text over and over as a page would, the server gives a.ts's, then b.ts's, none at git, then
// c.ts's: each call's own text, in the order the world plays them, and never one call's text for another.
// IN ORDER, NOT IN TIME: how long each stays is the world's pace and the machine's; every wait here is for a hang only.
//
// Ports from the system: the gatherer binds 0 and says what it got (../gatherer-port.ts); the server's is `--port 0`. It
// runs from a folder with no `agents.js` beside it, so it never starts a gatherer of its own.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { childEnv } from "../child-env";
import { boundPort } from "../gatherer-port";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
mkdirSync(join(REPO, ".vitest", "tmp"), { recursive: true });
const root = mkdtempSync(join(REPO, ".vitest", "tmp", "text-burst-")), dist = join(root, "dist"), tniDir = join(root, "tni"), state = join(root, "state");
const logs = join(root, "cfg", "projects", "p"), log = join(logs, "s1.jsonl"), repo = join(root, "shop");
const procs: ChildProcess[] = [];
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const SECRET = "PLANTEDCOMMANDWORDS";

let gport = 0, tniUrl = "";
const env = () => ({ TNI_CLAUDE_DIRS: join(root, "cfg"), TNI_AGENTS_PORT: String(gport), TNI_AGENT_STATE: join(state, "agents.json"), TNI_GATHERER: `http://127.0.0.1:${gport}`,
  TNI_SOURCE: "contract", TNI_BRIDGE: "off", ...childEnv(root) });
function start(file: string, ...args: string[]) {
  const proc = spawn(process.execPath, [file, ...args], { env: env(), stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  procs.push(proc);
  return { proc, out: new Promise<string>((ok) => proc.stdout!.once("data", (b) => ok(String(b)))) };
}
const at = () => new Date().toISOString();
const line = (o: object) => appendFileSync(log, JSON.stringify(o) + "\n");
const call = (id: string, name: string, input: object) => line({ type: "assistant", timestamp: at(), message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } });
const result = (id: string, content: string) => line({ type: "user", timestamp: at(), message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] } });
type Text = { call: string; path: string; lines: string[] } | null;
const textNow = async (): Promise<{ status: number; text: Text }> => {
  const r = await fetch(`${tniUrl}/text?lane=vega`);
  return { status: r.status, text: r.status === 200 ? ((await r.json()) as { text: Text }).text : null };
};

beforeAll(async () => {
  const built = spawnSync(process.execPath, [join("scripts", "build.mjs"), "--outdir", dist], { encoding: "utf8", cwd: REPO });
  if (built.status !== 0) throw new Error(built.stderr);
  mkdirSync(tniDir); copyFileSync(join(dist, "main.js"), join(tniDir, "main.js"));
  mkdirSync(logs, { recursive: true }); mkdirSync(join(repo, ".git"), { recursive: true }); mkdirSync(state);
  line({ type: "agent-name", agentName: "vega" });
  line({ type: "user", timestamp: at(), message: { role: "user", content: "go" } });
  call("toolu_seed", "Read", { file_path: join(repo, "seed.ts") });
  result("toolu_seed", "text of seed");
  const gatherer = start(join(dist, "agents.js"));
  gport = boundPort(await gatherer.out);
  const tni = start(join(tniDir, "main.js"), "--port", "0");
  tniUrl = /http:\/\/127\.0\.0\.1:\d+/.exec(await tni.out)![0];
  // (the server's world built and the gatherer answering: /text answers 200, with a text or with none)
  for (const end = Date.now() + 60_000; (await textNow().catch(() => ({ status: 0 }))).status !== 200; await sleep(100)) if (Date.now() > end) throw new Error("the server never answered /text");
}, 120_000);

afterAll(async () => {
  for (const p of procs) if (p.exitCode === null && p.signalCode === null) { p.kill(); await Promise.race([new Promise((ok) => p.once("exit", ok)), sleep(5000)]); }
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}, 60_000);

describe("a run of calls, asked for its text as the world plays them", () => {
  it("gives a.ts's text, then b.ts's, none at git, then c.ts's: each call's own, in the order played", async () => {
    // (written in one go, as a fast agent writes them: the log's newest call is the edit from the first moment)
    call("toolu_a", "Read", { file_path: join(repo, "a.ts") }); result("toolu_a", "text of a");
    call("toolu_b", "Read", { file_path: join(repo, "b.ts") }); result("toolu_b", "text of b");
    call("toolu_g", "Bash", { command: `git commit -m "${SECRET}"` }); result("toolu_g", SECRET);
    call("toolu_c", "Edit", { file_path: join(repo, "c.ts"), old_string: "x", new_string: "text of c" });
    // (every answer, in order, until c.ts's text has been given a few times; a minute and a half for a hang)
    const seen: (string | null)[] = [], texts = new Map<string, string[]>();
    let cs = 0;
    for (const end = Date.now() + 90_000; cs < 3 && Date.now() < end; await sleep(150)) {
      const { status, text } = await textNow();
      expect(status).toBe(200);
      const file = text ? basename(text.path) : null;
      seen.push(file);
      if (text) { texts.set(file!, text.lines); expect(JSON.stringify(text)).not.toContain(SECRET); }
      if (file === "c.ts") cs++;
    }
    // (the answers with their repeats folded: what was shown, in order)
    const order = seen.filter((f, i) => f !== seen[i - 1]);
    const files = order.filter((f): f is string => f !== null && f !== "seed.ts");
    expect(files, `answers in order: ${JSON.stringify(order)}`).toEqual(["a.ts", "b.ts", "c.ts"]);
    expect(Object.fromEntries(texts)).toMatchObject({ "a.ts": ["text of a"], "b.ts": ["text of b"], "c.ts": ["text of c"] });
    // (and at git's station, between b.ts and c.ts, no text at all: never the edit's, though it was the newest call)
    expect(order.slice(order.indexOf("b.ts"), order.indexOf("c.ts")), JSON.stringify(order)).toContain(null);
  }, 150_000);

  it("the gatherer names the run's file calls without a word of them, and gives one call's text only by its id", async () => {
    const names = await (await fetch(`http://127.0.0.1:${gport}/text?lane=vega`)).json() as { calls: { call: string; path: string }[] };
    expect(names.calls.map((c) => [c.call, basename(c.path)])).toEqual([["toolu_c", "c.ts"], ["toolu_b", "b.ts"], ["toolu_a", "a.ts"], ["toolu_seed", "seed.ts"]]);
    expect(JSON.stringify(names)).not.toMatch(/text of|PLANTED/);
    const one = await (await fetch(`http://127.0.0.1:${gport}/text?lane=vega&call=toolu_a`)).json() as { text: Text };
    expect(one.text).toMatchObject({ call: "toolu_a", lines: ["text of a"] });
    // (a command's id is no file call: none, never its command or its output)
    expect(await (await fetch(`http://127.0.0.1:${gport}/text?lane=vega&call=toolu_g`)).json()).toEqual({ lane: "vega", text: null });
  }, 30_000);
});
