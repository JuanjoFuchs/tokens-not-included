// A SESSION THE DESKTOP APP HOLDS OPEN IS AWAKE UNTIL IT GOES COLD (src/server/agents.ts `appState`).
// Such a session has no herdr pane, so where herdr answered at all it was read as a closed lane, off and
// in bed 20 s after its last work; and its log never said its turn was over, since the app's harness writes no
// `turn_duration`. The logs here are made up, in the shape such a session's log has: a prompt, calls and their results, a
// reply that stops with `end_turn`, the harness's `stop_hook_summary`, and then nothing while it waits.
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { COLD_MIN, coldSeconds, gather, heldSource, ranOutOfTime, withHeld, type AgentRecord } from "../src/server/agents";
import { DesktopIds } from "../src/server/peer";
import { newSession, readLine, type Session } from "../src/server/reader";

const NOW = 1584784000;
const iso = (t: number) => new Date(t * 1000).toISOString();
const prompt = (t: number) => JSON.stringify({ type: "user", timestamp: iso(t), message: { content: "go on" } });
const use = (id: string, t: number) => JSON.stringify({ type: "assistant", timestamp: iso(t), message: { stop_reason: "tool_use", content: [{ type: "tool_use", id, name: "Read", input: { file_path: "D:/repo/a.ts" } }] } });
const result = (id: string, t: number, content: unknown = "ok") => JSON.stringify({ type: "user", timestamp: iso(t), message: { content: [{ type: "tool_result", tool_use_id: id, content }] } });
const said = (t: number) => JSON.stringify({ type: "assistant", timestamp: iso(t), message: { stop_reason: "end_turn", content: [{ type: "text", text: "done" }] } });
const hookLine = (t: number) => JSON.stringify({ type: "system", subtype: "stop_hook_summary", timestamp: iso(t) });

function session(name: string, lines: string[]): Session {
  const s = newSession(`/logs/${name}.jsonl`);
  readLine(s, JSON.stringify({ type: "agent-name", agentName: name }), NOW);
  for (const l of lines) readLine(s, l, NOW);
  return s;
}
/** A turn that ended `ago` seconds before NOW: asked, one call and its result, the reply, the harness's own note. */
const turnOver = (ago: number) => [prompt(NOW - ago - 30), use("toolu_a1", NOW - ago - 20), result("toolu_a1", NOW - ago - 10), said(NOW - ago), hookLine(NOW - ago + 1)];
// (herdr answers, for some other lane's pane: the machine has herdr, this session has no pane in it)
const HERDR = { other: "working" };
const rec = (s: Session, o: { herdr?: Record<string, string> | null; held?: Set<string> | null; now?: number; coldS?: number } = {}): AgentRecord =>
  gather({ now: o.now ?? NOW, sessions: [s], herdr: o.herdr === undefined ? HERDR : o.herdr, bridge: null, held: o.held === undefined ? new Set([s.id]) : o.held, coldS: o.coldS })
    .agents.find((a) => a.lane === s.name)!;

