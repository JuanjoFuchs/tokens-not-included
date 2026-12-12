// A BACKGROUND JOB'S CALL IS NOT FOREGROUND (JJ: "foreground commands should always take priority over
// background ones"; AC11 chunk 2, run seconds 1140-1188): an agent launched `New-Item; Set-Content; npx
// wrangler dev` in the background, then ran agent_routes_check.py in the foreground. The contract keeps a running job's call
// open in `recent` until the job ends (builder `isOpen`, JJ "Duration is important"), so the chain's last stage,
// npx, was an open call: the contract world held it at npx 13 s while agent_routes_check.py ran, and took it back to npx
// the moment it and its next call closed. The file world, whose document closes the call at its receipt, never did.
import { describe, expect, it } from "vitest";
import type { AgentRecord } from "../src/server/agents";
import { transform, type World } from "../src/server/world";

const T = 1584774000;
const rec = (r: Partial<AgentRecord>): AgentRecord => ({ lane: "worker-a", up: true, lead: null, leads: false, activity: "working", since: T - 20, doing: null, recent: [], voice: null, briefing: null, jobs: [], ...r });
const station = (w: World) => { const at = w.agents[0].at; return at && typeof at === "object" && "station" in at ? at.station : null; };

// the launch, as the contract lists it while its job runs: open, its chain's stages each a command
const launch = { tool: "PowerShell", target: null, repo: null, note: null, command: "new-item", sub: null, op: null, t: T, open: true,
  chain: [{ command: "new-item", sub: null }, { command: "set-content", sub: null }, { command: "npx", sub: null }] };
const job = { tool: "PowerShell", command: "new-item", sub: null, t: T };
const check = (open: boolean) => ({ tool: "PowerShell", target: null, repo: null, note: null, command: "agent_routes_check.py", sub: null, op: null, t: T + 9, open });

const CHECK = "$ commands|m|agent_routes_check.py", NPX = "$ commands|m|npx";

/** One document a second: the launch alone, then the check open until T + 31, then closed, the job running throughout. */
function day(): Map<number, string | null> {
  const docs = [];
  for (let s = 0; s <= 45; s++) {
    const t = T + s;
    const recent = s < 9 ? [launch] : [check(s < 31), launch];
    docs.push({ t, agents: [rec({ doing: s < 9 ? launch : check(s < 31), recent: recent as AgentRecord["recent"], jobs: [job] as AgentRecord["jobs"] })] });
  }
  const worlds = transform(docs as Parameters<typeof transform>[0]);
  return new Map(worlds.map((w, i) => [i, station(w)]));
}

describe("a background job's call never outranks her foreground call", () => {
  const at = day();
  it("once her foreground call is drawn, the job's station never takes her back while it runs", () => {
    const first = [...at].find(([s, st]) => s >= 9 && st === CHECK)?.[0];
    expect(first, "agent_routes_check.py drawn while it runs").toBeDefined();
    expect(first!, "drawn within its own play of the launch's stages").toBeLessThanOrEqual(20);
    for (let s = first!; s < 31; s++) expect(at.get(s), `second ${s}`).toBe(CHECK);
  });
  it("and when it closes she stays where she last really was, not back at the job", () => {
    for (let s = 31; s <= 45; s++) expect(at.get(s), `second ${s}`).toBe(CHECK);
  });
  it("the job is her place once nothing of her own is current", () => {
    // (her check long over, past AT_MAX_S and no longer her `doing`, the job still running: as before, the job's station)
    const docs = [[0, launch, [launch]], [10, check(false), [check(false), launch]], [120, null, []]].map(([s, doing, recent]) =>
      ({ t: T + (s as number), agents: [rec({ doing: doing as AgentRecord["doing"], recent: recent as AgentRecord["recent"], jobs: [job] as AgentRecord["jobs"] })] }));
    const worlds = transform(docs as Parameters<typeof transform>[0]);
    expect(station(worlds[2])).toBe("$ commands|m|new-item");
  });
  // WAITING ON A BACKGROUND RUN IS NOT ACTING (the ruling: a turn that ended in its reply is idle at once, then the 30 s
  // grace to the cafe, whatever background shells run). Before, a job listed open held her at its station for its
  // whole run: an agent whose turn was over stood at a python station 72 s into idle
  it("idle with the job running and listed open: at the job inside the grace, in the cafe after it, the job still running", () => {
    const docs = Array.from({ length: 61 }, (_, i) => i * 5).map((s) => ({ t: T + s, agents: [rec({ activity: s ? "idle" : "working",
      since: s ? T + 1 : T - 20, doing: launch as AgentRecord["doing"], recent: [launch] as AgentRecord["recent"], jobs: [job] as AgentRecord["jobs"] })] }));
    const worlds = transform(docs as Parameters<typeof transform>[0]);
    expect(station(worlds[4]), "20 s idle, inside the grace").toBe(NPX);
    expect(worlds[24].agents[0].at, "at 2 min").toBe("cafe");
    expect(worlds[60].agents[0].at, "at 5 min").toBe("cafe");
  });
  it("a lead in the cafe launches a background job, then goes idle: past the grace she is in the cafe, not at the job", () => {
    const go = { ...launch, t: T + 65 }, running = { ...job, t: T + 65 };
    const docs = Array.from({ length: 25 }, (_, i) => i * 5).map((s) => ({ t: T + s, agents: [rec({ leads: true,
      activity: s === 65 ? "working" : "idle", since: s < 65 ? T - 100 : s === 65 ? T + 65 : T + 66,
      doing: (s < 65 ? null : go) as AgentRecord["doing"], recent: (s < 65 ? [] : [go]) as AgentRecord["recent"],
      jobs: (s < 65 ? [] : [running]) as AgentRecord["jobs"] })] }));
    const worlds = transform(docs as Parameters<typeof transform>[0]);
    expect(worlds[10].agents[0].at, "in the cafe before").toBe("cafe");
    expect(station(worlds[17]), "19 s idle, inside the grace: still at the job").toBe(NPX);
    expect(worlds[24].agents[0].at, "54 s idle at 2 min").toBe("cafe");
  });
  // (the launch first seen late, older than a call the world still plays, the way a reader catching up hands it over, so
  // only `held` could place her: idle long before, she stays in the cafe)
  it("a lead idle in the cafe when a long-running job of hers is first seen: she stays in the cafe", () => {
    const old = { ...launch, t: T - 900 }, running = { ...job, t: T - 900 };
    const docs = Array.from({ length: 41 }, (_, i) => i * 5).map((s) => ({ t: T + s, agents: [rec({ leads: true,
      activity: "idle", since: T - 100,
      doing: (s < 150 ? null : old) as AgentRecord["doing"], recent: (s < 150 ? [] : [old]) as AgentRecord["recent"],
      jobs: (s < 150 ? [] : [running]) as AgentRecord["jobs"] })] }));
    const worlds = transform(docs as Parameters<typeof transform>[0]);
    expect(worlds[29].agents[0].at, "in the cafe before").toBe("cafe");
    expect(worlds[40].agents[0].at, "50 s after it's seen").toBe("cafe");
  });
  it("never at the launch's last stage while her own call is drawn (the bug: npx)", () => {
    for (let s = 9; s <= 45; s++) if (at.get(s) === CHECK) expect([...at].filter(([x, st]) => x > s && st === NPX)).toEqual([]);
  });
});
