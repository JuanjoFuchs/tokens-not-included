// A LANE'S LIVE SUB-AGENTS ARE FACTS OF ITS RECORD, EACH WITH ITS OWN CURRENT CALL (the owner's ruling: each sub-agent
// appears in the colony as a smaller copy of its parent, at the station its own work maps to, from its start to its end).
// The world can only place what the agent state says, so the record lists every live sub-agent under the named agent it
// works for, nested ones too (a sub-agent's sub-agent works for the same lane), each with its calls in the record's terms;
// an ended one is no longer listed. And the parent shows only what its own main session does (ruling 1), so the record
// also says what that session alone is doing (`own`), apart from the lane state Command Bridge's card shares (`activity`).
// Each case is the same logs through both readers (the file's `gather` and the contract's `build`), so `GET /both` agrees.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { gather, type AgentRecord } from "../src/server/agents";
import { adaptLine, newLogState } from "../src/server/claude-code";
import { apply, build, newMemory, type ContractEvent } from "../src/server/builder";
import { Fold } from "../src/server/fold";
import { ACTIVE_S } from "../src/server/kinds";
import { Reader, newSession, readLine } from "../src/server/reader";

const T = 1584774000, iso = (t: number) => new Date(t * 1000).toISOString(), j = (o: object) => JSON.stringify(o);
const use = (t: number, id: string, name: string, input: object, side = false) => j({ type: "assistant", timestamp: iso(t), ...(side ? { isSidechain: true } : {}), message: { content: [{ type: "tool_use", id, name, input }] } });
const res = (t: number, id: string, content: string, side = false) => j({ type: "user", timestamp: iso(t), ...(side ? { isSidechain: true } : {}), message: { content: [{ type: "tool_result", tool_use_id: id, content }] } });
const text = (t: number, side = false) => j({ type: "assistant", timestamp: iso(t), ...(side ? { isSidechain: true } : {}), message: { stop_reason: "end_turn", content: [{ type: "text", text: "done" }] } });
const stamp = (l: string) => Date.parse(JSON.parse(l).timestamp) / 1000;

/** The logs: the lead's own, and each sub-agent's transcript by its id and the id of the agent that launched it (null: the lead). */
type Logs = { lead: string[]; subs: { id: string; parent: string | null; lines: string[] }[] };

function fileSays({ lead, subs }: Logs, now: number): AgentRecord {
  const s = newSession("/logs/s1.jsonl");
  readLine(s, j({ type: "agent-name", agentName: "vega" }), now);
  // (every transcript in time order, as the live reader takes them in; a sub-agent's lines read with its own id, as the
  // reader reads `subagents/agent-<id>.jsonl`, nested ones from the same folder)
  const lines = [...lead.map((l) => [l, false] as const), ...subs.flatMap((x) => x.lines.map((l) => [l, x.id] as const))].filter(([l]) => stamp(l) <= now);
  for (const [l, sub] of lines.sort((a, b) => stamp(a[0]) - stamp(b[0]))) readLine(s, l, now, sub);
  return gather({ now, sessions: [s], herdr: null, bridge: null }).agents.find((a) => a.lane === "vega")!;
}
function contractSays({ lead, subs }: Logs, now: number): AgentRecord {
  const st = newLogState("s1"), mem = newMemory(), fold = new Fold(1e12), stream = [];
  const upTo = (l: string) => stamp(l) <= now;
  const evs = [...[j({ type: "agent-name", agentName: "vega", timestamp: iso(T) }), ...lead.filter(upTo)].flatMap((l) => adaptLine(st, l)),
    ...subs.flatMap((x) => { const sst = newLogState(x.id, { parent: x.parent ?? "s1" }); return x.lines.filter(upTo).flatMap((l) => adaptLine(sst, l)); })];
  for (const e of [...evs].sort((x, y) => x.t - y.t)) { stream.push(...fold.advance(e.t), e); fold.apply(e); }
  stream.push(...fold.advance(now));
  stream.forEach((e, i) => apply(mem, { seq: i + 1, harness: "claude-code", schema: 1, ...e } as ContractEvent));
  return build(mem, { now, bridge: null }).agents.find((a) => a.lane === "vega")!;
}
const both = (logs: Logs, now: number) => [fileSays(logs, now), contractSays(logs, now)];
const ids = (r: AgentRecord) => (r.subs ?? []).map((x) => x.id).sort();

