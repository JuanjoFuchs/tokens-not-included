// WHO TALKS TO WHOM (JJ: "I would like the animation to follow reality" · "If you are telling an agent something,
// then the animation should show you speaking and the other agent listening. The opposite as well and so on. And if there is
// back and forth, there'll be back and forth."). At the transform's seam: agent-state documents in, each world's `talks` out.
// Every expected sequence is worked by hand from those words: a brief has one sender, a reply is its own turn the other way.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AgentRecord, AgentState, Briefing } from "../src/server/agents";
import type { Voice } from "../src/server/reader";
import { newWorldMemory, step, withVoice, type World } from "../src/server/world";
import { parseWorld } from "../src/web/world";

const FIXTURES = join(__dirname, "..", "web", "fixtures");
const T = 1584781200;
const edit = (file: string, t: number) => ({ tool: "Edit", target: `D:/work/shop/src/${file}`, repo: "shop", note: null, command: null, sub: null, op: "write" as const, t });
const rec = (lane: string, file: string, briefing: Briefing | null, t: number): AgentRecord =>
  ({ lane, up: true, lead: null, leads: false, activity: "working", since: T - 60, doing: edit(file, t - 0.5), recent: [], voice: null, briefing, jobs: [] });

const to = (who: string, t0: number, said = t0): Briefing => ({ with: who, dir: "to", t: t0, said });
const from = (who: string, t0: number): Briefing => ({ with: who, dir: "from", t: t0 });

/** Documents a second apart from T+`first` to T+`last`, each agent's briefing at that time from `at`. */
function docs(first: number, last: number, at: (t: number) => { a: Briefing | null; b: Briefing | null }): AgentState[] {
  const out: AgentState[] = [];
  for (let i = first; i <= last; i++) {
    const t = T + i, { a, b } = at(i);
    out.push({ t, agents: [rec("worker-a", "a.ts", a, t), rec("worker-b", "b.ts", b, t)] });
  }
  return out;
}
/** Who talks in each document of a meeting, run together: `A` and `B`, `-` with no meeting. */
function talkers(ds: AgentState[]): string {
  const mem = newWorldMemory();
  return ds.map((d) => {
    const w = step(mem, d), act = (l: string) => w.agents.find((x) => x.lane === l)!.action;
    const [a, b] = [act("worker-a"), act("worker-b")];
    if (a?.kind !== "meeting" || b?.kind !== "meeting") return "-";
    if (a.talks === b.talks) throw new Error(`document ${d.t - T}: ${a.talks ? "both" : "neither"} talking`);
    return a.talks ? "A" : "B";
  }).join("");
}
/** The same with the runs collapsed: the turns as they came. */
const turns = (s: string) => s.replace(/-/g, "").replace(/(.)\1+/g, "$1");

describe("a brief has one sender (JJ)", () => {
  it("one brief: the sender talks and the one briefed listens, for the whole meeting, no alternating", () => {
    const s = talkers(docs(0, 20, (i) => (i >= 1 ? { a: to("worker-b", T + 1), b: from("worker-a", T + 1) } : { a: null, b: null })));
    expect(s).toContain("A");
    expect(s).not.toContain("B");
  });
  it("a second line the same way changes nothing", () => {
    const s = talkers(docs(0, 20, (i) => (i >= 1 ? { a: to("worker-b", T + 1, i >= 6 ? T + 6 : T + 1), b: from("worker-a", T + 1) } : { a: null, b: null })));
    expect(turns(s)).toBe("A");
  });
  it("the other way round, the other one talks", () => {
    const s = talkers(docs(0, 20, (i) => (i >= 1 ? { a: from("worker-b", T + 1), b: to("worker-a", T + 1) } : { a: null, b: null })));
    expect(turns(s)).toBe("B");
  });
});

