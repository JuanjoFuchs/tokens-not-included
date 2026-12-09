// A BRIEF IS DRAWN AS A MEETING, NOT A RUN (JJ: "Whenever you talk to another agent, you assume a running pose,
// together with the other agent you're talking to. Why?"). The briefed agent was working, so its calls after the brief cut
// the meeting at the 3 s minimum, and, counted as waiting, capped it there too; the walker spent those 3 s walking, and a
// clip of the briefer's own sent it back first (FR4). The page drew both in their run cells and never in the meeting.
//
// The input is tests/fixtures/meeting-logs: the lead's (worker-a), the briefed agent's (worker-b) and the coordinator's
// (worker-c) session logs, a nine-minute window, cut and scrubbed by the private fixture scrubber, with Command Bridge's own
// timings of the lead's clips and of the user's words to it (main.timing.jsonl), replayed a document a second through `gather` and
// `step`, the whole roster (23, the rest asleep) given. What each test expects is read off those timings, never the transform.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { gather, parseBridge, type AgentState } from "../src/server/agents";
import { newSession, readLine, type Session } from "../src/server/reader";
import { MEET_MIN_S, newQueue, tick, type Call, type Source } from "../src/server/queue";
import { moveS, newWorldMemory, step, type Spot, type World } from "../src/server/world";
import { MEETINGS, replay as served } from "./replays";

const DIR = join(__dirname, "fixtures", "meeting-logs", "projects");
const LOGS = [join(DIR, "lead", "67fa7153-ca67-4183-9858-23596d3cd348.jsonl"), join(DIR, "briefed", "e5d643db-d80e-4cc8-9925-f5133e312528.jsonl"),
  join(DIR, "coordinator", "a2c5fad5-794c-46e8-836c-a0336fe7b814.jsonl")];
const at = (iso: string) => Date.parse(iso) / 1000;
/** A log's records with the time each was written by: its own timestamp, or the last one before it. */
function timed(file: string) {
  let t = -Infinity;
  return readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => {
    const ts = JSON.parse(line).timestamp;
    if (ts) t = Math.max(t, Date.parse(ts) / 1000);
    return { t, line };
  });
}
const RECS = LOGS.map(timed);
const files = (p: string) => { const m = /^[A-Za-z]:\/[^/]+\/dev\/([^/]+)\/./.exec(p.replace(/\\/g, "/")); return { repo: m ? m[1] : null, note: null }; };
const ROSTER = "abcdefghijklmnopqrstuvw".split("").map((c) => `worker-${c}`);
// the case's own spans (tests/replays.ts MEETINGS): the lead's clips (first streamed chunk to `played`) and the user's words to it
const CLIPS = MEETINGS.clips["worker-a"], HIS = MEETINGS.dictation!.spans;
const within = (t: number, s: number[][]) => s.some(([a, b]) => t >= a && t < b);
// the fleet then: the lead (its liaison the briefed one), the briefed one and the coordinator up; the user speaks to the lead
const bridgeAt = (t: number) => parseBridge({ lanes: ["worker-a", "worker-b", "worker-c"], liaisons: { "worker-a": ["worker-b"] }, lane: "worker-a",
  lane_states: within(t, CLIPS) ? { "worker-a": "speaking" } : {}, user_speaking: within(t, HIS) });
const herdr = { "worker-a": "working", "worker-b": "working", "worker-c": "working" };

/** A document a second from `from` + `phase` to `to`, each from the records written by then, and the world after each. */
function replay(from: number, to: number, phase: number) {
  const sessions: Session[] = LOGS.map((_, i) => newSession(`/logs/${i}.jsonl`));
  const next = LOGS.map(() => 0), mem = newWorldMemory(), out: { t: number; w: World }[] = [];
  let prev: AgentState | null = null;
  for (let t = from + phase; t <= to + 1e-6; t++) {
    RECS.forEach((log, i) => { while (next[i] < log.length && log[next[i]].t <= t) readLine(sessions[i], log[next[i]++].line, t); });
    prev = gather({ now: t, sessions, herdr, bridge: bridgeAt(t), prev, files });
    out.push({ t, w: step(mem, prev, ROSTER) });
  }
  return out;
}
const meeting = (w: World) => {
  const a = w.agents.find((x) => x.lane === "worker-a")!.action, b = w.agents.find((x) => x.lane === "worker-b")!.action;
  return a?.kind === "meeting" && a.with === "worker-b" && b?.kind === "meeting" && b.with === "worker-a";
};