const PROMPT = j({ type: "user", timestamp: iso(T), message: { content: "go" } });
// a foreground launch: the lead's turn waits on it, and the sub-agent's answer is the launch's result
const FG = [PROMPT, use(T + 1, "toolu_ag", "Agent", { description: "x", prompt: "y" })];
const fgDone = (t: number) => res(t, "toolu_ag", "the answer\nagentId: a1 (internal ID)");
// the sub-agent edits b.ts, then launches one of its own, which reads c.ts
const A1 = [use(T + 5, "toolu_s1", "Edit", { file_path: "D:/repo/b.ts", old_string: "a", new_string: "b" }, true), res(T + 6, "toolu_s1", "ok", true),
  use(T + 7, "toolu_n", "Agent", { description: "inner", prompt: "z" }, true)];
const A2 = [use(T + 9, "toolu_s2", "Read", { file_path: "D:/repo/c.ts" }, true), res(T + 9.5, "toolu_s2", "ok", true)];
// a background launch: the lead's turn ends at once, and the sub-agent runs on until its notice
const BG = [PROMPT, use(T + 1, "toolu_ag", "Agent", { description: "x", prompt: "y", run_in_background: "true" }),
  res(T + 2, "toolu_ag", "Async agent launched successfully.\nagentId: a1 (internal ID)"), text(T + 3),
  j({ type: "system", subtype: "turn_duration", timestamp: iso(T + 3.5), durationMs: 3500 })];
const BG_SUB = [use(T + 10, "toolu_s1", "Edit", { file_path: "D:/repo/b.ts", old_string: "a", new_string: "b" }, true), res(T + 11, "toolu_s1", "ok", true)];
const bgNotice = (t: number) => j({ type: "user", timestamp: iso(t), message: { content: "<task-notification>\n<task-id>a1</task-id>\n<tool-use-id>toolu_ag</tool-use-id>\n<status>completed</status>\n</task-notification>" } });

describe("a lane's live sub-agents, each with its current call", () => {
  // (i) a copy is placed by its own call, as any agent is: the record carries that call in the document's terms
  it("lists a live sub-agent with its current call, both ways", () => {
    for (const r of both({ lead: FG, subs: [{ id: "a1", parent: null, lines: A1.slice(0, 2) }] }, T + 6.5)) {
      expect(ids(r)).toEqual(["a1"]);
      expect(r.subs![0]).toMatchObject({ id: "a1", started: T + 5, doing: { tool: "Edit", target: "D:/repo/b.ts", op: "write" } });
    }
  });
  // (i) a sub-agent's sub-agent works for the same named agent: it is one more copy of that lane's character, not a lane
  it("lists a nested sub-agent under the named agent, beside its own parent, both ways", () => {
    const logs: Logs = { lead: FG, subs: [{ id: "a1", parent: null, lines: A1 }, { id: "a2", parent: "a1", lines: A2 }] };
    for (const r of both(logs, T + 10)) {
      expect(ids(r)).toEqual(["a1", "a2"]);
      const a2 = r.subs!.find((x) => x.id === "a2")!;
      expect(a2.doing).toMatchObject({ tool: "Read", target: "D:/repo/c.ts", op: "read" });
      // (its parent's own edit is still among its recent calls: where it last really was, for the world)
      expect(r.subs!.find((x) => x.id === "a1")!.recent.some((d) => d.target === "D:/repo/b.ts")).toBe(true);
    }
  });
  // (i) a sub-agent's work is never its parent's own call: the parent's `doing` and `recent` stay its own session's
  it("keeps a sub-agent's calls out of the lane's own doing and recent, both ways", () => {
    for (const r of both({ lead: FG, subs: [{ id: "a1", parent: null, lines: A1.slice(0, 2) }] }, T + 6.5)) {
      expect([r.doing, ...r.recent].some((d) => d?.target === "D:/repo/b.ts")).toBe(false);
    }
  });
});

describe("a sub-agent leaves the record when it ends", () => {
  // (iii) a copy leaves when its sub-agent ends: a foreground one ends at its launch's result, which carries its answer
  it("a foreground sub-agent is gone once its launch's result is in, both ways", () => {
    const logs: Logs = { lead: [...FG, fgDone(T + 11)], subs: [{ id: "a1", parent: null, lines: A1.slice(0, 2) }] };
    expect(both(logs, T + 10).map(ids)).toEqual([["a1"], ["a1"]]);
    expect(both(logs, T + 12).map(ids)).toEqual([[], []]);
  });
  // (iii) ruling 2: a background sub-agent that outlives its parent's turn still shows, until it ends (its notice)
  it("a background sub-agent stays listed past its parent's turn, until its notice, both ways", () => {
    const logs: Logs = { lead: [...BG, bgNotice(T + 71)], subs: [{ id: "a1", parent: null, lines: [...BG_SUB, text(T + 70, true)] }] };
    expect(both(logs, T + 40).map(ids)).toEqual([["a1"], ["a1"]]);
    // (quiet past AT_MAX_S, nothing current, and still not ended: listed, with no call of the moment)
    const quiet = both(logs, T + 70.5);
    expect(quiet.map(ids)).toEqual([["a1"], ["a1"]]);
    expect(quiet.map((r) => r.subs![0].doing)).toEqual([null, null]);
    expect(both(logs, T + 72).map(ids)).toEqual([[], []]);
  });
});

