// A SESSION THAT DIED WITHOUT ITS EXIT RECORD ENDS ITS OPEN CALLS (a harness killed mid-command, its terminal crashing,
// writes no `cost-state`): a session left that way showed its lane at a command for over an hour while a new session
// under the same name sat idle. JJ: "Is it me or I'm seeing Orion for an hour and twenty two minutes on the Python
// command?" Two closes, each as a harness exit is: every call still open is `abandoned` at the session's last record, a
// background job's with `job: ended`, then its end.
//   - TAKEN OVER: a newer main session under the same name started after the older's last record.
//   - ITS PROCESS IS GONE: Claude Code keeps a file per running session in its home's `sessions` folder; a session that had
//     one, whose file is gone or whose pid no longer runs, has ended. No folder, a file of a shape it doesn't know, or a
//     session that never had a file: no close, never a wrong one.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { GenericEvent } from "../src/server/contract";
import { Gatherer } from "../src/server/gatherer";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
mkdirSync(join(REPO, ".vitest", "tmp"), { recursive: true });
const SCRATCH = mkdtempSync(join(REPO, ".vitest", "tmp", "dead-session-"));

const OLD = "0a0a0a0a-0000-4000-8000-000000000001", NEW = "0b0b0b0b-0000-4000-8000-000000000002";
const NOW = Math.floor(Date.now() / 1000);
const T0 = NOW - 3600;
const iso = (t: number) => new Date(t * 1000).toISOString();
const named = (n: string) => JSON.stringify({ type: "agent-name", agentName: n });
const call = (t: number, id: string, input: object) =>
  JSON.stringify({ type: "assistant", timestamp: iso(t), message: { content: [{ type: "tool_use", id, name: "Bash", input }] } });
const answer = (t: number, id: string, content: string) =>
  JSON.stringify({ type: "user", timestamp: iso(t), message: { content: [{ type: "tool_result", tool_use_id: id, content }] } });
const read = (t: number, id: string) => [
  JSON.stringify({ type: "assistant", timestamp: iso(t), message: { content: [{ type: "tool_use", id, name: "Read", input: { file_path: "src/a.ts" } }] } }),
  JSON.stringify({ type: "user", timestamp: iso(t + 1), message: { content: [{ type: "tool_result", tool_use_id: id, content: "x" }] } })];

/** The session that died: a background job started and received, then a command still running at its last record. */
const DIED = [named("orion"),
  call(T0, "toolu_job", { command: "python -c 'print(1)'", run_in_background: true }),
  answer(T0 + 1, "toolu_job", "Command running in background with ID: jobone"),
  call(T0 + 5, "toolu_open", { command: "sleep 600" })];
const LAST = T0 + 5;

