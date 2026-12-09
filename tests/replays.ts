// Recorded logs replayed as the live server runs them, for the tests and for a page check kept private: a
// gatherer document a second (`gather` over the records written by then, read as the gatherer reads them, new lines only),
// the world `step` makes of it, and between documents the live fold (`withVoice`) four times a second by the clock, with
// Command Bridge's voice of that moment. The logs are tests/fixtures/*-logs (the private fixture scrubber: names, paths and
// arguments scrubbed); who spoke when is Command Bridge's own timing log for those clips, given here as times.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gather, parseBridge, type AgentState } from "../src/server/agents";
import { newSession, readLine, type Session, type Voice } from "../src/server/reader";
import { newWorldMemory, step, withVoice, type Served, type World, type WorldMemory } from "../src/server/world";

const FIX = join(__dirname, "fixtures");
const at = (iso: string) => Date.parse(iso) / 1000;

/** A log's records with the time each was written by: its own timestamp, or the last one before it. */
function timed(file: string): { t: number; line: string }[] {
  let t = -Infinity;
  return readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => {
    const ts = JSON.parse(line).timestamp;
    if (ts) t = Math.max(t, Date.parse(ts) / 1000);
    return { t, line };
  });
}
// a repo is a folder under the fixtures' dev folder (<drive>:/<user>/dev/<repo>/)
const files = (p: string) => {
  const m = /^[A-Za-z]:\/[^/]+\/dev\/([^/]+)\/./.exec(p.replace(/\\/g, "/"));
  return { repo: m ? m[1] : null, note: null };
};

export interface Case {
  logs: { lane: string; file: string }[];
  /** Command Bridge's lanes then (its `main.lanes.json`) and its liaisons (`main.liaison.json`). */
  lanes: string[];
  leads: string[];
  /** Each lane's clips, the first streamed chunk to `played`, and the user's own speaking to the live lane. */
  clips: Record<string, [number, number][]>;
  dictation?: { lane: string; spans: [number, number][] };
  /** Herdr's word per lane (every lane `working` when not given). */
  herdr?: Record<string, string>;
  from: number;
  to: number;
  /** The server restarts at this time. */
  restart?: number;
}

const FLEET = ["worker-a", "worker-b", "worker-c", "worker-d", "worker-e", "worker-f", "worker-g", "worker-h", "worker-i", "worker-j"];
/** A lead's teardown report (worker-a), a five-minute window: the fleet of ten, its three clips (Command Bridge's timing
 * log: `synthesized` streamed to `played`). */
export const TEARDOWN: Case = {
  logs: [{ lane: "worker-a", file: join(FIX, "talk-climb-logs", "projects", "lead", "67fa7153-ca67-4183-9858-23596d3cd348.jsonl") }],
  lanes: FLEET, leads: ["worker-a", "worker-d"],
  clips: { "worker-a": [[at("2020-03-01T06:52:10.216Z"), at("2020-03-01T06:52:22.367Z")], [at("2020-03-01T06:53:13.814Z"), at("2020-03-01T06:53:22.754Z")],
    [at("2020-03-01T06:53:58.500Z"), at("2020-03-01T06:54:15.095Z")]] },
  from: at("2020-03-01T06:51:29Z"), to: at("2020-03-01T06:55:59Z"),
};
/** worker-d's long commands, a 26-minute window: the fleet of seven then, worker-d and worker-a the leads. */
export const LONG_COMMANDS: Case = {
  logs: [{ lane: "worker-d", file: join(FIX, "long-command-logs", "projects", "p1", "99565016-8716-45aa-b48f-756900d576cf.jsonl") }],
  lanes: ["worker-a", "worker-b", "worker-c", "worker-d", "worker-e", "worker-f", "worker-j"], leads: ["worker-a", "worker-d"], clips: {},
  from: at("2020-03-01T07:11:59Z"), to: at("2020-03-01T07:38:29Z"),
};

/** `state`: the agent-state document the world was made from. */
const NOON_LOG = (who: string, id: string) => ({ lane: who, file: join(FIX, "noon-logs", "projects", ({ "worker-a": "p1", "worker-b": "p2", "worker-c": "p3", "worker-e": "p4" } as Record<string, string>)[who], `${id}.jsonl`) });
/** Four agents at work, a six-minute window: worker-a (a lead), worker-b, worker-c and worker-e from their own logs,
 * three more up with nothing logged; worker-a's clips from main.timing.jsonl. */
