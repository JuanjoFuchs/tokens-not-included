// The gatherer's one seam, `gather`: recorded session-log lines, herdr's word and Command Bridge's roster in, the
// agent-state document out (spec 002 AC1). The second half is Command Bridge's own lane-state tests (its fleet-work,
// watch-fleet and herdr-status tests), ported to this seam (AC16).
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bridgeFrom, gather, heldSource, parseBridge, readAgentState, type AgentRecord, type Bridge } from "../src/server/agents";
import { DIALOG } from "../src/server/dialog";
import { newSession, readLine, Reader, type Session } from "../src/server/reader";

const NOW = 1584784000;
const iso = (t: number) => new Date(t * 1000).toISOString();
const use = (id: string, name: string, input: object, t: number) =>
  JSON.stringify({ type: "assistant", timestamp: iso(t), message: { content: [{ type: "tool_use", id, name, input }] } });
const result = (id: string, t: number, content: unknown = "ok") =>
  JSON.stringify({ type: "user", timestamp: iso(t), message: { content: [{ type: "tool_result", tool_use_id: id, content }] } });
const prompt = (text: string, t: number) => JSON.stringify({ type: "user", timestamp: iso(t), message: { content: text } });
const notified = (id: string, t: number) =>
  JSON.stringify({ type: "attachment", timestamp: iso(t), attachment: { prompt: `<task-notification>\n<tool-use-id>${id}</tool-use-id>\n<status>completed</status>` } });
/** A call started in the background: the harness answers at once with its job id. */
const bg = (id: string, command: string, t: number) =>
  [use(id, "Bash", { command, run_in_background: true }, t), result(id, t + 1, "Command running in background with ID: b1.")];

const reply = (t: number) => JSON.stringify({ type: "assistant", timestamp: iso(t), message: { content: [{ type: "text", text: "done" }] } });
/** A log as it reads once its turn is over: the model's reply a second after its last record, unless `turnOpen`. */
function session(name: string, lines: string[], subLines: string[] = [], turnOpen = false): Session {
  const s = newSession(`/logs/${name}.jsonl`);
  readLine(s, JSON.stringify({ type: "agent-name", agentName: name }), NOW);
  const times = lines.map((l) => Date.parse(JSON.parse(l).timestamp) / 1000).filter(Number.isFinite);
  for (const l of [...lines, ...(turnOpen || !times.length ? [] : [reply(Math.max(...times) + 1)])]) readLine(s, l, NOW);
  for (const l of subLines) readLine(s, l, NOW, true);
  return s;
}
const lane = (s: Session, herdr: Record<string, string> | null, now = NOW, bridge: Bridge | null = null): AgentRecord =>
  gather({ now, sessions: [s], herdr, bridge }).agents.find((a) => a.lane === s.name)!;
const ROSTER = parseBridge({ lanes: ["kepler"] });
/** kepler's activity, "off" when its pane is down; herdr "closed" is herdr read with no pane for it. */
const activity = (lines: string[], herdr: string | null | "closed", now = NOW, subLines: string[] = []) => {
  const a = lane(session("kepler", lines, subLines), herdr === null ? null : herdr === "closed" ? { magnus: "working" } : { kepler: herdr }, now, ROSTER);
  return a.up ? a.activity : "off";
};

