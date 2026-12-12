// THE FILES AN AGENT HOLDS IN ITS CONTEXT NOW (src/server/held.ts): what its log shows it read, wrote or was handed, less what
// its compactions let go, in line order; and the gatherer's entities document, where each agent's list is read. Made-up
// logs, in the shapes the harness writes.
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { GenericEvent } from "../src/server/contract";
import { Fold } from "../src/server/fold";
import { Gatherer } from "../src/server/gatherer";
import { heldFiles, heldIn, holdLine, newHeld, PAST_WINDOWS, pastFiles } from "../src/server/held";
import { canonPath, shownFiles } from "../src/server/shell";
import { check } from "./schema-check";

const DIR = mkdtempSync(join(tmpdir(), "held-"));
afterAll(() => rmSync(DIR, { recursive: true, force: true }));
const SCHEMA = JSON.parse(readFileSync(join(__dirname, "..", "schema", "gatherer.schema.json"), "utf8"));
const T0 = Date.UTC(2020, 2, 1, 22, 0, 0) / 1000;
const F = "D:\\work\\shop\\notes.md", G = "D:\\work\\shop\\cart.ts";

/** A log written line by line: each row a second after the last, its uuid its number's. */
class Log {
  rows: Record<string, unknown>[] = [];
  private n = 0;
  constructor(private cwd = "D:\\work\\shop") {}
  private row(o: Record<string, unknown>, at?: number): string {
    const uuid = `row-${++this.n}`;
    this.rows.push({ uuid, timestamp: new Date((at ?? T0 + this.n) * 1000).toISOString(), cwd: this.cwd, ...o });
    return uuid;
  }
  /** A call and its result: the result's row, and the call's. */
  call(name: string, input: Record<string, unknown>, o: { error?: boolean; shown?: Record<string, unknown> } = {}): { result: string; call: string } {
    const id = `toolu_${this.n}`;
    const call = this.row({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } });
    const result = this.row({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: "x", ...(o.error ? { is_error: true } : {}) }] },
      ...(o.shown ? { toolUseResult: o.shown } : {}) });
    return { result, call };
  }
  read(path: string, o: Parameters<Log["call"]>[2] & { input?: Record<string, unknown> } = {}): string {
    return this.call("Read", { file_path: path, ...o.input }, o).result;
  }
  attach(type: string, path: string, more: Record<string, unknown> = {}, at?: number): string {
    return this.row({ type: "attachment", attachment: { type, filename: path, ...more } }, at);
  }
  compact(...kept: string[]): string { return this.row({ type: "system", subtype: "compact_boundary", compactMetadata: { trigger: "auto", preservedMessages: { uuids: kept } } }); }
  boundary(meta: Record<string, unknown>): string { return this.row({ type: "system", subtype: "compact_boundary", compactMetadata: meta }); }
  get text(): string { return this.rows.map((r) => JSON.stringify(r)).join("\n") + "\n"; }
}
const held = (log: Log) => { const h = newHeld(); for (const l of log.text.split("\n")) if (l) holdLine(h, l); return heldFiles(h); };
const paths = (log: Log) => held(log)?.map((f) => f.path) ?? null;