describe("a session the desktop app holds open, with no terminal of its own", () => {
  it("its turn over a minute ago: up, standing by, idle since its reply; never down", () => {
    const s = session("lead", turnOver(62));
    expect(rec(s)).toMatchObject({ up: true, activity: "idle" });
    expect(rec(s).since).toBeLessThanOrEqual(NOW - 62);
  });
  it("the same log with the app's records not read, or not holding it: the closed-lane rule, down (what it was)", () => {
    const s = session("lead", turnOver(62));
    expect(rec(s, { held: null })).toMatchObject({ up: false });
    expect(rec(s, { held: new Set(["another"]) })).toMatchObject({ up: false });
  });
  it("in the middle of its turn, a call open: up and working", () => {
    const s = session("lead", [prompt(NOW - 200), use("toolu_a1", NOW - 100)]);
    expect(rec(s)).toMatchObject({ up: true, activity: "working" });
  });
  it("the user's message not answered yet: working", () => {
    const s = session("lead", [...turnOver(300), prompt(NOW - 40)]);
    expect(rec(s)).toMatchObject({ up: true, activity: "working" });
  });
  it("stands by for as long as its log was written in the last COLD_MIN minutes, then goes to bed, still open", () => {
    expect(COLD_MIN).toBe(30);
    expect(rec(session("lead", turnOver(29 * 60)))).toMatchObject({ up: true, activity: "idle" });
    expect(rec(session("lead", turnOver(31 * 60)))).toMatchObject({ up: false, activity: "idle" });
  });
  it("the one setting: TNI_COLD_MIN, in minutes; anything but a number above zero is refused", () => {
    expect(coldSeconds({})).toBe(1800);
    expect(coldSeconds({ TNI_COLD_MIN: " 5 " })).toBe(300);
    expect(coldSeconds({ TNI_COLD_MIN: "0.5" })).toBe(30);
    for (const bad of ["0", "-3", "soon", "5m"]) expect(() => coldSeconds({ TNI_COLD_MIN: bad }), bad).toThrow(/TNI_COLD_MIN/);
    const s = session("lead", turnOver(6 * 60));
    expect(rec(s, { coldS: 300 })).toMatchObject({ up: false });
    expect(rec(s, { coldS: 600 })).toMatchObject({ up: true });
  });
  it("reads the same whether herdr answered or could not be read", () => {
    for (const lines of [turnOver(62), turnOver(31 * 60), [prompt(NOW - 200), use("toolu_a1", NOW - 100)]]) {
      const s = session("lead", lines);
      const a = rec(s, { herdr: HERDR }), b = rec(s, { herdr: null });
      expect([b.up, b.activity]).toEqual([a.up, a.activity]);
    }
  });
  it("a terminal that speaks for it is believed: herdr's word, not the app's rule", () => {
    const s = session("lead", turnOver(31 * 60));
    expect(rec(s, { herdr: { lead: "idle" } })).toMatchObject({ up: true, activity: "idle" });
  });
  it("thinking between two calls writes nothing: quiet with its turn not over is working, for ten minutes at most", () => {
    const quiet = (ago: number) => session("lead", [prompt(NOW - ago - 30), use("toolu_a1", NOW - ago - 20), result("toolu_a1", NOW - ago), JSON.stringify({ type: "assistant", timestamp: iso(NOW - ago), message: { stop_reason: "tool_use", content: [{ type: "text", text: "next" }] } })]);
    expect(rec(quiet(100))).toMatchObject({ up: true, activity: "working" });
    expect(rec(quiet(700))).toMatchObject({ up: true, activity: "idle" });
  });
  it("its exit is still its exit: down, held or not", () => {
    const s = session("lead", [...turnOver(62), JSON.stringify({ type: "cost-state" })]);
    expect(rec(s)).toMatchObject({ up: false });
  });
});

describe("a reply that stops with end_turn ends its turn, where the harness writes no turn_duration", () => {
  it("herdr still saying working, its turn is over: idle", () => {
    const s = session("lead", turnOver(62));
    expect(rec(s, { herdr: { lead: "working" }, held: null })).toMatchObject({ up: true, activity: "idle" });
  });
  it("a reply cut short for a call is no end, nor are the words inside a result's text", () => {
    const open = session("lead", [prompt(NOW - 60), use("toolu_a1", NOW - 50), result("toolu_a1", NOW - 40, '{"stop_reason":"end_turn"}')]);
    expect(rec(open, { herdr: { lead: "working" }, held: null })).toMatchObject({ up: true, activity: "working" });
  });
  it("and a message after it opens the turn again", () => {
    const s = session("lead", [...turnOver(300), prompt(NOW - 5)]);
    expect(rec(s, { herdr: { lead: "working" }, held: null })).toMatchObject({ activity: "working" });
  });
});