describe("the agent-state document (AC1)", () => {
  // The spec's Usage Examples, built from logs: worker-a editing, worker-b a lead JJ is talking to and worker-a is briefing,
  // worker-c's pane closed under worker-b
  const a = session("worker-a", [prompt("go on", NOW - 10), use("toolu_b1", "Bash", { command: 'command-bridge brief --lane worker-b "[from worker-a] done"' }, NOW - 20),
    result("toolu_b1", NOW - 19), use("toolu_e1", "Edit", { file_path: "D:/repo/src/app.ts", old_string: "a", new_string: "b" }, NOW - 5)]);
  const b = session("worker-b", [use("toolu_r1", "Read", { file_path: "D:/repo/README.md" }, NOW - 101), result("toolu_r1", NOW - 100)]);
  const c = session("worker-c", [use("toolu_r2", "Read", { file_path: "D:/repo/x.ts" }, NOW - 10001), result("toolu_r2", NOW - 10000)]);
  const bridge = parseBridge({ lanes: ["worker-b", "worker-c"], liaisons: { "worker-b": ["worker-c"] }, lane: "worker-b", speech_pending: 0, user_speaking: true });
  const files = (p: string) => (p.startsWith("D:/repo/") ? { repo: "repo", note: null } : { repo: null, note: null });
  const doc = gather({ now: NOW, sessions: [a, b, c], herdr: { "worker-a": "working", "worker-b": "idle" }, bridge, files });

  it("is the shape under Usage Examples, from the logs, herdr and Command Bridge", () => {
    expect(doc).toEqual({
      t: 1584784000.0,
      agents: [
        { lane: "worker-a", up: true, lead: null, leads: false, activity: "working", since: 1584783990.0,
          // (the Edit has no result in its log yet: open; the brief's came at NOW - 19)
          doing: { tool: "Edit", target: "D:/repo/src/app.ts", repo: "repo", note: null, command: null, sub: null, op: "write", t: 1584783995.0, open: true },
          recent: [{ tool: "Edit", target: "D:/repo/src/app.ts", repo: "repo", note: null, command: null, sub: null, op: "write", t: 1584783995.0, open: true },
            { tool: "Bash", target: null, repo: null, note: null, command: "command-bridge", sub: "brief", op: null, t: 1584783980.0, open: false }],
          voice: null, briefing: { with: "worker-b", dir: "to", t: 1584783980.0, said: 1584783980.0 }, jobs: [], waits: [], context: null,
          // (no sub-agent in it: its own session is the lane's word, and it has no copies)
          own: { activity: "working", since: 1584783990.0 }, subs: [] },
        { lane: "worker-b", up: true, lead: null, leads: true, activity: "idle", since: 1584783900.0, doing: null, recent: [],
          voice: "listening", briefing: { with: "worker-a", dir: "from", t: 1584783980.0 }, jobs: [], waits: [], context: null, own: { activity: "idle", since: 1584783900.0 }, subs: [] },
        { lane: "worker-c", up: false, lead: "worker-b", leads: false, activity: "idle", since: 1584774000.0, doing: null, recent: [], voice: null, briefing: null, jobs: [], waits: [], context: null,
          own: { activity: "idle", since: 1584774000.0 }, subs: [] },
      ],
    });
  });

  it("a run of lines to one agent: `t` its start, `said` its newest line", () => {
    const s = session("worker-a", [use("toolu_b2", "Bash", { command: 'command-bridge brief --lane worker-b "[from worker-a] one"' }, NOW - 20), result("toolu_b2", NOW - 19),
      use("toolu_b3", "Bash", { command: 'command-bridge brief --lane worker-b "[from worker-a] two"' }, NOW - 10), result("toolu_b3", NOW - 9)]);
    const other = session("worker-b", [use("toolu_r3", "Read", { file_path: "D:/repo/README.md" }, NOW - 101), result("toolu_r3", NOW - 100)]);
    const got = gather({ now: NOW, sessions: [s, other], herdr: null, bridge: null }).agents.find((x) => x.lane === "worker-a")!;
    expect(got.briefing).toEqual({ with: "worker-b", dir: "to", t: NOW - 20, said: NOW - 10 });
  });

  it("carries every field and nothing of TNI: no floor, station, art or pose", () => {
    const allowed = new Set(["t", "agents", "lane", "up", "lead", "leads", "activity", "since", "doing", "recent", "voice", "briefing", "jobs", "waits", "context",
      "tool", "target", "repo", "note", "command", "sub", "op", "open", "with", "dir", "said", "own", "subs", "id", "started"]);
    const keys = (o: unknown): string[] => (o && typeof o === "object" ? Object.entries(o).flatMap(([k, v]) => [...(Array.isArray(o) ? [] : [k]), ...keys(v)]) : []);
    expect(keys(doc).filter((k) => !allowed.has(k))).toEqual([]);
    for (const rec of doc.agents) expect(Object.keys(rec).sort()).toEqual(["activity", "briefing", "context", "doing", "jobs", "lane", "lead", "leads", "own", "recent", "since", "subs", "up", "voice", "waits"]);
    for (const d of [doc.agents[0].doing!, ...doc.agents[0].recent]) expect(Object.keys(d).sort()).toEqual(["command", "note", "op", "open", "repo", "sub", "t", "target", "tool"]);
  });

  it("fills doing's repo and note from the file it's on", () => {
    const s = session("vega", [use("toolu_n1", "Edit", { file_path: "D:/notes/Style Guide.md", new_string: "x" }, NOW - 3)]);
    const files = (p: string) => (p === "D:/notes/Style Guide.md" ? { repo: "notes", note: "guide" } : { repo: null, note: null });
    expect(gather({ now: NOW, sessions: [s], herdr: { vega: "working" }, bridge: null, files }).agents[0].doing).toMatchObject({ repo: "notes", note: "guide" });
  });

  // (with no TNI_TOOLS, every vault note is a "note"; a user's own typing by tags is tests/tools.test.ts's)
  it("says which repository a file is in, and that a vault's markdown file is a note", () => {
    const root = mkdtempSync(join(tmpdir(), "tni-facts-")), code = join(root, "shop"), vault = join(root, "notes");
    for (const d of [join(code, ".git"), join(code, "src"), join(vault, ".git"), join(vault, ".obsidian")]) mkdirSync(d, { recursive: true });
    writeFileSync(join(vault, "Style Guide.md"), "---\ntags: [guide, area/engineering]\n---\n# x\n");
    writeFileSync(join(vault, "2000-01-01.md"), "- an idea\n");
    const r = new Reader([root], async () => ({}));
    expect([r.fileFacts(join(code, "src", "pay.py")), r.fileFacts(join(code, "README.md")), r.fileFacts(join(vault, "Style Guide.md")),
            r.fileFacts(join(vault, "2000-01-01.md")), r.fileFacts(join(root, "loose.txt"))]).toEqual([
      { repo: "shop", note: null, rel: "src/pay.py" }, { repo: "shop", note: null, rel: "README.md" }, { repo: "notes", note: "note", rel: "Style Guide.md" }, { repo: "notes", note: "note", rel: "2000-01-01.md" }, { repo: null, note: null }]);
  });

  // The station counter's per-file lookups, in a first start's profile, were existsSync 0.9 s and open
  // 0.3 s over the week's replay: each call asked whether its repository is a vault and read a note's head, for a note type
  // no station uses. A station needs its place only: the repository and the path in it, the roots already cached by folder
  it("gives a file's place alone, reading nothing in the file or the repository's vault marker", () => {
    const root = mkdtempSync(join(tmpdir(), "tni-place-")), vault = join(root, "notes");
    for (const d of [join(vault, ".git"), join(vault, ".obsidian")]) mkdirSync(d, { recursive: true });
    const r = new Reader([root], async () => ({}));
    // (a note that isn't there: a note type would need it read; its place needs nothing of it)
    expect(r.placeOf(join(vault, "Gone Guide.md"))).toEqual({ repo: "notes", note: null, rel: "Gone Guide.md" });
    expect(r.placeOf(join(root, "loose.txt"))).toEqual({ repo: null, note: null });
    expect(r.fileFacts(join(vault, "Gone Guide.md")).note).toBe("note");       // (the document's facts still type it)
  });

  it("lets no prompt or command text out (NFR3)", () => {
    const s = session("vega", [prompt("SECRETWORD", NOW - 9), ...bg("toolu_j1", "python long_eval.py --note SECRETWORD", NOW - 8),
      use("toolu_x1", "Bash", { command: "git commit -m SECRETWORD" }, NOW - 2)]);
    const out = gather({ now: NOW, sessions: [s], herdr: { vega: "working" }, bridge: null });
    expect(JSON.stringify(out)).not.toContain("SECRETWORD");
    expect(out.agents[0].doing).toMatchObject({ tool: "Bash", command: "git", sub: "commit", target: null, op: null });
    expect(out.agents[0].jobs).toEqual([{ tool: "Bash", command: "long_eval.py", sub: null, t: NOW - 8 }]);
  });

  it("lists its own calls of the last 60 s, or still open, newest first, sub-agents' apart (recent)", () => {
    const s = session("vega", [use("toolu_o", "Read", { file_path: "D:/x/old.py" }, NOW - 90), use("toolu_c", "Read", { file_path: "D:/x/closed.py" }, NOW - 80),
      result("toolu_c", NOW - 79), use("toolu_e", "Edit", { file_path: "D:/x/pay.py", new_string: "x" }, NOW - 3), use("toolu_w", "Write", { file_path: "C:/tmp/note.py", content: "x" }, NOW - 3)],
      [use("toolu_s", "Read", { file_path: "D:/x/sub.py" }, NOW - 2)]);
    expect(lane(s, { vega: "working" }).recent.map((d) => d.target)).toEqual(["C:/tmp/note.py", "D:/x/pay.py", "D:/x/old.py"]);
  });

  it("shows a call as what it's doing only for 60 s, or while it's still open", () => {
    const old = [use("toolu_r1", "Read", { file_path: "/x/a.py" }, NOW - 70)];
    expect(lane(session("vega", old), { vega: "working" }).doing).toMatchObject({ tool: "Read", op: "read" });              // open
    expect(lane(session("vega", [...old, result("toolu_r1", NOW - 69)]), { vega: "working" }).doing).toBeNull();          // done, 70 s ago
    expect(lane(session("vega", [use("toolu_r2", "Read", { file_path: "/x/a.py" }, NOW - 50), result("toolu_r2", NOW - 49)]), { vega: "working" }).doing).not.toBeNull();
  });

  it("is delegating when its sub-agents work and it has nothing of its own going but their Agent call", () => {
    const launch = [use("toolu_a1", "Agent", { description: "x", prompt: "y" }, NOW - 90)], sub = [use("toolu_s1", "Edit", { file_path: "/x/b.py", new_string: "z" }, NOW - 3)];
    expect(lane(session("vega", launch, sub), { vega: "working" })).toMatchObject({ activity: "delegating", doing: { tool: "Agent" } });
    expect(lane(session("vega", [...launch, use("toolu_g1", "Bash", { command: "git status" }, NOW - 2)], sub), { vega: "working" }).activity).toBe("working");
  });

  it("keeps since while the activity holds, and moves it when the activity changes", () => {
    const s = session("vega", [use("toolu_r1", "Read", { file_path: "/x/a.py" }, NOW - 5)]);
    const first = gather({ now: NOW, sessions: [s], herdr: { vega: "working" }, bridge: null });
    const held = gather({ now: NOW + 30, sessions: [s], herdr: { vega: "working" }, bridge: null, prev: first });
    const turned = gather({ now: NOW + 31, sessions: [s], herdr: { vega: "blocked" }, bridge: null, prev: held });
    expect([first.agents[0].since, held.agents[0].since, turned.agents[0]]).toEqual([NOW, NOW, expect.objectContaining({ activity: "waiting", since: NOW + 31 })]);
  });

  // Who speaks is Command Bridge's own `speaking` lane state, any lane, live or not; `speech_pending` is the user's
  // words in transcription, never an agent's clip
  it("names the agent JJ hears as speaking, from Command Bridge's lane states", () => {
    const br = parseBridge({ lanes: ["vega", "magnus"], liaisons: {}, lane: "magnus", speech_pending: 2, lane_states: { vega: "speaking", magnus: "idle" } });
    const doc = gather({ now: NOW, sessions: [session("vega", []), session("magnus", [])], herdr: { vega: "idle", magnus: "idle" }, bridge: br });
    expect(doc.agents.map((a) => [a.lane, a.voice])).toEqual([["magnus", null], ["vega", "speaking"]]);
  });

  // FR2a, from AC3's live run: a lane's reply sat queued 3 minutes, its log silent and herdr done, and Command
  // Bridge called it working. A clip waiting to play is the fact `held`, never work; talking or listening wins over it
  it("says a clip held for JJ is held, and it is no work", () => {
    const said = [use("toolu_s1", "Bash", { command: "command-bridge say --lane phoenix" }, NOW - 180), result("toolu_s1", NOW - 178)];
    const held = parseBridge({ lanes: ["phoenix"], liaisons: {}, lane: "magnus", lane_waiting: { phoenix: 1 } });
    expect(lane(session("phoenix", said), { phoenix: "done" }, NOW, held)).toMatchObject({ activity: "idle", voice: "held" });
    const talking = parseBridge({ lanes: ["phoenix"], liaisons: {}, lane: "phoenix", user_speaking: true, lane_waiting: { phoenix: 1 } });
    expect(lane(session("phoenix", said), { phoenix: "done" }, NOW, talking).voice).toBe("listening");
  });

  it("reports a file older than 10 s as no agent state, and one 9 s old as agent state", () => {
    const path = join(mkdtempSync(join(tmpdir(), "tni-state-")), "agents.json");
    writeFileSync(path, JSON.stringify({ t: NOW - 11, agents: [] }));
    expect(readAgentState(path, NOW)).toEqual({ error: expect.stringContaining("11 s old") });
    writeFileSync(path, JSON.stringify({ t: NOW - 9, agents: [] }));
    expect(readAgentState(path, NOW)).toMatchObject({ doc: { t: NOW - 9 } });
  });

  it("says it is doing nothing once it is idle, however recent its last call", () => {
    const done = [use("toolu_r1", "Read", { file_path: "/x/a.py" }, NOW - 6), result("toolu_r1", NOW - 5)];
    expect(lane(session("vega", done), { vega: "working" }).doing).toMatchObject({ tool: "Read" });
    expect(lane(session("vega", done), { vega: "idle" })).toMatchObject({ activity: "idle", doing: null });
  });

  it("lists no jobs for a lane whose pane is down", () => {
    const job = bg("toolu_j1", "python long_eval.py", NOW - 90);
    expect(lane(session("kepler", job), { kepler: "done" }, NOW, ROSTER).jobs).toHaveLength(1);
    expect(lane(session("kepler", job), { magnus: "working" }, NOW, ROSTER)).toMatchObject({ up: false, jobs: [] });
  });
});

