// The agent-state document's tick against a stalled stream (spec 005 tick-apart): the gatherer as a real program, built
// fresh, a throwaway home with one session, no herdr and no Command Bridge, on a port the system picks. TNI_STALL makes one
// loop's first pass block its thread (a disk or antivirus stall, a long replay at a start); the other must not notice.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findServer, readStatus } from "../../src/server/voice";
import { bridgeStandIn, childEnv, childPath, hungStandIn, standIn } from "../child-env";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
mkdirSync(join(REPO, ".vitest", "tmp"), { recursive: true });
const root = mkdtempSync(join(REPO, ".vitest", "tmp", "tick-")), dist = join(root, "dist");
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const procs: ChildProcess[] = [], links: string[] = [];

beforeAll(() => {
  const built = spawnSync(process.execPath, [join("scripts", "build.mjs"), "--outdir", dist], { encoding: "utf8", cwd: REPO });
  if (built.status !== 0) throw new Error(built.stderr);
  const logs = join(root, "cfg", "projects", "p");
  mkdirSync(logs, { recursive: true });
  const at = (s: number) => new Date(Date.now() - s * 1000).toISOString();
  writeFileSync(join(logs, "s1.jsonl"), [
    { type: "agent-name", agentName: "vega" },
    { type: "assistant", timestamp: at(20), message: { content: [{ type: "tool_use", id: "toolu_1", name: "Read", input: { file_path: join(root, "a.ts") } }] } },
  ].map((o) => JSON.stringify(o) + "\n").join(""));
}, 60_000);

afterAll(async () => {
  for (const p of procs) if (p.exitCode === null && p.signalCode === null) { const gone = new Promise((ok) => p.once("exit", ok)); p.kill(); await gone; }
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  for (const d of links) rmSync(d, { recursive: true, force: true, maxRetries: 5 });
});

