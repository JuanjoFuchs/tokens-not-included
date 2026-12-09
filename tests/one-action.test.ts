// ONE ACTION AT A TIME PER AGENT, QUEUED (spec 003 AC1-AC3), at the transform's seam: agent-state documents in, the world
// after each out. Every expected sequence below was worked out by hand from FR2-FR5 (written before the queue existed for the
// fixtures' cases), not read off the code.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AgentRecord, AgentState } from "../src/server/agents";
import type { Voice } from "../src/server/reader";
import { newWorldMemory, step, transform, withVoice, type World } from "../src/server/world";

const FIXTURES = join(__dirname, "..", "web", "fixtures");
const load = <T>(layer: string, name: string): T => JSON.parse(readFileSync(join(FIXTURES, layer, `${name}.json`), "utf8"));
const NAMES = readdirSync(join(FIXTURES, "agents")).map((f) => f.replace(/\.json$/, "")).sort();
const T = 1584781200;

const rec = (r: Partial<AgentRecord>): AgentRecord => ({ lane: "worker-a", up: true, lead: null, leads: false, activity: "working", since: T - 20, doing: null, recent: [], voice: null, briefing: null, jobs: [], ...r });
const edit = (file: string) => ({ tool: "Edit", target: `D:/work/shop/src/${file}`, repo: "shop", note: null, command: null, sub: null, op: "write" as const, t: T - 1 });

/** What each agent is shown doing, in one word: `meet:<with>:<side>`, talk, listen, hold, or null. */
const shown = (a: World["agents"][number]) => (a.action ? (a.action.kind === "meeting" ? `meet:${a.action.with}:${a.action.side}` : a.action.kind) : a.hold ? "hold" : null);
const actions = (worlds: World[], lane: string) => worlds.map((w) => shown(w.agents.find((a) => a.lane === lane)!));
/** Who an agent's meeting is with, per document. */
const partner = (worlds: World[], lane: string) => worlds.map((w) => { const a = w.agents.find((x) => x.lane === lane)!.action; return a?.kind === "meeting" ? a.with : null; });

/** Every way a world can show an agent doing two things: an action and a held radio, or a meeting the other side doesn't
 * share (it is doing something else, or the two disagree on the meeting). */
function doubled(w: World): string[] {
  const by = new Map(w.agents.map((a) => [a.lane, a]));
  return w.agents.flatMap((a) => {
    if (a.action && a.hold) return [`${a.lane}: ${a.action.kind} while holding its radio`];
    if (a.action?.kind !== "meeting") return [];
    const o = by.get(a.action.with)?.action;
    const same = o?.kind === "meeting" && o.with === a.lane && o.side === 1 - a.action.side && o.since === a.action.since;
    return same ? [] : [`${a.lane}: in a meeting with ${a.action.with}, who is ${o ? (o.kind === "meeting" ? `meeting ${o.with}` : o.kind) : "doing nothing"}`];
  });
}

describe("no agent ever has more than one current action (AC1)", () => {
  it("has the three spec 003 fixtures", () => {
    expect(NAMES).toEqual(expect.arrayContaining(["brief-then-radio", "three-briefs-at-once", "radio-talk-during-a-meeting"]));
  });
  for (const name of NAMES) it(`${name}, at every step and under each document's own voice`, () => {
    const mem = newWorldMemory();
    for (const [i, d] of load<AgentState[]>("agents", name).entries()) {
      const w = step(mem, d), live = d.agents.find((a) => a.voice === "listening")?.lane ?? null;
      const v: Voice = { live, heSpeaks: live !== null, speakers: d.agents.filter((a) => a.voice === "speaking").map((a) => a.lane), leads: d.agents.filter((a) => a.leads).map((a) => a.lane) };
      expect([...doubled(w), ...doubled(withVoice(w, mem, v))], `${name} document ${i}`).toEqual([]);
    }
  });
  it("the check sees a doubled world", () => {
    const [w] = load<World[]>("world", "brief-then-radio").slice(1, 2);
    const b = w.agents.find((a) => a.lane === "worker-b")!;
    expect(doubled({ ...w, agents: w.agents.map((a) => (a === b ? { ...a, action: { kind: "listen" as const } } : a)) })).toEqual(["worker-a: in a meeting with worker-b, who is listen"]);
    expect(doubled({ ...w, agents: w.agents.map((a) => (a === b ? { ...a, hold: true } : a)) })).toEqual(["worker-b: meeting while holding its radio"]);
  });
});

