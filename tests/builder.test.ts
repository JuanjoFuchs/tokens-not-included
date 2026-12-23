// SPEC 005 STAGE 4, AC12: THE BUILDER AGAINST `gather`. The log fixtures, read a document a second through the
// reader and `gather` (today's path), and the gatherer's own contract over the same logs (every id a stand-in),
// folded and built a document a second by the builder: at every
// document, every record field for field, but for the differences named below, each with the evidence that it is not the
// builder's (`CATEGORIES`). A difference outside them fails the test.
//
// No herdr in either: `gather` then reads its own log alone, which is what FR9 does. (Herdr's words are the stage's listed
// difference; with herdr saying `idle` for every pane `gather` calls a turn idle between the model's thinking and its next
// call, further from FR9, not nearer.) `context` is compared too: the contract's `usage` and compactions, the window
// TNI's own `windowOf` judgement, against `gather`'s reading of the same records.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
// (the recorded logs' own tools, as tests/gatherer.test.ts sets them, before the modules load)
vi.hoisted(() => { process.env.TNI_TOOLS = `${__dirname}/fixtures/tools/recorded.json`; });
import { gather, parseBridge, type AgentRecord, type AgentState, type Bridge, type Doing } from "../src/server/agents";
import { apply, build, known, newMemory, seed, type ContractEvent, type Memory } from "../src/server/builder";
import { COPIES } from "../src/server/claude-code";
import { BG_MAX_S, CALL_MAX_S, WORK_RECENT_S, newSession, readLine, type Session } from "../src/server/reader";

const FIX = join(__dirname, "fixtures");
const ms = (t: number) => Math.round(t * 1000);

/** Every record of a log fixture with the time it was written by (its own timestamp, or a later one already written before
 * it: a record is stamped when its message starts), the session it feeds and whether it is a sub-agent's. A sub-agent's meta
 * `finished` lands with its last record, as the reader's look at the meta does. Each session is named when its name record
 * is read, as the stream names it: a session nobody has named yet has its made-up name on both sides until then (the
 * stream's events carry that name since the session naming by project and id start, so a name from the whole log up
 * front made the two sides differ). */
