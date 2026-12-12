// SPEC 003'S QUEUE, FOR A LEAD'S OWN CALLS (JJ: "when you were updating the HTML board I didn't see you editing
// it. I just saw you holding the radio. So I guess background actions have less priority over actual actions"): each of its
// calls plays at least its minimum, in order, a meeting among them, and then yields to the next. Its watch is the fallback.
//
// The input is tests/fixtures/min-play-logs, made up (tests/made-play.ts): the lead's (worker-a) and the coordinator's
// (worker-b) session logs, three stretches, replayed a document a second through `gather` and `step`, as the gatherer and the
// server run them. What each test expects is read off the logs themselves (`fileCalls`), never off the transform.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { gather, parseBridge, type AgentState } from "../src/server/agents";
import { newSession, readLine, type Session, type Voice } from "../src/server/reader";
import { PLAY, PLAYED } from "./made-play";
import { WHO } from "./made-replays";
import { newWorldMemory, SHOW_MIN_S, step, withVoice, type World, type WorldAgent, type WorldMemory } from "../src/server/world";

const DIR = join(__dirname, "fixtures", "min-play-logs", "projects");
const LEAD = join(DIR, "lead", `${WHO.lead}.jsonl`);
const COORD = join(DIR, "coordinator", `${WHO.second}.jsonl`);
const MIN_PLAY = 3;

/** A log's records with the time each was written by: its own timestamp, or the last one before it. */
function timed(file: string): { t: number; line: string }[] {
  let t = -Infinity;
  return readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => {
    const ts = JSON.parse(line).timestamp;
    if (ts) t = Math.max(t, Date.parse(ts) / 1000);
    return { t, line };
  });
}
const LOGS = [timed(LEAD), timed(COORD)];

// the repos are the folders under the scrubbed dev folder, as on the machine
const files = (p: string) => {
  const m = /^[A-Za-z]:\/[^/]+\/dev\/([^/]+)\/./.exec(p.replace(/\\/g, "/"));
  return { repo: m ? m[1] : null, note: null };
};
// the fleet: the lead (a liaison, its worker-c), the coordinator it briefs, both up
const bridge = parseBridge({ lanes: ["worker-a", "worker-b", "worker-c"], liaisons: { "worker-a": ["worker-c"] } });
const herdr = { "worker-a": "working", "worker-b": "working", "worker-c": "idle" };
const ROSTER = ["worker-a", "worker-b", "worker-c"];

/** A document a second from `from` + `phase` to `to`, each from the records written by then, read as the gatherer reads
 * them (new lines only), and the world after each. */
function replay(from: number, to: number, phase: number) {
  const sessions: Session[] = [newSession("/logs/lead.jsonl"), newSession("/logs/coordinator.jsonl")];
  const next = [0, 0];
  const mem = newWorldMemory(), out: { t: number; w: World; doc: AgentState; mem?: WorldMemory }[] = [];
  let prev: AgentState | null = null;
  for (let t = from + phase; t <= to + 1e-6; t++) {
    LOGS.forEach((log, i) => { while (next[i] < log.length && log[next[i]].t <= t) readLine(sessions[i], log[next[i]++].line, t); });
    prev = gather({ now: t, sessions, herdr, bridge, prev, files });
    out.push({ t, w: step(mem, prev, ROSTER), doc: prev });
  }
  return { mem, out };
}

/** The lead's own file calls in its log, by start: tool, station and pose, read off the records. */
function fileCalls(from: number, to: number) {
  const calls: { t: number; tool: string; station: string; pose: string }[] = [];
  for (const { line } of LOGS[0]) {
    const r = JSON.parse(line);
    if (r.type !== "assistant" || !r.timestamp) continue;
    for (const b of r.message?.content ?? []) {
      const p = b.type === "tool_use" && ["Read", "Write", "Edit"].includes(b.name) ? String(b.input.file_path).replace(/\\/g, "/") : null;
      const m = p && /^[A-Za-z]:\/[^/]+\/dev\/([^/]+)\/(.+)$/.exec(p);
      const t = Date.parse(r.timestamp) / 1000;
      if (m && t >= from && t <= to) calls.push({ t, tool: b.name, station: `${m[1]}|o|${m[2]}`, pose: b.name === "Read" ? "vread" : "vwrite" });
    }
  }
  return calls;
}
const lead = (w: World) => w.agents.find((a) => a.lane === "worker-a")!;
const drawnAt = (a: WorldAgent, c: { station: string; pose: string }) => typeof a.at === "object" && "station" in a.at && a.at.station === c.station && a.at.pose === c.pose;
const PHASES = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];