describe("the lead's briefs to a working agent", () => {
  // The lead's clip interrupted each brief within a second (FR4); once it played, the brief, still running, resumes, its
  // walker walks to the host (the world's `arrive`, which the page walks to meet) and the pair stays together 4.8 s while
  // the briefed agent works, unless the user's words to the lead put the radio first again sooner
  // (each brief from its clip's end to the user's next words: the second clip and the third words, the third clip and the fifth)
  for (const [what, start, words] of [["the first brief", CLIPS[1][1], HIS[2][0]], ["the second brief", CLIPS[2][1], HIS[4][0]]] as const) {
    for (const p of [0, 0.3, 0.6, 0.9]) it(`${what}: a meeting from the clip's end until together 4.8 s past the walker's arrival, or the user's next words, phase ${p}`, () => {
      const out = replay(at("2020-03-01T09:02:29Z"), at("2020-03-01T09:09:29Z"), p);
      const first = out.find(({ t, w }) => t >= start && meeting(w));
      expect(first, "the meeting resumes after the clip").toBeDefined();
      const arrive = first!.w.agents.find((a) => a.lane === "worker-a")!.arrive;
      const end = Math.min(words, Math.max(arrive, first!.t) + MEET_MIN_S);
      const docs = out.filter(({ t }) => t >= first!.t && t < end);
      expect(docs.filter(({ w }) => !meeting(w)).map(({ t }) => new Date(t * 1000).toISOString().slice(11, 22))).toEqual([]);
      // and the walker arrives while it is still a meeting: the pair is drawn together
      expect(out.some(({ t, w }) => t >= arrive && t < words && meeting(w)), `arrive ${arrive - start}`).toBe(true);
    });
  }
});

// EVERY WALK THE PAGE MAKES IS ONE THE WORLD TIMED: replayed as the live `/world` answers (a document a second, the fold four
// times a second, tests/replays.ts), whenever a meeting's walker sets off (its meeting begins, or a radio ends it) it is given
// an arrival still ahead. Untimed (an arrival already past), the page walks at its own run and arrives seconds after the world
// says (once the walker, given an arrival 199 s gone, was still walking 7.75 s on)
describe("the meeting walks the world serves are timed (MEETINGS)", () => {
  for (const p of [0, 0.5]) it(`no walker sets off with its arrival already past, phase ${p}`, () => {
    const { frames } = served({ ...MEETINGS, from: at("2020-03-01T09:03:59Z") }, p, 4, at("2020-03-01T09:10:29Z"), 0.5);
    const stale: string[] = [];
    let was: string | null = null;
    for (const { t, w } of frames) {
      // (one the user's words find there stays by its host, `beside`, and sets off nowhere: JJ)
      const a = w.agents.find((x) => x.lane === "worker-a")!, now = a.action?.kind === "meeting" && a.action.side === 0 ? a.action.with : a.beside ?? null;
      if (now !== was && a.arrive <= t) stale.push(`${new Date(t * 1000).toISOString().slice(14, 22)} ${was ?? "-"} -> ${now ?? "-"}: arrive ${(a.arrive - t).toFixed(2)}`);
      was = now;
    }
    expect(stale).toEqual([]);
  });
  // the page chooses the walker's spot only once its host has arrived, so the walker can't set off before then: a walk timed
  // from the document was over before the page began it (the second brief, current as the briefed one moved)
  for (const p of [0, 0.5]) it(`no walker is due at its host before the host is there, phase ${p}`, () => {
    const { frames } = served({ ...MEETINGS, from: at("2020-03-01T09:03:59Z") }, p, 4, at("2020-03-01T09:10:29Z"), 0.5);
    const early: string[] = [];
    let was: string | null = null;
    for (const { t, w } of frames) {
      const a = w.agents.find((x) => x.lane === "worker-a")!, now = a.action?.kind === "meeting" && a.action.side === 0 ? a.action.with : null;
      const host = now ? w.agents.find((x) => x.lane === now)! : null;
      if (host && now !== was && a.arrive < host.arrive) early.push(`${new Date(t * 1000).toISOString().slice(14, 22)} -> ${now}: walker due ${(a.arrive - t).toFixed(2)}, host ${(host.arrive - t).toFixed(2)}`);
      was = now;
    }
    expect(early).toEqual([]);
  });
});

