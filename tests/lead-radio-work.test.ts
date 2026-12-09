// A LEAD PUTS THE RADIO AWAY WHILE IT WORKS (JJ, after the recommendation "radio only while
// idle and listening; while working the lead puts it away and shows the action; a short call stays on screen a minimum time
// so a burst of quick reads is visible": "Yeah, change it. I wanna see it."). It supersedes the earlier "They should
// hold the radio, same as Magnus" for working time. "I only see you listening to the radio. But I don't see you
// doing other stuff when maybe you are doing other stuff."
//
// Measured on a lead's last hour: its work is mostly quick Reads, briefs and says, and every
// turn ends re-arming its background watch. So a Read plays, it re-arms the watch a second later and its record goes
// idle, and the world puts it straight back in its watch loop holding the radio: the read barely shows.
import { describe, expect, it } from "vitest";
import type { AgentRecord } from "../src/server/agents";
import { SHOW_MIN_S, transform } from "../src/server/world";

const T = 1795200000;
const rec = (r: Partial<AgentRecord>): AgentRecord => ({ lane: "magnus", up: true, lead: null, leads: true, activity: "working", since: T - 60, doing: null, recent: [], voice: null, briefing: null, jobs: [], ...r });
const read = (t: number) => ({ tool: "Read", target: "D:/w/vault/Guide.md", repo: "vault", note: null, rel: "Guide.md", command: null, sub: null, op: "read", t, open: false });
const watch = (t: number) => ({ tool: "Bash", target: null, repo: null, note: null, command: "command-bridge", sub: "watch", op: null, t, open: false });
const station = (a: { at: unknown }) => (a.at && typeof a.at === "object" && "station" in a.at ? (a.at as { station: string }).station : null);

/** magnus's turn: a Read at T, the watch re-armed at T + 1, idle from then on; one document a second. */
const turn = () => transform(Array.from({ length: 31 }, (_, s) => ({ t: T + s, agents: [rec(s < 1
  ? { activity: "working", doing: read(T) as AgentRecord["doing"], recent: [read(T)] as AgentRecord["recent"] }
  : { activity: "idle", since: T + 1, doing: watch(T + 1) as AgentRecord["doing"], recent: [watch(T + 1), read(T)] as AgentRecord["recent"] })] })) as Parameters<typeof transform>[0]);

describe("a lead's quick read stays on screen before its watch loop takes it back", () => {
  const w = turn();
  it(`its read shows, radio away, for ${SHOW_MIN_S} s after it started, though the record is idle and the watch re-armed`, () => {
    for (let s = 1; s < SHOW_MIN_S; s++) {
      expect(station(w[s].agents[0]), `second ${s}`).toContain("Guide.md");
      expect(w[s].agents[0].hold, `second ${s}`).toBe(false);
    }
  });
  it("then it is listening again, holding the radio", () => {
    expect(w[SHOW_MIN_S + 4].agents[0].hold).toBe(true);
    expect(w[30].agents[0].hold).toBe(true);
  });
});

describe("a burst of quick reads reads as continuous work", () => {
  // three Reads 2 s apart, each followed by the watch re-armed and the record idle (a lead's turns, back to back)
  const w = transform(Array.from({ length: 21 }, (_, s) => {
    const reads = [0, 2, 4].filter((c) => c <= s).map((c) => read(T + c));
    const rearmed = s % 2 === 1 || s > 4;
    const calls = [...(rearmed ? [watch(T + Math.min(s, 5))] : []), ...reads.reverse()];
    return { t: T + s, agents: [rec(rearmed ? { activity: "idle", since: T + s, doing: calls[0] as AgentRecord["doing"], recent: calls as AgentRecord["recent"] }
      : { activity: "working", doing: calls[0] as AgentRecord["doing"], recent: calls as AgentRecord["recent"] })] };
  }) as Parameters<typeof transform>[0]);
  it("no radio from the first read until the last one's time is up, and at the station throughout", () => {
    for (let s = 1; s < 4 + SHOW_MIN_S; s++) {
      expect(w[s].agents[0].hold, `second ${s}`).toBe(false);
      expect(station(w[s].agents[0]), `second ${s}`).toContain("Guide.md");
    }
    expect(w[20].agents[0].hold, "listening after").toBe(true);
  });
});

describe("only its own work holds the screen", () => {
  const status = (t: number) => ({ tool: "PowerShell", target: null, repo: null, note: null, command: "command-bridge", sub: "status", op: null, t, open: false });
  it("a Command Bridge status after the watch re-arm doesn't hold it: the radio is back within 6 s of the Read", () => {
    const w = transform(Array.from({ length: 21 }, (_, s) => {
      const calls = s < 1 ? [read(T)] : s < 2 ? [watch(T + 1), read(T)] : [status(T + 2), watch(T + 1), read(T)];
      return { t: T + s, agents: [rec(s < 1 ? { activity: "working", doing: calls[0] as AgentRecord["doing"], recent: calls as AgentRecord["recent"] }
        : { activity: "idle", since: T + 1, doing: calls[0] as AgentRecord["doing"], recent: calls as AgentRecord["recent"] })] };
    }) as Parameters<typeof transform>[0]);
    // (the Read keeps its whole 6 s though a status came after it; the status itself is never shown)
    for (let s = 2; s < SHOW_MIN_S; s++) {
      expect(station(w[s].agents[0]), `second ${s}`).toContain("Guide.md");
      expect(w[s].agents[0].hold, `second ${s}`).toBe(false);
    }
    expect(w[SHOW_MIN_S + 1].agents[0].hold).toBe(true);
  });
  // (a call stamped ahead of the document's time: `shown` runs from when it is first seen (mem.shownFrom), so it can't stretch
  // the 6 s. Such a call is held anyway by the queue until its own time, as before this change; that is the queue's, not
  // this rule's, and has no test here)
});

describe("a lead's radio otherwise", () => {
  it("is held while it is idle", () => {
    const idle = transform(Array.from({ length: 11 }, (_, s) => ({ t: T + s, agents: [rec({ activity: "idle", since: T - 5 })] })) as Parameters<typeof transform>[0]);
    expect(idle[10].agents[0].hold).toBe(true);
  });
  it("never for a worker that isn't a lead", () => {
    const w = transform(Array.from({ length: 11 }, (_, s) => ({ t: T + s, agents: [rec({ leads: false, activity: "idle", since: T - 5 })] })) as Parameters<typeof transform>[0]);
    expect(w[10].agents[0].hold).toBe(false);
  });
});