describe("the lead's Write between its brief to the coordinator and its watch", () => {
  const WRITE = PLAY + PLAYED.wrote, FROM = PLAY + Math.floor(PLAYED.briefed) - 10, TO = PLAY + Math.ceil(PLAYED.wrote) + 25;
  const write = fileCalls(WRITE, WRITE)[0];
  it("is the Write the logs say (a file call)", () => expect(write).toMatchObject({ tool: "Write", pose: "vwrite" }));

  // (a call's 3 s run from when its agent is there, the world's `arrive` for the move to it: JJ's redesign; and
  // it waits for the brief before it to have its time together, MEET_MIN_S after the walker's arrival: JJ)
  // (and a lead's own call stays on screen SHOW_MIN_S from its start, radio away, though its watch is re-armed after it: JJ,
  // "Yeah, change it. I wanna see it.")
  const span = (out: { t: number; w: World }[]) => {
    const first = out.findIndex(({ t, w }) => t >= WRITE && lead(w).action?.kind !== "meeting");
    const until = Math.max(lead(out[first].w).arrive + MIN_PLAY, WRITE + SHOW_MIN_S);
    return { first, shown: out.map(({ t }, i) => i >= first && t < until) };
  };
  it("whatever second the documents fall on, it plays 3 s from its arrival at the first document that sees it, not holding the radio, the meeting before it", () => {
    for (const p of PHASES) {
      const { out } = replay(FROM, TO, p);
      const { first, shown } = span(out);
      expect(out.map(({ w }) => drawnAt(lead(w), write)), `phase ${p}`).toEqual(shown);
      expect(shown.filter(Boolean).length, `phase ${p}`).toBeGreaterThanOrEqual(MIN_PLAY);
      for (const { w } of out.filter((_, i) => shown[i])) expect(lead(w), `phase ${p}`).toMatchObject({ action: null, hold: false });
      // the brief to the coordinator is a meeting, and it played before the Write
      const met = out.findIndex(({ w }) => lead(w).action?.kind === "meeting");
      expect(met, `phase ${p}`).toBeGreaterThanOrEqual(0);
      expect(met, `phase ${p}`).toBeLessThan(first);
    }
  });
  it("then it is back in its watch loop, holding its radio, and no meeting comes back", () => {
    for (const p of PHASES) {
      const { out } = replay(FROM, TO, p);
      const { first, shown } = span(out);
      for (const { w } of out.filter((_, i) => i > first && !shown[i])) expect(lead(w), `phase ${p}`).toMatchObject({ at: { station: write.station, pose: "stand" }, action: null, hold: true });
    }
  });
  it("the live fold keeps it at the Write while it plays; a clip come up while it walks there waits", () => {
    // (up to the first document that shows it at its Write)
    const whole = replay(FROM, TO, 0.6).out;
    const { mem, out } = replay(FROM, whole[span(whole).first].t, 0.6);
    const w = out[out.length - 1].w;
    expect(drawnAt(lead(w), write)).toBe(true);
    const fold = (v: Partial<Voice>) => lead(withVoice(w, mem, { live: null, heSpeaks: false, speakers: [], leads: ["worker-a"], ...v }));
    expect(fold({})).toMatchObject({ at: { station: write.station, pose: "vwrite" }, action: null, hold: false });
    // still on its way there, its clip waits; once there, it plays over the Write
    expect(fold({ speakers: ["worker-a"] })).toMatchObject({ at: { station: write.station }, action: w.t < lead(w).arrive ? null : { kind: "talk" }, hold: false });
  });
});