describe("brief then radio (AC2, FR2-FR4)", () => {
  // worker-a briefs worker-b (a lead) from T+2; JJ speaks to worker-b from T+5 to T+9; the brief ends by T+14
  const worlds = () => transform(load<AgentState[]>("agents", "brief-then-radio"));
  it("plays the listen first, the moment the user speaks, and the brief after while it still runs", () => {
    const w = worlds();
    expect(w.map((x) => x.t - T)).toEqual([0, 3, 5, 8, 9, 12, 14]);
    // (at its own read before and after: a foreground call outranks the held radio, JJ)
    expect(actions(w, "worker-b")).toEqual([null, "meet:worker-a:1", "listen", "listen", "meet:worker-a:1", "meet:worker-a:1", null]);
    // the briefer isn't held for a meeting the other side can't hold: it waits at its own work
    expect(actions(w, "worker-a")).toEqual([null, "meet:worker-b:0", null, null, "meet:worker-b:0", "meet:worker-b:0", null]);
    expect(w[2].agents[0].at).toEqual({ floor: "shop", station: "shop|o|src/api.ts", pose: "vwrite" });
  });
  it("keeps the meeting's own start when it resumes", () => {
    expect(worlds()[4].agents[0].action).toEqual({ kind: "meeting", with: "worker-b", side: 0, since: T + 2, talks: true });
  });
  it("doesn't resume a meeting whose brief ended while the radio played (radio talk during a meeting)", () => {
    // worker-a (a lead) briefs worker-b from T+2; its clip plays from T+5 to T+11; the brief ends by T+8
    const w = transform(load<AgentState[]>("agents", "radio-talk-during-a-meeting"));
    // editing api.ts either side; at T+5 it is walking back from worker-b (the world's walk, there at T+6, hurried to T+5.25
    // by the clip), so its talk waits for the next document (JJ: never talking on the move)
    expect(actions(w, "worker-a")).toEqual([null, "meet:worker-b:0", null, "talk", null]);
    expect(actions(w, "worker-b")).toEqual([null, "meet:worker-a:1", null, null, null]);
  });
  it("never cuts its radio short for a meeting waiting behind it", () => {
    // (their edits seen late, T - 5, so no call of theirs is queued: only the radio and the meeting are)
    const talk = (t: number, voice: AgentRecord["voice"], brief: boolean): AgentState => ({ t, agents: [
      rec({ leads: true, voice, doing: { ...edit("api.ts"), t: T - 5 } }),
      rec({ lane: "worker-b", doing: { ...edit("cart.ts"), t: T - 5 }, briefing: brief ? { with: "worker-a", dir: "to", t: T } : null })] });
    const w = transform([talk(T, "speaking", true), talk(T + 10, "speaking", true), talk(T + 20, "speaking", true), talk(T + 25, null, true)]);
    expect(actions(w, "worker-a")).toEqual(["talk", "talk", "talk", "meet:worker-b:1"]);
  });
  it("shows a radio within a second, between documents: the live world's fold puts it first, and hands the meeting back", () => {
    const mem = newWorldMemory(), docs = load<AgentState[]>("agents", "brief-then-radio");
    const V = (v: Partial<Voice>): Voice => ({ live: null, speakers: [], heSpeaks: false, leads: ["worker-b"], ...v });
    step(mem, docs[0]);
    const meeting = step(mem, docs[1]), before = structuredClone(mem);
    expect(withVoice(meeting, mem, V({ live: "worker-b", heSpeaks: true })).agents.map(shown)).toEqual([null, "listen"]);
    expect(mem).toEqual(before);   // a fold is a look, never a step: the next document queues for real
    const listening = step(mem, docs[2]);
    expect(withVoice(listening, mem, V({})).agents.map(shown)).toEqual(["meet:worker-b:0", "meet:worker-a:1"]);
    expect(listening.agents.map(shown)).toEqual([null, "listen"]);   // (the memory the fold was given is unchanged)
  });
});

