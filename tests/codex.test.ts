import { apply, build, newMemory } from "../src/server/builder";
import { step, newWorldMemory } from "../src/server/world";
import { expect, it } from "vitest";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { newLogState } from "../src/server/claude-code";
import { codexLine } from "../src/server/codex";
import { Reader } from "../src/server/reader";
import { Gatherer } from "../src/server/gatherer";

it("reads registered rollouts beside Claude, counts responses once, and resumes across a partial record", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rollouts-"));
  try {
    const id = "00000000-0000-4000-8000-000000000001", now = Date.now();
    const day = join(dir, "sessions", "2020", "01", "01");
    mkdirSync(day, { recursive: true });
    mkdirSync(join(dir, "tni-lanes"));
    writeFileSync(join(dir, "tni-lanes", id), "pilot\n");
    const projects = join(dir, "projects", "sample");
    mkdirSync(projects, { recursive: true });
    const line = (type: string, payload: object, offset = 0) => JSON.stringify({ timestamp: new Date(now + offset).toISOString(), type, payload });
    writeFileSync(join(projects, "other.jsonl"), JSON.stringify({ timestamp: new Date(now).toISOString(), type: "user", cwd: "/sample", message: { content: "hello" } }) + "\n");
    const log = join(day, "rollout-2020-01-01T00-00-00-" + id + ".jsonl");
    const usage = { input_tokens: 15, cached_input_tokens: 7, output_tokens: 6, reasoning_output_tokens: 2, total_tokens: 21 };
    const response = (response_id: string) => line("token_usage_record", { response_id, usage });
    const mirror = line("event_msg", { type: "token_count", info: { total_token_usage: usage, last_token_usage: usage } });
    const secret = "do not publish my words";
    const start = line("event_msg", { type: "task_started", turn_id: "turn-one" });
    const end = line("event_msg", { type: "task_complete", turn_id: "turn-one", last_agent_message: secret }, 9);
    writeFileSync(log, [
      line("session_meta", { id, cwd: "/sample", base_instructions: secret }), start, start,
      line("turn_context", { model: "sample-model", cwd: "/sample" }),
      line("response_item", { type: "message", role: "user", content: [{ text: secret }] }),
      line("response_item", { type: "function_call", name: "exec_command", call_id: "c1", arguments: JSON.stringify({ cmd: "git status" }) }),
      line("response_item", { type: "function_call_output", call_id: "c1", output: secret }),
      // (a compaction in a log whose holdings aren't followed says nothing of what is held: no `held`, not null)
      line("compacted", {}),
      response("first"), mirror, response("first"), response("second"), end.slice(0, -2),
    ].join("\n"));
    const options = { configDirs: [dir], codexDirs: [dir], stateDir: join(dir, "state"), since: 0 };
    const g = new Gatherer(options);
    const events = await g.step(now / 1000 + 1);
    expect(events.some(e => e.agent === "other" && e.harness === "claude-code")).toBe(true);
    const own = events.filter(e => e.agent === id);
    expect(own.filter(e => e.kind === "spend").map(e => [e.msg, e.tokens])).toEqual(["first", "second"].map(k => [k, {
      input: 8, output: 6, cache_read: 7, cache_write_5m: 0, cache_write_1h: 0,
    }]));
    expect(own.every(e => e.harness === "codex" && e.name === "pilot")).toBe(true);
    expect(own.filter(e => e.kind === "message").map(e => e.channel)).toEqual(["prompt"]);
    expect(own.find(e => e.kind === "call")).toMatchObject({ call: "c1", cmd: "git", sub: "status" });
    expect(own.find(e => e.kind === "result")).toMatchObject({ call: "c1" });
    expect(own.filter(e => e.kind === "compact").map(e => "held" in e)).toEqual([false]);
    expect(g.entities(now / 1000).agents.find(a => a.id === id)?.context).toMatchObject({ used: 15, model: "sample-model" });
    appendFileSync(log, end.slice(-2) + "\n");
    const reader = new Reader([dir], undefined, [dir]);
    reader.scan(now / 1000 + 2);
    const session = reader.sessions.get(log)!;
    expect(session).toMatchObject({ id, name: "pilot", tokens: 12, cwd: "/sample", context: { used: 15, model: "sample-model" } });
    expect(session.prompts).toHaveLength(1);
    expect(session.turnEndT).toBe((now + 9) / 1000);
    const resumed = await new Gatherer(options).step(now / 1000 + 2);
    expect(resumed.filter(e => e.agent === id && ["message", "spend"].includes(e.kind)).map(e => e.channel)).toEqual(["reply"]);
    expect(JSON.stringify([...events, ...resumed])).not.toContain(secret);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

it("uses cumulative increments in older rollouts and counts a repeated total only once", () => {
  const st = newLogState("thread");
  st.codex = {};
  const line = (total: number, last: number) => JSON.stringify({ timestamp: "2020-03-21T07:00:00Z", type: "event_msg", payload: {
    type: "token_count", info: { total_token_usage: { total_tokens: total, input_tokens: total - 3, output_tokens: 3 },
      last_token_usage: { input_tokens: last, output_tokens: 1 } },
  } });
  const spend = [line(10, 6), line(10, 6), line(18, 7)].flatMap(l => codexLine(st, l)).filter(e => e.kind === "spend");
  expect(spend.map(e => [e.tokens!.input, e.tokens!.output])).toEqual([[6, 1], [8, 0]]);
});

it("places a rollout created after startup at the file its wrapped shell read, including a late lane label", async () => {
  const dir = mkdtempSync(join(tmpdir(), "new-rollout-"));
  try {
    const id = "00000000-0000-4000-8000-000000000002", now = Date.now() / 1000;
    const day = join(dir, "sessions", "2020", "01", "01"), registry = join(dir, "tni-lanes");
    mkdirSync(day, { recursive: true });
    mkdirSync(registry);
    const reader = new Reader([], undefined, [dir]);
    const g = new Gatherer({ configDirs: [], codexDirs: [dir], stateDir: join(dir, "state"), since: now - 10 });
    const memory = newMemory();
    const tick = async (at: number) => {
      reader.scan(at);
      const events = await g.step(at, { pilot: "working" });
      for (const event of events) if (event.job !== "handed") apply(memory, { ...event, job: event.job });
      return events;
    };
    await tick(now);
    const log = join(day, "rollout-sample-" + id + ".jsonl");
    const record = (type: string, payload: object, dt: number) =>
      JSON.stringify({ timestamp: new Date((now + dt) * 1000).toISOString(), type, payload }) + "\n";
    writeFileSync(log, record("session_meta", { id, cwd: dir }, 0));
    await tick(now + 1);
    writeFileSync(join(registry, id), "pilot\n");
    appendFileSync(log, record("event_msg", { type: "task_started", turn_id: "one" }, 2)
      + record("response_item", { type: "custom_tool_call", name: "exec", call_id: "wrapper", input: "private code" }, 3)
      + record("event_msg", { type: "item_completed", item: { type: "CommandExecution", id: "inner", status: "completed",
        cwd: pathToFileURL(dir).href, parsed_cmd: [{ type: "read", path: "guide.md", cmd: "cat guide.md" }], duration: { secs: 0, nanos: 50000000 },
        aggregated_output: "private contents" } }, 4)
      + record("response_item", { type: "custom_tool_call_output", call_id: "wrapper", output: "private contents" }, 5));
    const events = await tick(now + 6);
    const doc = build(memory, { now: now + 6, bridge: null, files: () => ({ repo: "sample", rel: "guide.md", note: null }) });
    expect(step(newWorldMemory(), doc).agents.find(a => a.lane === "pilot")?.at).toMatchObject({ floor: "sample" });
    expect(reader.sessions.get(log)?.lastCall).toMatchObject({ target: expect.stringMatching(/guide\.md$/), op: "read" });
    expect(events.filter(e => e.call === "inner").map(e => e.kind)).toEqual(["call", "result"]);
    expect(JSON.stringify(events)).not.toContain("private contents");
    expect(JSON.stringify(events)).not.toContain("private code");
    appendFileSync(log, record("event_msg", { type: "item_completed", item: { type: "CommandExecution", id: "later",
      status: "failed", parsed_cmd: [{ type: "unknown", cmd: "git status" }], exit_code: 1 } }, 7));
    const later = await tick(now + 8);
    expect(later.find(e => e.call === "later" && e.kind === "call")).toMatchObject({ runs: [["git", "status"]] });
    expect(later.find(e => e.call === "later" && e.kind === "result")).toMatchObject({ outcome: "error" });
    expect(g.entities(now + 8).agents.find(a => a.id === id)?.commands["git status"]?.n).toBe(1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

it("maps legacy patch touches, agent notes, questions and searches without exporting their contents", () => {
  const st = newLogState("thread");
  st.codex = { cwd: "/sample" };
  const project = (type: string, payload: object) => codexLine(st, JSON.stringify({
    type, timestamp: "2020-03-21T07:00:00Z", payload,
  }));
  const patch = { type: "patch_apply_end", call_id: "patch", success: false,
    changes: { "one.txt": { type: "update", move_path: "two.txt" }, "three.txt": { type: "delete" } } };
  const touches = project("event_msg", patch);
  expect(touches.filter(e => e.kind === "call").map(e => [e.op, e.path, e.chars])).toEqual(
    ["one", "two", "three"].map(n => ["edit", "/sample/" + n + ".txt", null]));
  expect(touches.filter(e => e.kind === "result").map(e => e.outcome)).toEqual(["error", "error", "error"]);
  expect(project("event_msg", patch)).toEqual([]);
  const note = project("response_item", { type: "function_call", name: "send_message", call_id: "note",
    arguments: JSON.stringify({ target: "worker", message: "private contents" }) });
  expect(note.find(e => e.kind === "message")).toMatchObject({ channel: "note" });
  expect(JSON.stringify(note)).not.toContain("private contents");
  expect(project("response_item", { type: "function_call", name: "request_user_input", call_id: "ask" })[0])
    .toMatchObject({ tool: "AskUserQuestion", waits: "person" });
  const search = { type: "item_completed", item: { type: "Extension", kind: "web.search", id: "search", query: "private contents" } };
  expect(project("event_msg", search).map(e => [e.kind, e.op])).toEqual([["call", "fetch"], ["result", undefined]]);
  expect(project("event_msg", { type: "web_search_end", call_id: "search" })).toEqual([]);
  expect(project("compacted", {})[0]).toMatchObject({ kind: "compact", trigger: null, pre: null, post: null });
});
