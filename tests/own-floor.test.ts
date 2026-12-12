// A COMMAND'S FLOOR IS EARNED BY WHAT IT SHOWS (JJ: "We shouldn't have a command floor that just has one command in it." ·
// "we shouldn't have a floor with just one machine in it unless that floor is a repo."). A command used to earn its floor
// by more than two subcommands seen in the last day, while the floor showed only those lit in the last 15 minutes, so gh,
// with issue, pr and release in the morning, stood on a floor of its own holding only `repo` in the afternoon. Now it has a
// floor only while two or more of its own subcommands are showing, and the same set is what the floor shows.
import { describe, expect, it } from "vitest";
import type { AgentRecord, AgentState } from "../src/server/agents";
import type { ContractEvent } from "../src/server/builder";
import { StationCounter } from "../src/server/counts";
import { newWorldMemory, step, type World } from "../src/server/world";

const T = 1584774000;
let seq = 0;
const gh = (sub: string, t: number): ContractEvent =>
  ({ seq: ++seq, agent: "s-vega", name: "vega", parent: null, kind: "call", tool: "Bash", op: "run", path: null, cmd: "gh", sub, runs: [["gh", sub]], call: `c${seq}`, bg: false, t });
const agent: AgentRecord = { lane: "vega", up: true, lead: null, leads: false, activity: "idle", since: T, doing: null, recent: [], voice: null, briefing: null, jobs: [] };
const doc = (t: number): AgentState => ({ t, agents: [agent] });
const stations = (w: World, floor: string) => w.floors.find((f) => f.key === floor)?.stations.map((s) => s.key.split("|").pop()) ?? null;

/** The world at `at`, after gh's subcommands were run at the given moments. */
const worldAfter = (calls: [string, number][], at: number): World => {
  const mem = newWorldMemory(), count = new StationCounter(mem.counts, () => ({ repo: null, note: null }));
  for (const [sub, t] of calls) count.event(gh(sub, t));
  return step(mem, doc(at));
};

describe("a command's own floor holds what it shows", () => {
  it("two subcommands showing give gh its floor, both its stations", () => {
    expect(stations(worldAfter([["issue", T], ["pr", T + 1]], T + 5), "$ gh")?.sort()).toEqual(["issue", "pr"]);
  });
  it("one subcommand showing: no floor of its own; gh is one station on `$ commands`", () => {
    const w = worldAfter([["repo", T]], T + 5);
    expect(stations(w, "$ gh")).toBeNull();
    expect(stations(w, "$ commands")).toContain("gh");
  });
  it("subcommands run hours ago earn nothing: with only repo showing, gh is on `$ commands`, never a floor of one", () => {
    const w = worldAfter([["issue", T], ["pr", T + 1], ["release", T + 2], ["repo", T + 3 * 3600]], T + 3 * 3600 + 5);
    expect(stations(w, "$ gh")).toBeNull();
    expect(stations(w, "$ commands")).toContain("gh");
  });
  // (a subcommand an agent still stands at shows, however long ago its call began: a long `gh run watch` keeps counting)
  it("a subcommand an agent still stands at, its call begun past the 15 minutes, keeps counting toward the floor", () => {
    const mem = newWorldMemory(), count = new StationCounter(mem.counts, () => ({ repo: null, note: null }));
    count.event(gh("issue", T)); count.event(gh("pr", T + 990));
    const issue = { tool: "Bash", target: null, repo: null, note: null, command: "gh", sub: "issue", op: null, t: T, open: true };
    const w = step(mem, { t: T + 1000, agents: [{ ...agent, activity: "working", since: T, doing: issue, recent: [issue] }] });
    expect(stations(w, "$ gh")?.sort()).toEqual(["issue", "pr"]);
    expect(w.agents[0].at).toMatchObject({ floor: "$ gh", station: "$ gh|m|issue" });
  });
  it("the floor goes when the second subcommand leaves the 15 minutes", () => {
    expect(stations(worldAfter([["issue", T], ["pr", T + 600]], T + 890), "$ gh")).not.toBeNull();
    expect(stations(worldAfter([["issue", T], ["pr", T + 600]], T + 910), "$ gh")).toBeNull();
  });
});