describe("a herdr read that ran out of time is no answer", () => {
  it("killed at its timeout, by a signal, or timed out: yes; an exit with an error, or no program: no", () => {
    expect(ranOutOfTime({ killed: true, signal: "SIGTERM" })).toBe(true);
    expect(ranOutOfTime({ killed: false, signal: "SIGKILL" })).toBe(true);
    expect(ranOutOfTime({ code: "ETIMEDOUT" })).toBe(true);
    expect(ranOutOfTime({ code: 1, killed: false, signal: null })).toBe(false);
    expect(ranOutOfTime({ code: "ENOENT" })).toBe(false);
    expect(ranOutOfTime(null)).toBe(false);
    expect(ranOutOfTime(new SyntaxError("not JSON"))).toBe(false);
  });
  it("the last answer is kept through any number of them, past the hold; one that says it can't be read lets go after it", async () => {
    const answers: (Record<string, string> | null | undefined)[] = [{ lead: "idle" }, undefined, undefined, undefined, null, null];
    const src = heldSource(async () => answers.shift(), 5, 30);
    await src.ask(0);
    expect(src.read(1)).toEqual({ lead: "idle" });
    for (const t of [10, 50, 100]) { await src.ask(t); expect(src.read(t + 1), String(t)).toEqual({ lead: "idle" }); }
    await src.ask(110);   // (can't be read, 110 s after the last good answer: past the hold)
    expect(src.read(111)).toBeNull();
  });
});

describe("the stream is told who the app holds", () => {
  const doc = (agents: [string, boolean][]) => ({ t: NOW, agents: agents.map(([lane, up]) => ({ lane, up })) }) as never;
  const newest = new Map([["lead", { id: "log-1" }], ["cold", { id: "log-2" }], ["cli", { id: "log-3" }]]);
  it("each agent up because the app holds it is named, by a word of its own; a cold one, and one the app doesn't hold, are not", () => {
    const got = withHeld({ other: "working" }, doc([["lead", true], ["cold", false], ["cli", true]]), new Set(["log-1", "log-2"]), newest);
    expect(got).toEqual({ other: "working", lead: "app" });
  });
  it("herdr's own word for a lane stands, and with herdr or the app's records unread nothing is added", () => {
    expect(withHeld({ lead: "blocked" }, doc([["lead", true]]), new Set(["log-1"]), newest)).toEqual({ lead: "blocked" });
    expect(withHeld(null, doc([["lead", true]]), new Set(["log-1"]), newest)).toBeNull();
    expect(withHeld({ other: "idle" }, doc([["lead", true]]), null, newest)).toEqual({ other: "idle" });
  });
});

