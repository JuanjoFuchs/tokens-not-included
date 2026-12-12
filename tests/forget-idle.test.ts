// WHAT A QUIET LOG AND A QUIET SESSION KEEP (the gatherer's memory): a log idle past BG_MAX_S forgets the ends it matched,
// not only its open calls, and the agent-state reader drops a session gone quiet past its week; neither changes what any
// later line reads as. Made-up logs only.
import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adaptLine, forgetIdle, newLogState, type LogState } from "../src/server/claude-code";
import { Gatherer } from "../src/server/gatherer";
import { Reader } from "../src/server/reader";

const T = 1584774000;
const at = (t: number) => new Date(t * 1000).toISOString();
const use = (t: number, id: string) => JSON.stringify({ type: "assistant", timestamp: at(t), cwd: "D:/w/shop",
  message: { content: [{ type: "tool_use", id, name: "Bash", input: { command: "npm test" } }] } });
const result = (t: number, id: string) => JSON.stringify({ type: "user", timestamp: at(t), cwd: "D:/w/shop",
  message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } });

describe("a log idle past BG_MAX_S", () => {
  const before = () => {
    const st = Object.assign(newLogState("s1"), { started: true });
    for (const l of [use(T, "a"), result(T + 2, "a"), use(T + 3, "b"), result(T + 3.5, "early")]) adaptLine(st, l);
    return st;
  };
  it("reads every later line the same as when it forgot only its open calls", () => {
    const old: LogState = before(), now: LogState = before();
    old.calls = {}; old.jobs = {}; old.agents = {};
    forgetIdle(now);
    // (a second end of a call already ended, the end of a call forgotten, then a new call and its end)
    const later = [result(T + 30000, "a"), result(T + 30001, "b"), use(T + 30002, "c"), result(T + 30004, "c")];
    expect(later.flatMap((l) => adaptLine(now, l))).toEqual(later.flatMap((l) => adaptLine(old, l)));
  });
  it("keeps no passing notices or early results; keeps the ends it gave, the calls its session's exit ended, and its jobs' outputs", () => {
    const st = before();
    expect(Object.keys(st.early ?? {})).toContain("early");
    Object.assign(st, { notices: { "t|c|done": T, "toolu_l|launch-ended": T }, abandoned: { x: T }, outputs: { j: "c" } });
    forgetIdle(st);
    // (a launch's ended mark goes too: a second end it would stop, `closed` stops: tests/forget-notices.test.ts)
    expect([st.notices, st.early]).toEqual([undefined, undefined]);
    // (an early result is an end given too: closed, its call's later end dropped)
    expect([Object.keys(st.closed ?? {}), st.abandoned, st.outputs]).toEqual([["a", "early"], { x: T }, { j: "c" }]);
  });
});

describe("the gatherer forgets an idle log's passing state when it keeps its cursor", () => {
  it("the kept cursor of a log quiet past BG_MAX_S holds no early results, and still the ends it gave", async () => {
    const home = mkdtempSync(join(tmpdir(), "tni-idlecursor-")), dir = join(home, "projects", "p"), log = join(dir, "s1.jsonl"), state = join(home, "state");
    mkdirSync(dir, { recursive: true });
    const now = Date.now() / 1000, then = now - 7 * 3600;
    writeFileSync(log, [use(then, "a"), result(then + 2, "a"), result(then + 3, "early")].join("\n") + "\n");
    utimesSync(log, then + 3, then + 3);
    await new Gatherer({ configDirs: [home], stateDir: state, since: 0 }).step(now);
    const kept = JSON.parse(readFileSync(join(state, "gatherer-cursor.jsonl"), "utf8").split("\n")[0]).logs[log].st as LogState;
    expect(kept.early).toBeUndefined();
    expect(Object.keys(kept.closed ?? {})).toContain("a");
  });
});

describe("the agent-state reader", () => {
  it("drops a session once its log has been quiet past the week, as a reader started then would never have read it", () => {
    const home = mkdtempSync(join(tmpdir(), "tni-forget-")), dir = join(home, "projects", "p"), log = join(dir, "s1.jsonl");
    mkdirSync(dir, { recursive: true });
    const now = Date.now() / 1000;
    writeFileSync(log, [use(now - 60, "a"), result(now - 59, "a")].join("\n") + "\n");
    utimesSync(log, now - 60, now - 60);
    const r = new Reader([home], async () => ({}));
    r.scan(now);
    expect(r.sessions.has(log)).toBe(true);
    r.scan(now + 8 * 86400);
    expect(r.sessions.has(log)).toBe(false);
    // (and a fresh reader at that time agrees: nothing of it)
    const fresh = new Reader([home], async () => ({}));
    fresh.scan(now + 8 * 86400);
    expect([...fresh.sessions.keys()]).toEqual([...r.sessions.keys()]);
  });
  it("and what it kept of that session's sub-agents' logs with it", () => {
    const home = mkdtempSync(join(tmpdir(), "tni-forget-")), dir = join(home, "projects", "p"), log = join(dir, "s1.jsonl"), subs = join(dir, "s1", "subagents");
    mkdirSync(subs, { recursive: true });
    const now = Date.now() / 1000;
    writeFileSync(log, [use(now - 30, "a"), result(now - 29, "a")].join("\n") + "\n");
    writeFileSync(join(subs, "agent-x.jsonl"), [use(now - 20, "s"), result(now - 19, "s")].join("\n") + "\n");
    writeFileSync(join(subs, "agent-x.meta.json"), JSON.stringify({ finished: false }));
    const r = new Reader([home], async () => ({}));
    r.scan(now);
    // (what it keeps per sub-agent file, by path: read through its private maps, there is no other way to see them)
    const kept = () => { const m = r as unknown as { subOffsets: Map<string, number>; metaSeen: Map<string, number> }; return m.subOffsets.size + m.metaSeen.size; };
    expect(kept()).toBe(2);
    for (const f of [log, join(subs, "agent-x.jsonl"), join(subs, "agent-x.meta.json")]) utimesSync(f, now - 30, now - 30);
    r.scan(now + 8 * 86400);
    expect(kept()).toBe(0);
  });
});