// ---- Command Bridge's lane-state tests, ported (AC16). Each names the CB test it ports ----

describe("listeners are not work (test_fleet_work.py)", () => {
  const sp = "C:\\Users\\you\\AppData\\Local\\Temp\\claude\\x\\scratchpad";
  // test_a_background_listener_is_not_work, test_a_watcher_script_and_a_polling_loop_are_listeners_too,
  // test_a_polling_script_and_a_background_server_are_not_work, test_a_backgrounded_server_is_not_work
  it.each(["python D:/dev/notes/scripts/watch.py watch --interval 300", "tail -f /tmp/build.log", "Get-Content run.log -Wait",
    "agent-mail wait --lane atlas", "command-bridge watch --lane vega --since 5", `python -X utf8 ${sp}/poll.py 2000-01-01T00:00:00 0a00`,
    `python -X utf8 ${sp}/tab_watch.py a b c`, "node watcher.js --dir out",
    "$deadline = (Get-Date).AddHours(4); while ((Get-Date) -lt $deadline) { $r = python scripts/fetch.py --top 10; Start-Sleep -Seconds 60 }",
    "while true; do curl -s localhost:8080/health; sleep 5; done", `python -u ${sp}\\watch_item.py ITEM-1 100 2>&1`,
    "Set-Location D:\\x\\server; $env:PYTHONUNBUFFERED='1'; uv run python -m billing.app 2>&1", "python scripts/poll_jobs.py --every 30",
    "python health_monitor.py", "node tail-logs.js", "uvicorn app.main:app --port 8000", "gunicorn app:app", "flask run --port 5000", "npx serve web",
    "npm run dev", "npm start", "node server.js", "python -m http.server 8000", "/d/x/bin/command-bridge serve 2>&1"])(
    "'%s' in the background leaves a finished turn idle", (cmd) => {
      const a = lane(session("kepler", bg("toolu_L1", cmd, NOW - 120)), { kepler: "done" });
      expect([a.activity, a.jobs]).toEqual(["idle", []]);
    });
  // test_real_work_that_mentions_watching_is_still_work
  it.each(["python -m pytest tests/test_watch.py -q", "uv run python -m billing.eval --n 29", "python scripts/build_watchlist.py",
    "python tests/test_poll_jobs.py", "npm run build", "python scripts/detail_report.py", "node build.js"])(
    "'%s' in the background is work", (cmd) => expect(activity(bg("toolu_W2", cmd, NOW - 120), "done")).toBe("working"));
  // Jobs that only wait read working for up to 6 h. A timer, a kept-up browser, and a launch-check.ps1 whose
  // name doesn't say it sleeps until a clock time: its own text does
  it.each(['$t=[datetime]::Today.AddHours(13).AddMinutes(56); $s=[int]($t - (Get-Date)).TotalSeconds; "sleeping $s s"; Start-Sleep -Seconds $s; "WAKE: start the job"',
    "sleep $delay && echo wake", "python D:/x/scripts/kiosk.py launch", "& 'D:/x/kiosk.py' launch --profile main"])(
    "'%s' in the background only waits", (cmd) => expect(activity(bg("toolu_T1", cmd, NOW - 120), "done")).toBe("idle"));
  it.each(["Start-Sleep 5; npm test", "sleep 2 && python train.py", "python scripts/launch_report.py", "node build.js --launch-date 2000-01-01"])(
    "'%s' in the background is work", (cmd) => expect(activity(bg("toolu_T2", cmd, NOW - 120), "done")).toBe("working"));
  it("a script that sleeps until a clock time only waits; one that polls its own child is work", () => {
    const dir = mkdtempSync(join(tmpdir(), "tni-script-")), waiter = join(dir, "launch-check.ps1"), worker = join(dir, "run_eval.py");
    writeFileSync(waiter, "$target = Get-Date '2000-01-01 16:00'\nwhile ((Get-Date) -lt $target) { Start-Sleep 60 }\ngh run list\n");
    writeFileSync(worker, "import subprocess, time\np = subprocess.Popen(['x'])\nwhile p.poll() is None:\n    time.sleep(1)\nprint('done')\n");
    expect(activity(bg("toolu_T3", `pwsh -NoProfile -File "${waiter}"`, NOW - 120), "done")).toBe("idle");
    expect(activity(bg("toolu_T4", `python ${worker}`, NOW - 120), "done")).toBe("working");
  });
  // test_a_listener_stays_excluded_inside_the_six_hours
  it("a listener stays excluded inside the six hours", () => expect(activity(bg("toolu_H3", "tail -f /tmp/build.log", NOW - 3 * 3600), "done")).toBe("idle"));
});