// The first fix's case: its watch put in the background, a say in the background, then a Grep, a Read, and 14 s
// later five Edits of one page over 6 s, then a say and a watch in the foreground
describe("the lead with its watch in the background reads and edits a page", () => {
  const calls = fileCalls(PLAY + PLAYED.page, PLAY + PLAYED.paged);
  const read = calls.find((c) => c.tool === "Read")!, edit = calls.find((c) => c.tool === "Edit")!;
  // (each moment as whole seconds into the stretch, whose first second is MINUTE: the read, the first edit, the last)
  const MINUTE = PLAY + Math.floor(PLAYED.page), into = (s: number) => Math.ceil(s + PLAY - MINUTE);
  const READ = into(PLAYED.read), EDIT = into(PLAYED.edits[0]), LAST = into(PLAYED.edits[4]), OVER = into(PLAYED.over);
  const { out } = replay(MINUTE + 8, MINUTE + 110, 0);
  const leadAt = (s: number) => lead(out.find(({ t }) => t === MINUTE + s)!.w);
  it("is a Read and five Edits of one page, by the logs", () => {
    expect(calls.map((c) => c.tool)).toEqual(["Read", "Edit", "Edit", "Edit", "Edit", "Edit"]);
    expect(new Set(calls.map((c) => c.station)).size).toBe(1);
  });
  it("stands at the page it reads and edits, in its pose, not holding its radio", () => {
    for (const s of [READ + 1, READ + 5, EDIT - 2]) expect(drawnAt(leadAt(s), read), `${s}`).toBe(true);
    for (const s of [EDIT + 1, EDIT + 4, EDIT + 7, LAST + 1]) expect(drawnAt(leadAt(s), edit), `${s}`).toBe(true);
    for (const s of [READ + 1, READ + 5, EDIT - 2, EDIT + 1, EDIT + 4, EDIT + 7, LAST + 1]) expect(leadAt(s), `${s}`).toMatchObject({ action: null, hold: false });
  });
  it("stays where it is when nothing is in hand: no work yet, the cafe; back in its watch, the page it edited; holding its radio unless the coordinator's brief plays", () => {
    for (const [s, place] of [[OVER + 1, "cafe"], [READ - 6, "cafe"], [LAST + 14, { station: edit.station, pose: "stand" }], [LAST + 18, { station: edit.station, pose: "stand" }]] as const) {
      const a = leadAt(s);
      expect(a, `${s}`).toMatchObject({ at: place, hold: a.action === null });
      expect([null, "meeting"], `${s}`).toContain(a.action?.kind ?? null);
    }
    expect(leadAt(LAST + 14)).toMatchObject({ action: null, hold: true });
  });
  it("the live fold keeps it at its edit too, and still puts its clip to its mouth over it", () => {
    const r = replay(MINUTE + 8, MINUTE + EDIT + 3, 0), w = r.out[r.out.length - 1].w;
    const fold = (v: Partial<Voice>) => lead(withVoice(w, r.mem, { live: null, heSpeaks: false, speakers: [], leads: ["worker-a"], ...v }));
    expect(fold({})).toMatchObject({ action: null, hold: false });
    expect(drawnAt(fold({}), edit)).toBe(true);
    expect(fold({ speakers: ["worker-a"] })).toMatchObject({ action: { kind: "talk" }, hold: false });
  });
});

