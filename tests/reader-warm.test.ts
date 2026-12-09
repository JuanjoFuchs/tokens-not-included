// THE FILE SIDE WARMS UP TOO (AC11 chunk 3; spec 005 "the file wrong" 1): a gatherer starting
// with history on disk read each log's tail at once and built its first document at now, so it dated every agent by first
// sight (working since its last typed prompt), where the contract's follower walks the stream's last 600 s second by second
// and dates each change by the second it happened. The reader now does the same with the logs active in that window: lines
// before it first, then the window's lines in time order, a document each second (`Reader.warm`), each the next's `prev`.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { gather, type AgentState } from "../src/server/agents";
import { Reader } from "../src/server/reader";

const iso = (t: number) => new Date(t * 1000).toISOString(), j = (o: object) => JSON.stringify(o);

/** A config dir with one session log: a typed prompt, a call, its reply ending the turn (idle at once), then a notice that
 * starts a new turn and a call still open. First sight says working since the prompt; the history, since the notice. */
function logs(now: number) {
  const cfg = mkdtempSync(join(tmpdir(), "tni-warm-")), dir = join(cfg, "projects", "p");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "s1.jsonl"), [
    { type: "agent-name", agentName: "vela" },
    { type: "user", timestamp: iso(now - 60), message: { role: "user", content: "go" } },
    { type: "assistant", timestamp: iso(now - 58), message: { content: [{ type: "tool_use", id: "toolu_a", name: "Read", input: { file_path: "D:/x/a.ts" } }] } },
    { type: "user", timestamp: iso(now - 57), message: { content: [{ type: "tool_result", tool_use_id: "toolu_a", content: "ok" }] } },
    { type: "assistant", timestamp: iso(now - 55), message: { stop_reason: "end_turn", content: [{ type: "text", text: "done" }] } },
    { type: "system", subtype: "turn_duration", timestamp: iso(now - 54.9), durationMs: 5000 },
    { type: "user", timestamp: iso(now - 20), message: { role: "user", content: "<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>" } },
    { type: "assistant", timestamp: iso(now - 19), message: { content: [{ type: "tool_use", id: "toolu_b", name: "Bash", input: { command: "npm test" } }] } },
  ].map(j).join("\n") + "\n");
  return cfg;
}