describe("what an agent holds after a compaction", () => {
  it("a file whose row it kept stays", () => {
    const log = new Log();
    log.compact(log.read(F));
    expect(paths(log)).toEqual([F]);
  });
  it("a file read twice stays when only the second row is kept, since that one", () => {
    const log = new Log();
    log.read(F);
    const second = log.read(F);
    log.compact(second);
    expect(held(log)).toEqual([{ path: F, since: T0 + 4, part: false }]);
  });
  it("a file with no row kept goes, and one beside it with a row kept stays", () => {
    const log = new Log();
    log.read(F);
    log.compact(log.read(G));
    expect(paths(log)).toEqual([G]);
    log.compact();
    expect(paths(log)).toEqual([]);
  });
  it("a file attached again after the boundary's line is held, though stamped before it", () => {
    const log = new Log();
    log.read(F);
    log.compact();
    log.attach("file", F, { content: { type: "text", file: { numLines: 3, totalLines: 3 } } }, T0 - 60);
    expect(held(log)).toEqual([{ path: F, since: T0 - 60, part: false }]);
  });
  it("a file it is only told the name of is not held", () => {
    const log = new Log();
    log.compact(log.read(G));
    log.attach("compact_file_reference", F, { pathOnly: true });
    expect(paths(log)).toEqual([G]);
  });
  it("one that doesn't say what it kept leaves it unknown, never empty, and stays so: a read after it can't say what else is there", () => {
    for (const meta of [{ trigger: "auto" }, { preservedMessages: {} }]) {
      const log = new Log();
      log.read(F);
      log.boundary(meta);
      expect(held(log)).toBeNull();
      log.read(G);
      expect(held(log)).toBeNull();
    }
  });
  it("a write still waiting for its result when its own row was let go is not held", () => {
    const log = new Log();
    log.rows.push({ uuid: "w", timestamp: new Date(T0 * 1000).toISOString(), type: "assistant", message: { content: [{ type: "tool_use", id: "t", name: "Write", input: { file_path: F } }] } });
    log.compact();
    log.rows.push({ uuid: "r", timestamp: new Date(T0 * 1000).toISOString(), type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t" }] } });
    expect(paths(log)).toEqual([]);
  });
});

describe("what brings a file into an agent's context", () => {
  it("a read that failed doesn't, nor one answered unchanged, nor one with no result yet", () => {
    const log = new Log();
    log.read(F, { error: true });
    log.read(F, { shown: { type: "file_unchanged" } });
    log.rows.push({ uuid: "late", timestamp: new Date(T0 * 1000).toISOString(), type: "assistant", message: { content: [{ type: "tool_use", id: "late", name: "Read", input: { file_path: F } }] } });
    expect(paths(log)).toEqual([]);
  });
  it("a write or an edit does, by the row that made it: that one kept, its result let go", () => {
    for (const [tool, key] of [["Write", "file_path"], ["Edit", "file_path"], ["MultiEdit", "file_path"], ["NotebookEdit", "notebook_path"]]) {
      const log = new Log(), { call, result } = log.call(tool, { [key]: F });
      log.compact(call);
      expect(held(log), tool).toMatchObject([{ path: F, part: tool !== "Write" }]);
      log.compact(result);
      expect(paths(log), tool).toEqual([]);
    }
  });
  it("an attached file does, and an edited one's changed lines; one with no content doesn't", () => {
    const log = new Log();
    log.attach("file", F, { content: { type: "text", file: { numLines: 2, totalLines: 9 } } });
    log.attach("edited_text_file", G, { snippet: "x" });
    log.attach("file", "D:\\work\\shop\\empty.md");
    expect(held(log)).toEqual([{ path: F, since: T0 + 1, part: true }, { path: G, since: T0 + 2, part: true }].sort((a, b) => (a.path < b.path ? -1 : 1)));
  });
  it("the instruction files the harness loaded do, again after a compaction lets the first go", () => {
    const log = new Log(), load = () => { log.rows.push({ uuid: `i${log.rows.length}`, timestamp: new Date(T0 * 1000).toISOString(), type: "attachment", attachment: { type: "instructions", files: [{ path: F, type: "Project" }, { type: "odd" }] } }); };
    load();
    expect(held(log)).toEqual([{ path: F, since: T0, part: false }]);
    log.compact();
    expect(paths(log)).toEqual([]);
    load();
    expect(paths(log)).toEqual([F]);
  });
  it("all of a file written after some of it was read is the whole of it", () => {
    const log = new Log();
    log.read(F, { input: { limit: 20 } });
    log.call("Write", { file_path: F });
    expect(held(log)).toMatchObject([{ path: F, part: false }]);
  });
  it("some of a file's lines count, marked; all of it, read later, clears the mark", () => {
    const some = new Log();
    some.read(F, { input: { offset: 10, limit: 5 } });
    some.read(G, { shown: { type: "text", file: { numLines: 10, totalLines: 90 } } });
    expect(held(some)!.map((f) => f.part)).toEqual([true, true]);
    some.read(F, { shown: { type: "text", file: { numLines: 90, totalLines: 90 } } });
    expect(held(some)!.find((f) => f.path === F)!.part).toBe(false);
  });
  it("a read with a limit that got every line is the whole of it", () => {
    const log = new Log();
    log.read(F, { input: { limit: 2000 }, shown: { type: "text", file: { numLines: 90, totalLines: 90 } } });
    expect(held(log)).toMatchObject([{ path: F, part: false }]);
  });
});

describe("what a shell line shows its agent", () => {
  const cwd = "D:\\work\\shop", shown = (cmd: string) => shownFiles(cmd, cwd).map((f) => `${f.path.split("\\").pop()}${f.part ? " part" : ""}`);
  it("cat shows a file whole; head, tail and sed some of it, as does a filter after", () => {
    expect(shown("cat a.md")).toEqual(["a.md"]);
    expect(shown("head -5 a.md && tail -4 b.md")).toEqual(["a.md part", "b.md part"]);
    expect(shown("cat a.md | grep x")).toEqual(["a.md part"]);
    expect(shown("Get-Content a.md")).toEqual(["a.md"]);
    expect(shown("Get-Content a.md -TotalCount 5")[0]).toBe("a.md part");
  });
  it("beside another program, and every file it names", () => {
    expect(shown("npm test; cat a.md b.md")).toEqual(["a.md", "b.md"]);
    expect(shownFiles("cd src && cat a.md", cwd)).toEqual([{ path: "D:\\work\\shop\\src\\a.md", part: false }]);
  });
  it("not a file of the same name where it stood before it went somewhere not known", () => {
    expect(shown("cd D:/somewhere && cat a.md")).toEqual(["a.md"]);
    expect(shownFiles("cd D:/somewhere && cat a.md", cwd)[0].path).toBe("D:/somewhere\\a.md");
    for (const cmd of ["cd && cat a.md", "cd - && cat a.md"]) expect(shown(cmd), cmd).toEqual([]);
  });
  it("not what a search matched, what went to a file, nor a file edited in place; what only its errors went to does", () => {
    for (const cmd of ["grep x a.md", "wc -l a.md", "cat a.md > b.md", "cat a.md >b.md", "cat a.md >> b.md", "sed -i s/x/y/ a.md", "cat a.md | wc -l", "cat a.md | grep -c x", "Get-Content a.md | Measure-Object -Line"]) expect(shown(cmd), cmd).toEqual([]);
    expect(shown("cat a.md 2>/dev/null")[0]).toBe("a.md");
  });
  it("held only if it is a file there, and in the foreground", () => {
    const real = join(DIR, "real.md"), log = new Log(DIR);
    writeFileSync(real, "x\n");
    log.call("Bash", { command: "cat real.md gone.md" });
    expect(paths(log)).toEqual([canonPath(real)]);
    const back = new Log(DIR);
    back.call("Bash", { command: "cat real.md", run_in_background: true });
    back.call("Bash", { command: "cat real.md" }, { error: true });
    expect(paths(back)).toEqual([]);
  });
  it("not when the harness moved it to the background; cut short, or kept in a file, some of it", () => {
    writeFileSync(join(DIR, "real.md"), "x\n");
    for (const [shown, want] of [[{ backgroundTaskId: "b1" }, []], [{ interrupted: true }, [true]], [{ persistedOutputPath: "D:\\x" }, [true]], [{ interrupted: false }, [false]]] as const) {
      const log = new Log(DIR);
      log.call("Bash", { command: "cat real.md" }, { shown });
      expect(held(log)!.map((f) => f.part), JSON.stringify(shown)).toEqual(want);
    }
  });
});

describe("a log that isn't as expected", () => {
  it("a line of an odd shape changes nothing and stops nothing", () => {
    const h = newHeld();
    for (const l of ['{"type":"user","timestamp":"2020-03-01T22:00:00Z","message":{"content":[{"type":"tool_result","tool_use_id":"constructor"}]}}', '{"type":"assistant","message":{"content":[null,{"type":"tool_use","id":"x","name":"Read","input":null}]}}',
      '{"type":"attachment","attachment":null,"x":"edited_text_file"}', '{"half":"compact_boundary"', "null"]) expect(() => holdLine(h, l), l).not.toThrow();
    expect(heldFiles(h)).toEqual([]);
  });
  it("one that can't be opened now is read at a later look, never an error", () => {
    expect(heldIn(join(DIR, "gone.jsonl"), 10)).toBeNull();
  });
});

describe("the entities document's held lists", () => {
  const LEAD = "00000000-0000-4000-8000-0000000000e1", SUB = "a000000000000e001";
  /** A gatherer's home with one session's log, and a gatherer over it; what the window leaves out is `before` it. */
  const home = () => {
    const root = mkdtempSync(join(DIR, "home-")), log = join(root, "projects", "p1", `${LEAD}.jsonl`);
    mkdirSync(join(root, "projects", "p1", LEAD, "subagents"), { recursive: true });
    return { root, log, sub: join(root, "projects", "p1", LEAD, "subagents", `agent-${SUB}.jsonl`), state: join(root, "state") };
  };
  // (the logs are just written, so the documents are made now)
  const NOW = Date.now() / 1000;
  const start = (h: ReturnType<typeof home>, since = 0) => new Gatherer({ configDirs: [h.root], stateDir: h.state, since, clock: () => new Date(NOW * 1000) });
  const of = (g: Gatherer, id = LEAD) => g.entities(NOW).agents.find((a) => a.id === id)!;

  it("each agent's own: a sub-agent's is on its own record, with its parent; the schema holds", async () => {
    const h = home(), lead = new Log(), sub = new Log();
    lead.read(F);
    sub.read(G);
    writeFileSync(h.log, lead.text);
    writeFileSync(h.sub, sub.text);
    const g = start(h);
    await g.step(NOW);
    expect(of(g).held!.map((f) => f.path)).toEqual([F]);
    expect(of(g, SUB)).toMatchObject({ parent: LEAD, held: [{ path: G, since: T0 + 2, part: false }] });
    expect(check(SCHEMA, SCHEMA.$defs.entities, g.entities(NOW))).toEqual([]);
    expect(check(SCHEMA, SCHEMA.$defs.entitiesNoTotals, g.entitiesNoTotals(NOW))).toEqual([]);
  });
  it("follows the log as it grows, and its mark moves only with it", async () => {
    const h = home(), log = new Log();
    log.read(F);
    writeFileSync(h.log, log.text);
    const g = start(h);
    await g.step(NOW);
    const first = g.entities(NOW).held_rev;
    const more = new Log();
    more.call("Bash", { command: "npm test" });
    appendFileSync(h.log, more.text);
    await g.step(NOW);
    expect(g.entities(NOW).held_rev).toBe(first);
    const boundary = new Log();
    boundary.compact();
    appendFileSync(h.log, boundary.text);
    await g.step(NOW);
    expect(of(g).held).toEqual([]);
    expect(g.entities(NOW).held_rev).not.toBe(first);
    expect(g.entitiesNoTotals(NOW).held_rev).toBe(g.entities(NOW).held_rev);
  });
  it("a file read before the window a start looks at is held still, at the first start and after a restart", async () => {
    const h = home(), log = new Log();
    log.read(F);
    for (let i = 0; i < 50; i++) log.call("Bash", { command: "npm test" });
    writeFileSync(h.log, log.text);
    for (const g of [start(h, T0 + 60), start(h, T0 + 60)]) {
      await g.step(NOW);
      expect(of(g).held!.map((f) => f.path)).toEqual([F]);
    }
  });
  /** The kept stream without what it says of held files, as a gatherer from before they were said left it. */
  const unsaid = (h: ReturnType<typeof home>) => {
    const dir = join(h.state, "events");
    for (const f of readdirSync(dir)) writeFileSync(join(dir, f), readFileSync(join(dir, f), "utf8").split("\n").filter((l) => !l.includes('"kind":"held"')).join("\n"));
  };
  it("an agent quiet since before a start still holds what was last said of it, its log unread", async () => {
    const h = home(), log = new Log(), long = NOW - 3 * 86400;
    log.read(F);
    writeFileSync(h.log, log.text);
    await start(h).step(NOW);
    utimesSync(h.log, long, long);
    const g = start(h, NOW - 86400);
    expect((await g.step(NOW)).filter((e) => e.kind === "held")).toEqual([]);
    expect(of(g).held!.map((f) => f.path)).toEqual([F]);
  });
  it("one nothing was ever said of is read, its terminal open; with no terminal open it is unknown until it writes", async () => {
    for (const open of [true, false]) {
      const h = home(), log = new Log();
      log.rows.push({ type: "agent-name", agentName: "worker-a" });
      log.read(F);
      writeFileSync(h.log, log.text);
      await start(h).step(NOW, open ? { "worker-a": "idle" } : {});
      const long = Date.now() / 1000 - 3 * 86400;
      utimesSync(h.log, long, long);
      unsaid(h);
      const g = start(h, NOW - 86400);
      await g.step(NOW, open ? { "worker-a": "idle" } : {});
      await g.step(NOW, open ? { "worker-a": "idle" } : {});
      expect(of(g).held?.map((f) => f.path) ?? null, String(open)).toEqual(open ? [F] : null);
    }
  });
  it("several quiet agents are read a step apart, each step within its budget; and only the newest of a name", async () => {
    const h = home(), ids = ["1", "2", "3"].map((n) => `00000000-0000-4000-8000-0000000000f${n}`), old = "00000000-0000-4000-8000-0000000000f0";
    const panes = Object.fromEntries(ids.map((id, i) => [`worker-${i}`, "idle"]));
    const long = NOW - 3 * 86400;
    [old, ...ids].forEach((id, i) => {
      const log = new Log(), p = join(h.root, "projects", "p1", `${id}.jsonl`);
      log.rows.push({ type: "agent-name", agentName: id === old ? "worker-0" : `worker-${i - 1}` });
      if (id !== old) log.call("Bash", { command: "npm test" });      // (so it starts after the older one of its name)
      log.read(F);
      if (id !== old) log.rows.forEach((r) => { if (r.timestamp) r.timestamp = new Date(Date.parse(r.timestamp as string) + 60_000).toISOString(); });
      // (and still writing after the newer one began: not yet known to be gone)
      else { const n = log.rows.length; log.call("Bash", { command: "npm test" }); log.rows.slice(n).forEach((r) => { r.timestamp = new Date((T0 + 600) * 1000).toISOString(); }); }
      writeFileSync(p, log.text);
    });
    await start(h).step(NOW, panes);
    for (const id of [old, ...ids]) utimesSync(join(h.root, "projects", "p1", `${id}.jsonl`), long, long);
    unsaid(h);
    const g = new Gatherer({ configDirs: [h.root], stateDir: h.state, since: NOW - 86400, readBudget: 1, clock: () => new Date(NOW * 1000) });
    const known = () => ids.filter((id) => of(g, id).held !== null).length;
    const seen: number[] = [];
    for (let i = 0; i < 4; i++) { await g.step(NOW, panes); seen.push(known()); }
    expect(seen).toEqual([1, 2, 3, 3]);
    expect(of(g, old).held).toEqual([]);
  });
  it("a session whose terminal closed with no word of it holds nothing, its sub-agents neither; one no terminal ever held is left as its log says", async () => {
    const h = home(), lead = new Log(), sub = new Log(), other = new Log(), id = "00000000-0000-4000-8000-0000000000e9";
    lead.rows.push({ type: "agent-name", agentName: "worker-a" });
    lead.read(F);
    sub.read(G);
    other.rows.push({ type: "agent-name", agentName: "worker-b" });
    other.read(F);
    writeFileSync(h.log, lead.text);
    writeFileSync(h.sub, sub.text);
    writeFileSync(join(h.root, "projects", "p1", `${id}.jsonl`), other.text);
    const g = start(h), count = () => [LEAD, SUB, id].map((x) => of(g, x).held?.length);
    await g.step(NOW, { "worker-a": "idle" });
    expect(count()).toEqual([1, 1, 1]);
    await g.step(NOW, null);
    expect(count(), "the terminals couldn't be read").toEqual([1, 1, 1]);
    await g.step(NOW, {});
    expect(count()).toEqual([0, 0, 1]);
  });
  it("a log rewritten shorter holds what it says now", async () => {
    const h = home(), log = new Log(), again = new Log();
    log.read(F);
    log.read(F);
    writeFileSync(h.log, log.text);
    const g = start(h);
    await g.step(NOW);
    again.read(G);
    writeFileSync(h.log, again.text);
    await g.step(NOW);
    expect(of(g).held!.map((f) => f.path)).toEqual([G]);
  });
  it("an agent recorded as its own parent, or as its parent's, is asked about once, never for ever", () => {
    const f = new Fold(), [own, a, b] = ["a1", "a2", "a3"];
    for (const [agent, parent] of [[own, own], [a, b], [b, a]]) f.apply({ agent, name: null, parent, kind: "agent_start", t: T0 });
    for (const id of [own, a, b]) f.setHeld(id, [{ path: F, since: T0, part: false }]);
    for (const e of f.heldChanges(T0)) f.apply(e);
    expect(f.doc(1, T0, 1).agents.map((x) => x.held?.length)).toEqual([1, 1, 1]);
  });
  it("an ended agent holds nothing; one whose log says nothing of it is unknown", () => {
    const f = new Fold(), ev = { agent: LEAD, name: null, parent: null };
    f.apply({ ...ev, kind: "agent_start", t: T0 });
    expect(f.doc(1, T0, 1).agents[0].held).toBeNull();
    f.setHeld(LEAD, [{ path: F, since: T0, part: false }]);
    for (const e of f.heldChanges(T0)) f.apply(e);
    expect(f.doc(1, T0, 1).agents[0].held).toHaveLength(1);
    f.apply({ ...ev, kind: "agent_end", t: T0 + 1 });
    expect(f.doc(1, T0 + 1, 1).agents[0].held).toEqual([]);
    f.apply({ ...ev, kind: "agent_start", t: T0 + 2 });
    expect(f.doc(1, T0 + 2, 1).agents[0].held).toHaveLength(1);
  });
});

describe("what entered or left an agent's context, pushed on the stream", () => {
  const LEAD = "00000000-0000-4000-8000-0000000000e1", NOW = Date.now() / 1000;
  const start = () => {
    const root = mkdtempSync(join(DIR, "push-")), log = join(root, "projects", "p1", `${LEAD}.jsonl`);
    mkdirSync(join(root, "projects", "p1"), { recursive: true });
    return { log, open: (o: { since?: number; readBudget?: number } = {}) => new Gatherer({ configDirs: [root], stateDir: join(root, "state"), since: 0, clock: () => new Date(NOW * 1000), ...o }) };
  };
  const pushed = (evs: GenericEvent[]) => evs.filter((e) => e.kind === "held");
  const brief = (evs: GenericEvent[]) => pushed(evs).map((e) => [e.known, e.enter!.map((f) => f.path), e.leave]);

  it("a file read, then one more, then a compaction that keeps one: each change and nothing else; a restart repeats none", async () => {
    const h = start(), log = new Log();
    const grow = (do_: () => unknown) => { const n = log.rows.length; do_(); appendFileSync(h.log, log.rows.slice(n).map((r) => JSON.stringify(r)).join("\n") + "\n"); };
    const g = h.open();
    grow(() => log.read(F));
    expect(brief(await g.step(NOW))).toEqual([[true, [F], []]]);
    let second = "";
    grow(() => { second = log.read(G); });
    expect(brief(await g.step(NOW))).toEqual([[true, [G], []]]);
    grow(() => log.call("Bash", { command: "npm test" }));
    expect(brief(await g.step(NOW))).toEqual([]);
    grow(() => log.compact(second));
    expect(brief(await g.step(NOW))).toEqual([[true, [], [F]]]);
    expect(brief(await h.open().step(NOW))).toEqual([]);
    grow(() => log.boundary({ trigger: "auto" }));
    expect(brief(await g.step(NOW))).toEqual([[false, [], []]]);
    expect(g.entities(NOW).agents[0].held).toBeNull();
  });
  it("part of a file, then all of it: entered again, as it is now", async () => {
    const h = start(), log = new Log(), g = h.open();
    log.read(F, { input: { limit: 5 } });
    writeFileSync(h.log, log.text);
    expect(pushed(await g.step(NOW))[0].enter).toEqual([{ path: F, since: T0 + 2, part: true }]);
    const n = log.rows.length;
    log.read(F);
    appendFileSync(h.log, log.rows.slice(n).map((r) => JSON.stringify(r)).join("\n") + "\n");
    expect(pushed(await g.step(NOW)).map((e) => [e.enter, e.leave])).toEqual([[[{ path: F, since: T0 + 2, part: false }], []]]);
  });
  it("a terminal closed: all of it leaves, and comes back with the terminal", async () => {
    const h = start(), log = new Log(), g = h.open();
    log.rows.push({ type: "agent-name", agentName: "worker-a" });
    log.read(F);
    writeFileSync(h.log, log.text);
    expect(brief(await g.step(NOW, { "worker-a": "idle" }))).toEqual([[true, [F], []]]);
    expect(brief(await g.step(NOW, {}))).toEqual([[true, [], [F]]]);
    expect(brief(await g.step(NOW, {}))).toEqual([]);
    expect(brief(await g.step(NOW, { "worker-a": "idle" }))).toEqual([[true, [F], []]]);
  });
  it("nothing of what it held earlier while a start reads a log over several steps", async () => {
    const h = start(), log = new Log();
    log.read(F);
    for (let i = 0; i < 20; i++) log.call("Bash", { command: "npm test" });
    log.compact(log.read(G));
    writeFileSync(h.log, log.text);
    const g = h.open({ readBudget: 300 }), all: GenericEvent[] = [];
    for (let i = 0; i < 60; i++) all.push(...await g.step(NOW));
    expect(brief(all)).toEqual([[true, [G], []]]);
  });
  it("the events after a document make the next one, at every step; and the schema holds", async () => {
    const h = start(), log = new Log(), g = h.open();
    let held = new Map<string, unknown>();
    const steps = [() => log.read(F), () => log.read(G), () => log.call("Write", { file_path: F }), () => log.compact(), () => log.read(G)];
    for (const s of steps) {
      const n = log.rows.length;
      s();
      appendFileSync(h.log, log.rows.slice(n).map((r) => JSON.stringify(r)).join("\n") + "\n");
      for (const e of pushed(await g.step(NOW))) {
        expect(check(SCHEMA, SCHEMA.$defs.event, e)).toEqual([]);
        for (const p of e.leave!) held.delete(p);
        for (const f of e.enter!) held.set(f.path, f);
      }
      expect(g.entities(NOW).agents[0].held).toEqual([...held].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, f]) => f));
    }
    expect([...held.keys()]).toEqual([G]);
  });
  it("what its compactions let go follows the stream too: the last past said is the document's, and the schema holds", async () => {
    const h = start(), log = new Log(), g = h.open();
    let past: unknown = undefined;
    const steps = [() => log.read(F), () => log.read(G), () => log.compact(), () => log.read(G), () => log.compact()];
    for (const s of steps) {
      const n = log.rows.length;
      s();
      appendFileSync(h.log, log.rows.slice(n).map((r) => JSON.stringify(r)).join("\n") + "\n");
      for (const e of pushed(await g.step(NOW))) {
        expect(check(SCHEMA, SCHEMA.$defs.event, e)).toEqual([]);
        if (e.past) past = e.past;
      }
      expect(g.entities(NOW).agents[0].past ?? []).toEqual(past ?? []);
    }
    expect(check(SCHEMA, SCHEMA.$defs.entities, g.entities(NOW))).toEqual([]);
    expect(past).toEqual([{ path: G, ago: 1, part: false }, { path: F, ago: 2, part: false }].sort((a, b) => (a.path < b.path ? -1 : 1)));
  });
});