// Hand-made documents for what the records can't show: a document late, a first look, a burst
describe("a call's play is the queue's, from the documents' own times", () => {
  const T = 1582957959;
  const watch = (t: number) => ({ tool: "PowerShell", target: null, repo: null, note: null, command: "command-bridge", sub: "watch", op: null, t });
  const write = (file: string, t: number) => ({ tool: "Write", target: `D:/work/board/${file}`, repo: "board", note: null, command: null, sub: null, op: "write" as const, t });
  const doc = (t: number, recent: object[], activity: "idle" | "working" = "idle"): AgentState => ({ t, agents: [{ lane: "worker-a", up: true, lead: null, leads: true, activity, since: T - 100, doing: null,
    recent: recent as AgentState["agents"][number]["recent"], voice: null, briefing: null, jobs: [] }] });
  const BOARD = { floor: "board", station: "board|o|status.md", pose: "vwrite" };
  const places = (docs: AgentState[]) => { const mem = newWorldMemory(); return docs.map((d) => lead(step(mem, d)).at); };

  it("plays 3 s from its arrival, not from its start: seen 1.5 s late, then stands there, its watch no new place", () => {
    const calls = [watch(T + 0.5), write("status.md", T + 0.1)], times = [1.6, 2.6, 3.6, 4.6, 5.6, 6.6, 7.6, 8.6];
    const mem = newWorldMemory();
    lead(step(mem, doc(T - 1, [watch(T - 30)])));
    const out = times.map((s) => lead(step(mem, doc(T + s, calls))));
    // (its queue play from its arrival, or a lead's own call's SHOW_MIN_S from its start, whichever ends later: JJ)
    const until = Math.max(out[0].arrive + MIN_PLAY, T + 0.1 + SHOW_MIN_S);
    expect(out[0].arrive + MIN_PLAY).toBeGreaterThan(T + 1.6 + MIN_PLAY);
    expect(out.map((a) => a.at)).toEqual(times.map((s) => (T + s < until ? BOARD : { ...BOARD, pose: "stand" })));
  });
  it("at a first look, plays nothing it would have played long ago: a lead watching for 36 s isn't drawn at its Write of 37 s ago", () => {
    expect(places([doc(T, [watch(T - 36), write("status.md", T - 37)])])).toEqual([{ ...BOARD, pose: "stand" }]);
  });
  it("in a burst, plays each a second at least and drops what waited past its age: what is drawn began playing under 60 s old", () => {
    // three Writes a second, each to its own file, for 90 s, a document a second
    const docs: AgentState[] = [];
    for (let s = 0; s <= 90; s++) docs.push(doc(T + s, [0.1, 0.4, 0.7].map((d) => write(`f${s}-${d}.md`, T + s - 1 + d)).reverse(), "working"));
    const got = places(docs), seen = new Set<string>();
    got.forEach((p, i) => {
      const m = typeof p === "object" && "station" in p ? /f(\d+)-/.exec(p.station) : null;
      expect(m, `${i}`).not.toBeNull();
      // the first document each is drawn in: 60 s waiting at most, then its walk there along one floor of a dozen stations,
      // under 4 s
      const station = (p as { station: string }).station;
      if (seen.has(station)) return;
      seen.add(station);
      expect(T + i - (T + Number(m![1]) - 1), `${i}`).toBeLessThanOrEqual(60 + 4);
    });
  });
  it("plays two short calls of one lead in a row, each between watches: each its own turn", () => {
    const a = write("a.md", T + 0.1), b = write("b.md", T + 10.1);
    const got = places([0, 1, 2, 3, 4, 10, 11, 12, 13, 14, 15, 16].map((s) => doc(T + s + 0.5, s < 10 ? [watch(T + 0.3), a] : [watch(T + 10.3), b, watch(T + 0.3), a])));
    const at = (f: string) => ({ ...BOARD, station: `board|o|${f}` });
    // a.md where it first stands, SHOW_MIN_S from its start (JJ), so through every document before b; b.md after
    // the walk, SHOW_MIN_S from its start, then standing there through its watch
    const still = (f: string) => ({ ...at(f), pose: "stand" });
    expect(got).toEqual([at("a.md"), at("a.md"), at("a.md"), at("a.md"), at("a.md"), at("b.md"), at("b.md"), at("b.md"), at("b.md"), at("b.md"), at("b.md"), still("b.md")]);
  });
});

describe("every file call of the lead's plays, and none holds past its turn", () => {
  // calls at one station in one pose, one after another, are one thing drawn: grouped, by the first's start
  const groups = (from: number, to: number) => {
    const g: { t: number; last: number; station: string; pose: string }[] = [];
    for (const c of fileCalls(from, to)) {
      const tail = g[g.length - 1];
      if (tail && tail.station === c.station && tail.pose === c.pose) tail.last = c.t;
      else g.push({ t: c.t, last: c.t, station: c.station, pose: c.pose });
    }
    return g;
  };
  for (const [k, [from, to]] of [[PLAY + PLAYED.works, PLAY + PLAYED.worked], [PLAY + PLAYED.briefs, PLAY + PLAYED.done]].entries()) {
    for (const p of [0, 0.5]) it(`stretch ${k + 1}, phase ${p}`, () => {
      const { out } = replay(from - 60, to + 20, p);
      const gs = groups(from, to);
      expect(gs.length).toBeGreaterThan(3);
      const vanished: string[] = [], overstayed: string[] = [];
      gs.forEach((g, i) => {
        const shown = out.filter(({ t, w }) => t >= g.t && drawnAt(lead(w), g));
        if (!shown.length) vanished.push(`${new Date(g.t * 1000).toISOString().slice(11, 23)} ${g.pose} ${g.station}`);
        // once a newer call of its own has started, at most its walk there (under 2 s) and its minimum play more; up to a later
        // call at the same station in the same pose, which is drawn there for its own sake
        const again = gs.slice(i + 1).find((x) => x.station === g.station && x.pose === g.pose);
        const after = gs[i + 1] ? shown.filter(({ t }) => t > gs[i + 1].t && (!again || t < again.t)) : [];
        if (after.length > MIN_PLAY + 2) overstayed.push(`${new Date(g.t * 1000).toISOString().slice(11, 23)} ${g.pose}: ${after.length} documents past the next call`);
      });
      expect({ vanished, overstayed }).toEqual({ vanished: [], overstayed: [] });
    });
  }
});