describe("which sessions the app holds open, from its own records", () => {
  const id = (n: number) => `local_0000000${n}-0000-4000-8000-000000000000`;
  const root = mkdtempSync(join(tmpdir(), "tni-app-"));
  const dir = join(root, "claude-code-sessions", "a", "b");
  mkdirSync(dir, { recursive: true });
  const write = (n: number, r: object) => writeFileSync(join(dir, `${id(n)}.json`), JSON.stringify({ sessionId: id(n), ...r }));
  write(1, { cliSessionId: "log-1", isArchived: false, title: "never read" });
  write(2, { cliSessionId: "log-2", isArchived: true });
  write(3, { cliSessionId: "log-3", lastAssistantCliSessionId: "log-3b" });
  writeFileSync(join(dir, `${id(4)}.json`), "{ half");
  writeFileSync(join(dir, "notes.json"), JSON.stringify({ sessionId: "x", cliSessionId: "log-9" }));
  it("every record not archived, by the log it writes and the one it resumed into; an archived one is not held", () => {
    expect([...new DesktopIds([root], () => 0).held()!].sort()).toEqual(["log-1", "log-3", "log-3b"]);
  });
  it("listed again only every 30 s, and null where the app's records are not read at all", () => {
    let now = 0;
    const d = new DesktopIds([root], () => now);
    expect(d.held()!.has("log-5")).toBe(false);
    write(5, { cliSessionId: "log-5" });
    now = 10; expect(d.held()!.has("log-5")).toBe(false);
    now = 31; expect(d.held()!.has("log-5")).toBe(true);
    expect(new DesktopIds([], () => 0).held()).toBeNull();
  });
  describe("what can't be read keeps its last answer", () => {
    const made = () => {
      const root = mkdtempSync(join(tmpdir(), "tni-app-")), dir = join(root, "claude-code-sessions", "a", "b"), m = { now: 0 };
      mkdirSync(dir, { recursive: true });
      const file = (n: number) => join(dir, `${id(n)}.json`), put = (n: number, archived = false) => writeFileSync(file(n), JSON.stringify({ sessionId: id(n), cliSessionId: `log-${n}`, isArchived: archived }));
      const d = new DesktopIds([root], () => m.now);
      return { dir, file, put, next: () => { m.now += 31; const h = d.held(); return h && [...h].sort(); } };
    };
    it("a record half written: still held, until it reads as put away or is gone", () => {
      const r = made(); r.put(1); r.put(2);
      expect(r.next()).toEqual(["log-1", "log-2"]);
      writeFileSync(r.file(1), "{ half");
      expect(r.next()).toEqual(["log-1", "log-2"]);
      expect(r.next()).toEqual(["log-1", "log-2"]);
      r.put(1, true);
      expect(r.next()).toEqual(["log-2"]);
      writeFileSync(r.file(1), "{ half");
      expect(r.next()).toEqual(["log-2"]);
      rmSync(r.file(2));
      expect(r.next()).toEqual([]);
    });
    it("so with terminals read or not, a half-written record sends nobody to bed and gets nobody up; one that is gone closes its session", () => {
      for (const herdr of [HERDR, null]) {
        const r = made(), up = (ago: number) => {
          const s = session("lead", turnOver(ago)); s.id = "log-1";
          return rec(s, { herdr, held: new Set(r.next()!), coldS: 1800 }).up;
        };
        r.put(1);
        expect([up(1200), up(7200)], String(herdr)).toEqual([true, false]);
        writeFileSync(r.file(1), "{ half");
        expect([up(1200), up(7200)], String(herdr)).toEqual([true, false]);
        rmSync(r.file(1));
        expect(r.next()).toEqual([]);
        if (herdr) expect(up(1200)).toBe(false);
      }
    });
    it("the only record unreadable from the first: null, which is not none; beside one that reads, only it is left out", () => {
      const r = made(); writeFileSync(r.file(1), "{ half");
      expect(r.next()).toBeNull();
      r.put(2);
      expect(r.next()).toEqual(["log-2"]);
    });
    // (listed and then not there: a link to nothing reads the same way; making one takes a right of its own on Windows)
    it.skipIf(process.platform === "win32")("a record deleted between the listing and the reading is gone, not unreadable", () => {
      const r = made(); r.put(1); r.put(2);
      expect(r.next()).toEqual(["log-1", "log-2"]);
      rmSync(r.file(1)); symlinkSync(join(r.dir, "nothing"), r.file(1));
      expect(r.next()).toEqual(["log-2"]);
    });
    // (no folder is closed to root, nor by its mode on Windows)
    it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("a folder that can't be listed: its records still held; null when there never was an answer", () => {
      for (const up of [".", ".."]) {
        const r = made(), shut = join(r.dir, up); r.put(1);
        try {
          chmodSync(shut, 0); expect(r.next(), up).toBeNull();
          chmodSync(shut, 0o700); expect(r.next(), up).toEqual(["log-1"]);
          chmodSync(shut, 0); expect(r.next(), up).toEqual(["log-1"]);
        } finally { chmodSync(shut, 0o700); }
        rmSync(r.dir, { recursive: true });
        expect(r.next(), up).toEqual([]);
      }
    });
  });
});