describe("what its compactions let go, and how many windows ago", () => {
  const state = (log: Log) => { const s = newHeld(); for (const l of log.text.split("\n")) if (l) holdLine(s, l); return s; };
  it("a file let go is one window ago, two after the next compaction; one kept is not in it", () => {
    const log = new Log();
    log.read(F);
    log.compact(log.read(G));
    expect(pastFiles(state(log))).toEqual([{ path: F, ago: 1, part: false }]);
    log.compact();
    expect(pastFiles(state(log))).toEqual([{ path: G, ago: 1, part: false }, { path: F, ago: 2, part: false }].sort((a, b) => (a.path < b.path ? -1 : 1)));
  });
  it("a file read again is in the context, not in the past", () => {
    const log = new Log();
    log.read(F);
    log.compact();
    log.read(F);
    expect(pastFiles(state(log))).toEqual([]);
    expect(paths(log)).toEqual([F]);
  });
  it("only a part of it held then says so", () => {
    const log = new Log();
    log.read(F, { input: { offset: 10, limit: 5 } });
    log.compact();
    expect(pastFiles(state(log))).toEqual([{ path: F, ago: 1, part: true }]);
  });
  it("further back than PAST_WINDOWS it is not said at all", () => {
    const log = new Log();
    log.read(F);
    for (let i = 0; i < PAST_WINDOWS; i++) log.compact();
    expect(pastFiles(state(log))).toEqual([{ path: F, ago: PAST_WINDOWS, part: false }]);
    log.compact();
    expect(pastFiles(state(log))).toEqual([]);
  });
  it("a compaction that doesn't say what it kept can't say what it let go either: unknown, never empty", () => {
    const log = new Log();
    log.read(F);
    log.compact();
    log.boundary({ trigger: "auto" });
    expect(pastFiles(state(log))).toBeNull();
  });
  it("an ended agent has let go of everything it held, and its past is empty", () => {
    const f = new Fold(), ev = { agent: "a1", name: null, parent: null };
    f.apply({ ...ev, kind: "agent_start", t: T0 });
    f.setHeld("a1", [{ path: G, since: T0, part: false }], [{ path: F, ago: 1, part: false }]);
    for (const e of f.heldChanges(T0)) f.apply(e);
    expect(f.doc(1, T0, 1).agents[0].past).toEqual([{ path: F, ago: 1, part: false }]);
    f.apply({ ...ev, kind: "agent_end", t: T0 + 1 });
    for (const e of f.heldChanges(T0 + 1)) f.apply(e);
    expect(f.doc(1, T0 + 1, 1).agents[0].past).toEqual([]);
  });
});