/** The gatherer with `TNI_STALL`, in a state dir of its own (`bin`: a folder put first on its PATH); its output as it comes. */
function start(stall: string, bin?: string, extra: Record<string, string> = {}): { state: string; err: () => string; announced: () => boolean; port: () => number } {
  const state = mkdtempSync(join(root, "state-")), errs: string[] = [];
  let out = "";
  const proc = spawn(process.execPath, [join(dist, "agents.js")], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
    env: { TNI_CLAUDE_DIRS: join(root, "cfg"), TNI_AGENTS_PORT: "0", TNI_AGENT_STATE: join(state, "agents.json"), TNI_STALL: stall,
           ...childEnv(root, ...(bin ? [bin] : [])), ...extra } });
  procs.push(proc);
  proc.stdout!.on("data", (b) => { out += String(b); });
  proc.stderr!.on("data", (b) => errs.push(String(b)));
  return { state, err: () => errs.join(""), announced: () => out.includes("127.0.0.1:"), port: () => Number(/127\.0\.0\.1:(\d+)\//.exec(out)?.[1]) };
}
/** A folder with a `command-bridge` that takes `seconds` to say where it is (port `port`). */
let finders = 0;
function finder(seconds: number, port: number): string {
  // (a delay to the tenth of a second, so the own-bound case below can leave the gatherer a second of margin)
  return bridgeStandIn(join(root, `bin-${finders++}`), `http://127.0.0.1:${port}/?token=x`, seconds);
}
const vega = (state: string): { voice: string | null } | undefined => {
  try { return JSON.parse(readFileSync(join(state, "agents.json"), "utf8")).agents.find((a: { lane: string }) => a.lane === "vega"); } catch { return undefined; }
};
async function until(cond: () => boolean, ms: number): Promise<void> {
  for (const end = Date.now() + ms; !cond(); await sleep(50)) if (Date.now() > end) throw new Error("timed out");
}
const docT = (state: string): number | null => { try { return JSON.parse(readFileSync(join(state, "agents.json"), "utf8")).t; } catch { return null; } };

describe("the agent-state document's tick is apart from the stream", () => {
  it("a stream step blocked for 10 s: agents.json keeps being written every second", async () => {
    const g = start("stream:10");
    await until(() => g.err().includes("stream: stalling 10 s"), 30_000);
    // 8 s inside the stall: each document's own time (its tick's start, the gatherer's clock), read over /agents. NOT the
    // file: on Windows a reader holding agents.json open makes the writer's rename wait and, past its retries, skip that
    // second's write, which this test's own reads every 100 ms could cause.
    // MEASURED ON THE GATHERER'S OWN CLOCK AND IN ITS OWN COUNT: each document's `t`, and how many it has written
    // (`X-TNI-Documents`), not which ones this test happened to read. Sampled every 100 ms for 9.5 s, a starved test read
    // too few and failed "at least 6 in 7 s" with the tick on time. Two reads are enough: one once the stall is said,
    // one when the documents' own time has moved 7 s on. Between them a tick apart has written one a second (7, give or
    // take the one under way: at least 6); one slowed to 2.5 s, 2 or 3; one sharing the stall's thread, none, and the
    // second read never comes. (A test read late sees more seconds and more documents alike; its only clock is a hang's.)
    const read = async (): Promise<{ t: number; n: number } | null> => {
      try { const r = await fetch(`http://127.0.0.1:${g.port()}/agents`); return r.status === 200 ? { n: Number(r.headers.get("x-tni-documents")), t: JSON.parse(await r.text()).t as number } : null; } catch { return null; }
    };
    let first: { t: number; n: number } | null = null, last: { t: number; n: number } | null = null;
    for (const end = Date.now() + 60_000; Date.now() < end && !(first && last && last.t - first.t >= 7); await sleep(100)) {
      const d = await read();
      if (d) { first ??= d; last = d; }
    }
    expect(first && last && last.t - first.t >= 7, `the documents' time never moved 7 s on: ${JSON.stringify([first, last])}`).toBe(true);
    const seconds = last!.t - first!.t, written = last!.n - first!.n;
    expect(written, `${written} documents in ${seconds.toFixed(1)} s of the gatherer's clock`).toBeGreaterThanOrEqual(Math.floor(seconds) - 1);
  }, 120_000);

  // A Command Bridge slow to find (`command-bridge status`), as one just restarted was (28 s), with a /status
  // that answers after `statusMs`: the first document doesn't wait for it, and a later one has its facts.
  // DIDN'T WAIT, MEASURED ON THE GATHERER (a wall-clock bound from the start failed under load): the first document's
  // own `t` (when its tick began) is before the stub's first answer, or it has none of its facts. A gatherer that waited
  // gives neither: its tick begins after the answer, with the facts in it
  const slowBridge = async (findS: number, statusMs = 0, env: Record<string, string> = {}) => {
    let answered = Infinity;
    const stub = createServer((_req, res) => setTimeout(() => {
      answered = Math.min(answered, Date.now() / 1000);
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ lane: "vega", lanes: ["vega"], liaisons: {}, lane_states: { vega: "speaking" } }));
    }, statusMs));
    await new Promise<void>((ok) => stub.listen(0, "127.0.0.1", ok));
    try {
      const g = start("", finder(findS, (stub.address() as { port: number }).port), env);
      await until(() => g.announced(), 60_000);
      await until(() => docT(g.state) !== null, 60_000);
      const first = { t: docT(g.state)!, voice: vega(g.state)?.voice ?? null };
      expect(first.t < answered || first.voice === null, `first document at ${first.t}, the stub answered at ${answered}`).toBe(true);
      // and once it answers, a later document carries its word
      // (that they come, not how soon: a minute's slack for a loaded machine)
      await until(() => vega(g.state)?.voice === "speaking", findS * 1000 + 60_000);
    } finally { stub.close(); }
  };
  it("the first document never waits on a slow Command Bridge: written without its facts, which a later document fills in", () => slowBridge(4), 180_000);
  // past the exec's old 5 s timeout, which killed every attempt: the facts never came
  it("and a discovery of 6 s still brings them", () => slowBridge(6), 180_000);
  it("and one of 30 s", () => slowBridge(30), 240_000);

  // THE FIRST DOCUMENT'S OWN BOUND, IN THE REAL GATHERER: a /status of 700 ms against a bound of 300 ms
  // (TNI_FIRST_WAIT_MS), so the bound alone keeps the document from waiting, whenever the discovery answers.
  // THAT EACH OTHER BOUND IS MET ALONE (found inside the discovery's deadline, /status inside its own timeout) is held in
  // tests/first-wait.test.ts, where the test releases each one: here a /status of 1450 ms sat 50 ms inside its 1500 ms
  // timeout, so a machine 50 ms late on each read would time every one out and never bring the facts. At 700 ms a read
  // has twice its length to spare
  it("the first document's own bound: found in time and /status in time, but too late together", () => slowBridge(0.5, 700, { TNI_FIRST_WAIT_MS: "300" }), 180_000);

  // A "STILL LOOKING" IS NO WORD, IN THE REAL GATHERER: a discovery of 3 s, past its own 1.5 s deadline, so the first ask
  // says "still looking", and the gatherer asks again within the first document's bound rather than write the first
  // document as if there were no Command Bridge.
  // THE BOUND IS A MINUTE HERE, so only the rule can fail this: taken for a word, the document is written at the first
  // "still looking", without the facts, whatever the bound. At 8 s, a 3 s discovery that a busy machine stretched past the
  // bound would fail it with the rule right. That the document goes without the facts when the bound does pass is held in
  // tests/first-wait.test.ts
  it("the first document waits through a discovery still looking, within its bound: its facts are in it", async () => {
    const stub = createServer((_req, res) => res.writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify({ lane: "vega", lanes: ["vega"], liaisons: {}, lane_states: { vega: "speaking" } })));
    await new Promise<void>((ok) => stub.listen(0, "127.0.0.1", ok));
    try {
      const g = start("", finder(3, (stub.address() as { port: number }).port), { TNI_FIRST_WAIT_MS: "60000" });
      await until(() => g.announced(), 60_000);
      await until(() => docT(g.state) !== null, 60_000);
      expect(vega(g.state)?.voice ?? null).toBe("speaking");
    } finally { stub.close(); }
  }, 120_000);

  it("a slow herdr doesn't hold the first document either: herdr and Command Bridge together, at most a second", async () => {
    // (herdr is run without a shell, so on Windows the stand-in is an .exe: node's own, which a preload makes answer only
    // after 6 s when it runs as herdr, and leaves alone as anything else. A hard link, on node's own volume, not a copy: a
    // new 80 MB executable is scanned by Windows as it starts, which blocked the gatherer's thread for seconds and timed the
    // scan. Elsewhere a script with its own first line runs without a shell, so the stand-in is one that waits the 6 s)
    const bin = mkdtempSync(join(tmpdir(), "slow-herdr-")), hang = join(bin, "hang.cjs");
    links.push(bin);
    const wait = `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 6000); require("fs").writeSync(1, "{}"); process.exit(0);`;
    // (herdr asked though the home is made up: a gatherer on one asks it only when told, herdr.ts)
    let extra: Record<string, string> = { TNI_HERDR: "on" };
    if (process.platform === "win32") {
      try { linkSync(process.execPath, join(bin, "herdr.exe")); } catch { copyFileSync(process.execPath, join(bin, "herdr.exe")); }
      // (blocking, before node goes on to load `pane` as a script)
      writeFileSync(hang, `if (require("path").basename(process.execPath).toLowerCase() === "herdr.exe") { ${wait} }\n`);
      extra = { ...extra, NODE_OPTIONS: `--require=${hang.replaceAll("\\", "/")}` };
    } else {
      writeFileSync(hang, `${wait}\n`);
      standIn(bin, "herdr", hang);
    }
    const g = start("", bin, extra);
    // IN THE GATHERER'S OWN WORD, NOT IN MILLISECONDS (under 2000 ms from its start line to the first document, on this
    // test's clock, was the machine's pace: 2032 ms under the slow tier's own load, with the gatherer right): it says which
    // of the two had answered when the first document's wait ended (first-doc.ts). With herdr 6 s away, a first document
    // that did not wait for it says "herdr not yet"; one held to herdr's own 2 s exec timeout, as it was before the bound,
    // says "herdr answered", for a timeout is an answer. (No Command Bridge on this PATH, so it is not asked, and says so.)
    // The waits are for a hang only
    await until(() => /the first document's wait is over/.test(g.err()), 60_000);
    expect(g.err()).toMatch(/the first document's wait is over \(at most 1000 ms\): herdr not yet, Command Bridge not asked\n/);
    await until(() => docT(g.state) !== null, 60_000);
  }, 180_000);

  // (a rig on a made-up home, started with the user's PATH, read the machine's own herdr, and the real fleet's names walked
  // into its world)
  it("a gatherer on a made-up home never runs herdr, though one is on its PATH, and says herdr was not asked", async () => {
    // (the same stand-in as the slow herdr's above, which TNI_HERDR=on reaches: this one leaves a mark when it runs)
    const bin = mkdtempSync(join(tmpdir(), "rig-herdr-")), tell = join(bin, "tell.cjs"), mark = join(bin, "ran");
    links.push(bin);
    const leave = `require("fs").writeFileSync(${JSON.stringify(mark)}, "ran"); require("fs").writeSync(1, "{}"); process.exit(0);`;
    let extra: Record<string, string> = {};
    if (process.platform === "win32") {
      try { linkSync(process.execPath, join(bin, "herdr.exe")); } catch { copyFileSync(process.execPath, join(bin, "herdr.exe")); }
      writeFileSync(tell, `if (require("path").basename(process.execPath).toLowerCase() === "herdr.exe") { ${leave} }\n`);
      extra = { NODE_OPTIONS: `--require=${tell.replaceAll("\\", "/")}` };
    } else {
      writeFileSync(tell, `${leave}\n`);
      standIn(bin, "herdr", tell);
    }
    const g = start("", bin, extra);
    await until(() => /the first document's wait is over/.test(g.err()), 60_000);
    expect(g.err()).toMatch(/the first document's wait is over \(at most 1000 ms\): herdr not asked, Command Bridge not asked\n/);
    // (past the first document by more than herdr's answer lives, HERDR_TTL_S 5 s, in the documents' own time: herdr is read
    // again as its answer ages, so a guard that held only the first read would show here)
    await until(() => docT(g.state) !== null, 60_000);
    const first = docT(g.state)!;
    await until(() => (docT(g.state) ?? 0) >= first + 7, 60_000);
    expect(existsSync(mark)).toBe(false);
  }, 180_000);

  it("the discovery's own deadline: a read while it is still searching answers \"none yet\" within 1.5 s", async () => {
    // IN ORDER, NOT IN MILLISECONDS (the deadline plus 500 ms on this test's clock was the machine's pace): the stand-in
    // says where Command Bridge is only after 6 s, and writes a file the moment it does. A read that answers "none yet"
    // while that file is not there answered before the search could have, which is the deadline at work; one that waited
    // for the search answers after the file, with the search's word.
    const bin = join(root, "bin-deadline"), script = join(bin, "late.cjs"), answered = join(bin, "answered");
    mkdirSync(bin, { recursive: true });
    writeFileSync(script, `setTimeout(() => { require("fs").writeFileSync(${JSON.stringify(answered)}, "1"); console.log(JSON.stringify({ url: "http://127.0.0.1:1/?token=x" })); }, 6000);\n`);
    const path = process.env.PATH;
    process.env.PATH = childPath(standIn(bin, "command-bridge", script));
    try {
      // ("none yet" is undefined, not null: null reads as no Command Bridge, and documents were built without
      // the lanes only it names while it was still being found)
      expect(await readStatus()).toBeUndefined();
      expect(existsSync(answered)).toBe(false);
    } finally { process.env.PATH = path; }
  }, 60_000);

  // A COMMAND BRIDGE THAT NEVER ANSWERS: its search's process, the shell's child, must not outlive the search given up, or
  // the gatherer. WHETHER IT IS STILL THERE IS ASKED OF THE PROCESS ITSELF, the same on every system: it listens on a port
  // of its own and writes which, and a connection to that port is accepted for exactly as long as the process lives (a
  // list of the machine's processes is a different program on each system, and a busy process still accepts).
  // (every wait here is for a hang only, a minute: what is held is that the process goes, never how soon)
  let hangs = 0;
  const hung = () => {
    const h = hungStandIn(join(root, `hung-${hangs++}`), "command-bridge");
    const is = async (what: Awaited<ReturnType<typeof h.state>>) => {
      for (const end = Date.now() + 60_000; (await h.state()) !== what; await sleep(50)) if (Date.now() > end) throw new Error(`timed out: the search's process never ${what}`);
    };
    return { bin: h.dir, is };
  };
  // THE SEARCH IS GIVEN UP BY THE TEST, ONCE IT HAS SEEN THE SEARCH'S PROCESS RUNNING: given up by a 3 s timer, a busy
  // machine had not started the process by then, and there was no tree to stop
  it("a search given up leaves no process behind", async () => {
    const h = hung(), path = process.env.PATH;
    process.env.PATH = childPath(h.bin);
    try {
      let giveUp!: () => void;
      const search = findServer(new Promise<void>((ok) => { giveUp = ok; }));
      await h.is("alive");
      giveUp();
      expect(await search).toBeNull();
      await h.is("gone");
    } finally { process.env.PATH = path; }
  }, 180_000);

  it("a gatherer stopped mid-search leaves no process behind", async () => {
    const h = hung(), g = start("", h.bin);
    await h.is("alive");
    const p = procs.at(-1)!, gone = new Promise((ok) => p.once("exit", ok));
    p.kill();
    await gone;
    await h.is("gone");
    void g;
  }, 180_000);

  // A NOTICE THE SYSTEM DROPPED (the AC4b card): with no watch at all (`TNI_NO_WATCH`), a log being written is still
  // read at the next scan by both loops, and each says it found the change with no notice. Measured in which look found it,
  // not in time: on main only the sweep, every 30 s, found it, and the line says "the sweep"
  it("a log written with its notice dropped is found by the next scan of both loops, and each says so", async () => {
    const cfg = join(root, "cfg-nowatch"), log = join(cfg, "projects", "p", "s2.jsonl");
    mkdirSync(dirname(log), { recursive: true });
    const rec = (id: string, file: string) => JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(),
      message: { content: [{ type: "tool_use", id, name: "Read", input: { file_path: join(root, file) } }] } }) + "\n";
    writeFileSync(log, JSON.stringify({ type: "agent-name", agentName: "vega" }) + "\n" + rec("toolu_n1", "a.ts"));
    const g = start("", undefined, { TNI_CLAUDE_DIRS: cfg, TNI_NO_WATCH: "1" });
    await until(() => g.announced() && docT(g.state) !== null, 60_000);
    // (both loops past their first look, the stream's included: it opens after the first document)
    const events = join(g.state, "events");
    await until(() => existsSync(events) && readdirSync(events).some((n) => readFileSync(join(events, n), "utf8").includes("toolu_n1")), 60_000);
    appendFileSync(log, rec("toolu_n2", "b.ts"));
    const said = (loop: string) => new RegExp(`${loop}: 1 log changed with no notice from the watch, found by the (next scan|sweep), first (.+)`).exec(g.err());
    await until(() => said("agent-state") !== null && said("stream") !== null, 90_000);
    for (const loop of ["agent-state", "stream"]) expect([said(loop)![1], said(loop)![2].trim()], g.err()).toEqual(["next scan", log]);
  }, 180_000);

  it("a gap over 3 s between agents.json writes is logged, with what each loop was doing", async () => {
    const g = start("agents:5");
    await until(() => /agents\.json written again after/.test(g.err()), 30_000);
    // said while it lasted (the serving thread watches), and its length once over. (No fixed lengths: a loaded machine
    // starts the thread later and moves both; the stall itself makes the gap at least its 5 s)
    expect(g.err()).toMatch(/agents\.json not written for \d+\.\d s; agent-state: scan for \d+\.\d s; stream: not started for/);
    const again = Number(/agents\.json written again after (\d+\.\d) s/.exec(g.err())?.[1]);
    expect(again).toBeGreaterThanOrEqual(5);
  }, 60_000);
});
