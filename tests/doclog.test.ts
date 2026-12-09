// THE DOC LOG KEEPS WHAT PLACES A CALL (after AC11's traces): `TNI_DOC_LOG` kept `doing` as tool, command,
// sub, t and open only, so a layer-1 or layer-2 difference still needed the agent's log read by hand to learn the file, its
// repository, the chain, the other calls since the last document and the background jobs. A line now keeps them all.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AgentRecord, AgentState, Doing } from "../src/server/agents";
import { DOC_LOG_MAX_DEFAULT, DocLog, DocLogCompactor, docLine, docLogMax, docLogNext, expandDocLog, KEYFRAME_S, listsOf, worldLine } from "../src/server/doclog";
import type { World } from "../src/server/world";

const T = 1795000000;
const edit: Doing = { tool: "Edit", target: "D:/w/shop/src/a.ts", repo: "shop", note: null, rel: "src/a.ts", command: null, sub: null, op: "write", t: T - 2 };
const chain: Doing = { tool: "Bash", target: null, repo: null, note: null, command: "git", sub: "status", op: null, t: T, open: true,
  chain: [{ command: "git", sub: "status" }, { command: "npm", sub: "test" }] };
const job = { tool: "Bash", command: "python", sub: null, target: "D:/w/shop/scripts/x.py", repo: "shop", rel: "scripts/x.py", t: T - 30 };
const agent: AgentRecord = { lane: "vega", up: true, lead: null, leads: false, activity: "working", since: T - 60, doing: chain, recent: [chain, edit],
  voice: null, briefing: null, jobs: [job] } as AgentRecord;
const line = docLine("contract", { t: T, agents: [agent] } as AgentState, false, T + 0.5);

describe("a doc log line keeps what places a call", () => {
  it("the call's file, its repository and its path in it", () => {
    expect(docLine("contract", { t: T, agents: [{ ...agent, doing: edit }] } as AgentState, false, T).agents[0].doing)
      .toMatchObject({ target: "D:/w/shop/src/a.ts", repo: "shop", rel: "src/a.ts", op: "write" });
  });
  it("a chain's every command", () => {
    expect(line.agents[0].doing?.chain).toEqual(chain.chain);
  });
  it("the calls since the last document, and the background jobs", () => {
    expect(line.agents[0].recent).toEqual([chain, edit]);
    expect(line.agents[0].jobs).toEqual([job]);
  });
  // (AC11: a context miss names the doc's time and its stamp, so the line keeps the context it had)
  it("its context, the used tokens and the window, as the document has it", () => {
    const withCtx = docLine("contract", { t: T, agents: [{ ...agent, context: { used: 123456, window: 1_000_000 } }] } as AgentState, false, T);
    expect(withCtx.agents[0].context).toEqual({ used: 123456, window: 1_000_000 });
    expect(line.agents[0].context).toBeNull();
  });
  it("still the facts it kept before", () => {
    expect(line).toMatchObject({ side: "contract", warm: false, t: T, wall: T + 0.5, agents: [{ lane: "vega", up: true, activity: "working", since: T - 60 }] });
    expect(line.agents[0].doing).toMatchObject({ tool: "Bash", command: "git", sub: "status", t: T, open: true });
  });
});

// (lines are several times longer now, so a long AC11 chunk would meet the cap; a replay sets it higher)
describe("the doc log's cap", () => {
  it("is TNI_DOC_LOG_MAX bytes when set", () => {
    expect(docLogMax(String(2 ** 30))).toBe(2 ** 30);
  });
  it("is 100 MB unset, empty, or not a positive number", () => {
    for (const env of [undefined, "", "abc", "0", "-5"]) expect(docLogMax(env), String(env)).toBe(DOC_LOG_MAX_DEFAULT);
    expect(DOC_LOG_MAX_DEFAULT).toBe(100 * 2 ** 20);
  });
});

// A WORLD LINE KEEPS THE STATIONS' CLOCKS: a picture of an agent standing idle beside its station's running clock could not be
// traced from a line that kept places alone, since the clock was not on it
describe("a world line", () => {
  const station = (key: string, o: object) => ({ key, art: "file:ts", label: key, lit: true, touching: null, shares: {}, working: false, workedBy: [], clock: null, ...o });
  const w = { agents: [{ lane: "vega", at: { floor: "shop", station: "shop|o|a.ts", pose: "stand" }, since: T - 5, action: null }],
    floors: [{ key: "shop", stations: [station("shop|o|a.ts", { clock: { since: T - 85, jobs: [] } }), station("shop|o|b.ts", { working: true, workedBy: ["rigel"] }), station("shop|o|c.ts", {})] }] } as unknown as World;
  const l = worldLine("contract", T, w, T + 0.2);
  it("keeps each station with a clock or someone at work, its clock, working and who works there", () => {
    expect(l.stations).toEqual([
      { key: "shop|o|a.ts", clock: { since: T - 85, jobs: [] }, working: false, workedBy: [] },
      { key: "shop|o|b.ts", clock: null, working: true, workedBy: ["rigel"] },
    ]);
  });
  it("still each agent's place, pose and action", () => {
    expect(l.agents).toEqual([{ lane: "vega", at: { floor: "shop", station: "shop|o|a.ts", pose: "stand" }, since: T - 5, action: null }]);
  });
});