// ITS OPEN BACKGROUND WAITS: a lane whose only background calls wait (a voice watch, a server) shows no job, so a reader of
// the document could not tell it listening from gone quiet. Each is listed beside the jobs, shaped as one, until the
// harness ends it, and is never work
describe("open background waits, beside the jobs", () => {
  const watch = bg("toolu_W1", "command-bridge watch --lane kepler --context --background", NOW - 600);
  const waits = (lines: string[], herdr: Record<string, string> = { kepler: "idle" }) => lane(session("kepler", lines), herdr, NOW, ROSTER);
  it("a background watch is an open wait, no job, and no work", () =>
    expect(waits(watch)).toMatchObject({ activity: "idle", jobs: [], waits: [{ tool: "Bash", command: "command-bridge", sub: "watch", t: NOW - 600 }] }));
  it("a background server that only serves is one too", () =>
    expect(waits(bg("toolu_W2", "python -m http.server 8000", NOW - 300)).waits).toEqual([{ tool: "Bash", command: "http.server", sub: null, t: NOW - 300 }]));
  it("a Monitor is one too, with no background flag, until its notice", () => {
    const mon = [use("toolu_M1", "Monitor", { command: "tail -f build.log" }, NOW - 120), result("toolu_M1", NOW - 119, "Monitor started with ID: b1.")];
    expect([waits(mon).waits, waits([...mon, notified("toolu_M1", NOW - 5)]).waits]).toEqual([[{ tool: "Monitor", command: null, sub: null, t: NOW - 120 }], []]);
  });
  it("a background job that works is a job, never a wait", () =>
    expect(waits(bg("toolu_W3", "python long_eval.py", NOW - 60), { kepler: "done" })).toMatchObject({ jobs: [{ command: "long_eval.py" }], waits: [] }));
  it("a foreground watch is no background wait", () =>
    expect(waits([use("toolu_W4", "Bash", { command: "command-bridge watch --lane kepler" }, NOW - 30)]).waits).toEqual([]));
  it("ends at its notice, by its call or by its task id", () => {
    const byTask = JSON.stringify({ type: "user", timestamp: iso(NOW - 5), message: { content: "<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>" } });
    expect([waits([...watch, notified("toolu_W1", NOW - 5)]).waits, waits([...watch, byTask]).waits]).toEqual([[], []]);
  });
  it("ends at a TaskStop of it", () =>
    expect(waits([...watch, use("toolu_S1", "TaskStop", { task_id: "b1" }, NOW - 9), result("toolu_S1", NOW - 8)]).waits).toEqual([]));
  it("ends when its harness exits", () =>
    expect(waits([...watch, JSON.stringify({ type: "cost-state", sessionId: "s1" })]).waits).toEqual([]));
  it("is listed only while its pane is up, and only inside the job window", () => {
    expect(waits(watch, { magnus: "working" })).toMatchObject({ up: false, waits: [] });
    expect(waits(bg("toolu_W5", "command-bridge watch --lane kepler", NOW - 21601)).waits).toEqual([]);
  });
  it("lets no command text out: its program and subcommand only", () => {
    const out = gather({ now: NOW, sessions: [session("kepler", bg("toolu_W6", "command-bridge watch --lane SECRETWORD", NOW - 60))], herdr: { kepler: "idle" }, bridge: ROSTER });
    expect(JSON.stringify(out)).not.toContain("SECRETWORD");
  });
});