describe("the gatherer's reader warms up on the logs' last minutes", () => {
  it("dates a change by the second it happened in the history, not by first sight", () => {
    const now = Math.floor(Date.now() / 1000), r = new Reader([logs(now)], async () => ({}));
    let prev: AgentState | null = null;
    r.warm(now, 600, (s) => { prev = gather({ now: s, sessions: r.sessions.values(), herdr: null, bridge: null, prev }); });
    const doc = gather({ now, sessions: r.sessions.values(), herdr: null, bridge: null, prev });
    const vela = doc.agents.find((a) => a.lane === "vela")!;
    expect(vela.activity).toBe("working");
    // the second the warm-up first saw the new turn: the notice's, at now - 20 (the first whole second at or after it)
    expect(vela.since).toBeGreaterThanOrEqual(now - 20);
    expect(vela.since).toBeLessThanOrEqual(now - 19);
  });
  it("without the warm-up, first sight: since the typed prompt a minute back (the old behaviour this replaces)", () => {
    const now = Math.floor(Date.now() / 1000), r = new Reader([logs(now)], async () => ({}));
    r.scan(now);
    const vela = gather({ now, sessions: r.sessions.values(), herdr: null, bridge: null }).agents.find((a) => a.lane === "vela")!;
    expect(vela.since).toBe(now - 60);
  });
  it("the gatherer warms its reader up before its first document, each second's document the next's prev", () => {
    const src = readFileSync(join(__dirname, "..", "src", "server", "agents-main.ts"), "utf8");
    // (its window the stream's when it has a start, WARM_S without: the carried-open tests)
    const warm = src.indexOf("const warmed = reader.warm(Date.now() / 1000, warmS,"), first = src.indexOf("const tick = async () =>");
    expect(warm, "agents-main.ts calls reader.warm").toBeGreaterThan(0);
    expect(warm < first, "before the first document's tick").toBe(true);
    expect(/prev = gather\(\{ now: s, sessions: reader\.sessions\.values\(\), herdr: null, bridge: null, prev,/.test(src), "a document each second, chained").toBe(true);
  });
  // ONE WINDOW WITH THE STREAM (AC11): the file side warmed up on the 600 s before the
  // gatherer's start while the contract's stream began at its own start (TNI_STREAM_SINCE, a replay's), so the two sides
  // saw different history. With a stream start set, the warm-up begins there
  // ...AT THE LATER OF THE STREAM'S START AND WARM_S BACK, AS THE CONTRACT'S FOLLOWER WARMS (found: a fixture
  // cutter sets TNI_STREAM_SINCE=1, and its gatherer warmed over every fixture log until the budget cut it)
  it("with a stream start set, the warm-up begins at the later of it and WARM_S back; without one, the last WARM_S", () => {
    const src = readFileSync(join(__dirname, "..", "src", "server", "agents-main.ts"), "utf8");
    expect(/const streamSince = Number\(process\.env\.TNI_STREAM_SINCE\) \|\| 0;/.test(src)).toBe(true);
    expect(/const warmS = streamSince \? Math\.max\(0, Math\.min\(WARM_S, Date\.now\(\) \/ 1000 - streamSince\)\) : WARM_S;/.test(src)).toBe(true);
  });
  // A BUDGET (~0.1 s a recently written log, sub-agents' included; a busy day 3-5 s, all before the first
  // document). Past it, no more logs are warmed (scan's budgeted first looks read them) and no more documents are made; what
  // was read is all taken in, so nothing is lost but the dating
  it("over its time budget it stops warming: logs not yet read are left to scan, and nothing read is lost", () => {
    const now = Math.floor(Date.now() / 1000), a = logs(now), b = logs(now), r = new Reader([a, b], async () => ({}));
    let ms = 0, docs = 0;
    // (each look at the clock 2 s on: a slow read, the budget gone after the first log)
    const out = r.warm(now, 600, () => { docs++; }, 3000, () => (ms += 2000));
    expect(out.cut).toBe(true);
    expect(r.sessions.size).toBe(1);
    expect(docs).toBe(0);
    const s = [...r.sessions.values()][0];
    expect(s.lastCall?.tool, "every line of the log it did read is taken in").toBe("Bash");
    r.scan(now, 2 << 20);
    expect(r.sessions.size, "scan reads the one left").toBe(2);
  });
  it("in its budget, it says so", () => {
    const now = Math.floor(Date.now() / 1000), r = new Reader([logs(now)], async () => ({}));
    expect(r.warm(now, 600, () => undefined).cut).toBe(false);
  });
  // TNI'S FIRST LOOK, IN SLICES (restarts: TNI listened 9.6-17.5 s after node was up, its loop held by one
  // unbudgeted scan of the week's logs before the bind): `budget` bytes of first looks a scan, the loop given back after each
  it("TNI's first look reads every log in budgeted scans, yielding between them, and then reads nothing more", async () => {
    const now = Math.floor(Date.now() / 1000), r = new Reader([logs(now), logs(now), logs(now)], async () => ({}));
    let yields = 0;
    const scans = await r.firstLook(400, async () => { yields++; });
    expect(r.sessions.size, "every log read").toBe(3);
    expect(scans, "more than one slice at 400 bytes a scan").toBeGreaterThan(2);
    expect(yields, "the loop given back after every scan that read something").toBe(scans - 1);
    for (const s of r.sessions.values()) expect(s.catchUp).toBe(false);
  });
  it("TNI binds before its reader's first look, which runs in slices (main.ts)", () => {
    const src = readFileSync(join(__dirname, "..", "src", "server", "main.ts"), "utf8");
    expect(src.includes("void reader.state()"), "no unbudgeted warm-up before the bind").toBe(false);
    const listen = src.indexOf("server.listen(port"), look = src.indexOf("void reader.firstLook(");
    expect(look > listen, "the first look in listen's callback").toBe(true);
  });
  it("leaves every log read to its end, so the next scan reads only what's new", () => {
    const now = Math.floor(Date.now() / 1000), r = new Reader([logs(now)], async () => ({}));
    r.warm(now, 600, () => undefined);
    const s = [...r.sessions.values()][0];
    expect(s.catchUp).toBe(false);
    const before = s.offset;
    r.scan(now + 1);
    expect(s.offset).toBe(before);
  });
});
