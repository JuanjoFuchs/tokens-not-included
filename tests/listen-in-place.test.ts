// WHAT IT IS REALLY DOING, AND LISTENING WHERE IT STANDS (JJ):
// "I see you all this time just holding the radio as if you're listening to me, but in reality I see you executing other
// things." · "I would like your character to show what's happening in reality." · "I have caught you running as soon as I
// start speaking ... But I thought we had said that you could just listen to me in the spot, there's no need to run
// somewhere." · "foreground commands should always take priority over background ones."
// The two causes, from a lead's stream that minute: (1) a 121 s foreground Bash the gatherer could not name (a for loop of
// greps: no command) left it "in its watch loop", radio held; (2) JJ's speech cut the lead's meeting with a worker it had
// walked to, and the world sent it home first and let it listen once there. Our ruling: JJ,
// "pull it to their ear to listen, wherever they are", coded then for the watch loop only.
import { describe, expect, it } from "vitest";
import type { AgentRecord, AgentState, Doing } from "../src/server/agents";
import type { Voice } from "../src/server/reader";
import { newWorldMemory, step, transform, withVoice, type World } from "../src/server/world";

const T = 1793740000;
const rec = (r: Partial<AgentRecord>): AgentRecord => ({ lane: "worker-a", up: true, lead: null, leads: false, activity: "working", since: T - 20, doing: null, recent: [], voice: null, briefing: null, jobs: [], ...r });
const edit = (file: string, t: number): Doing => ({ tool: "Edit", target: `D:/work/shop/src/${file}`, repo: "shop", note: null, command: null, sub: null, op: "write", t });
const bridge = (sub: string, t: number): Doing => ({ tool: "Bash", target: null, repo: null, note: null, command: "command-bridge", sub, op: null, t });
/** A foreground Bash the gatherer could not name (a lead's for loop of greps): no command, no target. */
const unnamed = (t: number, open: boolean): Doing => ({ tool: "Bash", target: null, repo: null, note: null, command: null, sub: null, op: null, t, open });
const of = (w: World, lane = "worker-a") => w.agents.find((a) => a.lane === lane)!;
const pose = (w: World, lane = "worker-a") => { const at = of(w, lane).at; return typeof at === "object" && "pose" in at ? at.pose : null; };

describe("a foreground call of its own outranks the watch loop, named or not (JJ)", () => {
  // a lead edits api.ts, says something to JJ, then runs a long command no reader can name, still running past AT_MAX_S
  const docs = (open: boolean): AgentState[] => [
    { t: T, agents: [rec({ leads: true, doing: edit("api.ts", T - 1), recent: [edit("api.ts", T - 1)] })] },
    { t: T + 5, agents: [rec({ leads: true, recent: [bridge("say", T + 3), edit("api.ts", T - 1)] })] },
    { t: T + 80, agents: [rec({ leads: true, recent: [unnamed(T + 6, open), bridge("say", T + 3)] })] },
  ];
  it("is drawn at its last real place in a work pose, never holding the radio", () => {
    const w = transform(docs(true))[2];
    expect(of(w).hold).toBe(false);
    expect(of(w).action).toBeNull();
    expect(of(w).at).toMatchObject({ floor: "shop", station: "shop|o|src/api.ts" });
    expect(["stand", "listen"]).not.toContain(pose(w));
  });
  it("and between documents too: the live fold gives a held radio only to a lead with nothing in hand", () => {
    const mem = newWorldMemory();
    let w!: World;
    for (const d of docs(true)) w = step(mem, d);
    const v: Voice = { live: null, heSpeaks: false, speakers: [], leads: ["worker-a"] };
    expect(of(withVoice(w, mem, v)).hold).toBe(false);
  });
  it("once it has returned, the lead whose newest call is Command Bridge's is back in its watch loop, radio held", () => {
    const w = transform(docs(false))[2];
    expect(of(w).hold).toBe(true);
    expect(["stand", "listen"]).toContain(pose(w) ?? "stand");
  });
});