describe("background jobs (test_fleet_work.py)", () => {
  const job = bg("toolu_B1", "python long_eval.py", NOW - 60);
  it("a backgrounded job is work until its notification", () => {
    expect(activity(job, "done")).toBe("working");
    expect(activity([...job, notified("toolu_B1", NOW - 1)], "done")).toBe("idle");
  });
  it("a foreground call whose output mentions background is not a job", () =>
    expect(activity([use("toolu_G1", "Bash", { command: "grep -o 'running in background' log.jsonl" }, NOW - 60),
      result("toolu_G1", NOW - 59, "Command running in background with ID: bx9.")], "done")).toBe("idle"));
  it("an async sub-agent is work until it reports back", () => {
    const launch = [use("toolu_A1", "Agent", { description: "trace camera", prompt: "..." }, NOW - 120),
      result("toolu_A1", NOW - 119, [{ type: "text", text: "Async agent launched successfully." }])];
    expect(activity(launch, "done")).toBe("working");
    expect(activity([...launch, notified("toolu_A1", NOW - 1)], "done")).toBe("idle");
  });
  // From the live logs (jobs read running hours after they ended). An async agent ended with a
  // notice naming only its agentId as task id; a `task_status` record names only `taskId`; a sub-agent's TaskStop
  it("a job ends on any record that names its task id, and on a sub-agent's TaskStop", () => {
    const agent = [use("toolu_A2", "Agent", { description: "audit", prompt: "..." }, NOW - 600),
      result("toolu_A2", NOW - 599, [{ type: "text", text: "Async agent launched successfully.\nagentId: a5ca1ab1e0000001a (internal)" }])];
    const byTaskId = JSON.stringify({ type: "user", timestamp: iso(NOW - 60), message: { content: "<task-notification>\n<task-id>a5ca1ab1e0000001a</task-id>\n<status>completed</status>\n</task-notification>" } });
    expect([activity(agent, "done"), activity([...agent, byTaskId], "done")]).toEqual(["working", "idle"]);
    const shell = bg("toolu_B9", "python long_eval.py", NOW - 600);                  // its receipt: "with ID: b1"
    const status = (st: string) => JSON.stringify({ type: "attachment", timestamp: iso(NOW - 30), attachment: { type: "task_status", taskId: "b1", status: st } });
    expect([activity([...shell, status("running")], "done"), activity([...shell, status("completed")], "done")]).toEqual(["working", "idle"]);
    const stop = [use("toolu_S9", "TaskStop", { task_id: "b1" }, NOW - 90), result("toolu_S9", NOW - 89)];
    expect(activity([], "done", NOW, [...shell, ...stop])).toBe("idle");
    // (its sub-agent's job running, nothing of its own: delegating, `subsAtWork`, AC11 chunk 6; fleet.py's working)
    expect(activity([], "done", NOW, shell)).toBe("delegating");
  });
  // A HARNESS THAT EXITED ENDS ITS JOBS: a lane's async sub-agent leaves two jobs running (a PowerShell script and a Bash
  // wait), the lane stops the sub-agent with TaskStop, and the machine is shut down; Claude Code is resumed later in the
  // same log. No record ever ends the two jobs, so the lane would read working until something did. Every job started
  // before its harness's process ended is dead: the harness writes `cost-state` (untimestamped) as it exits. Every line
  // here is made up, in the shape the harness writes
  describe("a restart of the harness ends every job started before it", () => {
    const at = (s: number) => NOW - 3 * 3600 + s;      // 0 is the stretch's start
    const builder = [
      use("toolu_A1", "PowerShell", { command: '& "C:\\Users\\you\\scratch\\build_checks.ps1"', run_in_background: true }, at(41)),
      result("toolu_A1", at(42), "Command running in background with ID: bj1. Output is being written to: C:/tmp/tasks/bj1.output"),
      use("toolu_A2", "Bash", { command: 'until grep -q "^== done" /tmp/checks.log 2>/dev/null; do sleep 5; done; cat /tmp/checks.log', run_in_background: true }, at(50)),
      result("toolu_A2", at(50), "Command running in background with ID: bj2. Output is being written to: C:/tmp/tasks/bj2.output"),
    ];
    const before = [
      use("toolu_A3", "Agent", { description: "Build the next step", prompt: "...", run_in_background: true }, at(-1800)),
      result("toolu_A3", at(-1799), [{ type: "text", text: "Async agent launched successfully.\nagentId: a0000000000000001 (internal ID)" }]),
      use("toolu_A4", "TaskStop", { task_id: "a0000000000000001" }, at(70)),
      result("toolu_A4", at(70), '{"message":"Successfully stopped task: a0000000000000001 (Build the next step)","task_id":"a0000000000000001","task_type":"local_agent"}'),
      reply(at(161)),
      JSON.stringify({ type: "system", subtype: "turn_duration", durationMs: 100000, timestamp: iso(at(162)), isMeta: false }),
    ];
    const exit = [
      JSON.stringify({ type: "cost-state", sessionId: "s1" }),
      JSON.stringify({ type: "last-prompt", lastPrompt: "…", leafUuid: "u1" }),
      JSON.stringify({ type: "cost-state", sessionId: "s1" }),
      JSON.stringify({ type: "custom-title", customTitle: "kepler" }), JSON.stringify({ type: "agent-name", agentName: "kepler" }),
    ];
    const resumed = [JSON.stringify({ type: "system", subtype: "local_command", content: "<command-name>/rename</command-name>", timestamp: iso(at(3918)) })];
    const jobs = (lines: string[], now: number) => lane(session("kepler", lines, builder, true), { kepler: "idle" }, now, ROSTER);

    // (its turn recorded over, its shells running are listed, and are no work: a turn over is idle whatever shells run)
    it("reads its jobs as running before the shutdown", () =>
      expect(jobs(before, at(120))).toMatchObject({ activity: "idle", jobs: [{ command: "build_checks.ps1" }, { tool: "Bash" }] }));
    it("ends them once the harness has exited", () => expect(jobs([...before, ...exit], at(200))).toMatchObject({ activity: "idle", jobs: [] }));
    it("keeps them ended after the resume", () =>
      expect(jobs([...before, ...exit, ...resumed, reply(at(3940))], at(4000))).toMatchObject({ activity: "idle", jobs: [] }));
    it("counts a job started after the resume", () => {
      const fresh = [...before, ...exit, ...resumed, ...bg("toolu_N1", "python long_eval.py", at(3930)), reply(at(3932))];
      expect(jobs(fresh, at(4000))).toMatchObject({ activity: "working", jobs: [{ command: "long_eval.py" }] });
    });
    // A harness killed with its machine writes no cost-state; the resumed one says, for its own jobs only, that they
    // "didn't finish before the previous session ended" (seen after a crash). A sub-agent's jobs get no
    // such notice, so the notice ends every job started before it
    it("ends them on the resumed harness's notice that a job didn't finish before the previous session ended", () => {
      const notice = JSON.stringify({ type: "user", timestamp: iso(at(3918)), origin: { kind: "task-notification" }, message: { role: "user", content:
        "<task-notification>\n<task-id>bzx1</task-id>\n<tool-use-id>toolu_W0</tool-use-id>\n<status>stopped</status>\n<summary>Background shell command didn't finish before the previous session ended</summary>" } });
      const crashed = [...bg("toolu_W0", "python other_eval.py", at(30)), ...before, notice, reply(at(3925))];
      expect(jobs(crashed, at(4000))).toMatchObject({ activity: "idle", jobs: [] });
    });
    // The brief for this very fix quoted the notice's words, in its Agent call and in the receipt
    it("takes no prompt quoting the notice for a restart", () => {
      const brief = "...or the system notifications saying a task \"didn't finish before the previous session ended\")...";
      const launch = [use("toolu_01LQki", "Agent", { description: "Gatherer: stale jobs keep a lane working", prompt: brief, run_in_background: true }, at(3930)),
        result("toolu_01LQki", at(3930), [{ type: "text", text: `Async agent launched successfully. agentId: a5ca1ab1e0000003c ${brief}` }])];
      expect(jobs([...before, ...exit, ...resumed, ...launch, reply(at(3932))], at(4000))).toMatchObject({ activity: "working", jobs: [{ tool: "Agent" }] });
    });
  });
  // TaskStop names a sub-agent's job by the task id its own log's receipt gives, and the parent's log is read first
  it("a job ends on its parent's TaskStop, whichever log is read first", () => {
    const shell = bg("toolu_B9", "python long_eval.py", NOW - 600);                  // its receipt: "with ID: b1"
    const stop = [use("toolu_S9", "TaskStop", { task_id: "b1" }, NOW - 90), result("toolu_S9", NOW - 89)];
    expect(activity(stop, "done", NOW, shell)).toBe("idle");
  });
  // An async agent's end can be missing from its parent's log, but its own .meta.json says finished
  it("an async agent whose own record says finished is no job, read from the logs on disk", () => {
    const now = Date.now() / 1000, root = mkdtempSync(join(tmpdir(), "tni-meta-")), dir = join(root, "projects", "p"), subs = join(dir, "s1", "subagents");
    mkdirSync(subs, { recursive: true });
    const at = (t: number) => new Date(t * 1000).toISOString();
    writeFileSync(join(dir, "s1.jsonl"), [JSON.stringify({ type: "agent-name", agentName: "kepler" }),
      JSON.stringify({ type: "assistant", timestamp: at(now - 120), message: { content: [{ type: "tool_use", id: "toolu_M1", name: "Agent", input: { description: "x" } }] } }),
      JSON.stringify({ type: "user", timestamp: at(now - 119), message: { content: [{ type: "tool_result", tool_use_id: "toolu_M1", content: "Async agent launched successfully.\nagentId: a1" }] } }),
      JSON.stringify({ type: "assistant", timestamp: at(now - 118), message: { content: [{ type: "text", text: "started" }] } })].join("\n") + "\n");
    const meta = (finished: boolean) => writeFileSync(join(subs, "agent-a1.meta.json"), JSON.stringify({ toolUseId: "toolu_M1", requestShape: "background", ...(finished ? { finished: true } : {}) }));
    const jobsNow = () => { const r = new Reader([root], async () => ({})); r.scan(now); return gather({ now, sessions: r.sessions.values(), herdr: { kepler: "done" }, bridge: null }).agents[0]; };
    meta(false);
    expect(jobsNow()).toMatchObject({ activity: "working", jobs: [{ tool: "Agent" }] });
    meta(true);
    expect(jobsNow()).toMatchObject({ activity: "idle", jobs: [] });
  });
  it("a background job counts for six hours, and past them is orphaned", () => {
    expect(activity(bg("toolu_H5", "python long_eval.py", NOW - 5 * 3600), "done")).toBe("working");
    expect(activity(bg("toolu_H7", "python long_eval.py", NOW - 7 * 3600), "done")).toBe("idle");
  });
  it("a sub-agent's open call is its parent's work (test_a_subagents_files_and_commands_count_for_its_parent_lane)", () => {
    const watching = [use("toolu_w1", "Bash", { command: "command-bridge watch --lane kepler --since 5" }, NOW - 30)];
    expect(activity(watching, "working")).toBe("idle");
    expect(activity(watching, "working", NOW, [use("toolu_s2", "Bash", { command: "git status" }, NOW - 5)])).toBe("working");
  });
});

