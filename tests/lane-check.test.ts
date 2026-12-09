// IS A LANE'S AGENT SHOWN WORKING WHEN ITS OWN LOG SAYS IT ISN'T (scripts/lane_check.py): its log, the gatherer and the
// world read side by side. Red only when its turn ended in its reply, it is silent past the grace, and the gatherer still
// calls it working or the world still stands it at a station; a job still running changes nothing.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

const SCRIPT = join(__dirname, "..", "scripts", "lane_check.py");
// (ONE MOMENT FOR THE WHOLE FILE, given to the script as its now: every age is then exact, however long the script takes
// to start on a loaded machine)
const NOW = Date.now() / 1000;
const iso = (agoS: number) => new Date((NOW - agoS) * 1000).toISOString();
const ago = (s: number) => NOW - s;

const named = (lane: string) => ({ type: "agent-name", agentName: lane });
const tool = (agoS: number) => ({ type: "assistant", timestamp: iso(agoS), message: { content: [{ type: "tool_use", id: "t1", name: "Bash", input: {} }] } });
const result = (agoS: number) => ({ type: "user", timestamp: iso(agoS), message: { content: [{ type: "tool_result", tool_use_id: "t1" }] } });
const reply = (agoS: number) => ({ type: "assistant", timestamp: iso(agoS), message: { stop_reason: "end_turn", content: [{ type: "text", text: "done" }] } });
const ended = (agoS: number) => ({ type: "system", subtype: "turn_duration", timestamp: iso(agoS) });

const STATION = { floor: "$ commands", station: "$ commands|m|python", pose: "hammer" };

function check(lane: string, records: object[], agent: object, at: unknown, extra: string[] = []) {
  const home = mkdtempSync(join(tmpdir(), "tni-lane-check-"));
  const project = join(home, "cfg", "projects", "p");
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, "a.jsonl"), [named(lane), ...records].map((r) => JSON.stringify(r)).join("\n") + "\n");
  // (another lane's log, newer: the newest log is never taken for being newest, only for naming the lane)
  const old = new Date(Date.now() - 600_000);
  utimesSync(join(project, "a.jsonl"), old, old);
  writeFileSync(join(project, "b.jsonl"), JSON.stringify(named("someone-else")) + "\n");
  writeFileSync(join(home, "agents.json"), JSON.stringify({ agents: [{ lane, jobs: [], ...agent }] }));
  writeFileSync(join(home, "world.json"), JSON.stringify({ agents: [{ lane, at }] }));
  const r = spawnSync(PYTHON, [SCRIPT, lane, "--agents", join(home, "agents.json"), "--world", join(home, "world.json"), "--now", String(NOW), ...extra],
    { encoding: "utf8", env: { ...process.env, TNI_CLAUDE_DIRS: join(home, "cfg") }, timeout: 30_000 });
  return { status: r.status, out: JSON.parse(r.stdout) };
}

describe("lane_check.py: one lane's log, gatherer and world, side by side", () => {
  it("red: its turn ended in its reply 72 s ago, a job still running, and the world still at a station", () => {
    const r = check("w", [tool(80), result(79), reply(72), ended(72)], { activity: "idle", since: ago(70), jobs: [{ tool: "Bash", command: "python" }] }, STATION);
    expect(r.status).toBe(1);
    expect(r.out).toMatchObject({ replied: true, activity: "idle", jobs: ["python"], place: "station $ commands|m|python", red: true });
    expect(r.out.why).toContain("the world stands it at a station");
  });
  // (the world moves an agent 30 s after the GATHERER marks it idle, which comes a few seconds after the log's last word:
  // the station half counts from the gatherer's idle time, so a check landing between the two reads green)
  // (the script reads ages at the file's one moment, `NOW`, so each reading is exact to the log's millisecond stamps)
  it("the station half counts the grace from the gatherer's idle time, not the log's last word", () => {
    const log = [tool(55), result(54), ended(50)];
    const within = (v: number, at: number) => expect(v).toBeCloseTo(at, 2);
    const green = check("w", log, { activity: "idle", since: ago(20) }, STATION).out;
    expect(green.red).toBe(false);
    within(green.silent_s, 50);
    within(green.idle_s, 20);
    const red = check("w", log, { activity: "idle", since: ago(40) }, STATION).out;
    expect(red.red).toBe(true);
    within(red.idle_s, 40);
  });
  it("green: a sub-agent it launched still runs after its reply: that is work, working or at a station", () => {
    const launch = { jobs: [{ tool: "Agent", command: null }] };
    expect(check("w", [tool(80), result(79), ended(60)], { activity: "working", ...launch }, STATION).out.red).toBe(false);
    expect(check("w", [tool(80), result(79), ended(60)], { activity: "idle", since: ago(58), ...launch }, STATION).out.red).toBe(false);
  });
  it("red: replied and silent past the grace, the gatherer still calls it working", () => {
    const r = check("w", [tool(80), result(79), ended(60)], { activity: "working" }, "cafe");
    expect([r.status, r.out.red]).toEqual([1, true]);
    expect(r.out.why).toContain("the gatherer calls it working");
  });
  it("green: replied, idle in the cafe, a job still running", () => {
    const r = check("w", [tool(80), result(79), ended(60)], { activity: "idle", jobs: [{ tool: "Bash", command: "python" }] }, "cafe");
    expect([r.status, r.out.red, r.out.place]).toEqual([0, false, "cafe"]);
  });
  it("green: replied 10 s ago, the gatherer not yet caught up and still saying working", () => {
    expect(check("w", [tool(12), result(11), ended(10)], { activity: "working" }, STATION).out).toMatchObject({ replied: true, red: false });
  });
  it("green: inside the grace, still at its station", () => {
    const r = check("w", [tool(20), result(19), ended(10)], { activity: "idle", since: ago(8) }, STATION);
    expect([r.status, r.out.red]).toEqual([0, false]);
  });
  it("green: a call of its own still open is work, however long it has been silent", () => {
    const r = check("w", [ended(400), tool(300)], { activity: "working" }, STATION);
    expect(r.out).toMatchObject({ replied: false, red: false });
    expect(r.out.silent_s).toBeGreaterThanOrEqual(299);
  });
  it("a bed reads as a bed", () => {
    expect(check("w", [ended(100)], { activity: "idle" }, { bed: 4 }).out.place).toBe("bed 4");
  });
  it("finds the lane's log by its own name, and a lane no log names is exit 2", () => {
    expect(check("w", [ended(100)], { activity: "idle" }, "cafe").out.log).toMatch(/a\.jsonl$/);
    const missing = check("w", [ended(100)], { activity: "idle" }, "cafe", ["--log", join(tmpdir(), "no-such-log.jsonl")]);
    expect(missing.status).toBe(2);
  });
});