// THE WORLD'S PACE AGAINST THE PAGE'S WAY: every pair of stations the page laid out (measured, tests/fixtures/
// page-spots-nineteen-floors.json), the world's time for the move at least the page's way at twice its run (2,040 units a
// second, colony.ts: the most a walk not hurried is ever asked), so a walk it starts on time ends on time
describe("the world's walk times against the page's measured way", () => {
  const page = JSON.parse(readFileSync(join(__dirname, "fixtures", "page-spots-nineteen-floors.json"), "utf8")) as { order: string[]; spots: Record<string, { dl: number; y: number; on: string }> };
  const keys = Object.keys(page.spots);
  // the world's terms for a measured place: its floor's place, its side of the ladder, its slot out from it
  const spot = (k: string): Spot => { const s = page.spots[k]; return { level: page.order.indexOf(s.on), side: s.dl < 0 ? 1 : 0, out: Math.round((Math.abs(s.dl) - 39) / 300) }; };
  const way = (a: string, b: string) => {
    const p = page.spots[a], q = page.spots[b];
    return (p.on === q.on && Math.sign(p.dl) === Math.sign(q.dl) ? Math.abs(p.dl - q.dl) : Math.abs(p.dl) + Math.abs(q.dl)) + Math.abs(p.y - q.y);
  };
  it("measured: slots 300 units apart from 339, floors 389 apart (the constants the world's pace is read from)", () => {
    expect(new Set(keys.map((k) => (Math.abs(page.spots[k].dl) - 39) % 300))).toEqual(new Set([0]));
    const ys = [...new Set(keys.map((k) => page.spots[k].y))].sort((x, y) => x - y);
    expect(new Set(ys.slice(1).map((y, i) => Math.round(y - ys[i])))).toEqual(new Set([389]));
  });
  it("gives every move at least the page's way at twice its run", () => {
    const short: string[] = [];
    for (const a of keys) for (const b of keys) {
      const place = (k: string) => ({ floor: page.spots[k].on, station: k, pose: "vwrite" });
      const s = moveS(place(a), place(b), (x) => spot((x as { station: string }).station));
      if (a !== b && s < way(a, b) / 2040) short.push(`${a} -> ${b}: ${s} s for ${way(a, b)} units`);
    }
    expect(short).toEqual([]);
  });
});

// The queue itself (`tick`), at the seam where the cause sits: a meeting, the briefed agent's calls after it, the briefer's
const T = 1582957959;
const MEET: Source = { kind: "meeting", from: "worker-a", to: "worker-b", t0: T };
const call = (lane: string, n: number, t0: number): Call => ({ kind: "call", lane, id: `${lane}|${n}`, t0, place: `p${n}`, at: { n } });
const both = (r: ReturnType<typeof tick>) => r.actions.get("worker-a")?.kind === "meeting" && r.actions.get("worker-b")?.kind === "meeting";
/** The meeting's lanes a document a second from T+1 to T+`to`, the brief running throughout, `calls(t)` offered, the walker
 * there at `there`. */
function play(to: number, calls: (t: number) => Call[], there = T + 3) {
  const q = newQueue(), out: { t: number; meeting: boolean; b: string | null }[] = [];
  for (let t = T + 1; t <= T + to; t++) {
    const r = tick(q, t, [MEET], calls(t), (l) => (l === "worker-a" ? there : -Infinity));
    out.push({ t: t - T, meeting: both(r), b: r.calls.get("worker-b")?.place ?? null });
  }
  return out;
}

