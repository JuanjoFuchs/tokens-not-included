// Spec 005 AC4, the stream, in-process over real files: the fixture's lead and its sub-agents written into a temporary
// home record by record, a gatherer stepping as they land, stopped half-way and started again, and once killed between
// numbering a batch and appending it. Every call and result lands once, in order, and nothing written is ever rewritten.
// (The cursor older than the oldest kept day is tests/stream.test.ts, in the fast tier.) Its homes are under the ignored
// `.vitest/`, not %TEMP%: opening a file just appended under %TEMP% costs 20 to 35 ms here (Windows scans it), 2 to 4 ms
// on the repo's drive, and these runs step hundreds of times.
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import type { GenericEvent } from "../../src/server/contract";
import { Gatherer } from "../../src/server/gatherer";
import { AGENTS } from "../made-agents";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCRATCH = join(REPO, ".vitest", "tmp");
mkdirSync(SCRATCH, { recursive: true });
const homes: string[] = [];
afterAll(() => { for (const h of homes) rmSync(h, { recursive: true, force: true, maxRetries: 5 }); });
const SRC = join(REPO, "tests", "fixtures", "agent-logs", "projects", "p1");
const LEAD = AGENTS.lead;
const DAY = new Date("2020-03-21T07:00:00");

/** Every record of the lead's log and its sub-agents' transcripts, in the order their times say they were written. */
function records(): { file: string; line: string; t: number }[] {
  const out: { file: string; line: string; t: number }[] = [];
  const add = (rel: string) => {
    let t = 0;
    for (const line of readFileSync(join(SRC, rel), "utf8").split("\n").filter(Boolean)) {
      const ts = Date.parse(JSON.parse(line).timestamp ?? "");
      if (Number.isFinite(ts)) t = Math.max(t, ts);           // an untimestamped record goes with the one before it
      out.push({ file: rel, line, t });
    }
  };
  add(`${LEAD}.jsonl`);
  for (const n of readdirSync(join(SRC, LEAD, "subagents")).filter((n) => n.endsWith(".jsonl"))) add(`${LEAD}/subagents/${n}`);
  return out.map((r, i) => ({ r, i })).sort((a, b) => a.r.t - b.r.t || a.i - b.i).map(({ r }) => r);
}

/** A home with the fixture's meta files in place and empty logs, and a writer that adds one record at a time. */
function home() {
  const root = mkdtempSync(join(SCRATCH, "stream-"));
  homes.push(root);
  const cfg = join(root, "cfg"), proj = join(cfg, "projects", "p1"), state = join(root, "state");
  mkdirSync(join(proj, LEAD, "subagents"), { recursive: true });
  for (const n of readdirSync(join(SRC, LEAD, "subagents")).filter((n) => n.endsWith(".meta.json"))) copyFileSync(join(SRC, LEAD, "subagents", n), join(proj, LEAD, "subagents", n));
  return { cfg, state, write: (r: { file: string; line: string }) => appendFileSync(join(proj, r.file), r.line + "\n") };
}

const gatherer = (cfg: string, state: string) => new Gatherer({ configDirs: [cfg], stateDir: state, since: 0, clock: () => DAY });
const dayFile = (state: string) => join(state, "events", "2020-03-21.jsonl");
const kept = (state: string): GenericEvent[] => readFileSync(dayFile(state), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));

/** Every tool call and tool result in the fixture's files, read directly: what the stream must hold, once each. */
function inTheLogs(): { calls: string[]; results: string[] } {
  const calls: string[] = [], results: string[] = [];
  for (const r of records()) {
    const o = JSON.parse(r.line);
    if (o.type !== "assistant" && o.type !== "user") continue;
    for (const b of Array.isArray(o.message?.content) ? o.message.content : []) {
      if (b?.type === "tool_use") calls.push(b.id);
      if (b?.type === "tool_result") results.push(b.tool_use_id);
    }
  }
  return { calls, results };
}