function logs(dir: string) {
  const out: { t: number; own: number; line: string; s: Session; sub: boolean | string; finish?: string }[] = [];
  const sessions: Session[] = [];
  for (const p of readdirSync(join(dir, "projects"))) {
    for (const n of readdirSync(join(dir, "projects", p)).filter((n) => n.endsWith(".jsonl"))) {
      // (its name from its own name record, when the reading reaches it, as the contract has it: named here from the whole
      // log, the file side knew a name before it was written, and a session nobody had named yet read as two)
      const log = join(dir, "projects", p, n), s = newSession(log);
      sessions.push(s);
      // (a record with no stamp, a request's copy, is written with the next stamped one: a copy holding a call's result
      // sits before that result's own record)
      // (a sub-agent's transcript read with its id, as the reader reads `subagents/agent-<id>.jsonl`)
      const feed = (file: string, sub: boolean | string, finish?: string) => {
        const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
        const own = lines.map((line) => { const ts = JSON.parse(line).timestamp; return ts ? Date.parse(ts) / 1000 : NaN; });
        let t = -Infinity, next = NaN;
        const nexts = own.map((_, i) => own[own.length - 1 - i]).map((o) => (next = Number.isFinite(o) ? o : next)).reverse();
        // (...but a name record, stampless too, is the session's name from its last record's time, as the contract dates it:
        // a rename is written between two records, and neither side can know more of when)
        // (its latest record so far, by stamp, as the adapter keeps `lastT`: a record written late with an earlier stamp,
        // an attachment, doesn't move it back; a request's copy is none, claude-code.ts COPIES, the adapter reads past it)
        const named = (line: string) => /^\{\s*"type"\s*:\s*"(?:agent-name|custom-title)"/.test(line);
        let rec = -Infinity;
        lines.forEach((line, i) => {
          const atRec = !Number.isFinite(own[i]) && named(line) && rec > -Infinity;
          if (!atRec) t = Math.max(t, Number.isFinite(own[i]) ? own[i] : Number.isFinite(nexts[i]) ? nexts[i] : t);
          if (Number.isFinite(own[i]) && !COPIES.has(JSON.parse(line).type)) rec = Math.max(rec, own[i]);
          out.push({ t: atRec ? rec : t, own: own[i], line, s, sub, ...(i === lines.length - 1 && finish ? { finish } : {}) });
        });
      };
      feed(log, false);
      const subs = join(log.replace(/\.jsonl$/, ""), "subagents");
      if (existsSync(subs)) for (const a of readdirSync(subs).filter((x) => x.endsWith(".jsonl"))) {
        const meta = join(subs, a.replace(/\.jsonl$/, ".meta.json"));
        const m = existsSync(meta) ? JSON.parse(readFileSync(meta, "utf8")) : {};
        feed(join(subs, a), a.slice("agent-".length, -".jsonl".length), m.finished && m.toolUseId ? m.toolUseId : undefined);
      }
    }
  }
  return { sessions, lines: out.sort((a, b) => a.t - b.t) };
}
const contract = (name: string): ContractEvent[] => readFileSync(join(FIX, "contract", name, "events.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));

// the repos are the folders under the scrubbed dev folder, as on the machine (min-play.test.ts's stand-in)
const files = (p: string) => {
  const m = /^[A-Za-z]:\/[^/]+\/dev\/([^/]+)\/./.exec(p.replace(/\\/g, "/"));
  return { repo: m ? m[1] : null, note: null };
};

/** The document times: a document a second through each stretch the logs are written in, and 70 s past it (the 20, 30
 * and 60 s rules all play out). */
function times(lines: { t: number }[], phase: number): number[] {
  const out: number[] = [];
  let end = -Infinity;
  for (const { t } of lines) {
    if (!Number.isFinite(t)) continue;
    let s = Math.max(Math.floor(t) + phase, end + 1);
    for (; s <= t + 70; s++) out.push(s);
    end = Math.max(end, s - 1);
  }
  return out;
}

type Diff = { t: number; lane: string; field: string; gather: unknown; builder: unknown; ts?: number[]; why?: string };
interface Seen { now: number; g: AgentRecord | null; b: AgentRecord | null; s: Session | undefined; mem: Memory; quoted: Set<number>; inDelay: boolean;
  /** Each call's command line, by its start. */
  line: Map<number, string>;
  /** When each queued notice (a `queue-operation` naming a task) was logged, by session. */
  queued: Map<Session, number[]> }

const VARIABLE_PROGRAM = /\$\w+\s*=\s*(["'])[^"']*\1\s*;[\s\S]*&\s*\$\w+/;
const STAND_IN = /^(w|q|[dfs]\d+(\.\w+)?)$/;
const callsOf = (v: unknown): Doing[] => [v].flat().filter((c): c is Doing => !!c && typeof c === "object");
const asKey = (c: Doing) => JSON.stringify(c);
/** The calls on one side and not the other. */
const apart = (a: unknown, b: unknown) => {
  const [x, y] = [callsOf(a), callsOf(b)], ys = new Set(y.map(asKey)), xs = new Set(x.map(asKey));
  return [...x.filter((c) => !ys.has(asKey(c))), ...y.filter((c) => !xs.has(asKey(c)))];
};
/** `gather`'s last branch with no herdr: no call, job, watch or open turn of its own and no work in 20 s, yet "not listening
 * is thinking", so working (`laneState`'s `since === null ? "unknown" : "working"`). */
function thinkingFallback(s: Session | undefined, now: number): boolean {
  if (!s) return false;
  const live = (c: Record<string, number>, max: number) => Object.values(c).some((t) => now - t < max);
  const calls = live(s.pending, CALL_MAX_S) || live(s.subPending, CALL_MAX_S) || live(s.bg, BG_MAX_S);
  const waiting = live(s.waitOpen, CALL_MAX_S) || Object.keys(s.listenIds).length > 0;
  const turn = s.userSideT > s.assistantT && now - s.userSideT < CALL_MAX_S;
  const ended = s.turnEndT > 0 && s.turnEndT >= Math.max(s.userSideT, s.assistantT);
  const lastWork = Math.max(s.lastWork, s.lastResult, s.waitWork);
  return !calls && !waiting && !turn && !ended && now - lastWork >= WORK_RECENT_S;
}

/** `gather`'s own reading: parked in a wait (a watch or a listener open, no other call of its own), its last work under 20 s. */
function waitsNow(s: Session, now: number): boolean {
  const live = (c: Record<string, number>, max: number) => Object.entries(c).filter(([, t]) => now - t < max).map(([id]) => id);
  const working = [...live(s.pending, CALL_MAX_S), ...live(s.subPending, CALL_MAX_S)].filter((id) => !s.listenIds[id]);
  const waiting = live(s.waitOpen, CALL_MAX_S).length > 0 || Object.keys(s.listenIds).some((id) => id in s.pending);
  return waiting && !working.length && !live(s.bg, BG_MAX_S).length && now - Math.max(s.lastWork, s.lastResult, s.waitWork) < WORK_RECENT_S;
}

/**
 * EVERY DIFFERENCE AC12 ALLOWS, each with the evidence that it is not the builder's. Each names a whole document's record
 * (`row`) or one field; a `since` difference that follows from one is the same (its activity changed on one side only).
 */
const CATEGORIES: { name: string; owner: "intended" | "gatherer" | "fixture"; row: (d: Diff, x: Seen) => boolean }[] = [
  // the test reads a log by when each record was written (a record is stamped when its message starts, and often written
  // after records stamped later); the slice was recorded in one read and is ordered by stamp. Inside that delay the two
  // have read different records
  { name: "a document inside a record's write delay", owner: "fixture", row: (_d, x) => x.inDelay },
  // `$x='…/command-bridge.cmd'; & $x brief`: the contract's FR7 quoting rule drops the quoted program, so the call has no
  // `runs`, no wait and no note (spec 005 stage 4 named the risk; tests/fixtures/min-play-logs has the shape)
  { name: "a variable-invoked program has no runs in the contract", owner: "gatherer", row: (d, x) =>
    ["doing", "recent", "jobs", "doing.command", "recent.command", "jobs.command"].includes(d.field)
      ? (d.field.endsWith(".command") ? callsOf(x.g?.[d.field.split(".")[0] as "doing"]) : apart(d.gather, d.builder)).some((c) => x.quoted.has(ms(c.t)))
      : d.field === "briefing" ? x.quoted.has(ms((d.gather as { t: number } | null)?.t ?? NaN))
      // (its watch inside such a call is no wait to the contract: its activity follows the call)
      : d.field === "activity" && x.quoted.has(ms(x.g?.doing?.t ?? NaN)) },
  // the scrubbed fixture's broken quoting leaves a stand-in word (`w`, `f316`) at a line's start: the reader takes it for a
  // folder or skips it, fleet.py's rule for a program
  // (and `gh w view`: fleet.py's subcommand is the next word, the stand-in; the reader's the next word of two letters or more)
  { name: "a scrubbed stand-in word read as a program or subcommand", owner: "fixture", row: (d, x) => {
    if (!d.field.endsWith(".command")) return false;
    const [g, b] = [d.gather, d.builder].map((v) => JSON.parse(String(v)) as [string | null, string | null][]);
    return g.every(([gc, gs], i) => {
      const [bc, bs] = b[i] ?? [null, null];
      if (gc === bc && gs === bs) return true;
      if ([gc, bc].some((c) => !!c && STAND_IN.test(c))) return true;
      return gc === bc && bs === null && new RegExp(`\\b${gc}(\\.\\w+)?\\s+(w|q)\\s`).test(x.line.get(ms(d.ts?.[i] ?? NaN)) ?? "");
    });
  } },
  // parked in a wait (its watch, a listener) within 20 s of its last work: `gather` with no herdr counts the 20 s first;
  // live, herdr says working and `gather` reads the wait as idle at once (`inWatch`), as the builder does
  { name: "a wait within 20 s of its work: idle at once, as gather with herdr", owner: "intended", row: (d, x) =>
    x.g?.activity === "working" && x.b?.activity === "idle" && ["activity", "doing"].includes(d.field) && !!x.s && waitsNow(x.s, x.now) },
  // its turn ended in its reply within 20 s of its last work: `gather` with no herdr counts the 20 s first; live, herdr
  // says idle (`done`) and `gather` reads it idle at once, as the builder does (the both-ways run)
  { name: "a turn its reply ended: idle at once, as gather with herdr", owner: "intended", row: (d, x) =>
    x.g?.activity === "working" && x.b?.activity === "idle" && ["activity", "doing"].includes(d.field) && !!x.s
      && x.s.turnEndT > 0 && x.s.turnEndT >= Math.max(x.s.userSideT, x.s.assistantT) && x.now - Math.max(x.s.lastWork, x.s.lastResult, x.s.waitWork) < WORK_RECENT_S },
  // A RUNNING COMMAND HOLDS ITS STATION UNTIL ITS RESULT (JJ: "Duration is important"): a background job's
  // call stays its `doing` and in its `recent` until the job ends, where `gather` lets it go 60 s after the call
  { name: "a running background job holds its call until it ends", owner: "intended", row: (d, x) =>
    (d.field === "doing" || d.field === "recent" || d.field === "doing.command" || d.field === "recent.command" || d.field === "activity" || d.field === "since")
      // (its `open` from its start, where `gather`'s closes at the receipt; held past 60 s, where `gather`'s call is gone)
      && !!x.b && callsOf(x.b.recent).some((c) => c.open && x.b!.jobs.some((j) => j.t === c.t))
      && (d.field !== "activity" || (x.g?.activity === "delegating" && x.b?.activity === "working")) },
  // since a job ends at its queue record, the notice that ends a background job no longer hands the turn back:
  // the stream says idle at it, working only at the next call, though the model was woken by it (two fixture lanes,
  // each calling 3 to 4 s later). FR9's "a turn handed back" says working, as `gather` does
  { name: "a job's end notice doesn't hand the turn back", owner: "gatherer", row: (d, x) =>
    x.g?.activity === "working" && x.b?.activity === "idle" && ["activity", "doing", "since"].includes(d.field) && !!x.s
      && x.s.userSideT > x.s.assistantT && x.now - x.s.userSideT < CALL_MAX_S },
  // first seen at work: the builder dates it from its state's last change when that is later than its last prompt;
  // `gather` takes the prompt however old (a fixture lane, from a prompt two days back) or its own first document
  { name: "first seen at work, dated by its state's change, not an old prompt", owner: "intended", row: (d, x) =>
    d.field === "since" && !!x.b && x.b.activity === x.g?.activity && x.b.activity !== "idle"
      && [...x.mem.minds.values()].some((m) => m.parent === null && m.name === d.lane && m.stateT === x.b!.since) },
  // a sub-agent ended with a call unanswered (a fixture lane's web-fetch agent): `gather` holds that call as its
  // parent's pending work for 600 s; the contract ends the sub-agent's work with the sub-agent
  { name: "an ended sub-agent's unanswered call is no work", owner: "intended", row: (d, x) =>
    x.g?.activity === "working" && x.b?.activity === "idle" && ["activity", "doing"].includes(d.field) && !!x.s
      && Object.values(x.s.subPending).some((t) => x.now - t < CALL_MAX_S)
      && [...x.mem.minds.values()].filter((m) => m.parent !== null && m.open.size > 0).every((m) => m.ended !== null) },
  // a task's notice queued (`queue-operation`) and not yet delivered: `gather` takes it as the turn handed back, working for
  // up to 600 s; spec 005's adapter takes notices only from user and attachment records, never the queue (stage 1 Findings:
  // read from the queue, a grandchild's notice gave its root a return)
  { name: "a queued notice isn't the turn handed back", owner: "intended", row: (d, x) =>
    x.g?.activity === "working" && x.b?.activity === "idle" && ["activity", "doing"].includes(d.field) && !!x.s
      && (x.queued.get(x.s) ?? []).some((t) => Math.abs(t - x.s!.userSideT) < 0.002) },
  // a new session: `gather` lists it at its first assistant record (a thinking block), idle, and dates its work from the
  // next document; the contract has no event for a thinking block, so the builder lists it at its first call, working
  // since its prompt (the stage's first-sight rule)
  { name: "a new session is seen at its first call, not its first thinking record", owner: "intended", row: (d, x) =>
    d.field === "(missing)" && !x.b && (d.gather as AgentRecord).recent.length === 0 },
  // `gather` with no herdr calls a session with nothing open, no turn ended and no work in 20 s working ("not listening is
  // thinking"); FR9 is log-only by design and says idle
  { name: "no herdr: gather's 'not listening is thinking'", owner: "intended", row: (d, x) =>
    x.g?.activity === "working" && x.b?.activity === "idle" && thinkingFallback(x.s, x.now) && ["activity", "doing"].includes(d.field) },
  // the contract slice's sub-agent ids are the scrubber's stand-ins and the transcripts' file names its other ones: the same
  // sub-agents, started at the same moment with the same calls, under two names. Live both are the harness's agentId. (A
  // call's program, subcommand, chain and the tool it started (`eco`) are compared apart for a lane's own calls, the two readers of a command line
  // differing there alone: the same for a sub-agent's)
  // (and a running background job's call held open, as a lane's own is, above: `open` set aside only on a call whose start
  // is a job both sides list)
  { name: "a sub-agent's id is the slice's stand-in, not its transcript's name", owner: "fixture", row: (d, x) => {
    if (d.field !== "subs") return false;
    const held = new Set((x.g?.jobs ?? []).filter((j) => (x.b?.jobs ?? []).some((k) => k.t === j.t)).map((j) => j.t));
    // (held past its 60 s, the contract's call stays in `recent` too, where the file's is gone)
    const strip = (v: unknown) => JSON.stringify(((v ?? []) as { id: string; recent: Doing[] }[]).map(({ id: _id, ...rest }) => ({ ...rest, recent: rest.recent.filter((c) => !held.has(c.t)) })), function (key, y) {
      if (key === "command" || key === "sub" || key === "chain" || key === "eco") return undefined;
      return key === "open" && held.has((this as Doing).t) ? undefined : y;
    });
    return strip(d.gather) === strip(d.builder);
  } },
  // the reply above, as its own session reads it: the contract's own session idle at its reply, `gather`'s working out the
  // 20 s after its own last work until the harness records the turn's end
  { name: "a turn its reply ended, for its own session", owner: "intended", row: (d, x) =>
    d.field === "own" && x.g?.own?.activity === "working" && x.b?.own?.activity === "idle" && !!x.s && x.now - x.s.ownWork < WORK_RECENT_S
      && [...x.mem.minds.values()].some((m) => m.parent === null && m.name === d.lane && m.reply !== null && m.reply >= m.lastWork) },
  // the queued notice above, as its own session reads it: `gather` takes it as its turn handed back, working, where the
  // contract's own session stays idle since its own last work
  { name: "a queued notice isn't the turn handed back, for its own session", owner: "intended", row: (d, x) =>
    d.field === "own" && x.g?.own?.activity === "working" && x.b?.own?.activity === "idle" && !!x.s
      && (x.queued.get(x.s) ?? []).some((t) => Math.abs(t - x.s!.userSideT) < 0.002) },
  // ITS OWN SESSION AS THE LANE'S WORD (no sub-agent in it): each side's `own` is its own record's activity and since, so a
  // difference there is that record's, judged under `activity` and `since` themselves
  { name: "own is each side's activity and since", owner: "intended", row: (d, x) => {
    const word = (r: AgentRecord | null) => r && JSON.stringify(r.own) === JSON.stringify({ activity: r.activity === "delegating" ? "working" : r.activity, since: r.since });
    return d.field === "own" && !!word(x.g) && !!word(x.b);
  } },
  // an async sub-agent whose transcript the fixture didn't keep: `gather` counts its launch's job as work, the contract's
  // FR9 calls the lead idle 20 s after its reply (no sub-agent entity is at work). Live, the transcript is there
  { name: "an async launch whose sub-agent transcript isn't in the fixture", owner: "fixture", row: (d, x) =>
    x.g?.activity === "working" && x.b?.activity === "idle" && !!x.b?.jobs.some((j) => j.tool === "Agent") && ["activity", "doing"].includes(d.field) },
];

/** Both ways over a fixture: every difference, field by field, each sorted into a category or left `why`-less. */
function bothWays(logDir: string, slice: string, bridge: Bridge | null, phase = 0) {
  const { sessions, lines } = logs(logDir);
  // when each record was written, by its own stamp: the contract's events come when their record does
  const written = new Map<number, number>();
  for (const l of lines) if (Number.isFinite(l.own)) written.set(ms(l.own), Math.max(written.get(ms(l.own)) ?? -Infinity, l.t));
  const quoted = new Set<number>(), line = new Map<number, string>(), queued = new Map<Session, number[]>();
  for (const l of lines) {
    if (l.line.includes('"tool_use"') && JSON.parse(l.line).type === "assistant") {
      for (const b of JSON.parse(l.line).message?.content ?? []) {
        if (b?.type !== "tool_use" || b.input?.command === undefined) continue;
        line.set(ms(l.own), String(b.input.command));
        if (!l.sub && VARIABLE_PROGRAM.test(String(b.input.command))) quoted.add(ms(l.own));
      }
    }
    if (!l.sub && /^\{\s*"type"\s*:\s*"queue-operation"/.test(l.line) && l.line.includes("task-notification")) queued.set(l.s, [...(queued.get(l.s) ?? []), l.own]);
  }
  // the slice was recorded in one read of each log, so its events are ordered and timed by their stamps: the stream as it
  // stood at `now` is every event stamped by then
  const events = contract(slice).map((e) => ({ e, at: e.t })).sort((a, b) => a.e.seq - b.e.seq);
  // each record written after a later-stamped one: inside that delay the test's reading of the log hasn't seen it yet
  const late = new Map<Session, [number, number][]>();
  for (const l of lines) if (Number.isFinite(l.own) && l.t - l.own > 0.001) late.set(l.s, [...(late.get(l.s) ?? []), [l.own, l.t]]);
  const mem = newMemory();
  // WHO EXISTS, BY NAME, FROM THE SNAPSHOT, as the follower starts: the stream names a session only on events after its
  // name record, the snapshot always
  known(mem, JSON.parse(readFileSync(join(FIX, "contract", slice, "entities.json"), "utf8")));
  let li = 0, prevG: AgentState | null = null, prevB: AgentState | null = null;
  const pending = [...events];
  const diffs: Diff[] = [];
  // a lane whose `since` follows from a difference already allowed, until both sides date it afresh at once
  const tainted = new Map<string, string>();
  let docs = 0;
  for (const now of times(lines, phase)) {
    while (li < lines.length && lines[li].t <= now) {
      const l = lines[li++];
      readLine(l.s, l.line, now, l.sub);
      if (l.finish) { delete l.s.bg[l.finish]; delete l.s.bgWhat[l.finish]; }
    }
    // the stream as it stood at `now`: what was written by then, in the stream's order
    for (let i = 0; i < pending.length;) { if (pending[i].at <= now) { apply(mem, pending[i].e); pending.splice(i, 1); } else i++; }
    const lastG = prevG, lastB = prevB;
    prevG = gather({ now, sessions, herdr: null, bridge, prev: prevG, files });
    prevB = build(mem, { now, bridge, files, prev: prevB });
    docs++;
    const byLane = new Map(prevB.agents.map((a) => [a.lane, a]));
    for (const g of prevG.agents) {
      const b = byLane.get(g.lane) ?? null;
      byLane.delete(g.lane);
      const s = sessions.find((s) => s.name === g.lane);
      const x: Seen = { now, g, b, s, mem, quoted, line, queued, inDelay: !!s && (late.get(s) ?? []).some(([own, w]) => own <= now && now < w) };
      const found: Diff[] = [];
      if (!b) found.push({ t: now, lane: g.lane, field: "(missing)", gather: g, builder: null });
      else for (const k of Object.keys(g) as (keyof AgentRecord)[]) {
        // a call's program and subcommand apart from the rest of it: the two readers of a command line differ there alone
        // (...and its `chain`, a chain's every command, the contract's reading of the same line: the file reader, retired as
        // live, gives a call's first command only; JJ, a chain visits each station, chain-stations.test.ts)
        // (...and its `eco`, the Python or Node tool that command started, read from the same words: it goes with the
        // program, and is held with it below)
        if (k === "doing" || k === "recent" || k === "jobs") {
          const [gc, bc] = [g[k], b[k]].map((v) => JSON.stringify(v, (key, y) => (key === "command" || key === "sub" || key === "chain" || key === "eco" ? undefined : y)));
          const [gp, bp] = [g[k], b[k]].map((v) => JSON.stringify(callsOf(v).map((c) => [c.command, c.sub, ...(c.eco ? [c.eco.tool] : [])])));
          if (gc !== bc) found.push({ t: now, lane: g.lane, field: k, gather: g[k], builder: b[k] });
          else if (gp !== bp) found.push({ t: now, lane: g.lane, field: `${k}.command`, gather: gp, builder: bp, ts: callsOf(g[k]).map((c) => c.t) });
        } else if (JSON.stringify(g[k]) !== JSON.stringify(b[k])) found.push({ t: now, lane: g.lane, field: k, gather: g[k], builder: b[k] });
      }
      for (const d of found) d.why = CATEGORIES.find((c) => c.row(d, x))?.name;      const allowed = found.filter((d) => d.why && d.field !== "since");
      if (allowed.length) tainted.set(g.lane, allowed[0].why!);
      // both sides dated it afresh (each changed its activity from a record it had), or agree: the taint is gone
      const was = (doc: AgentState | null) => doc?.agents.find((a) => a.lane === g.lane)?.activity;
      const afresh = (doc: AgentState | null, now: string) => was(doc) !== undefined && was(doc) !== now;
      if (b && ((afresh(lastG, g.activity) && afresh(lastB, b.activity)) || g.since === b.since) && !allowed.length) tainted.delete(g.lane);
      for (const d of found) if (d.field === "since" && !d.why) d.why = tainted.get(g.lane);
      diffs.push(...found);
    }
    for (const b of byLane.values()) diffs.push({ t: now, lane: b.lane, field: "(extra)", gather: null, builder: b });
  }
  return { diffs, docs };
}

const report = (diffs: Diff[]) => {
  const by = new Map<string, Diff[]>();
  for (const d of diffs) { const k = `${d.why ?? "NOT ALLOWED"} | ${d.lane} ${d.field}`; by.set(k, [...(by.get(k) ?? []), d]); }
  return [...by].map(([k, ds]) => `${k}: ${ds.length}, first ${new Date(ds[0].t * 1000).toISOString()} gather ${JSON.stringify(ds[0].gather)?.slice(0, 240)} builder ${JSON.stringify(ds[0].builder)?.slice(0, 240)}`);
};

const MIN_PLAY_BRIDGE = parseBridge({ lanes: ["worker-a", "worker-b", "worker-c"], liaisons: { "worker-a": ["worker-c"] } });
const CASES: [string, Bridge | null][] = [["min-play-logs", MIN_PLAY_BRIDGE], ["agent-logs", null]];

// WHAT THE RECORDINGS DON'T HOLD, by hand: the expected word is spec 002's rule for the same moment, not the builder's
describe("the contract's states in today's four words, by hand", () => {
  const T = 1582957959, ME = "00000000-0000-4000-8000-000000000001";
  const ev = (seq: number, t: number, kind: string, more: Partial<ContractEvent> = {}): ContractEvent => ({ seq, t, agent: ME, name: "worker-a", parent: null, kind, ...more });
  const run = (cmd: string, sub: string) => ({ tool: "PowerShell", op: "run", path: null, cmd, sub, runs: [[cmd, sub]] as [string, string | null][], bg: false });
  // (the terminals, when given, as the contract says them: one `terminals` event before the rest)
  const at = (events: ContractEvent[], now: number, terminals: Set<string> | null = null) => {
    const mem = newMemory();
    if (terminals) apply(mem, { seq: 0, t: T - 1, kind: "terminals", names: [...terminals] });
    for (const e of events) apply(mem, e);
    return build(mem, { now, bridge: null }).agents.find((a) => a.lane === "worker-a")!;
  };
  describe("this week's facts from the contract, as `gather` gives them", () => {
    const FILES = (p: string) => (p.startsWith("D:/work/shop-fix/") ? { repo: "shop", note: null, rel: p.slice("D:/work/shop-fix/".length) } : { repo: null, note: null });
    const OTHER = "00000000-0000-4000-8000-000000000002";
    const built = (events: ContractEvent[], now: number) => {
      const mem = newMemory();
      for (const e of events) apply(mem, e);
      return build(mem, { now, bridge: null, files: FILES });
    };
    const lane = (doc: AgentState, l: string) => doc.agents.find((a) => a.lane === l)!;
    it("a briefing's `said` is its run's newest line, `t` its start (who talks to whom)", () => {
      const note = (seq: number, t: number) => ev(seq, t, "message", { channel: "note", from: ME, to: [OTHER] });
      const work = (seq: number, call: string) => ev(seq, T, "call", { ...run("git", "status"), call });
      const doc = built([ev(1, T, "state", { state: "working" }), work(2, "c1"), { ...ev(3, T, "state", { state: "working" }), agent: OTHER, name: "worker-b" }, { ...work(4, "c2"), agent: OTHER, name: "worker-b" }, note(5, T + 1), note(6, T + 6)], T + 8);
      expect(lane(doc, "worker-a").briefing).toEqual({ with: "worker-b", dir: "to", t: T + 1, said: T + 6 });
    });
    // AGENTS TALKING (peer.ts): another session's message is the receiver's event, `from` its sender, as it arrived; the
    // meeting is the sender's, to the receiver, from then. An unknown sender (an address) is no meeting
    it("a note that reached another session (its event, from the sender) is the sender's briefing of it, from when it arrived", () => {
      const heard = (seq: number, t: number, from: ContractEvent["from"]) => ({ ...ev(seq, t, "message", { channel: "note", from, to: [OTHER] }), agent: OTHER, name: "worker-b" });
      const base = [ev(1, T, "state", { state: "working" }), ev(2, T, "call", { ...run("git", "status"), call: "c1" }),
        { ...ev(3, T, "state", { state: "working" }), agent: OTHER, name: "worker-b" }, { ...ev(4, T, "call", { ...run("git", "log"), call: "c2" }), agent: OTHER, name: "worker-b" }];
      const doc = built([...base, heard(5, T + 2, ME), heard(6, T + 5, ME)], T + 8);
      expect(lane(doc, "worker-a").briefing).toEqual({ with: "worker-b", dir: "to", t: T + 2, said: T + 5 });
      expect(lane(doc, "worker-b").briefing).toEqual({ with: "worker-a", dir: "from", t: T + 2 });
      const unknown = built([...base, heard(5, T + 2, { kind: "address", value: "local_x" })], T + 8);
      expect(lane(unknown, "worker-a").briefing).toBeNull();
      expect(lane(unknown, "worker-b").briefing).toBeNull();
    });
    it("a file in a worktree carries its path inside the repository", () => {
      const doc = built([ev(1, T, "state", { state: "working" }), ev(2, T + 1, "call", { tool: "Edit", op: "edit", path: "D:/work/shop-fix/src/a.ts", cmd: null, sub: null, runs: [], bg: false, call: "c1" })], T + 2);
      expect(lane(doc, "worker-a").doing).toMatchObject({ target: "D:/work/shop-fix/src/a.ts", repo: "shop", rel: "src/a.ts" });
    });
    it("a shell call's file is its target, in its repository; outside every repository it stays a command", () => {
      const inRepo = built([ev(1, T, "state", { state: "working" }), ev(2, T + 1, "call", { ...run("sync.py", "go"), ran: "D:/work/shop-fix/scripts/sync.py", call: "c1" })], T + 2);
      expect(lane(inRepo, "worker-a").doing).toMatchObject({ target: "D:/work/shop-fix/scripts/sync.py", repo: "shop", rel: "scripts/sync.py", command: "sync.py", op: null });
      const out = built([ev(1, T, "state", { state: "working" }), ev(2, T + 1, "call", { ...run("sync.py", "go"), ran: "C:/tmp/sync.py", call: "c1" })], T + 2);
      expect(lane(out, "worker-a").doing).toMatchObject({ target: null, repo: null, command: "sync.py" });
    });
    it("a call's command is its first real program of all it ran, as the reader's is (a found case: `'x' + (…); …; & run34.ps1`, command null)", () => {
      const runs: [string, string | null][] = [["format-table", null], ["run34.ps1", "go"]];
      const call = (bg: boolean) => ev(2, T + 1, "call", { tool: "PowerShell", op: "run", path: null, cmd: "format-table", sub: null, runs, bg, call: "c1" });
      expect(lane(built([ev(1, T, "state", { state: "working" }), call(false)], T + 2), "worker-a").doing).toMatchObject({ command: "run34.ps1", sub: "go" });
      const job = built([ev(1, T, "state", { state: "working" }), call(true), ev(3, T + 2, "result", { call: "c1", job: "started" })], T + 3);
      expect(lane(job, "worker-a").jobs[0]).toMatchObject({ command: "run34.ps1", sub: "go" });
    });
    // A BACKGROUND JOB STANDS AT ITS CHAIN'S LAST COMMAND THAT DOES WORK (JJ: "the status station in the git floor had a timer
    // running, but no agent on it"): a build chained after a status read ran for minutes with its clock at git status. A
    // foreground call keeps its first, its agent there
    it("a background job's command is its chain's last that does work, its file that stage's; the foreground call keeps its first", () => {
      const runs: [string, string | null][] = [["git", "add"], ["git", "status"], ["build.sh", null]];
      const rans = [null, null, "D:/work/shop-fix/scripts/build.sh"];
      const call = (bg: boolean) => ev(2, T + 1, "call", { tool: "Bash", op: "run", path: null, cmd: "git", sub: "add", runs, rans, bg, call: "c1" });
      const job = built([ev(1, T, "state", { state: "working" }), call(true), ev(3, T + 2, "result", { call: "c1", job: "started" })], T + 3);
      expect(lane(job, "worker-a").jobs[0]).toMatchObject({ command: "build.sh", sub: null, target: "D:/work/shop-fix/scripts/build.sh", repo: "shop" });
      expect(lane(built([ev(1, T, "state", { state: "working" }), call(false)], T + 2), "worker-a").doing).toMatchObject({ command: "git", sub: "add" });
    });
    it("a background job's file too", () => {
      const doc = built([ev(1, T, "state", { state: "working" }), ev(2, T + 1, "call", { ...run("sync.py", "go"), bg: true, ran: "D:/work/shop-fix/scripts/sync.py", call: "c1" }), ev(3, T + 2, "result", { call: "c1", job: "started" })], T + 3);
      expect(lane(doc, "worker-a").jobs[0]).toMatchObject({ target: "D:/work/shop-fix/scripts/sync.py", repo: "shop", rel: "scripts/sync.py", command: "sync.py" });
    });
  });
  it("a foreground `agent-mail watch` with nothing at work under it is a listener: idle, since its last work", () => {
    const events = [ev(1, T, "message", { channel: "prompt", from: "person", to: [ME] }), ev(2, T, "state", { state: "working" }),
      ev(3, T + 1, "call", { ...run("agent-mail", "watch"), call: "c1", waits: "agent" }), ev(4, T + 1, "state", { state: "waiting_agent" })];
    expect(at(events, T + 10)).toMatchObject({ activity: "idle", since: T + 1 });
  });
  it("parked in its own Command Bridge watch, waiting for the user's words: idle, its hand down; a question raises it", () => {
    const parked = [ev(1, T, "state", { state: "working" }), ev(2, T + 1, "call", { ...run("command-bridge", "watch"), call: "c1", waits: "person" }),
      ev(3, T + 1, "state", { state: "waiting_person" })];
    expect(at(parked, T + 5)).toMatchObject({ activity: "idle", since: T + 1 });
    const asks = [ev(1, T, "state", { state: "working" }), ev(2, T + 1, "call", { tool: "AskUserQuestion", op: null, call: "c1", waits: "person", bg: false }),
      ev(3, T + 1, "state", { state: "waiting_person" })];
    expect(at(asks, T + 40).activity).toBe("waiting");
  });
  it("a running background command holds its station until its result (JJ: \"Duration is important\"); a background watch doesn't", () => {
    const job = [ev(1, T, "state", { state: "working" }), ev(2, T, "call", { ...run("npm", "test"), call: "c1", bg: true }), ev(3, T + 0.2, "result", { call: "c1", job: "started" })];
    expect(at(job, T + 300).doing).toMatchObject({ command: "npm", sub: "test", t: T });
    expect(at([...job, ev(4, T + 400, "result", { call: "c1", job: "ended" })], T + 401).doing).toBeNull();
    const watch = [ev(1, T, "state", { state: "working" }), ev(2, T, "call", { ...run("command-bridge", "watch"), call: "c1", bg: true, waits: "person" }), ev(3, T + 0.2, "result", { call: "c1", job: "started" })];
    expect(at(watch, T + 300).doing).toBeNull();
  });
  it("an end read late, older than the session's newer calls, isn't an exit: a later record starts it again (the contract's rule)", () => {
    const events = [ev(1, T, "state", { state: "working" }), ev(2, T + 50, "call", { ...run("git", "status"), call: "c1" }), ev(3, T + 60, "agent_end")];
    expect(at([...events.slice(0, 2), { ...events[2], t: T + 10 }], T + 55, new Set(["worker-a"]))).toMatchObject({ up: true });
    expect(at(events, T + 65, new Set(["worker-a"]))).toMatchObject({ up: false });
  });
  it("context (G2): its newest usage, then a compaction's kept tokens; an automatic compaction at or under 200k says the 200k window (spec 004)", () => {
    const events = [ev(1, T, "state", { state: "working" }), ev(2, T, "call", { ...run("git", "status"), call: "c1" }), ev(3, T, "usage", { used: 150_000, model: "claude-opus-5-5" })];
    expect(at(events, T + 1).context).toEqual({ used: 150_000, window: 1_000_000 });
    const compacted = [...events, ev(4, T + 2, "compact", { trigger: "auto", pre: 160_000, post: 30_000 })];
    expect(at(compacted, T + 3).context).toEqual({ used: 30_000, window: 200_000 });
    expect(at([...events, ev(4, T + 2, "compact", { trigger: "manual", pre: 160_000, post: 30_000 })], T + 3).context).toEqual({ used: 30_000, window: 1_000_000 });
  });
  it("first seen at work, it is working since its last prompt, or its state's last change if later (one prompt a day back)", () => {
    const events = [ev(1, T - 86_400, "message", { channel: "prompt", from: "person", to: [ME] }), ev(2, T - 86_400, "state", { state: "working" }),
      ev(3, T - 600, "state", { state: "idle" }), ev(4, T, "call", { ...run("git", "status"), call: "c1" }), ev(5, T, "state", { state: "working" })];
    expect(at(events, T + 5)).toMatchObject({ activity: "working", since: T });
    expect(at([ev(1, T - 30, "message", { channel: "prompt", from: "person", to: [ME] }), ev(2, T - 30, "state", { state: "working" }), ev(3, T, "call", { ...run("git", "status"), call: "c1" })], T + 5))
      .toMatchObject({ since: T - 30 });
  });
  // A LANE (the live gatherer's restart): working for some minutes, then the restart's catch-up stated it
  // `idle` and `working` again, both at one instant, twice, held for no time. A state held for no time was never its state
  it("a state held for no time (`idle` then `working` at one moment, a restart's re-statement) doesn't move `since`", () => {
    const events = [ev(1, T - 240, "state", { state: "working" }), ev(2, T - 230, "call", { ...run("git", "status"), call: "c1" }),
      ev(3, T, "state", { state: "idle" }), ev(4, T, "state", { state: "working" }), ev(5, T, "state", { state: "idle" }), ev(6, T, "state", { state: "working" }),
      ev(7, T + 5, "call", { ...run("git", "log"), call: "c2" })];
    expect(at(events, T + 6)).toMatchObject({ activity: "working", since: T - 240 });
    // (a real change at that moment still is one: idle, then working a second later)
    expect(at([...events.slice(0, 3), { ...events[3], t: T + 1 }, events[6]], T + 6)).toMatchObject({ activity: "working", since: T + 1 });
    // read as history, then the snapshot, whose `since` is the blip's: the history's date stands
    const mem = newMemory();
    for (const e of events) apply(mem, e, true);
    seed(mem, { t: T + 6, seq: 7, oldest: 1, agents: [{ id: ME, name: "worker-a", parent: null, started: T - 300, ended: null, state: "working", since: T }] });
    expect(build(mem, { now: T + 6, bridge: null }).agents[0]).toMatchObject({ activity: "working", since: T - 240 });
  });
  // A LEAD: `say`, a background watch, then its reply ends the turn. The stream holds `working` 20 s more (FR9's
  // window); its log, `gather` and herdr say idle at the reply: listening, since its last work (the say's result)
  // ...WHATEVER BACKGROUND SHELLS RUN (JJ: "If this agent is not doing anything, why do I see them for twenty-five
  // minutes on a file it is not acting on"): a shell job of its own no longer holds it; an async sub-agent it launched,
  // still at work, does
  it("a turn its reply ended, with only waits open, is idle at once, since its last work, a background shell running or not; a launch or a new prompt keeps it working", () => {
    const events = [ev(1, T - 2, "state", { state: "working" }), ev(2, T, "call", { ...run("command-bridge", "say"), call: "c1" }), ev(3, T + 2, "result", { call: "c1" }),
      ev(4, T + 1, "call", { ...run("command-bridge", "watch"), call: "c2", bg: true, waits: "person" }), ev(5, T + 3, "result", { call: "c2", job: "started" }),
      ev(6, T + 4, "message", { channel: "reply", from: ME, to: ["person"] })];
    expect(at(events, T + 10)).toMatchObject({ activity: "idle", since: T + 2 });
    const shell = [ev(7, T + 0.5, "call", { ...run("npm", "test"), call: "c3", bg: true }), ev(8, T + 0.6, "result", { call: "c3", job: "started" })];
    expect(at([...events, ...shell], T + 10)).toMatchObject({ activity: "idle", since: T + 2, jobs: [{ command: "npm" }] });
    const launch = [ev(7, T + 0.5, "call", { tool: "Agent", call: "c3", bg: true }), ev(8, T + 0.6, "result", { call: "c3", job: "started" })];
    expect(at([...events, ...launch], T + 10).activity).toBe("working");
    expect(at([...events, ev(7, T + 6, "message", { channel: "prompt", from: "person", to: [ME] })], T + 10).activity).toBe("working");
    // (a sub-agent's return after the reply wakes it: the agent-logs fixture's lead)
    expect(at([...events, ev(7, T + 6, "message", { channel: "return", from: "sub-1", to: [ME] })], T + 10).activity).toBe("working");
  });
  // ITS OPEN BACKGROUND WAITS, BESIDE ITS JOBS (the file reader's rule, agents.test.ts): a background call that only waits
  // is listed until its job ends, and never as a job
  it("lists a background call that only waits beside its jobs, until its job ends, and never as a job", () => {
    const events = [ev(1, T, "state", { state: "working" }), ev(2, T + 1, "call", { ...run("command-bridge", "watch"), call: "c2", bg: true, waits: "person" }),
      ev(3, T + 2, "result", { call: "c2", job: "started" })];
    expect(at(events, T + 10)).toMatchObject({ jobs: [], waits: [{ tool: "PowerShell", command: "command-bridge", sub: "watch", t: T + 1 }] });
    expect(at([...events, ev(4, T + 20, "result", { call: "c2", job: "ended" })], T + 30).waits).toEqual([]);
  });
  it("up: a terminal holds it (G1), or with none read its log moved in the last 3 h; a harness that exited is down", () => {
    const events = [ev(1, T, "state", { state: "working" }), ev(2, T, "call", { ...run("git", "status"), call: "c1" }), ev(3, T + 1, "result", { call: "c1" })];
    expect(at(events, T + 3600).up).toBe(true);
    expect(at(events, T + 4 * 3600), "not in the building at all").toBeUndefined();
    expect(at(events, T + 3600, new Set())).toMatchObject({ up: false, activity: "idle" });
    expect(at(events, T + 4 * 3600, new Set(["worker-a"])).up).toBe(true);
    expect(at([...events, ev(4, T + 5, "agent_end"), ev(5, T + 5, "state", { state: "ended" })], T + 10, new Set(["worker-a"]))).toMatchObject({ up: false, activity: "idle", jobs: [] });
  });
});

describe("AC12: the builder from the contract equals `gather` from the logs, a document a second", () => {
  for (const [name, bridge] of CASES) for (const phase of [0, 0.5]) {
    it(`${name}, phase ${phase}: every record equal but for the named differences`, () => {
      const { diffs, docs } = bothWays(join(FIX, name), name, bridge, phase);
      if (process.env.AC12_REPORT) writeFileSync(join(process.env.AC12_REPORT, `ac12-${name}-${phase}.txt`), `${docs} docs\n${report(diffs).join("\n")}\n`);
      expect(docs).toBeGreaterThan(2000);
      expect(report(diffs.filter((d) => !d.why))).toEqual([]);
      // A BACKSTOP, NOT A MEASURE: over 2,000 documents built both ways from recorded fixtures, every time
      // the fixture's own, nothing waiting on the clock; 0.4-0.9 s alone, past vitest's 5 s default in a loaded fast tier at
      // 76% CPU. There is no clock to inject: the work is the test
    }, 60_000);
  }
});