describe("the user speaks to a meeting's walker: it listens where it stands", () => {
  // worker-a (a lead) briefs worker-b from T+2 and walks to it (there by T+4); JJ speaks to worker-a from T+8 to T+11. (A
  // meeting that has played past the queue's cap when the user's radio comes is spent by it, FR3, and isn't picked up again: kept
  // short here, as in brief-then-radio)
  const doc = (t: number, opts: { voice?: AgentRecord["voice"]; brief?: boolean }): AgentState => ({ t, agents: [
    rec({ leads: true, voice: opts.voice ?? null, doing: edit("api.ts", T - 5), recent: [], briefing: opts.brief === false ? null : { with: "worker-b", dir: "to", t: T + 2 } }),
    rec({ lane: "worker-b", doing: edit("cart.ts", T - 5), recent: [] })] });
  const start = [doc(T, { brief: false }), doc(T + 3, {}), doc(T + 6, {})];
  it("has the walker beside its host before the user speaks (the case is what it says)", () => {
    const w = transform(start)[2];
    expect(of(w).action).toMatchObject({ kind: "meeting", with: "worker-b", side: 0 });
    expect(of(w).arrive).toBeLessThanOrEqual(w.t);
  });
  it("listens at once, beside the one it was meeting, with no walk home", () => {
    const w = transform([...start, doc(T + 8, { voice: "listening" })])[3];
    expect(of(w).action).toEqual({ kind: "listen" });
    expect(of(w).beside).toBe("worker-b");
    expect(of(w).arrive).toBeLessThanOrEqual(w.t);
  });
  it("picks the meeting up again where it stands once the user stops, with no walk there again", () => {
    const w = transform([...start, doc(T + 8, { voice: "listening" }), doc(T + 12,{})])[4];
    expect(of(w).action).toMatchObject({ kind: "meeting", with: "worker-b", side: 0 });
    expect(of(w).beside).toBeUndefined();
    expect(of(w).arrive).toBeLessThanOrEqual(w.t);
  });
  it("walks home only after the user stops, when the brief ended while it listened", () => {
    const ws = transform([...start, doc(T + 8, { voice: "listening" }), doc(T + 10, { voice: "listening", brief: false }), doc(T + 12,{ brief: false })]);
    expect(of(ws[4]).beside).toBe("worker-b");           // still listening where it stands
    expect(of(ws[4]).arrive).toBeLessThanOrEqual(ws[4].t);
    expect(of(ws[5]).beside).toBeUndefined();             // done: home, a timed walk
    expect(of(ws[5]).arrive).toBeGreaterThan(ws[5].t);
  });
  it("between documents too: the live fold's radio keeps it beside its host, timing no walk", () => {
    const mem = newWorldMemory();
    let w!: World;
    for (const d of start) w = step(mem, d);
    const v: Voice = { live: "worker-a", heSpeaks: true, speakers: [], leads: ["worker-a"] };
    const f = withVoice(w, mem, v, w.t + 0.5);
    expect(of(f).action).toEqual({ kind: "listen" });
    expect(of(f).beside).toBe("worker-b");
    expect(of(f).arrive).toBe(of(w).arrive);
  });
  // Found: a host gone down while its walker listened kept the walker `beside` a bed
  it("a host gone down while the user speaks: no longer beside it", () => {
    const down = (t: number): AgentState => ({ t, agents: [
      rec({ leads: true, voice: "listening", doing: edit("api.ts", T - 5), recent: [], briefing: { with: "worker-b", dir: "to", t: T + 2 } }),
      rec({ lane: "worker-b", up: false, activity: "idle", doing: null, recent: [] })] });
    const w = transform([...start, doc(T + 8, { voice: "listening" }), down(T + 9)])[4];
    expect(of(w).beside).toBeUndefined();
  });
  it("never puts the host anywhere: only the walker stands beside", () => {
    const w = transform([...start, doc(T + 8, { voice: "listening" })])[3];
    expect(of(w, "worker-b").beside).toBeUndefined();
  });
});