describe("a meeting with the briefed agent's work behind it (tick)", () => {
  it("is a turn each together, 4.8 s (the page's turns are 2.4 s)", () => expect(MEET_MIN_S).toBe(4.8));
  it("plays until the pair has been together 4.8 s though the briefed one makes a call every second, then its calls in order", () => {
    const out = play(12, (t) => (t - T >= 2 ? [call("worker-b", t - T, t - 0.5)] : []));
    // current from T+1, the walker there at T+3: together 5 s by T+8, so T+1 to T+7 the meeting, then the call made at T+1.5
    expect(out.map((o) => o.meeting)).toEqual([true, true, true, true, true, true, true, false, false, false, false, false]);
    expect(out[7].b).toBe("p2");
  });
  it("counts its time together again after a radio interrupts it (its walker walks to the host again), never the walk", () => {
    const q = newQueue(), got: boolean[] = [];
    for (let t = T + 1; t <= T + 14; t++) {
      const radio: Source[] = t - T >= 3 && t - T < 6 ? [{ kind: "talk", lane: "worker-a" }] : [];
      got.push(both(tick(q, t, [MEET, ...radio], t - T === 2 ? [call("worker-b", 1, t - 0.5)] : [], (l) => (l === "worker-a" ? T + 2 : -Infinity))));
    }
    // there at T+2: together 1 s before the user's radio (T+3 to T+5); current again at T+6, together from there, 5 s by T+11
    expect(got).toEqual([true, true, false, false, false, true, true, true, true, true, false, false, false, false]);
  });
  it("holds the briefer's own next call the same way: the pair together 4.8 s first (the lead's brief)", () => {
    const out = play(10, (t) => (t - T === 2 ? [call("worker-a", 1, t - 0.5)] : []));
    // the walker there at T+3, together 5 s by T+8: the meeting T+1 to T+7, then the briefer's call
    expect(out.map((o) => o.meeting)).toEqual([true, true, true, true, true, true, true, false, false, false]);
  });
  it("lets a call that started before the brief, seen only once the meeting played, cap it like any waiting work (FR3), not take it at 4.8 s", () => {
    const q = newQueue(), got: boolean[] = [];
    // the meeting current from T+1, the walker there at T+2; the briefed one's call started at T-0.4, first seen at T+1.5
    for (let t = T + 1; t <= T + 16; t += 0.5) got.push(both(tick(q, t, [MEET], t === T + 1.5 ? [call("worker-b", 9, T - 0.4)] : [], (l) => (l === "worker-a" ? T + 2 : -Infinity))));
    // with one waiting, its cap is 12 s of play (from T+1, to T+13); it is no work that followed the brief, so never 4.8 s
    expect(got.indexOf(false)).toBe(24);
  });
  // A CALL CUTS A MEETING BEFORE ITS 4.8 S ONLY BY THE CAP (FR3: one that started before the brief, seen after it began), and the
  // cap is of the pair's time together, never the walk (the acceptance: a meeting held 4 s or more is drawn together one turn,
  // 2.4 s). With three waiting the cap is 4 s; counted from the walk's start, a walk of 3.5 s left 0.5 s of it together
  for (const n of [1, 2, 3, 4, 5]) it(`a meeting interrupted by ${n} call(s) seen late, its walker 3.5 s on the way: the pair together a turn first`, () => {
    const q = newQueue(), there = T + 4.5;
    let together = 0, cut = false;
    for (let t = T + 1; t <= T + 40 && !cut; t += 0.25) {
      const late = t === T + 1.25 ? Array.from({ length: n }, (_, i) => call("worker-b", 100 + i, T - 0.5 + i * 0.01)) : [];
      const on = both(tick(q, t, [MEET], late, (l) => (l === "worker-a" ? there : -Infinity)));
      if (on && t >= there) together += 0.25;
      if (!on && t > T + 1) cut = true;
    }
    expect(cut, "the call does take it").toBe(true);
    expect(together).toBeGreaterThanOrEqual(2.4);
  });
  it("waits for a call the briefed one already had running, until its result (FR2: it started first)", () => {
    const q = newQueue(), got: boolean[] = [];
    const long = (open: boolean): Call => ({ ...call("worker-b", 0, T - 4.5), open });
    for (let t = T - 4; t <= T + 8; t++) got.push(both(tick(q, t, t >= T + 1 ? [MEET] : [], [long(t < T + 4)])));
    // the brief at T+1 to T+3 waits on the running call; its result at T+4, the meeting from T+4
    expect(got.slice(5)).toEqual([false, false, false, true, true, true, true, true]);
  });
});
