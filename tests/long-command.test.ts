// A CALL HOLDS ITS STATION UNTIL ITS RESULT: an agent that ran a long command showed at that station for a few seconds
// while the command kept running, then spent the rest of the time thinking, though the command took far longer than
// that (JJ: "Duration is important.")
//
// One lane's (worker-d) log, a 26-minute window (tests/fixtures/long-command-logs, made by made-replays.ts), through
// the gatherer and the transform with its fleet. Each command's duration is read off the log itself, call to result.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { transform, type World, type WorldAgent } from "../src/server/world";
import { LONG_COMMANDS, replay } from "./replays";

const LOG = LONG_COMMANDS.logs[0].file;
/** Its own shell commands of 20 s or more, foreground, not Command Bridge's: start and result, off the records. */
function longCommands() {
  const open = new Map<string, { t: number; cmd: string }>(), out: { t: number; end: number; cmd: string }[] = [];
  for (const line of readFileSync(LOG, "utf8").split("\n").filter(Boolean)) {
    const r = JSON.parse(line), t = Date.parse(r.timestamp ?? "") / 1000;
    for (const b of r.message?.content ?? []) {
      if (b?.type === "tool_use" && ["PowerShell", "Bash"].includes(b.name) && !b.input?.run_in_background && !/command-bridge/.test(String(b.input?.command))) open.set(b.id, { t, cmd: String(b.input.command).slice(0, 40) });
      if (b?.type === "tool_result" && open.has(b.tool_use_id)) {
        const c = open.get(b.tool_use_id)!;
        open.delete(b.tool_use_id);
        if (t - c.t >= 20 && c.t >= LONG_COMMANDS.from && t <= LONG_COMMANDS.to) out.push({ t: c.t, end: t, cmd: c.cmd });
      }
    }
  }
  return out;
}
/** How many calls of its own (any tool but Command Bridge's) it started in [a, b), off the records. */
function callsBetween(a: number, b: number) {
  let n = 0;
  for (const line of readFileSync(LOG, "utf8").split("\n").filter(Boolean)) {
    const r = JSON.parse(line), t = Date.parse(r.timestamp ?? "") / 1000;
    if (!(t >= a && t < b)) continue;
    for (const x of r.message?.content ?? []) if (x?.type === "tool_use" && !/command-bridge/.test(String(x.input?.command ?? ""))) n++;
  }
  return n;
}
const workerD = (w: World) => w.agents.find((a) => a.lane === "worker-d")!;
/** At a station of a command, in its own pose: not thinking, not standing where it last was, not at its watch. The `ledger|o|`
 * script station below is the 74 s command's own: a script in a repository is that file's station (JJ). */
const atWork = (a: WorldAgent) => typeof a.at === "object" && "station" in a.at && (a.at.station.includes("|m|") || a.at.station === "ledger|o|sync.py") && !["stand", "listen"].includes(a.at.pose) && !a.thinking;

describe("a lane's long commands, each held at its station from its start to its result", () => {
  const cmds = longCommands();
  const { frames } = replay(LONG_COMMANDS, 0, 1);
  it("are the ones the log has: eight of 20 s or more, the longest 96.25 s", () => {
    expect(cmds.length).toBe(8);
    expect(Math.max(...cmds.map((c) => c.end - c.t))).toBe(96.25);
  });
  for (const c of cmds) it(`${new Date(c.t * 1000).toISOString().slice(11, 19)}, ${(c.end - c.t).toFixed(0)} s: at work from soon after its start to its result, unbroken`, () => {
    // (soon: the calls queued before it play their minimum first, spec 003, and then the walk there)
    const during = frames.filter(({ t }) => t >= c.t && t < c.end);
    const first = during.findIndex(({ w }) => atWork(workerD(w)));
    expect(first, "never at work").toBeGreaterThanOrEqual(0);
    // its calls of the 10 s before it, each 3 s of play at most, and 2 s of walks
    const before = callsBetween(c.t - 10, c.t);
    expect(during[first].t - c.t, `seconds before it is at work, ${before} calls before it`).toBeLessThanOrEqual(3 * before + 2);
    expect(during.slice(first).filter(({ w }) => !atWork(workerD(w))).map(({ t }) => t - c.t)).toEqual([]);
  });
});

describe("long command holds the station (fixture)", () => {
  const load = (layer: string) => JSON.parse(readFileSync(join(__dirname, "..", "web", "fixtures", layer, "long-command-holds-the-station.json"), "utf8"));
  it("at its command's station in its pose from its start to its result, then where it last really was", () => {
    expect(transform(load("agents"))).toEqual(load("world"));
  });
});