describe("a reply is its own turn in the other direction", () => {
  const reply = (at: number) => (i: number) => (i < 1 ? { a: null, b: null } : { a: to("worker-b", T + 1), b: i >= at ? to("worker-a", T + at) : from("worker-a", T + 1) });

  it("drawn after the sender's own turn: A, then B", () => {
    const s = talkers(docs(0, 20, reply(9)));
    expect(turns(s)).toBe("AB");
    // (the reply is said at T+9, and isn't drawn before it)
    expect(s.indexOf("B")).toBeGreaterThanOrEqual(9);
  });
  it("said before the walker has even arrived: the sender's turn still plays first, nothing lost", () => {
    expect(turns(talkers(docs(0, 20, reply(2))))).toBe("AB");
  });
  it("back and forth is back and forth, in the order said: A, B, A, by the newest line, not the newest start", () => {
    // worker-a's lines at T+1 and T+14 are one burst, its start still T+1; worker-b's one line at T+9 has the later start
    const s = talkers(docs(0, 26, (i) => (i < 1 ? { a: null, b: null } : { a: to("worker-b", T + 1, i >= 14 ? T + 14 : T + 1), b: i >= 9 ? to("worker-a", T + 9) : from("worker-a", T + 1) })));
    expect(turns(s)).toBe("ABA");
  });
  it("each side gets at least a turn's worth of documents, however fast the lines come", () => {
    const s = talkers(docs(0, 26, (i) => (i < 1 ? { a: null, b: null } : { a: to("worker-b", T + 1, i >= 3 ? T + 3 : T + 1), b: i >= 2 ? to("worker-a", T + 2) : from("worker-a", T + 1) }))).replace(/-/g, "");
    const runs = s.match(/(.)\1*/g)!;
    expect(runs.map((r) => r[0]).join("")).toBe("ABA");
    // 2.4 s a turn at a document a second: 2 at the least, the last running on
    for (const r of runs) expect(r.length).toBeGreaterThanOrEqual(2);
  });
  it("first seen with its reply already said, both turns play, the first briefer's first", () => {
    // (a server's or a gatherer's late look: the two lines in the one document)
    expect(turns(talkers(docs(0, 20, (i) => (i < 1 ? { a: null, b: null } : { a: to("worker-b", T), b: to("worker-a", T + 0.5) }))))).toBe("AB");
  });
  it("work that followed waits until every turn said has played", () => {
    // A, B, A said by T+3, the one briefed busy after: three turns of 2.4 s together, past the meeting's own 4.8 s
    const ds = docs(0, 26, (i) => (i < 1 ? { a: null, b: null } : { a: to("worker-b", T + 1, i >= 3 ? T + 3 : T + 1), b: i >= 2 ? to("worker-a", T + 2) : from("worker-a", T + 1) }));
    for (const d of ds) if (d.t - T >= 4) d.agents[1].doing = edit("busy.ts", T + 3.5);
    expect(turns(talkers(ds))).toBe("ABA");
  });
  it("after the meeting has played out, the reply is a new meeting, the replier walking to the other", () => {
    // worker-b's work after the brief ends the meeting at its 4.8 s together; its reply comes well after that, within MEET_S
    const ds = docs(0, 30, (i) => (i < 1 ? { a: null, b: null } : { a: to("worker-b", T + 1), b: i >= 18 ? to("worker-a", T + 18) : from("worker-a", T + 1) }));
    // (two calls: more would queue ahead of the reply, in the order they started, FR2, and push it past the end of this run)
    for (const d of ds) if (d.t - T === 3 || d.t - T === 4) d.agents[1].doing = edit(`b${d.t - T}.ts`, d.t - 0.5);
    const mem = newWorldMemory();
    const worlds: World[] = ds.map((d) => step(mem, d));
    const of = (w: World, l: string) => w.agents.find((a) => a.lane === l)!.action;
    const gap = worlds.findIndex((w, i) => i > 3 && !of(w, "worker-a"));
    expect(gap, "the first meeting ends before the reply").toBeLessThan(18);
    const second = worlds.findIndex((w, i) => i >= 18 && of(w, "worker-b")?.kind === "meeting");
    expect(second).toBeGreaterThanOrEqual(18);
    expect(of(worlds[second], "worker-b")).toMatchObject({ side: 0, talks: true, with: "worker-a", since: T + 18 });
    expect(of(worlds[second], "worker-a")).toMatchObject({ side: 1, talks: false, with: "worker-b", since: T + 18 });
  });
});

describe("every world says one speaker", () => {
  const NAMES = readdirSync(join(FIXTURES, "agents")).map((f) => f.replace(/\.json$/, "")).sort();
  for (const name of NAMES) it(`${name}, under each document's own voice too`, () => {
    const mem = newWorldMemory();
    for (const d of JSON.parse(readFileSync(join(FIXTURES, "agents", `${name}.json`), "utf8")) as AgentState[]) {
      const w = step(mem, d), live = d.agents.find((a) => a.voice === "listening")?.lane ?? null;
      const v: Voice = { live, heSpeaks: live !== null, speakers: d.agents.filter((a) => a.voice === "speaking").map((a) => a.lane), leads: d.agents.filter((a) => a.leads).map((a) => a.lane) };
      for (const x of [w, withVoice(w, mem, v)]) for (const a of x.agents) {
        if (a.action?.kind !== "meeting") continue;
        const with_ = a.action.with, o = x.agents.find((y) => y.lane === with_)!.action;
        expect(o?.kind === "meeting" && o.talks !== a.action.talks, `${name} ${d.t - T}: ${a.lane}`).toBe(true);
      }
    }
  });
});

describe("the page's loader", () => {
  const world = (a: boolean, b: boolean) => ({ t: T, floors: [], beds: 2, agents: [
    { lane: "worker-a", color: "#111", at: "cafe", since: T, arrive: T, action: { kind: "meeting", with: "worker-b", side: 0, since: T, talks: a }, hold: false, waiting: false, thinking: false, context: null },
    { lane: "worker-b", color: "#222", at: "cafe", since: T, arrive: T, action: { kind: "meeting", with: "worker-a", side: 1, since: T, talks: b }, hold: false, waiting: false, thinking: false, context: null },
  ] });
  it("takes a meeting with one speaker", () => { expect(() => parseWorld(world(true, false))).not.toThrow(); });
  it("refuses a meeting with two speakers or none", () => {
    expect(() => parseWorld(world(true, true))).toThrow(/meeting/);
    expect(() => parseWorld(world(false, false))).toThrow(/meeting/);
  });
});