export const NOON: Case = {
  logs: [NOON_LOG("worker-a", "67fa7153-ca67-4183-9858-23596d3cd348"), NOON_LOG("worker-b", "a2c5fad5-794c-46e8-836c-a0336fe7b814"),
    NOON_LOG("worker-c", "67a2b42a-f031-4114-ad49-226002d246bf"), NOON_LOG("worker-e", "e5d643db-d80e-4cc8-9925-f5133e312528")],
  lanes: ["worker-a", "worker-b", "worker-c", "worker-d", "worker-e", "worker-f", "worker-j"], leads: ["worker-a", "worker-d"],
  herdr: { "worker-a": "working", "worker-b": "working", "worker-c": "working", "worker-e": "working", "worker-d": "idle", "worker-f": "idle", "worker-j": "idle" },
  clips: { "worker-a": [["2020-03-01T02:15:14.799Z", "2020-03-01T02:15:37.929Z"], ["2020-03-01T02:16:31.014Z", "2020-03-01T02:16:43.800Z"],
    ["2020-03-01T02:17:06.315Z", "2020-03-01T02:17:13.579Z"], ["2020-03-01T02:17:31.410Z", "2020-03-01T02:17:34.317Z"], ["2020-03-01T02:20:38.344Z", "2020-03-01T02:20:50.764Z"],
    ["2020-03-01T02:20:54.958Z", "2020-03-01T02:20:59.526Z"], ["2020-03-01T02:21:52.957Z", "2020-03-01T02:22:03.397Z"], ["2020-03-01T02:22:25.459Z", "2020-03-01T02:22:33.765Z"]]
    .map(([a, b]) => [at(a), at(b)] as [number, number]) },
  from: at("2020-03-01T02:15:59Z"), to: at("2020-03-01T02:21:59Z"),
};

const MEETING_LOG = (who: string, dir: string, id: string) => ({ lane: who, file: join(FIX, "meeting-logs", "projects", dir, `${id}.jsonl`) });
const spans = (s: [string, string][]) => s.map(([a, b]) => [at(`2020-03-01T${a}Z`), at(`2020-03-01T${b}Z`)] as [number, number]);
/** The lead's briefs to worker-b, a nine-minute window (a pair meeting takes a running pose together): worker-a (the lead),
 * worker-b and worker-c from their own logs, worker-a's clips, and the user's words to it, made up (below). */
export const MEETINGS: Case = {
  logs: [MEETING_LOG("worker-a", "lead", "67fa7153-ca67-4183-9858-23596d3cd348"), MEETING_LOG("worker-b", "briefed", "e5d643db-d80e-4cc8-9925-f5133e312528"),
    MEETING_LOG("worker-c", "coordinator", "a2c5fad5-794c-46e8-836c-a0336fe7b814")],
  lanes: ["worker-a", "worker-b", "worker-c"], leads: ["worker-a"],
  clips: { "worker-a": spans([["09:03:38.210", "09:03:54.095"], ["09:04:20.945", "09:04:40.669"], ["09:08:50.712", "09:09:04.783"], ["09:09:47.103", "09:10:04.330"],
    ["09:10:22.759", "09:10:53.945"], ["09:10:52.648", "09:11:08.762"]]) },
  // (the user's speaking to the lead, MADE UP: seven turns, each from a five-second mark for 3 s, in the order the tests need
  // against the clips and the logs (the third after the second clip, the fifth after the third), and the last two overlapping
  // the fifth clip as the radio tests need; no recorded duration or pause is kept)
  dictation: { lane: "worker-a", spans: spans([["09:03:10", "09:03:13"], ["09:03:55", "09:03:58"], ["09:04:45", "09:04:48"],
    ["09:05:05", "09:05:08"], ["09:09:15", "09:09:18"], ["09:10:10", "09:10:25"], ["09:10:35", "09:10:38"]]) },
  from: at("2020-03-01T09:02:59Z"), to: at("2020-03-01T09:10:29Z"),
};

/** A WALK AT EACH EXTREME, for a page to play (the private meeting-pose check's extremes): the nineteen-floors fleet, a document a
 * second as the live server answers it. The longest climb between floors (repo-01, the top, to `$ commands`, the bottom, and
 * back), the shortest walk (git to npm on `$ commands`, one station's width), another climb, and the longest of all: an agent
 * gone idle past the grace from high up to the cafe, one going off from high up to the bunks. */
