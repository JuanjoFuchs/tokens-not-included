// The gatherer and TNI's server as real programs (spec 002 AC2, AC17): built fresh, throwaway logs, a stub Command Bridge,
// no herdr, a throwaway home for the file, and ports 8796 (TNI) and 8797 (the gatherer): not e2e's 8791 and 8799, since the
// pre-commit check and another agent's e2e run at once (they did, and this test hung on the taken port).
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, get as httpGet } from "node:http";
import { createServer as createTcpServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bridgeStandIn, childEnv } from "../child-env";
import { PYTHON } from "../python";
import { VOICE_TTL_MS } from "../../src/server/voice";
import { transform } from "../../src/server/world";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TNI_PORT = 8796, GATHERER_PORT = 8797, SECRET = "PLANTEDPROMPTWORDS";
const root = mkdtempSync(join(tmpdir(), "tni-agents-")), dist = join(root, "dist"), file = join(root, ".agent-state", "agents.json");
// every process this file starts, and every gatherer a TNI server started for it (by the pid it names): all stopped in
// afterAll, whatever failed or was filtered out (a filtered run once left one on 8797 that later runs talked to)
const procs: ChildProcess[] = [], spawned: number[] = [];
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
// (its lane_states change in one test below: Command Bridge's voice moving while the agent-state file stands still)
const bridge: { lane_states: Record<string, string> } = { lane_states: { vega: "speaking" } };
// (and its answers can be made late, by this many ms: AC7 makes the server's wait on the voice read long, so that wait
// can be told from the server's own work)
const VOICE_WAIT_MS = 120;
let voiceWaitMs = 0;
const stub = createServer((_req, res) => setTimeout(() => res.writeHead(200, { "Content-Type": "application/json" })
  .end(JSON.stringify({ lane: "vega", lanes: ["vega", "rigel"], liaisons: { vega: ["rigel"] }, ...bridge })), voiceWaitMs));
// THE FIRST DOCUMENTS SERVED (AC2 failing 1 run in 3-13): finding Command Bridge runs `command-bridge`, which under
// load outlasts TNI's 1.5 s find deadline; that read as "no Command Bridge", and documents were built without rigel, a lane
// only it names. The stand-in `command-bridge` answers after 2 s, so the race happens every run (below, `bridgeStandIn`)
const early: { agents: { lane: string }[] }[] = [];