describe("watching is waiting, every other call and result is work (test_fleet_work.py)", () => {
  const watch = use("toolu_w1", "Bash", { command: "command-bridge watch --lane magnus --since 5" }, NOW - 30);
  it("a foreground watch alone is not work", () => {
    expect(activity([watch], null)).toBe("idle");          // no work seen at all: fleet.py's unknown
    expect(activity([watch], "working")).toBe("idle");     // herdr's working is only the watch call in flight
  });
  it("a running tool call is work even with a watch open", () =>
    expect(activity([watch, use("toolu_r1", "Read", { file_path: "/x/a.py" }, NOW)], "working")).toBe("working"));
  it("a watch that returned is not in watch", () => expect(activity([watch, result("toolu_w1", NOW - 1)], "working")).toBe("working"));
  it("a backgrounded watch is not in watch", () =>
    expect(activity(bg("toolu_w2", "command-bridge watch --since 5", NOW - 60), "working")).toBe("working"));
  // Live, 0 of 11 against its own log (another lane 9 of 11): a lead queues its say and its watch in
  // ONE background call, then ends its turn. Herdr says working the whole time the watch runs, and no foreground watch is
  // open, so the gatherer said working; its log (and Command Bridge, which sees the live watch) said waiting. The lines are
  // the lead's own, its turn's end marked by the model's `end_turn`
  it("a turn ended with its say and watch running in the background is waiting, though herdr says working", () => {
    const t = NOW - 50, said = (time: number, stop: string, content: object[]) =>
      JSON.stringify({ type: "assistant", timestamp: iso(time), message: { stop_reason: stop, content } });
    const notice = (id: string, task: string, time: number) => JSON.stringify({ type: "user", timestamp: iso(time),
      message: { content: `<task-notification>\n<task-id>${task}</task-id>\n<tool-use-id>${id}</tool-use-id>\n<status>completed</status>` } });
    const lines = [
      notice("toolu_aqo5kr", "b0000job1", t),
      said(t + 2, "tool_use", [{ type: "tool_use", id: "toolu_39A8PS", name: "Read", input: { file_path: "C:/tmp/tasks/b0000job1.output" } }]),
      result("toolu_39A8PS", t + 2),
      said(t + 6, "tool_use", [{ type: "tool_use", id: "toolu_9UQsJq", name: "PowerShell", input: { run_in_background: true, command:
        "$cb='D:/dev/command-bridge/bin/command-bridge.cmd'; & $cb canvas copy a-board --from rigel --lane magnus 2>&1 | Out-Null; & $cb say --lane magnus --show a-board \"…\"; & $cb watch --lane magnus --since 100 --context --background" } }]),
      result("toolu_9UQsJq", t + 7, "Command running in background with ID: b0000job2. Output is being written to: C:/tmp/tasks/b0000job2.output."),
      said(t + 9, "tool_use", [{ type: "thinking", thinking: "" }]),
      said(t + 12, "tool_use", [{ type: "tool_use", id: "toolu_qBju8R", name: "PowerShell", input: { command: "D:/dev/command-bridge/bin/command-bridge.cmd say --lane magnus --replaces all --now \"…\"" } }]),
      result("toolu_qBju8R", t + 14),
      said(t + 19, "end_turn", [{ type: "thinking", thinking: "" }]),
      said(t + 19, "end_turn", [{ type: "text", text: "…" }]),
      JSON.stringify({ type: "system", subtype: "turn_duration", durationMs: 19128, timestamp: iso(t + 19.1) }),
    ];
    const magnus = (upto: number, now: number) =>
      lane(session("magnus", lines.slice(0, upto), [], true), { magnus: "working" }, now, parseBridge({ lanes: ["magnus"] })).activity;
    expect(magnus(lines.length, NOW)).toBe("idle");             // turn over, only the background watch running: waiting for the user
    expect(magnus(6, t + 10)).toBe("working");                  // mid-turn, the watch already running: herdr's working stands
    const woken = [...lines, notice("toolu_9UQsJq", "b0000job2", NOW)];   // the watch returns: a turn handed back
    expect(lane(session("magnus", woken, [], true), { magnus: "working" }, NOW + 1, parseBridge({ lanes: ["magnus"] })).activity).toBe("working");
    // answering, with no new watch: the ended watch parks nothing, and herdr's working stands while its turn is open
    const answering = [...woken, said(NOW + 2, "tool_use", [{ type: "text", text: "…" }])];
    expect(lane(session("magnus", answering, [], true), { magnus: "working" }, NOW + 3, parseBridge({ lanes: ["magnus"] })).activity).toBe("working");
    // (its reply ending the turn is the turn over, with or without the harness's `turn_duration` after it: idle)
    const answered = [...woken, said(NOW + 2, "end_turn", [{ type: "text", text: "…" }])];
    expect(lane(session("magnus", answered, [], true), { magnus: "working" }, NOW + 3, parseBridge({ lanes: ["magnus"] })).activity).toBe("idle");
  });
  it("the watch result does not count as work", () => expect(activity([watch, result("toolu_w1", NOW - 1)], null)).toBe("idle"));
  // Two rules: a turn open in its own log is working even when herdr has called it over,
  // and an open call that only waits, a watch or a listener, is idle
  it("a call of its own still open is working, though herdr says its turn is over", () => {
    const call = use("toolu_o1", "Bash", { command: "python long.py" }, NOW - 30);
    expect(activity([call], "done")).toBe("working");
    expect(activity([call, result("toolu_o1", NOW - 25)], "done")).toBe("idle");
  });
  // Found, 0 of 11: `say` and `watch` run side by side, the say's result lands after the watch has opened, and
  // the turn read as open for minutes while its log and Command Bridge said it was waiting
  it("say and watch side by side: once only the watch is open it is idle, whatever order the results landed in", () => {
    const t = NOW - 90, side = [use("toolu_sy", "PowerShell", { command: "& $cb say --lane magnus 'ok'" }, t),
      use("toolu_wa", "PowerShell", { command: "& D:/x/bin/command-bridge.cmd watch --lane magnus --since 5" }, t + 0.2), result("toolu_sy", t + 3)];
    for (const herdr of ["working", "done", null] as const) {
      const a = lane(session("magnus", side, [], true), herdr === null ? null : { magnus: herdr }, NOW, parseBridge({ lanes: ["magnus"] }));
      expect([herdr, a.activity]).toEqual([herdr, "idle"]);
    }
  });
  // AC3: a notification opened its turn and the gatherer said idle until its first call, 3 s on
  it("a turn handed back to it and not yet answered is working, though herdr says its turn is over", () => {
    const k = (lines: string[], open: boolean, now = NOW) => {
      const a = lane(session("kepler", lines, [], open), { kepler: "done" }, now, ROSTER);
      return a.activity;
    };
    const prompted = [use("toolu_x1", "Read", { file_path: "/x/a.py" }, NOW - 300), result("toolu_x1", NOW - 299), reply(NOW - 298), prompt("next", NOW - 2)];
    expect([k(prompted, true), k(prompted, false)]).toEqual(["working", "idle"]);
    expect(k(prompted, true, NOW + 700)).toBe("idle");                                  // an unanswered prompt 10 minutes old is no turn
    expect(k([...prompted.slice(0, 3), prompt("[Request interrupted by user]", NOW - 2)], true)).toBe("idle");
  });
  it.each(["agent-mail wait --lane kepler", "tail -f /tmp/build.log", "python scripts/poll.py"])(
    "an open foreground '%s' only waits", (cmd) => {
      const open = [use("toolu_l1", "Bash", { command: cmd }, NOW - 60)];
      expect([activity(open, "working"), activity(open, "done"), activity(open, null)]).toEqual(["idle", "idle", "idle"]);
    });
  it("say then watch: the say is work, the watch it waits in is idle", () => {
    const sayWatch = [use("toolu_sw", "PowerShell", { command: "$cb='D:/x/bin/command-bridge.cmd'; & $cb say --lane kepler 'done'; & $cb watch --lane kepler" }, NOW - 5)];
    expect(activity(sayWatch, null)).toBe("working");
    expect(activity(sayWatch, null, NOW + 30)).toBe("idle");
    expect(activity(sayWatch, "working", NOW + 30)).toBe("idle");
  });
  it("a result is work: a long call that just answered is recent work (test_finished_work_is_recent_but_no_longer_pending)", () => {
    const long = [use("toolu_c1", "Bash", { command: "python long.py" }, NOW - 300), result("toolu_c1", NOW - 5)];
    expect(activity(long, "closed")).toBe("working");
    expect(activity(long, "closed", NOW + 20)).toBe("off");
  });
});