export function extremes(): World[] {
  const base = (JSON.parse(readFileSync(join(FIX, "..", "..", "web", "fixtures", "agents", "nineteen-floors.json"), "utf8")) as AgentState[])[0];
  const T = base.t, lanes = base.agents.map((a) => a.lane);
  const cmd = (command: string, t: number) => ({ tool: "Bash", target: null, repo: null, note: null, command, sub: null, op: null, t });
  const edit = (repo: string, t: number) => ({ tool: "Edit", target: `D:/work/${repo}/src/main.ts`, repo, note: null, command: null, sub: null, op: "write" as const, t });
  const moves: [number, string, (t: number) => Partial<AgentState["agents"][number]>][] = [
    // (each one's earlier call still in its `recent`, as in a real document: its floor stays in the building)
    [10, "worker-a", (t) => ({ doing: cmd("npm", t), recent: [cmd("npm", t), edit("repo-01", T)] })],
    [18, "worker-a", (t) => ({ doing: edit("repo-01", t), recent: [edit("repo-01", t), cmd("npm", t - 8)] })],
    [24, "worker-b", (t) => ({ doing: null, recent: [edit("repo-02", T)], activity: "idle", since: t })],
    [26, "worker-q", (t) => ({ doing: cmd("npm", t), recent: [cmd("npm", t), cmd("git", T)] })],
    [32, "worker-c", (t) => ({ doing: cmd("gh", t), recent: [cmd("gh", t), edit("repo-03", T)] })],
    [48, "worker-e", () => ({ up: false, activity: "idle", doing: null, recent: [edit("repo-05", T)] })],
  ];
  const now = new Map(base.agents.map((a) => [a.lane, { ...a, recent: a.doing ? [{ ...a.doing, t: T }] : [], doing: a.doing ? { ...a.doing, t: T } : null }]));
  const mem = newWorldMemory(), heard = new Map<string, number>(), served: Served = new Map(), out: World[] = [];
  for (let i = 0; i <= 56; i++) {
    const t = T + i;
    for (const [at, lane, r] of moves) if (at === i) now.set(lane, { ...now.get(lane)!, ...r(t) });
    const w = step(mem, { t, agents: [...now.values()] }, lanes);
    for (let k = 0; k < 4; k++) { const f = t + 0.5 + k / 4; out.push({ ...withVoice(w, mem, null, f, heard, served), t: f }); }
  }
  return out;
}

export interface Frame { t: number; w: World; doc: boolean; state: AgentState }
/** The case from `from` + `phase` to `to` (or `until`): each document's world (`doc: true`), and `hz` folds a second after
 * each (`doc: false`, the world as the live `/world` answers then; its `t` is the moment it answers, for a page to play),
 * each answered `lag` seconds after its document. */
export function replay(c: Case, phase = 0, hz = 4, until = c.to, lag = 0, peekHz = 0): { frames: Frame[]; mem: WorldMemory } {
  const sessions: Session[] = c.logs.map(() => newSession("/logs/x.jsonl"));
  const logs = c.logs.map((l) => timed(l.file)), next = logs.map(() => 0);
  const voiceAt = (t: number): Voice => {
    const speakers = Object.entries(c.clips).filter(([, spans]) => spans.some(([a, b]) => t >= a && t < b)).map(([l]) => l);
    const heSpeaks = !!c.dictation?.spans.some(([a, b]) => t >= a && t < b);
    return { live: heSpeaks ? c.dictation!.lane : null, heSpeaks, speakers, leads: c.leads };
  };
  let mem = newWorldMemory(), heard = new Map<string, number>(), served: Served = new Map(), restarted = false;
  const frames: Frame[] = [];
  let prev: AgentState | null = null;
  for (let t = c.from + phase; t <= until + 1e-6; t++) {
    logs.forEach((log, i) => { while (next[i] < log.length && log[next[i]].t <= t) readLine(sessions[i], log[next[i]++].line, t); });
    const v = voiceAt(t);
    const lane_states = Object.fromEntries(v.speakers.map((l) => [l, "speaking"]));
    const bridge = parseBridge({ lanes: c.lanes, liaisons: Object.fromEntries(c.leads.map((l) => [l, []])), lane_states, lane: v.live, user_speaking: v.heSpeaks });
    prev = gather({ now: t, sessions, herdr: c.herdr ?? Object.fromEntries(c.lanes.map((l) => [l, "working"])), bridge, prev, files });
    // (the server restarted: everything of the world's is gone, the gatherer runs on apart, and the pages still open keep theirs)
    if (c.restart !== undefined && !restarted && t >= c.restart) { restarted = true; mem = newWorldMemory(); heard = new Map(); served = new Map(); }
    const w = step(mem, prev, c.lanes);
    // (`lag`: how late each document is answered, as on the machine, where the server steps the gatherer's file when asked)
    // (`peekHz`: an observer's `?peek=1` reads too, spread over the document's second, in time order with the page's, so with a
    // `lag` the first come ahead of the page's first; their answers thrown away)
    const reads = [...Array.from({ length: hz }, (_, k) => ({ f: t + lag + k / hz, peek: false, k })),
                   ...Array.from({ length: peekHz }, (_, k) => ({ f: t + (k + 0.5) / peekHz, peek: true, k }))]
      .sort((a, b) => a.f - b.f || (a.peek ? -1 : 1));
    for (const r of reads) {
      if (r.peek) { withVoice(w, mem, voiceAt(r.f), r.f, heard, served, true); continue; }
      frames.push({ t: r.f, w: { ...withVoice(w, mem, voiceAt(r.f), r.f, heard, served), t: r.f }, doc: r.k === 0, state: prev });
    }
  }
  return { frames, mem };
}