describe("the parent's own session, apart from its sub-agents' work (ruling 1)", () => {
  // the lane state stays Command Bridge's (a live async launch is its lead's work: `activity`), while `own` says what the
  // main session alone is doing, so the world can send an idle parent for coffee while its copies work
  it("a lead whose turn ended over a background sub-agent: its own session idle since its own last work, both ways", () => {
    const logs: Logs = { lead: BG, subs: [{ id: "a1", parent: null, lines: BG_SUB }] };
    for (const r of both(logs, T + 40)) {
      expect(r.activity).not.toBe("idle");
      // (its own last work is the launch's receipt, a result; its sub-agent's edit at T+10 is not its own)
      expect(r.own).toEqual({ activity: "idle", since: T + 2 });
    }
  });
  // A PARENT BLOCKED ON AN OPEN FOREGROUND SUB-AGENT CALL IS DOING NOTHING ITSELF (the ruling): its
  // copy shows the work, so its own session reads idle since the launch, its last call of its own
  it("a lead blocked on its open foreground launch: its own session idle since the launch, both ways", () => {
    for (const r of both({ lead: FG, subs: [{ id: "a1", parent: null, lines: A1.slice(0, 2) }] }, T + 6.5)) {
      expect(r.activity).not.toBe("idle");
      expect(r.own).toEqual({ activity: "idle", since: T + 1 });
    }
  });
  it("a lead working on its own calls while its sub-agent works: its own session working, both ways", () => {
    const LEAD = [...BG.slice(0, 3), use(T + 30, "toolu_r", "Read", { file_path: "D:/repo/a.ts" })];
    for (const r of both({ lead: LEAD, subs: [{ id: "a1", parent: null, lines: BG_SUB }] }, T + 31)) {
      expect(r.own?.activity).toBe("working");
    }
  });
});

// A SUB-AGENT'S END READ BEFORE ITS TRANSCRIPT STILL ENDS IT: a scan reads the parent's log before the transcripts, so on a
// first look, or for a sub-agent shorter than a tick, the launch's result, the notice or the stop comes first. An end kept
// only for a sub-agent already known was dropped, and the transcript read after it made a ghost copy for the whole session
// (and its parent, its own session idle, sent for coffee while it thought). The harness's own agentId form names it
const SID = "a0000000000000001";
function fileLeadFirst({ lead, subs }: Logs, now: number): AgentRecord {
  const s = newSession("/logs/s1.jsonl");
  readLine(s, j({ type: "agent-name", agentName: "vega" }), now);
  for (const l of lead.filter((x) => stamp(x) <= now)) readLine(s, l, now);
  for (const x of subs) for (const l of x.lines.filter((y) => stamp(y) <= now)) readLine(s, l, now, x.id);
  return gather({ now, sessions: [s], herdr: null, bridge: null }).agents.find((a) => a.lane === "vega")!;
}
describe("a sub-agent's end read before its transcript", () => {
  it("a foreground one's launch result, read first, ends it", () => {
    const lead = [...FG, res(T + 11, "toolu_ag", `the answer\nagentId: ${SID} (internal ID)`)];
    expect(ids(fileLeadFirst({ lead, subs: [{ id: SID, parent: null, lines: A1.slice(0, 2) }] }, T + 12))).toEqual([]);
  });
  it("a background one's notice, read first, ends it", () => {
    const lead = [...BG.slice(0, 2), res(T + 2, "toolu_ag", `Async agent launched successfully.\nagentId: ${SID} (internal ID)`), ...BG.slice(3),
      j({ type: "user", timestamp: iso(T + 71), message: { content: `<task-notification>\n<task-id>${SID}</task-id>\n<tool-use-id>toolu_ag</tool-use-id>\n<status>completed</status>\n</task-notification>` } })];
    expect(ids(fileLeadFirst({ lead, subs: [{ id: SID, parent: null, lines: BG_SUB }] }, T + 72))).toEqual([]);
  });
  it("a stop naming it, read first, ends it", () => {
    const lead = [...BG.slice(0, 2), res(T + 2, "toolu_ag", `Async agent launched successfully.\nagentId: ${SID} (internal ID)`), use(T + 20, "toolu_stop", "TaskStop", { task_id: SID })];
    expect(ids(fileLeadFirst({ lead, subs: [{ id: SID, parent: null, lines: BG_SUB }] }, T + 21))).toEqual([]);
  });
});