function start(entry: string, ...args: string[]): { proc: ChildProcess; err: () => string; out: Promise<string>; exit: Promise<number | null> } {
  // (spec 005 stage 4b, B3: TNI's server here reads agent state only from the gatherer's contract; the gatherer ignores it)
  const env = { ...childEnv(root, join(root, "bin")), TNI_CLAUDE_DIRS: join(root, "cfg"), TNI_AGENTS_PORT: String(GATHERER_PORT), TNI_SOURCE: "contract" };
  const proc = spawn(process.execPath, [join(dist, entry), ...args], { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  procs.push(proc);
  const errs: string[] = [];
  proc.stderr!.on("data", (b) => { errs.push(String(b)); for (const m of String(b).matchAll(/started the gatherer, pid (\d+)/g)) spawned.push(Number(m[1])); });
  return { proc, err: () => errs.join(""), out: new Promise((ok) => proc.stdout!.once("data", (b) => ok(String(b)))), exit: new Promise((ok) => proc.once("exit", ok)) };
}
const stop = async (p: { proc: ChildProcess; exit: Promise<unknown> }) => { if (p.proc.exitCode === null) { p.proc.kill(); await p.exit; } };
let gatherer: ReturnType<typeof start>, tni: ReturnType<typeof start>;
/** vega's log: its prompt and its last call (an edit still open), in seconds. */
let logT = { prompt: 0, edit: 0 };

beforeAll(async () => {
  // (as `npm run build` builds them: the bundle carries its classifier's hash)
  const built = spawnSync(process.execPath, [join("scripts", "build.mjs"), "--outdir", dist], { encoding: "utf8", cwd: REPO });
  if (built.status !== 0) throw new Error(built.stderr);
  // (esbuild's own API: its bin/esbuild is a node script on Windows but the native binary elsewhere, so node can't run it there)
  await build({ entryPoints: [join(REPO, "src", "server", "agents.ts")], bundle: true, platform: "node", format: "esm",
    outfile: join(dist, "lib", "agents.mjs"), logLevel: "error" });
  cpSync(join(REPO, "web", "fixtures"), join(root, "web", "fixtures"), { recursive: true });     // the server's web/ is beside its dist/
  await new Promise<void>((ok) => stub.listen(0, "127.0.0.1", ok));
  bridgeStandIn(join(root, "bin"), `http://127.0.0.1:${(stub.address() as { port: number }).port}/?token=x`, 2);
  const logs = join(root, "cfg", "projects", "p"), now = Date.now();
  logT = { prompt: now / 1000 - 30, edit: now / 1000 - 2 };
  mkdirSync(logs, { recursive: true });
  mkdirSync(join(root, ".git"));     // the throwaway home is a repo, so vega's file has a floor in /world
  const at = (s: number) => new Date(now - s * 1000).toISOString();
  writeFileSync(join(logs, "s1.jsonl"), [
    { type: "agent-name", agentName: "vega" },
    { type: "user", timestamp: at(30), message: { content: `please ${SECRET}` } },
    { type: "assistant", timestamp: at(20), message: { content: [{ type: "tool_use", id: "toolu_1", name: "Bash", input: { command: `git commit -m "${SECRET}"` } }] } },
    { type: "user", timestamp: at(19), message: { content: [{ type: "tool_result", tool_use_id: "toolu_1", content: SECRET }] } },
    { type: "assistant", timestamp: at(2), message: { content: [{ type: "tool_use", id: "toolu_2", name: "Edit", input: { file_path: join(root, "app.ts"), new_string: SECRET } }] } },
  ].map((o) => JSON.stringify(o) + "\n").join(""));
  gatherer = start("agents.js");
  if (!(await gatherer.out).includes(`127.0.0.1:${GATHERER_PORT}`)) throw new Error(`port ${GATHERER_PORT} is taken: a gatherer left from another run?`);
  tni = start("main.js", "--port", String(TNI_PORT));
  await tni.out;
  await sleep(2500);
  // (its follower catches up on the gatherer's stream first: a 503 until then, seconds)
  // (a 503 names the contract too: wait for its document, not its header; every one served kept, from the first, for the
  // check that none was built before Command Bridge answered)
  for (let i = 0; i < 80; i++) {
    const r = await fetch(`http://127.0.0.1:${TNI_PORT}/agents`);
    if (r.status === 200 && r.headers.get("x-tni-source") === "contract") {
      early.push(await r.json());
      if (early.length >= 6) break;
    }
    await sleep(250);
  }
}, 60_000);
/** /agents and /world from one document: the contract's is built anew each second, so a pair is taken until both name one t. */
async function samePair(): Promise<{ agents: any; world: any; sources: (string | null)[] }> {
  for (let i = 0; ; i++) {
    const a = await fetch(`http://127.0.0.1:${TNI_PORT}/agents`), w = await fetch(`http://127.0.0.1:${TNI_PORT}/world`);
    const agents = await a.json(), world = await w.json();
    if (agents.t === world.t || i >= 20) return { agents, world, sources: [a.headers.get("x-tni-source"), w.headers.get("x-tni-source")] };
  }
}

afterAll(() => {
  for (const p of procs) p.kill();
  for (const pid of spawned) { try { process.kill(pid); } catch { /* it had exited: one was already running */ } }
  stub.close();
});

describe("tni-agents and TNI's /agents", () => {
  // (the listen-first change: the real server's log says when it began and when it bound, startlog.ts)
  it("logs its start and its listen, with their times, to stderr (stdout's first line stays the URL)", async () => {
    // (and last its package's version, which a bug report asks for: CONTRIBUTING.md)
    const version = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")).version as string;
    expect(tni.err()).toMatch(new RegExp(`tni: start \\S+Z pid \\d+ port ${TNI_PORT}, node up \\d+ ms, version ${version.replace(/\./g, "\\.")}\\n`));
    expect(tni.err()).toMatch(new RegExp(`tni: listening on ${TNI_PORT} at \\S+Z, \\d+ ms after start`));
    expect(await tni.out).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:${TNI_PORT}/`));
  });
  it("serves no document built before Command Bridge answered: the first ones name its lanes too", () => {
    expect(early.length).toBeGreaterThan(0);
    expect(early.map((d) => d.agents.map((a) => a.lane))).toEqual(early.map(() => ["rigel", "vega"]));
  });
  // (the gatherer's documents carry the same file names the page's server guards, so it answers only to its own name too)
  it("the gatherer refuses a foreign Host or another site's Origin, and answers its own name", async () => {
    const status = (path: string, headers: Record<string, string>) => new Promise<number>((ok, no) =>
      httpGet({ host: "127.0.0.1", port: GATHERER_PORT, path, headers }, (r) => { r.resume(); ok(r.statusCode ?? 0); }).on("error", no));
    for (const path of ["/agents", "/entities", "/events", "/text?lane=vega"]) {
      expect(await status(path, { Host: `rebind.example.com:${GATHERER_PORT}` }), path).toBe(403);
      expect(await status(path, { Host: `127.0.0.1:${GATHERER_PORT}`, Origin: "https://some-site.example" }), path).toBe(403);
    }
    expect(await status("/agents", { Host: `127.0.0.1:${GATHERER_PORT}` })).toBe(200);
  });
  it("writes the file and serves /agents: the agent-state shape, with no prompt or command text (AC2)", async () => {
    const served = await (await fetch(`http://127.0.0.1:${GATHERER_PORT}/agents`)).text();
    const viaTni = await fetch(`http://127.0.0.1:${TNI_PORT}/agents`);
    const body = await viaTni.text(), doc = JSON.parse(body);
    expect([viaTni.status, viaTni.headers.get("x-tni-source")]).toEqual([200, "contract"]);
    expect(Object.keys(doc).sort()).toEqual(["agents", "t"]);
    expect(doc.agents.map((a: { lane: string }) => a.lane)).toEqual(["rigel", "vega"]);
    expect(doc.agents[1]).toMatchObject({ lane: "vega", up: true, leads: true, lead: null, activity: "working", voice: "speaking", briefing: null, jobs: [],
      doing: { tool: "Edit", target: join(root, "app.ts").replaceAll("\\", "/"), command: null, sub: null, op: "write" } });
    expect(doc.agents[0]).toMatchObject({ lane: "rigel", up: false, lead: "vega", activity: "idle", doing: null });
    // THE CONTRACT'S RECORD IS THE FILE'S, FIELD FOR FIELD, BUT `since` (spec 005 stage 4, intended differences): each dates
    // it by its own clock and rule. An idle lane with no log is idle since its own document's `now`, a second apart; a
    // session first seen at work is working since its last prompt in the file, and in the contract since its prompt or its
    // state's last change if later (`firstSight`). Every other field comes from the same log and the same
    // Command Bridge: a difference there is a bug, the builder's or FR9's. The same holds for `own.since`, what the main
    // session alone is doing and since when: each side dates it by the same clock and rule as the record's own `since`
    const fileDoc = JSON.parse(served);
    const noSince = (as: { since: number; own?: { since: number } }[]) =>
      as.map(({ since: _, own, ...a }) => (own ? { ...a, own: (({ since: __, ...o }) => o)(own) } : a));
    expect(noSince(fileDoc.agents)).toEqual(noSince(doc.agents));
    const vegaSince = doc.agents[1].since;
    expect(vegaSince >= logT.prompt - 1 && vegaSince <= logT.edit, `vega working since ${vegaSince}, its log ${logT.prompt} to ${logT.edit}`).toBe(true);
    // (rigel, no log: idle since the first document that listed it, held after; within this run, never ahead of its document)
    const rigelSince = doc.agents[0].since;
    expect(rigelSince <= doc.t && rigelSince > logT.prompt - 120, `rigel idle since ${rigelSince}, its document ${doc.t}`).toBe(true);
    // (`own.since`, left out of the comparison above, is held here on both sides as `since` is: vega's main session at work
    // since a moment of its own log, rigel's idle since this run began, neither ahead of its own document)
    for (const [side, d] of [["file", fileDoc], ["contract", doc]] as const) {
      const vegaOwn = d.agents[1].own.since, rigelOwn = d.agents[0].own.since;
      expect(vegaOwn >= logT.prompt - 1 && vegaOwn <= logT.edit, `${side}: vega's own since ${vegaOwn}, its log ${logT.prompt} to ${logT.edit}`).toBe(true);
      expect(rigelOwn <= d.t && rigelOwn > logT.prompt - 120, `${side}: rigel's own since ${rigelOwn}, its document ${d.t}`).toBe(true);
    }
    expect(served + body + readFileSync(file, "utf8")).not.toContain(SECRET);
  }, 30_000);
  // ASKED FOR, NEVER STORED (src/server/text.ts; JJ: "If I zoom in to an agent working at a station. I would like to
  // see what is being written. or read."): vega's newest file call is an Edit whose new text is the planted word. Asked
  // for vega's text, the gatherer and the page's server both give it; and it is still in no document, no entities, no world
  // and no file either process wrote, before the ask or after it. The planted prompt, command and command output are the
  // same word, and none of them is a file call: only the Edit's text is what /text gives.
  it("gives one lane's file text when asked at /text, and keeps it out of every document, world and file", async () => {
    const everywhere = async () => (await Promise.all(["/agents", "/entities", "/entities?totals=0"].map((p) => fetch(`http://127.0.0.1:${GATHERER_PORT}${p}`).then((r) => r.text())))).join("")
      + (await Promise.all(["/agents", "/world", "/state", "/follow"].map((p) => fetch(`http://127.0.0.1:${TNI_PORT}${p}`).then((r) => r.text())))).join("")
      + readdirSync(dirname(file), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => readFileSync(join(e.parentPath, e.name), "utf8")).join("");
    expect(await everywhere()).not.toContain(SECRET);
    const want = { lane: "vega", text: { call: "toolu_2", tool: "Edit", op: "write", path: join(root, "app.ts"), lines: [SECRET], more: 0 } };
    // (the gatherer names vega's file calls first, tool and path and no text: the edit alone, never the command before it)
    const names = await fetch(`http://127.0.0.1:${GATHERER_PORT}/text?lane=vega`);
    const named = await names.text();
    expect([names.status, JSON.parse(named)]).toEqual([200, { lane: "vega", calls: [{ call: "toolu_2", tool: "Edit", op: "write", path: join(root, "app.ts") }] }]);
    expect(named).not.toContain(SECRET);
    // (...and gives the text for the one call asked for by its id; the page's server, asked for vega, picks the call at
    // the station the world has her working at, the edit, and passes that one's text on)
    for (const url of [`http://127.0.0.1:${GATHERER_PORT}/text?lane=vega&call=toolu_2`, `http://127.0.0.1:${TNI_PORT}/text?lane=vega`]) {
      const r = await fetch(url);
      expect([url, r.status, await r.json()]).toEqual([url, 200, want]);
    }
    // (the command's id is no file call: none, never its text or its output)
    expect(await (await fetch(`http://127.0.0.1:${GATHERER_PORT}/text?lane=vega&call=toolu_1`)).json()).toEqual({ lane: "vega", text: null });
    // (a lane with no session here, rigel, whom only Command Bridge names, and a lane nobody has: no such lane)
    for (const port of [GATHERER_PORT, TNI_PORT]) for (const lane of ["rigel", "nobody", "../s1"]) expect((await fetch(`http://127.0.0.1:${port}/text?lane=${encodeURIComponent(lane)}`)).status, lane).toBe(404);
    expect((await fetch(`http://127.0.0.1:${TNI_PORT}/text`)).status).toBe(400);
    expect(await everywhere()).not.toContain(SECRET);
  }, 60_000);

  it("a second start exits without becoming a second writer (AC17)", async () => {
    const second = start("agents.js");
    expect(await second.exit).toBe(0);
    expect(await second.out).toContain("already running");
  }, 15_000);

  it("replaces the file atomically: 1,000 reads, by Node and by Python, never see half a file (AC17)", async () => {
    // the gatherer's own writes are a few KB once a second, too small and rare to ever be caught torn, so its write is
    // driven hard here: another process replaces a 32 KB document as fast as it can while both readers read (a write in
    // place is caught as a read of the truncated file)
    const stress = join(root, "stress", "agents.json"), t0 = JSON.parse(readFileSync(file, "utf8")).t;
    // A Python reader (Command Bridge, stage 5) that opens the file mid-rename is refused on Windows, a replaced file being
    // briefly delete-pending: never a torn file, so it retries, and prints the versions it saw and how often it was refused.
    // Started before the writer: under its load a Python start took 16 s (its 1,000 reads, 1.1 s)
    // COUNTED IN WORK DONE, NOT A WINDOW (a commit hook's flake): each side reads until it has read 1,000
    // times and seen 3 versions, the writer writes until told to stop and says how many it wrote; time is only a backstop.
    // A 10 s window under a commit hook's load once ended with one version seen, which read as "never replaced", when the
    // writer had thrown after its first write (writeAgentState now waits out a reader by the clock: write-agent-state.test.ts)
    const stop = `${stress}.stop`;
    const py = spawn(PYTHON, ["-c", [
      "import json,os,sys,time", "while not os.path.exists(sys.argv[1]): time.sleep(0.01)", "ts,denied,n,end=set(),0,0,time.time()+50",
      "while (n<1000 or len(ts)<3) and time.time()<end and not os.path.exists(sys.argv[2]):", "  n+=1", "  for _try in range(50):", "    try:",
      "      with open(sys.argv[1], encoding='utf-8') as f: ts.add(json.load(f)['t']); break",
      "    except PermissionError: denied+=1; time.sleep(0.002)", "print(len(ts), denied, n)"].join("\n"), stress, stop], { stdio: ["ignore", "pipe", "pipe"] });
    procs.push(py);
    let pyOut = "", pyErr = "";
    py.stdout!.on("data", (b) => { pyOut += b; });
    py.stderr!.on("data", (b) => { pyErr += b; });
    const pyDone = new Promise((ok) => py.once("exit", ok));
    await sleep(500);
    const writer = spawn(process.execPath, ["--input-type=module", "-e", `
      const { writeAgentState } = await import(${JSON.stringify("file:///" + join(dist, "lib", "agents.mjs").replaceAll("\\", "/"))});
      const pad = "x".repeat(32 * 1024);
      await writeAgentState(${JSON.stringify(stress)}, JSON.stringify({ t: 0, pad }));
      process.stdout.write("ready\\n");
      const { existsSync } = await import("node:fs");
      let t = 1;
      for (; !existsSync(${JSON.stringify(stop)}); t++) await writeAgentState(${JSON.stringify(stress)}, JSON.stringify({ t, pad: pad.slice(t % 1000) }));
      process.stdout.write("wrote " + (t - 1) + "\\n");`], { stdio: ["ignore", "pipe", "pipe"] });
    procs.push(writer);
    let wOut = "", wErr = "";
    writer.stderr!.on("data", (b) => { wErr += b; });
    writer.stdout!.on("data", (b) => { wOut += b; });
    // ('close': after its output is all read, so its last line is in)
    const writerExit = new Promise<number | null>((ok) => writer.once("close", ok));
    let writerDone = false;
    void writerExit.then(() => { writerDone = true; writeFileSync(stop, ""); });     // (a writer that died ends the reads at once)
    while (!wOut.includes("ready") && !writerDone) await sleep(10);
    const seen = new Set<number>(), tStart = Date.now();
    let reads = 0;
    for (; (reads < 1000 || seen.size < 3) && !writerDone && Date.now() - tStart < 50_000; reads++) {
      seen.add(JSON.parse(readFileSync(stress, "utf8")).t);     // throws on a torn file
      await new Promise(setImmediate);
    }
    const tNode = Date.now() - tStart;
    await pyDone;
    writeFileSync(stop, "");
    const code = await writerExit, wrote = Number(/wrote (\d+)/.exec(wOut)?.[1] ?? 0);
    expect(pyErr).toBe("");
    const [versions, denied, pyReads] = pyOut.trim().split(" ").map(Number);
    console.log(`AC17: the writer wrote ${wrote} (exit ${code}); Node saw ${seen.size} versions in ${reads} reads (${tNode} ms); Python saw ${versions} in ${pyReads} (${Date.now() - tStart} ms in all), refused mid-rename ${denied} times`);
    expect([code, wErr]).toEqual([0, ""]);     // no write gave up
    expect([reads >= 1000, pyReads >= 1000, seen.size >= 3, versions >= 3, wrote >= 3]).toEqual([true, true, true, true, true]);     // the file was replaced again and again while they read
    // (a notice the watch dropped is a diagnostic, read at the next scan since the AC4b card: no error; so is the
    // line saying what the first document waited for, written at every start; and a slow scan's parts, a diagnostic)
    expect(gatherer.err().split("\n").filter((l) => l && !/changed with no notice from the watch|the first document's wait is over|a scan took/.test(l))).toEqual([]);
    // and the gatherer kept writing. ITS NEXT WRITE IS WAITED FOR, NOT HOPED FOR: it writes once a second (agents-main.ts
    // TICK_MS) and nothing from outside makes it sooner, and a fast machine had all the reads above done in under a second
    // (927 ms, the whole test), so no write fell among them and this failed with nothing wrong. Seconds here are a backstop
    const written = () => JSON.parse(readFileSync(file, "utf8")).t as number;
    for (const end = Date.now() + 15_000; written() <= t0 && Date.now() < end;) await sleep(20);
    expect(written()).toBeGreaterThan(t0);
  }, 120_000);

  // (the gatherer keeps running, so the contract stays the source: no log moves, and each second's document differs only in
  // its `t`; the pair is one document's, `samePair`)
  it("serves /world, the transform of /agents, the same to two clients, both under 50 ms warm (spec 002 AC7)", async () => {
    const { agents, world, sources } = await samePair();
    expect(sources).toEqual(["contract", "contract"]);
    // (two at once may straddle a second's rebuild: taken again until both land in one second)
    let [one, two] = ["", "-"];
    for (let i = 0; i < 20 && one !== two; i++) [one, two] = await Promise.all([1, 2].map(async () => (await fetch(`http://127.0.0.1:${TNI_PORT}/world`)).text()));
    expect(one).toBe(two);
    // THE WORLD OF THE CONTRACT'S DOCUMENTS, ITS WARM-UP INCLUDED (the stage-4 commit's hook): the follower replays
    // vega's log a second at a time, so the world saw her at her git commit before her edit, as if TNI had been running. It
    // is one document's transform but for that history: her arrival, dated by the warm-up second after her edit (it was the
    // first live document's, 3.7 s late, when the warm-up stepped no world), and the floor of the command she left
    const vegaW = world.agents.find((a: { lane: string }) => a.lane === "vega"), fresh = transform([agents])[0];
    // (by whole seconds: the edit's second is stepped at the next whole second, its arrival dated by the one after that at
    // most; one run dated it 1.93 s after an edit at .074, past a 1.5 s bound taken from one run)
    expect(vegaW.arrive >= logT.edit && vegaW.arrive <= Math.ceil(logT.edit) + 1, `vega arrived ${vegaW.arrive}, her edit ${logT.edit}`).toBe(true);
    // (floors by key: their order is history too, the world met her git commit's floor before her edit's repo)
    // (the overlays' facts, overlay 6's `runs`, 7's `heat`, 8's `power` and 9's `git`, ride on /world beside the transform's
    // world: they are the engine's own, tests/runs.test.ts, heat.test.ts, power.test.ts and gitchart.test.ts, never the
    // transform's, so they are left out of the comparison)
    // (a station's clock counts the stay of whoever stands there from their arrival, the clock's whole-stay reading: so its
    // start is that history too, and is held to the agent's own arrival, or its open call's start, below)
    const unhistoried = ({ runs: _runs, heat: _heat, power: _power, git: _git, ...w }: any) => ({ ...w, floors: w.floors.filter((f: { key: string }) => fresh.floors.some((g: { key: string }) => g.key === f.key))
      .sort((a: { key: string }, b: { key: string }) => a.key.localeCompare(b.key))
      .map((f: any) => ({ ...f, stations: f.stations.map((s: any) => (s.clock ? { ...s, clock: { ...s.clock, since: null } } : s)) })),
      agents: w.agents.map((a: any) => (a.lane === "vega" ? { ...a, arrive: null, since: null } : a)) });
    expect(unhistoried(world)).toEqual(unhistoried(fresh));
    const floor = basename(root);
    expect(world.floors.flatMap((f: any) => f.stations).find((s: any) => s.key === `${floor}|o|app.ts`)?.clock?.since).toBe(Math.min(vegaW.arrive, vegaW.run?.since ?? Infinity));
    expect(world.agents.find((a: { lane: string }) => a.lane === "vega")).toMatchObject({ at: { floor, station: `${floor}|o|app.ts`, pose: "vwrite" }, action: { kind: "talk" } });
    // THE SERVER'S OWN WORK, COUNTED AND TIMED BY THE SERVER (`/follow`'s `worldMs` and `buildMs`), over 100 asks. A round
    // trip timed from here is two processes and the machine's scheduling between them: held to an idle server's p95 plus
    // 50 ms, it failed on a busy machine with nothing wrong in the server. What the server owes is that an ask costs one
    // answer and no world of its own (one world a document, every client given it until the next: FR5), and that its own
    // time on an answer, the wait for the voice read left out, is under 50 ms.
    // (the seconds that passed are a count of how many documents there could have been, never a bound on the asks: a slow
    // machine takes longer and is allowed more; and every event the stream brought meanwhile may be a document of its
    // own, so the follower's `seq` says how many more builds are the stream's and not the asks')
    const follow = async () => (await (await fetch(`http://127.0.0.1:${TNI_PORT}/follow`)).json()) as { seq: number; buildMs: { n: number }; worldMs: { n: number; last: number } };
    const start = await follow(), t0 = Date.now(), own: number[] = [], worlds = new Set<number>(), docs = new Set<number>();
    const ask = async (): Promise<{ trip: number; own: number }> => {
      const asked = performance.now();
      const r = await fetch(`http://127.0.0.1:${TNI_PORT}/world`);
      expect(r.status).toBe(200);
      worlds.add(JSON.parse(await r.text()).t);
      const trip = performance.now() - asked;
      return { trip, own: (await follow()).worldMs.last };     // (this file is the server's only client: the last world timed is this one)
    };
    for (let i = 0; i < 100; i++) {
      own.push((await ask()).own);
      // (/agents the same way: its answer is the document already built, so the builds counted are all there were)
      const a = await fetch(`http://127.0.0.1:${TNI_PORT}/agents`);
      expect([a.status, a.headers.get("x-tni-source")]).toEqual([200, "contract"]);
      docs.add(JSON.parse(await a.text()).t);
    }
    const end = await follow(), seconds = Math.ceil((Date.now() - t0) / 1000), documents = seconds + 1 + (end.seq - start.seq);
    const p95 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(0.95 * xs.length)];
    // (how many different worlds the hundred asks saw, taken here: the ten asks below add theirs to the set)
    const different = worlds.size;
    expect(different).toBeLessThanOrEqual(documents);
    expect(docs.size).toBeLessThanOrEqual(documents);
    // THE WAIT IS MADE LONG, SO LEAVING IT OUT IS SEEN: ten more asks, each made once the server's last read of Command
    // Bridge's voice is too old to be used again (VOICE_TTL_MS), with the stand-in answering VOICE_WAIT_MS late. Each of
    // these worlds must wait on a fresh read, so each takes at least that long to come back here (a timer never fires
    // early, so no machine makes it shorter), and the server's own time on each must still be its own work alone: timed
    // across the wait it would be over the bound on every one. (Among the hundred above, asked as fast as they come, a
    // quick machine reads the voice once or twice in all, and the wait would hardly be met.)
    const waited: { trip: number; own: number }[] = [];
    voiceWaitMs = VOICE_WAIT_MS;
    try {
      for (let i = 0; i < 10; i++) { await sleep(VOICE_TTL_MS + 50); waited.push(await ask()); }
    } finally { voiceWaitMs = 0; }
    const last = await follow();
    console.log(`AC7: 100 asks each of /world and /agents: ${end.worldMs.n - start.worldMs.n} worlds made, ${different} different, ${docs.size} documents and ${end.buildMs.n - start.buildMs.n} builds, ${documents} allowed (${seconds} s, ${end.seq - start.seq} events meanwhile); the server's own time on a world p95 ${p95(own).toFixed(2)} ms, max ${Math.max(...own).toFixed(2)} ms; `
      + `ten asks made to wait on the voice read came back after ${Math.min(...waited.map((w) => w.trip)).toFixed(0)} to ${Math.max(...waited.map((w) => w.trip)).toFixed(0)} ms, the server's own time on them at most ${Math.max(...waited.map((w) => w.own)).toFixed(2)} ms`);
    expect(end.worldMs.n - start.worldMs.n).toBe(100);
    expect(last.worldMs.n - end.worldMs.n).toBe(10);
    expect(end.buildMs.n - start.buildMs.n).toBeLessThanOrEqual(documents);
    expect(p95(own)).toBeLessThan(50);
    // (each of the ten did wait, and the server's time on each left the wait out)
    expect(waited.filter((w) => w.trip >= VOICE_WAIT_MS).length).toBe(10);
    expect(Math.max(...waited.map((w) => w.own))).toBeLessThan(50);
  }, 120_000);

  // STAGE 4: the page keeps no radio rule, so the server folds Command Bridge's voice of the moment into every /world
  // (no log moves, so the contract's documents stand still but for their `t`: compared without it)
  it("folds the voice of the moment into /world: a clip ending shows while the agent state stands still", async () => {
    const get = async () => { const r = await fetch(`http://127.0.0.1:${TNI_PORT}/world`); expect(r.headers.get("x-tni-source")).toBe("contract"); return JSON.parse(await r.text()); };
    const before = await get(), vega = (w: any) => w.agents.find((a: { lane: string }) => a.lane === "vega");
    expect(vega(before).action).toEqual({ kind: "talk" });
    bridge.lane_states = { vega: "idle" };
    try {
      let after = before;
      const t0 = Date.now();
      while (vega(after).action?.kind === "talk" && Date.now() - t0 < 3000) { await sleep(100); after = await get(); }
      console.log(`stage 4: vega's radio left "talk" ${Date.now() - t0} ms after Command Bridge's clip ended`);
      // a lead, quiet, at its own edit of app.ts: it works there, not holding its radio (a foreground call first, JJ)
      expect([vega(after).action, vega(after).hold, vega(after).at.pose]).toEqual([null, false, "vwrite"]);
      expect(Date.now() - t0).toBeLessThan(1000);
      // ...AND HER STATION WORKS AGAIN (`Station.working`, the machines' loops): it follows the radios redone, so it
      // was off while she talked and is on now she's back at her edit
      const appAt = (w: any) => w.floors.flatMap((f: any) => f.stations).find((s: any) => s.key === vega(w).at.station)?.working;
      expect([appAt(before), appAt(after)]).toEqual([false, true]);
      // ...and who works at it (`Station.workedBy`, the labels) follows the radios the same way: nobody while she talked
      const whoAt = (w: any) => w.floors.flatMap((f: any) => f.stations).find((s: any) => s.key === vega(w).at.station)?.workedBy;
      expect([whoAt(before), whoAt(after)]).toEqual([[], ["vega"]]);
      // (the git chart's `now` is the world's moment, as `t` is: overlay 9; `working` and `workedBy` are the radios', like action and hold)
      const quiet = (w: any) => ({ ...w, t: null, ...(w.git ? { git: { ...w.git, now: null } } : {}), agents: w.agents.map((a: object) => ({ ...a, action: null, hold: null, thinking: null })),
        floors: w.floors.map((f: any) => ({ ...f, stations: f.stations.map((s: object) => ({ ...s, working: null, workedBy: null })) })) });
      expect(quiet(after)).toEqual(quiet(before));   // the same world otherwise
    } finally { bridge.lane_states = { vega: "speaking" }; }
  }, 15_000);

  it("serves ?agents=<name>: an agent-state fixture through the transform, so the page runs none (FR7, stage 4)", async () => {
    const r = await fetch(`http://127.0.0.1:${TNI_PORT}/world?agents=idle-then-back-in-grace`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual(JSON.parse(readFileSync(join(REPO, "web", "fixtures", "world", "idle-then-back-in-grace.json"), "utf8")));
    for (const bad of ["no-such-fixture", "../world/idle-then-back-in-grace"]) expect((await fetch(`http://127.0.0.1:${TNI_PORT}/world?agents=${encodeURIComponent(bad)}`)).status, bad).toBe(404);
  }, 15_000);

  // (with the contract the setting, a dead gatherer is held through its 10 s, LOST_S, then the file answers, and it is stale
  // too: both 503, the page keeping its last frame, spec 005's fallback)
  // GONE, AND KEPT GONE: a server that finds no gatherer on the port starts one (servers.ts startsAgain), and a fresh one
  // writes a fresh file within those 10 s where the machine is quick (every Linux run answered 200). So the port is held
  // by a listener that drops each connection: a reset is no refusal, so no server starts a gatherer, and one started anyway
  // can't bind. Then the server is stopped before the port is let go, so the next test starts with no gatherer and no one
  // to start one but its own server
  it("a gatherer gone and a file older than 10 s is agent state unavailable, said so (AC17)", async () => {
    await stop(gatherer);
    const hold = createTcpServer((s) => s.destroy());
    await new Promise<void>((ok, no) => hold.once("error", no).listen(GATHERER_PORT, "127.0.0.1", ok));
    try {
      writeFileSync(file, JSON.stringify({ t: Date.now() / 1000 - 11, agents: [] }));
      let r = await fetch(`http://127.0.0.1:${TNI_PORT}/agents`);
      for (let i = 0; i < 30 && r.status !== 503; i++) { await sleep(500); r = await fetch(`http://127.0.0.1:${TNI_PORT}/agents`); }
      const w = await fetch(`http://127.0.0.1:${TNI_PORT}/world`);
      // (unavailable because the file is stale, not because a gatherer is catching up)
      expect([r.status, (await r.json()).error]).toEqual([503, expect.stringMatching(/agent state unavailable: .* is \d+ s old/)]);
      expect([w.status, (await w.json()).error]).toEqual([503, expect.stringMatching(/agent state unavailable: .* is \d+ s old/)]);
    } finally {
      await stop(tni);
      await new Promise((ok) => hold.close(ok));
    }
  }, 30_000);

  it("TNI started with no gatherer running starts one (FR12)", async () => {
    await stop(gatherer);
    // (on a port the system picks: 8795, which it had, is the serve-script test's, and the tier runs files at once, so the two
    // met in the commit hooks, this server never bound, and the test timed out; alone it passed 9 of 9)
    const before = spawned.length, second = start("main.js", "--port", "0");
    await second.out;
    let r: Response | null = null;
    for (let i = 0; i < 20 && r?.status !== 200; i++) { await sleep(500); r = await fetch(`http://127.0.0.1:${GATHERER_PORT}/agents`).catch(() => null); }
    expect([r?.status, spawned.length]).toEqual([200, before + 1]);
  }, 30_000);
});