// EACH LINE ONLY WHAT CHANGED (the log grew 10 MB a minute, and 400 MB has to hold a sighting reported hours later): per
// side, the entries that changed since its last line, and a whole line now and then
describe("the compacted log", () => {
  const a = (lane: string, k: number) => ({ lane, k });
  const doc = (wall: number, agents: object[]) => ({ side: "contract", t: wall, wall, warm: false, agents });
  const world = (wall: number, stations: object[]) => ({ side: "world-contract", t: wall, wall, agents: [a("vega", 0)], stations });
  const st = (key: string, n: number) => ({ key, clock: null, working: n > 0, workedBy: [] });
  // a day's shape: an agent changes, one joins, one leaves and comes back, a world's stations reorder, a keyframe falls due
  const RUN = [
    doc(0, [a("vega", 0), a("rigel", 0), a("deneb", 0)]),
    world(0.5, [st("x", 0), st("y", 0)]),
    doc(1, [a("vega", 1), a("rigel", 0), a("deneb", 0)]),
    doc(2, [a("vega", 1), a("rigel", 0), a("deneb", 0), a("lyra", 0)]),
    world(2.5, [st("y", 1), st("x", 0)]),
    doc(3, [a("vega", 1), a("deneb", 0), a("lyra", 0)]),
    doc(4, [a("rigel", 2), a("vega", 1), a("deneb", 0), a("lyra", 0)]),
    doc(700, [a("rigel", 2), a("vega", 1), a("deneb", 0), a("lyra", 0)]),
    doc(701, [a("rigel", 2), a("vega", 3), a("deneb", 0), a("lyra", 0)]),
  ];
  const written = () => { const c = new DocLogCompactor(); return RUN.map((l) => JSON.parse(JSON.stringify(c.line(l, listsOf(l.side))))); };

  it("reads back whole: every line as it was before compacting, in its order", () => {
    expect(expandDocLog(written(), listsOf)).toEqual(RUN);
  });
  it("a line carries only the entries that changed, and the ids gone", () => {
    const w = written();
    expect(w[2]).toMatchObject({ key: false, agents: [a("vega", 1)], agentsGone: [] });
    expect(w[3]).toMatchObject({ key: false, agents: [a("lyra", 0)] });
    expect(w[5]).toMatchObject({ key: false, agents: [], agentsGone: ["rigel"] });
  });
  it("an order that applying wouldn't give is carried, and only then", () => {
    const w = written();
    expect(w[4].stationsOrder).toEqual(["y", "x"]);
    expect(w[6].agentsOrder).toEqual(["rigel", "vega", "deneb", "lyra"]);
    expect(w[2]).not.toHaveProperty("agentsOrder");
  });
  it("each side's first line, and one KEYFRAME_S after the last, is whole", () => {
    const w = written();
    expect(w.map((l) => l.key)).toEqual([true, true, false, false, false, false, false, true, false]);
    expect(KEYFRAME_S).toBe(600);
    expect(w[7].agents).toHaveLength(4);
  });
  it("a list with two entries of one id is written whole, and so is its side's next line, so it reads back exactly", () => {
    const c = new DocLogCompactor();
    const lines = [doc(0, [a("vega", 0)]), doc(1, [a("vega", 1), a("vega", 2)]), doc(2, [a("vega", 3)]), doc(3, [a("vega", 4)])];
    const w = lines.map((l) => JSON.parse(JSON.stringify(c.line(l, listsOf(l.side)))));
    expect(w.map((l) => l.key)).toEqual([true, true, true, false]);
    expect(expandDocLog(w, listsOf)).toEqual(lines);
  });
  it("a delta before its side's first whole line (a file starting mid-roll) is skipped, not guessed", () => {
    const w = written();
    // (from the world's whole line on: the world's lines read, the document's deltas before any whole one are left out)
    expect(expandDocLog(w.slice(1, 7), listsOf)).toEqual([RUN[1], RUN[4]]);
  });
});

// THE LOG KEEPS THE LATEST LINES: one that stopped at its cap kept the first hours of a live run and lost any later sighting
describe("where the next line goes", () => {
  it("on into the file while it fits under the cap", () => {
    expect(docLogNext(900, 100, 1000)).toEqual({ roll: false, bytes: 1000 });
  });
  it("past the cap, the file rolls and the line starts the new one", () => {
    expect(docLogNext(950, 100, 1000)).toEqual({ roll: true, bytes: 100 });
  });
  it("a line longer than the cap into an empty file is written, never rolled forever", () => {
    expect(docLogNext(0, 2000, 1000)).toEqual({ roll: false, bytes: 2000 });
  });
});