describe("the lane states (test_watch_fleet.py)", () => {
  const old = [use("toolu_o1", "Read", { file_path: "/x/a.py" }, NOW - 101), result("toolu_o1", NOW - 100)];
  const fresh = [use("toolu_f1", "Read", { file_path: "/x/a.py" }, NOW - 6), result("toolu_f1", NOW - 5)];
  it("recent work is working", () => expect(activity(fresh, null)).toBe("working"));
  it("no work seen is unknown, which is idle", () => expect(lane(session("kepler", []), null, NOW, ROSTER).activity).toBe("idle"));
  it("thinking past the recent window stays working", () => expect(activity(old, "working")).toBe("working"));
  it("with no herdr a lane outside a watch stays working", () => expect(activity(old, null)).toBe("working"));
  it("a lane with no herdr pane is off", () => expect(activity(old, "closed")).toBe("off"));
  it("a closed lane with no work on record is off", () => expect(activity([], "closed")).toBe("off"));
  it("a call or job a closed lane left open is not work", () => {
    expect(activity([use("toolu_p1", "Bash", { command: "python x.py" }, NOW - 100)], "closed")).toBe("off");
    expect(activity(bg("toolu_p2", "python x.py", NOW - 100), "closed")).toBe("off");
  });
  it("a lane outside herdr with fresh tool work is working", () => expect(activity(fresh, "closed")).toBe("working"));
  it("a pane herdr can't call is not a closed lane", () => expect(activity(old, "unknown")).toBe("working"));
  it("herdr idle with recent work is idle", () => {
    const a = lane(session("kepler", fresh), { kepler: "idle" });
    expect([a.activity, a.since]).toEqual(["idle", NOW - 5]);
  });
  it("a turn over with a background job running is working", () => expect(activity([...old, ...bg("toolu_j1", "python e.py", NOW - 90)], "done")).toBe("working"));
  it("a foreground watch is idle unless a job is running", () => {
    const parked = [...old, use("toolu_w1", "Bash", { command: "command-bridge watch --since 5" }, NOW - 50)];
    expect(activity(parked, "working")).toBe("idle");
    expect(activity([...bg("toolu_j2", "python e.py", NOW - 90), ...parked], "working")).toBe("working");
  });
  it("herdr blocked is waiting", () => expect(activity(old, "blocked")).toBe("waiting"));
});

describe("herdr's answer (test_herdr_status.py)", () => {
  const tick = () => new Promise((ok) => setTimeout(ok, 0));
  it("a failed herdr read keeps the last answer, then lets go", async () => {
    const answers: (Record<string, string> | null)[] = [{ vega: "idle" }, null, null];
    const src = heldSource(async () => answers.shift() ?? null, 5, 30);
    await src.ask(5000);
    expect(src.read(5000)).toEqual({ vega: "idle" });
    src.read(5006); await tick();
    expect(src.read(5006)).toEqual({ vega: "idle" });
    src.read(5036); await tick();
    expect(src.read(5036)).toBeNull();
  });
  // (the slow AC2 check, 1 run in 3-5: the contract's first live document was built before Command Bridge's status
  // had answered once, so a lane only it names was missing; `settled` says the source has answered, with facts or
  // with none, and the server builds nothing before it)
  it("is settled only once its first ask has answered, with facts or with none", async () => {
    let release: (v: Record<string, string> | null) => void = () => {};
    const src = heldSource(() => new Promise<Record<string, string> | null>((ok) => { release = ok; }), 5, 30);
    expect(src.settled()).toBe(false);
    src.read(5000);
    expect(src.settled()).toBe(false);
    release(null); await tick();
    expect(src.settled()).toBe(true);
    const failing = heldSource(async () => { throw new Error("no Command Bridge"); }, 5, 30);
    await failing.ask(5000);
    expect(failing.settled()).toBe(true);
  });
  it("still looking past its hold keeps the last facts: a Command Bridge being found again drops none of its lanes", async () => {
    const answers: (Record<string, string> | null | undefined)[] = [{ vega: "idle" }, undefined, undefined, undefined];
    const src = heldSource(async () => answers.shift(), 1, 5);
    await src.ask(5000);
    for (const t of [5006, 5020, 5060]) await src.ask(t);
    expect(src.read(5060)).toEqual({ vega: "idle" });
  });
  it("one reading of Command Bridge for both sides: still looking stays undefined, none stays null", () => {
    expect(bridgeFrom(undefined)).toBeUndefined();
    expect(bridgeFrom(null)).toBeNull();
    expect(bridgeFrom({ lane: "vega", lanes: ["vega", "rigel"], liaisons: { vega: ["rigel"] } })?.lanes).toEqual(["vega", "rigel"]);
  });
  it("an answer of 'still looking' (undefined) neither settles it nor changes what it holds", async () => {
    const answers: (Record<string, string> | null | undefined)[] = [undefined, { vega: "idle" }, undefined];
    const src = heldSource(async () => answers.shift(), 5, 30);
    await src.ask(5000);
    expect([src.settled(), src.read(5000)]).toEqual([false, null]);
    await src.ask(5006);
    await src.ask(5012);
    expect([src.settled(), src.read(5012)]).toEqual([true, { vega: "idle" }]);
  });
  it("herdr is asked at most once per TTL", async () => {
    let asked = 0;
    const src = heldSource(async () => { asked++; return { vega: "idle" }; }, 5, 30);
    await src.ask(5000);
    src.read(5002); src.read(5004.9); await tick();
    expect(asked).toBe(1);
    src.read(5005.1); await tick();
    expect(asked).toBe(2);
  });
});