let n = 0;
function home(): string {
  const h = join(SCRATCH, `home-${n++}`);
  mkdirSync(join(h, "projects", "p1"), { recursive: true });
  return h;
}
const logOf = (h: string, id: string) => join(h, "projects", "p1", `${id}.jsonl`);
const write = (h: string, id: string, lines: string[]) => writeFileSync(logOf(h, id), lines.join("\n") + "\n");
/** Claude Code's file for a running session, as it writes one (only the fields the gatherer reads, and one it doesn't). */
function running(h: string, pid: number, sessionId: string, body?: object): string {
  mkdirSync(join(h, "sessions"), { recursive: true });
  const p = join(h, "sessions", `${pid}.json`);
  writeFileSync(p, JSON.stringify(body ?? { pid, sessionId, procStart: "1", kind: "interactive" }));
  return p;
}
/** A pid no process has now. */
function deadPid(): number {
  for (let p = 4_000_004; ; p += 4) {
    try { process.kill(p, 0); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ESRCH") return p; }
  }
}

function gatherer(h: string) {
  return new Gatherer({ configDirs: [h], stateDir: mkdtempSync(join(SCRATCH, "state-")), since: 0, windowS: 2 * 86400 });
}
/** What the old session got: its results (call, time, outcome, job) and its end's time. */
function closes(evs: GenericEvent[]) {
  const mine = evs.filter((e) => e.agent === OLD);
  return {
    abandoned: mine.filter((e) => e.kind === "result" && e.outcome === "abandoned").map((e) => [e.call, e.t, e.job ?? null]).sort(),
    ended: mine.filter((e) => e.kind === "agent_end").map((e) => e.t),
  };
}
const CLOSED = { abandoned: [["toolu_job", LAST, "ended"], ["toolu_open", LAST, null]], ended: [LAST] };
const OPEN = { abandoned: [], ended: [] };

describe("a session taken over by a newer one of its name", () => {
  it("ends the older session's open calls and job, abandoned at its last record, and ends it", async () => {
    const h = home();
    write(h, OLD, DIED);
    write(h, NEW, [named("orion"), ...read(T0 + 600, "toolu_new")]);
    const g = gatherer(h);
    expect(closes(await g.step(NOW))).toEqual(CLOSED);
    const old = g.entities(NOW).agents.find((a) => a.id === OLD)!;
    expect([old.ended, old.open_calls]).toEqual([LAST, []]);
  });

  it("leaves both open while the older one still writes after the newer one started: two live sessions, one name", async () => {
    const h = home();
    write(h, OLD, [...DIED, ...read(T0 + 700, "toolu_later"), call(T0 + 710, "toolu_still", { command: "sleep 600" })]);
    write(h, NEW, [named("orion"), ...read(T0 + 600, "toolu_new")]);
    expect(closes(await gatherer(h).step(NOW))).toEqual(OPEN);
  });

  it("leaves a session of another name alone", async () => {
    const h = home();
    write(h, OLD, DIED);
    write(h, NEW, [named("vega"), ...read(T0 + 600, "toolu_new")]);
    expect(closes(await gatherer(h).step(NOW))).toEqual(OPEN);
  });
});

describe("a session whose process is gone (Claude Code's sessions folder)", () => {
  it("its file gone after it was seen: ended, and the exit record written late is no second end", async () => {
    const h = home();
    write(h, OLD, DIED);
    const file = running(h, process.pid, OLD);
    const g = gatherer(h);
    expect(closes(await g.step(NOW))).toEqual(OPEN);
    rmSync(file);
    expect(closes(await g.step(NOW + 1))).toEqual(CLOSED);
    appendFileSync(logOf(h, OLD), JSON.stringify({ type: "cost-state" }) + "\n");
    expect(closes(await g.step(NOW + 2))).toEqual(OPEN);
  });

  // (a session resumed after a crash writes on in the same log: its next record is a new life, as after its exit record)
  it("ended so, then resumed in the same log: started again at its next record, and working", async () => {
    const h = home();
    write(h, OLD, DIED);
    const dead = running(h, deadPid(), OLD);
    const g = gatherer(h);
    expect(closes(await g.step(NOW))).toEqual(CLOSED);
    appendFileSync(logOf(h, OLD), read(NOW - 10, "toolu_back").join("\n") + "\n");
    rmSync(dead);
    running(h, process.pid, OLD);
    const evs = await g.step(NOW);
    expect(evs.filter((e) => e.agent === OLD && e.kind === "agent_start").map((e) => e.t)).toEqual([NOW - 10]);
    expect(g.entities(NOW).agents.find((a) => a.id === OLD)!.ended).toBeNull();
  });

  it("its file still there, its pid no longer running: ended", async () => {
    const h = home();
    write(h, OLD, DIED);
    running(h, deadPid(), OLD);
    expect(closes(await gatherer(h).step(NOW))).toEqual(CLOSED);
  });

  // (Claude Code writes the file in place, not by a rename: a read can land mid-write, the file empty or cut off. That is
  // the session's own file still there, so it still runs)
  it.each([["emptied", ""], ["torn mid-write", '{"pid":12,"sessionId":"0a0a']])("its file seen, then read %s: still open", async (_what, text) => {
    const h = home();
    write(h, OLD, DIED);
    const file = running(h, process.pid, OLD);
    const g = gatherer(h);
    expect(closes(await g.step(NOW))).toEqual(OPEN);
    writeFileSync(file, text);
    expect(closes(await g.step(NOW + 1))).toEqual(OPEN);
    // (and once the file is whole again and its pid gone, it closes: the torn read held nothing back for good)
    writeFileSync(file, JSON.stringify({ pid: deadPid(), sessionId: OLD }));
    expect(closes(await g.step(NOW + 2))).toEqual(CLOSED);
  });

  // (a harness killed mid-write leaves its file cut off for good: unreadable is its file only while that pid runs)
  it("its file seen, then left cut off by a harness that died: ended once its pid is gone", async () => {
    const h = home();
    write(h, OLD, DIED);
    const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore", windowsHide: true });
    await new Promise((ok) => child.once("spawn", ok));
    const file = running(h, child.pid!, OLD);
    const g = gatherer(h);
    expect(closes(await g.step(NOW))).toEqual(OPEN);
    writeFileSync(file, '{"pid":' + child.pid + ',"sessionId":"0a0a');
    const gone = new Promise((ok) => child.once("exit", ok));
    child.kill();
    await gone;
    expect(closes(await g.step(NOW + 1))).toEqual(CLOSED);
  });

  it("its pid running: still open", async () => {
    const h = home();
    write(h, OLD, DIED);
    running(h, process.pid, OLD);
    const g = gatherer(h);
    await g.step(NOW);
    expect(closes(await g.step(NOW + 1))).toEqual(OPEN);
    expect(g.entities(NOW + 1).agents.find((a) => a.id === OLD)!.ended).toBeNull();
  });
});

describe("the process check fails safe: no close it can't prove", () => {
  it("no sessions folder: nothing closes", async () => {
    const h = home();
    write(h, OLD, DIED);
    const g = gatherer(h);
    await g.step(NOW);
    expect(closes(await g.step(NOW + 1))).toEqual(OPEN);
  });

  it("the folder itself gone after a file was seen (a harness that keeps it elsewhere now): nothing closes", async () => {
    const h = home();
    write(h, OLD, DIED);
    running(h, process.pid, OLD);
    const g = gatherer(h);
    await g.step(NOW);
    rmSync(join(h, "sessions"), { recursive: true });
    expect(closes(await g.step(NOW + 1))).toEqual(OPEN);
  });

  it("a session that never had a file (an older harness, or a file gone before it was seen): nothing closes", async () => {
    const h = home();
    write(h, OLD, DIED);
    running(h, process.pid, NEW);
    expect(closes(await gatherer(h).step(NOW))).toEqual(OPEN);
  });

  it.each([
    ["no pid", { sessionId: OLD, procStart: "1" }],
    ["a pid that is no number", { pid: "123", sessionId: OLD }],
    ["no session id", { pid: 4_000_004, procStart: "1" }],
  ])("a file of a shape it doesn't know (%s), its pid gone or none: nothing closes", async (_what, body) => {
    const h = home();
    write(h, OLD, DIED);
    const file = running(h, deadPid(), OLD, body);
    const g = gatherer(h);
    expect(closes(await g.step(NOW))).toEqual(OPEN);
    rmSync(file);
    expect(closes(await g.step(NOW + 1))).toEqual(OPEN);
  });
});