describe("three briefs at once (AC3, FR3)", () => {
  it("plays them one after another, each at most max(3 s, 12 s / N) with N waiting", () => {
    // worker-a, -b and -c brief worker-d from T+1, T+2 and T+3, all running until T+24; a document every 3 s
    const w = transform(load<AgentState[]>("agents", "three-briefs-at-once"));
    expect(w.map((x) => x.t - T)).toEqual([0, 3, 6, 9, 12, 15, 18, 21, 24, 27]);
    // a: 2 waiting, 6 s (T+3 to T+9); b: 1 waiting, 12 s (T+9 to T+21); c: none waiting, its natural length, until its brief ends
    expect(partner(w, "worker-d")).toEqual([null, "worker-a", "worker-a", "worker-b", "worker-b", "worker-b", "worker-b", "worker-c", "worker-c", null]);
    // the two waiting are held by nothing: each at its own work, doing no action
    expect(actions(w, "worker-c").slice(1, 7)).toEqual([null, null, null, null, null, null]);
  });
  const briefs = (n: number, until: number, end: number) => {
    const lanes = Array.from({ length: n }, (_, i) => `worker-${"abcdefgh"[i]}`);
    const docs: AgentState[] = [];
    for (let t = T + n; t <= end; t += 0.5) docs.push({ t, agents: [rec({ lane: "worker-z", doing: edit("db.ts") }),
      ...lanes.map((l, i) => rec({ lane: l, doing: edit(`f${i}.ts`), briefing: t <= until ? { with: "worker-z", dir: "to", t: T + 1 + i } : null }))] });
    return transform(docs);
  };
  it("never plays one shorter than 3 s, however long the queue", () => {
    // six at once, a document every half second: 5 waiting -> 3 s (12/5 is 2.4), 4 -> 3 s, 3 -> 4 s, 2 -> 6 s, 1 -> 12 s,
    // then the last until the briefs end
    const w = briefs(6, T + 36, T + 37), p = partner(w, "worker-z");
    const starts = p.flatMap((x, i) => (x !== p[i - 1] ? [[w[i].t - T, x]] : []));
    expect(starts).toEqual([[6, "worker-a"], [9, "worker-b"], [12, "worker-c"], [16, "worker-d"], [22, "worker-e"], [34, "worker-f"], [36.5, null]]);
  });
  it("still plays a brief that ended while it waited, for its own length: nothing is lost (Goal 2)", () => {
    // worker-a's brief runs on; worker-b's, from T+2, ends at T+6 while it waits: 4 s, played after worker-a's 12 s
    const docs: AgentState[] = [];
    for (let t = T + 2; t <= T + 22; t++) docs.push({ t, agents: [rec({ lane: "worker-z", doing: edit("db.ts") }),
      rec({ doing: edit("api.ts"), briefing: { with: "worker-z", dir: "to", t: T + 1 } }),
      rec({ lane: "worker-b", doing: edit("cart.ts"), briefing: t < T + 6 ? { with: "worker-z", dir: "to", t: T + 2 } : null })] });
    const w = transform(docs), p = partner(w, "worker-z");
    const starts = p.flatMap((x, i) => (x !== p[i - 1] ? [[w[i].t - T, x]] : []));
    expect(starts).toEqual([[2, "worker-a"], [14, "worker-b"], [18, null]]);
  });
});