// A TEARDOWN: a lead sends each of its agents `/exit`. From then herdr says `blocked` (the "stop tasks" prompt for their
// background watches), and a gatherer that took that for a question would raise their hands until the panes closed. One
// lane's records, made up in the shape the harness writes: its watch re-armed in the background, its reply, the
// harness's end of turn; then, exiting, `cost-state` around `last-prompt`, and the killed watch's notice queued after
// them, which read as a turn handed back and as the process up again
describe("an agent being torn down goes to bed, no hand up", () => {
  // (a made-up stretch, its clock read from the file's own NOW: `hh:mm:ss` after it)
  const T = (hms: string) => NOW + hms.split(":").reduce((s, p) => s * 60 + Number(p), 0);
  const turn = [
    use("toolu_B1", "Bash", { command: "command-bridge watch --lane lyra --background", run_in_background: true }, T("00:28:20")),
    result("toolu_B1", T("00:28:25"), "Command running in background with ID: bw1. Output is being written to: C:/tmp/tasks/bw1.output"),
    JSON.stringify({ type: "assistant", timestamp: iso(T("00:28:30")), message: { content: [{ type: "text", text: "Listening again." }] } }),
    JSON.stringify({ type: "system", subtype: "turn_duration", durationMs: 90000, timestamp: iso(T("00:28:30.500")), isMeta: false }),
  ];
  const exiting = [
    JSON.stringify({ type: "cost-state", sessionId: "s2" }),
    JSON.stringify({ type: "last-prompt", lastPrompt: "…", leafUuid: "x" }),
    JSON.stringify({ type: "cost-state", sessionId: "s2" }),
    JSON.stringify({ type: "queue-operation", operation: "enqueue", timestamp: iso(T("00:37:00.500")), sessionId: "s2",
      content: "<task-notification>\n<task-id>bw1</task-id>\n<tool-use-id>toolu_B1</tool-use-id>\n<status>killed</status>\n<summary>Background command \"Listen in the background\" was stopped</summary>\n</task-notification>" }),
  ];
  const BR = parseBridge({ lanes: ["lyra"] });
  const rec = (lines: string[], herdr: string, now: number) => lane(session("lyra", lines, [], true), { lyra: herdr }, now, BR);

  it("herdr's blocked for the exit prompt, its turn recorded over: in bed, no hand", () =>
    expect(rec(turn, "blocked", T("00:36:40"))).toMatchObject({ up: false, activity: "idle" }));
  it("its harness exited, the pane not yet closed: in bed, whatever herdr says", () => {
    for (const h of ["blocked", "working", "done"]) expect(rec([...turn, ...exiting], h, T("00:37:02"))).toMatchObject({ up: false, activity: "idle" });
  });
  // A DIALOG ON ITS SCREEN while herdr says idle (src/server/dialog.ts): a session resumed onto its trust dialog has its
  // last turn recorded over and writes nothing until it is answered, so its hand is up however its log ends
  it("a dialog read off its screen, its turn recorded over: a hand up", () =>
    expect(rec(turn, DIALOG, T("00:36:40"))).toMatchObject({ up: true, activity: "waiting" }));
  it("a dialog on a pane whose harness exited: in bed, as any word", () =>
    expect(rec([...turn, ...exiting], DIALOG, T("00:37:02"))).toMatchObject({ up: false, activity: "idle" }));
  it("a hand up for its own open call still is one", () => {
    const asking = [...turn, use("toolu_q", "AskUserQuestion", { questions: [] }, T("00:30:00"))];
    expect(rec(asking, "blocked", T("00:30:05"))).toMatchObject({ up: true, activity: "waiting" });
  });
  it("resumed in the same log, it is up again", () => {
    const resumed = [...turn, ...exiting, prompt("you are lyra", T("01:00:00"))];
    expect(rec(resumed, "working", T("01:00:02"))).toMatchObject({ up: true, activity: "working" });
  });
});

// A LEAD (stage 4's live check: 0/11 against its own log): its turn ended with the model's reply
// and the harness's `turn_duration` record, and herdr went on saying "working" for half an hour, its terminal title back
// at idle. Command Bridge, taking herdr's word, agreed with the gatherer; the log is the better witness
describe("a turn the harness recorded over is idle, whatever herdr says", () => {
  const ended = (t: number) => JSON.stringify({ type: "system", subtype: "turn_duration", durationMs: 647457, timestamp: iso(t) });
  const work = [prompt("go", NOW - 1700), use("toolu_r", "Read", { file_path: "D:/repo/a.ts" }, NOW - 1690), result("toolu_r", NOW - 1689), reply(NOW - 1642)];
  // (the log exactly as given: its own reply is already in it)
  const activity = (lines: string[], herdr: string | null) => lane(session("kepler", lines, [], true), herdr === null ? null : { kepler: herdr }, NOW, ROSTER).activity;

  it("herdr's stale working, 30 minutes after the recorded end: idle", () => {
    expect(activity([...work, ended(NOW - 1642)], "working")).toBe("idle");
    expect(activity([...work, ended(NOW - 1642)], null)).toBe("idle");
  });
  it("without the record, herdr's word stands (Command Bridge's rule)", () => {
    expect(activity(work, "working")).toBe("working");
  });
  it("a new prompt after the end opens the turn again", () => {
    expect(activity([...work, ended(NOW - 1642), prompt("next", NOW - 5)], "working")).toBe("working");
  });
  it("an old end says nothing of a later turn: one answered since, with no end of its own, takes herdr's word", () => {
    expect(activity([...work, ended(NOW - 1642), prompt("next", NOW - 100), reply(NOW - 90)], "working")).toBe("working");
  });
  // A TURN OVER IS IDLE WHATEVER BACKGROUND SHELLS RUN (JJ: "If this agent is not doing anything, why do I see them for
  // twenty-five minutes on a file it is not acting on"); an async sub-agent it launched, still at work, is work
  it("a background shell of its own still running is no work after the end: idle, the job still listed", () => {
    const s = session("kepler", [...work, ...bg("toolu_j", "npm test", NOW - 1660), ended(NOW - 1642)], [], true);
    expect(lane(s, { kepler: "working" }, NOW, ROSTER)).toMatchObject({ activity: "idle", jobs: [{ command: "npm" }] });
    expect(lane(s, null, NOW, ROSTER).activity).toBe("idle");
  });
  it("an async sub-agent it launched, still running after the end, is work", () => {
    const launched = [use("toolu_a", "Agent", { description: "x", prompt: "...", run_in_background: true }, NOW - 1660),
      result("toolu_a", NOW - 1659, [{ type: "text", text: "Async agent launched successfully.\nagentId: a0000000000000001 (internal ID)" }])];
    expect(activity([...work, ...launched, ended(NOW - 1642)], "working")).toBe("working");
  });
});