// THE LOG ON DISK, AND A LOG THAT FAILS NEVER STOPS THE SERVER: it writes a line before it steps its world, so a write that
// threw (the file deleted, or held by another program at a roll) stopped the world stepping
describe("the log on disk", () => {
  const dir = () => mkdtempSync(join(tmpdir(), "tni-doclog-"));
  const lines = (p: string) => (existsSync(p) ? readFileSync(p, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l).n) : []);
  // (a side of its own each, so every line is its side's first, written whole: {"side":"s0","wall":0,"n":0,"key":true}, 40 bytes)
  const w = (n: number) => ({ side: `s${n}`, wall: 0, n });
  it("rolls to <file>.1 at the cap, and holds the latest lines", () => {
    const p = join(dir(), "docs.jsonl"), log = new DocLog(p, 200);
    for (let n = 0; n < 6; n++) log.write(w(n));   // (five 40-byte lines make the 200)
    expect([lines(`${p}.1`), lines(p)]).toEqual([[0, 1, 2, 3, 4], [5]]);
  });
  it("counts a file already there, from an earlier run", () => {
    const p = join(dir(), "docs.jsonl");
    writeFileSync(p, `${JSON.stringify({ n: -1, pad: "x".repeat(29) })}\n`.repeat(5));   // (five 50-byte lines: 250)
    new DocLog(p, 260).write(w(0));
    expect([lines(`${p}.1`), lines(p)]).toEqual([[-1, -1, -1, -1, -1], [0]]);
  });
  it("a file deleted under it: no throw at the roll that finds it gone, and the next lines start a new file", () => {
    const p = join(dir(), "docs.jsonl"), log = new DocLog(p, 200);
    for (let n = 0; n < 5; n++) log.write(w(n));   // (the cap reached: the next line rolls)
    rmSync(p);
    expect(() => { for (let n = 5; n < 8; n++) log.write(w(n)); }).not.toThrow();
    expect(lines(p)).toEqual([5, 6, 7]);
  });
  it("a path that can't be written at all: no throw", () => {
    const p = join(dir(), "docs.jsonl");
    mkdirSync(p);   // (a folder where the file should be)
    const log = new DocLog(p, 200);
    expect(() => { for (let n = 0; n < 3; n++) log.write(w(n)); }).not.toThrow();
  });
  it("a roll that can't rename: no throw, and the line is still written", () => {
    const d = dir(), p = join(d, "docs.jsonl"), log = new DocLog(p, 200);
    mkdirSync(`${p}.1`); writeFileSync(join(`${p}.1`, "held"), "x");   // (a folder with a file in it where the roll goes)
    expect(() => { for (let n = 0; n < 8; n++) log.write(w(n)); }).not.toThrow();
    expect(lines(p)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });
  it("after a roll, the new file starts each side whole, so it reads on its own", () => {
    const p = join(dir(), "docs.jsonl"), log = new DocLog(p, 600);
    const doc = (k: number, wall: number) => ({ side: "contract", wall, agents: [{ lane: "vega", k }, { lane: "rigel", k: 0 }] });
    for (let i = 0; i < 12; i++) log.write(doc(i, i));
    const keys = (f: string) => readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l).key);
    expect(keys(`${p}.1`)[0]).toBe(true);
    expect(keys(p)[0]).toBe(true);
    expect(keys(p).slice(1).every((k) => k === false)).toBe(true);
  });
  it("a line that fails to reach the file: the next is whole, and the file reads back as what reached it", () => {
    const d = dir(), p = join(d, "docs.jsonl"), log = new DocLog(p, 10_000);
    const doc = (k: number) => ({ side: "contract", wall: k, agents: [{ lane: "vega", k }, { lane: "rigel", k: 0 }] });
    log.write(doc(0)); log.write(doc(1));
    rmSync(p); mkdirSync(p);              // (the append fails: a folder where the file is)
    log.write(doc(2));
    rmSync(p, { recursive: true });
    log.write(doc(3)); log.write(doc(4));
    const written = readFileSync(p, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(written.map((l) => l.key)).toEqual([true, false]);
    expect(expandDocLog(written, listsOf)).toEqual([doc(3), doc(4)]);
  });
  it("the server writes only through DocLog", () => {
    const main = readFileSync(join(__dirname, "..", "src", "server", "main.ts"), "utf8");
    expect(main).toContain("const DOC_LOG = process.env.TNI_DOC_LOG ? new DocLog(process.env.TNI_DOC_LOG, docLogMax(process.env.TNI_DOC_LOG_MAX)) : null;");
    expect(main).toContain("if (DOC_LOG) DOC_LOG.write(docLine(side, doc, warm, Date.now() / 1000));");
    expect(main).toContain("if (DOC_LOG && w) DOC_LOG.write(worldLine(side, t, w, Date.now() / 1000));");
    expect(main).not.toContain("renameSync");
  });
});