// A SUB-AGENT RESUMED (the fold's rule): a SendMessage continues it after its end, its own log going on with no new start,
// so a call of its own after its end is that life resumed. Both sources say so, or a check of the two against each other
// finds the copies apart
describe("a sub-agent resumed after its end", () => {
  it("is listed again at its next call of its own, both ways", () => {
    const logs: Logs = { lead: [...FG, fgDone(T + 11)], subs: [{ id: "a1", parent: null, lines: [...A1.slice(0, 2), use(T + 20, "toolu_s9", "Read", { file_path: "D:/repo/c.ts" }, true)] }] };
    expect(both(logs, T + 15).map(ids)).toEqual([[], []]);
    for (const r of both(logs, T + 21)) {
      expect(ids(r)).toEqual(["a1"]);
      expect(r.subs![0].doing).toMatchObject({ tool: "Read", target: "D:/repo/c.ts" });
    }
  });
});

// A SUB-AGENT WHOSE END NEVER COMES (one interrupted or killed writes none) ENDS WITH ITS SESSION (the ruling), and
// one silent for ACTIVE_S, the rule for a session gone quiet, is over: whichever comes first, both ways
describe("a sub-agent whose end never comes", () => {
  // (the harness's exit record carries no time; one is given here only so the test's reading keeps it in its place)
  const exit = (t: number) => j({ type: "cost-state", timestamp: iso(t) });
  it("ends when its session's harness exits, and stays ended when the session resumes", () => {
    const lead = [...BG, text(T + 29), exit(T + 30), j({ type: "user", timestamp: iso(T + 40), message: { content: "again" } })];
    const logs: Logs = { lead, subs: [{ id: "a1", parent: null, lines: BG_SUB }] };
    expect(both(logs, T + 20).map(ids)).toEqual([["a1"], ["a1"]]);
    expect(both(logs, T + 35).map(ids)).toEqual([[], []]);
    expect(both(logs, T + 45).map(ids)).toEqual([[], []]);
  });
  it("is over once silent for ACTIVE_S, its session still at work", () => {
    const late = T + ACTIVE_S + 100;
    const logs: Logs = { lead: [...BG, use(late, "toolu_r", "Read", { file_path: "D:/repo/a.ts" })], subs: [{ id: "a1", parent: null, lines: BG_SUB }] };
    expect(both(logs, T + ACTIVE_S - 100).map(ids)).toEqual([["a1"], ["a1"]]);
    expect(both(logs, late + 1).map(ids)).toEqual([[], []]);
  });
});

// ITS START IS ITS TRANSCRIPT'S FIRST RECORD: a first look reads only a transcript's tail (SUB_TAIL_BYTES), and the first
// line that tail holds is no start; the contract's start is the first record
describe("a sub-agent's start, from a long transcript", () => {
  it("is its transcript's first record, not the first line a first look reads", () => {
    const now = Date.now() / 1000, t0 = now - 600, root = mkdtempSync(join(tmpdir(), "tni-substart-")), dir = join(root, "cfg", "projects", "p");
    const subs = join(dir, "s1", "subagents");
    mkdirSync(subs, { recursive: true });
    const at = (t: number) => new Date(t * 1000).toISOString();
    writeFileSync(join(dir, "s1.jsonl"), [j({ type: "agent-name", agentName: "vega" }),
      j({ type: "assistant", timestamp: at(t0 - 1), cwd: root, message: { content: [{ type: "tool_use", id: "toolu_ag", name: "Agent", input: { description: "x", prompt: "y", run_in_background: "true" } }] } })].join("\n") + "\n");
    writeFileSync(join(subs, `agent-${SID}.jsonl`), [j({ type: "user", timestamp: at(t0), isSidechain: true, message: { content: "the task" } }),
      j({ type: "user", timestamp: at(t0 + 1), isSidechain: true, message: { content: [{ type: "tool_result", tool_use_id: "toolu_x", content: "x".repeat(1_200_000) }] } }),
      j({ type: "assistant", timestamp: at(now - 5), isSidechain: true, message: { content: [{ type: "tool_use", id: "toolu_r", name: "Read", input: { file_path: join(root, "a.ts") } }] } })].join("\n") + "\n");
    const reader = new Reader([join(root, "cfg")], async () => ({}));
    reader.scan(now);
    const r = gather({ now, sessions: reader.sessions.values(), herdr: null, bridge: null }).agents.find((a) => a.lane === "vega")!;
    expect(r.subs?.map((x) => [x.id, x.started])).toEqual([[SID, t0]]);
  });
});