describe("the stream (AC4)", { timeout: 120_000 }, () => {
  it("written record by record across a restart: every call and result once, in order, seq strictly increasing, nothing rewritten", async () => {
    const recs = records(), { cfg, state, write } = home();
    let g = gatherer(cfg, state), before = "";
    for (let i = 0; i < recs.length; i++) {
      write(recs[i]);
      if (i % 40 === 39 || i === recs.length - 1) await g.step(recs[i].t / 1000 + 1);
      if (i === Math.floor(recs.length / 2)) {
        await g.step(recs[i].t / 1000 + 1);
        before = readFileSync(dayFile(state), "utf8");
        g = gatherer(cfg, state);                 // stopped and started again: it picks up where its cursor says
      }
    }
    const evs = kept(state), after = readFileSync(dayFile(state), "utf8");
    expect(after.startsWith(before) && before.length > 0).toBe(true);
    expect(evs.map((e) => e.seq)).toEqual(evs.map((_, i) => i + 1));
    const want = inTheLogs();
    const calls = evs.filter((e) => e.kind === "call").map((e) => e.call), results = evs.filter((e) => e.kind === "result" && e.job !== "ended" && e.job !== "handed" && e.outcome !== "abandoned").map((e) => e.call);
    // (the logs' own results: a notice's end and hand-over, and an ended sub-agent's call that never got one (abandoned,
    // an `ls | head`), are the gatherer's, with no tool_result of their own)
    expect([calls.length, results.length]).toEqual([want.calls.length, want.results.length]);
    expect(new Set(calls)).toEqual(new Set(want.calls));
    expect(new Set(results)).toEqual(new Set(want.results));
    // in order: each agent's calls in the order its own log has them
    for (const agent of new Set(evs.map((e) => e.agent))) {
      const mine = evs.filter((e) => e.kind === "call" && e.agent === agent).map((e) => e.t);
      expect(mine, agent).toEqual([...mine].sort((a, b) => a - b));
    }
  });

  it("killed after numbering a batch and before appending it, the next start appends it, once", async () => {
    const recs = records(), { cfg, state, write } = home();
    for (const r of recs.slice(0, 120)) write(r);
    const g = gatherer(cfg, state);
    await g.step(recs[119].t / 1000 + 1);
    for (const r of recs.slice(120, 200)) write(r);
    await g.step(recs[199].t / 1000 + 1);
    const journal = readFileSync(join(state, "gatherer-cursor.jsonl"), "utf8").split("\n").filter(Boolean);
    const whole = readFileSync(dayFile(state), "utf8"), batch = JSON.parse(journal.at(-1)!).batch as GenericEvent[];
    expect(batch.length).toBeGreaterThan(0);
    // the day file as it was before that batch's append: the cursor (written first) already holds it
    writeFileSync(dayFile(state), whole.split("\n").filter(Boolean).slice(0, -batch.length).map((l) => l + "\n").join(""));
    gatherer(cfg, state);
    expect(readFileSync(dayFile(state), "utf8")).toBe(whole);
    gatherer(cfg, state);                       // and a second start appends nothing more
    expect(readFileSync(dayFile(state), "utf8")).toBe(whole);
  });

  it("the cursor is one appended line per step, never rewritten between snapshots; a snapshot drops what no longer exists", async () => {
    const recs = records(), { cfg, state, write } = home();
    const g = new Gatherer({ configDirs: [cfg], stateDir: state, since: 0, clock: () => DAY, compactEvery: 4 });
    const path = join(state, "gatherer-cursor.jsonl");
    let prev = "";
    const sizes: number[] = [];
    for (let k = 0; k < 6; k++) {
      for (const r of recs.slice(k * 20, k * 20 + 20)) write(r);
      await g.step(recs[k * 20 + 19].t / 1000 + 1);
      const now = readFileSync(path, "utf8");
      sizes.push(now.split("\n").filter(Boolean).length);
      if (k !== 4) expect(now.startsWith(prev), `step ${k}`).toBe(true);   // step 4 is the 4th line: a fresh snapshot
      prev = now;
    }
    expect(sizes).toEqual([1, 2, 3, 4, 1, 2]);
    // a log gone from disk leaves the cursor at the next snapshot
    const subs = join(cfg, "projects", "p1", LEAD, "subagents"), sub = join(subs, readdirSync(subs).find((n) => n.endsWith(".jsonl"))!);
    expect(sub in JSON.parse(readFileSync(path, "utf8").split("\n")[0]).logs).toBe(true);
    rmSync(sub);
    for (let k = 0; k < 4; k++) { write(recs[120 + k]); await g.step(recs[120 + k].t / 1000 + 1); }
    const logs = JSON.parse(readFileSync(path, "utf8").split("\n")[0]).logs as Record<string, unknown>;
    expect([sub in logs, Object.keys(logs).length > 0]).toEqual([false, true]);
  });
});
