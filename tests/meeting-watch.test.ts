// A USER'S MEETING TOOL IS A TOOL WITH SUBCOMMANDS, AND ITS WATCH IS A MEETING WAIT, when their `TNI_TOOLS` says so (here
// `meet`: its subcommands, a `park` for its watch, a channel row that waits on people). Its record, reprocess and watch each
// get their own station, and its watch parks like Command Bridge's: idle and listening, its hand down. A raised hand must
// mean the agent needs its person, and a tool listening to a meeting doesn't; a question to the person during the watch
// still raises it.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ContractEvent } from "../src/server/builder";

const dir = mkdtempSync(join(tmpdir(), "tni-meet-"));
const tools = join(dir, "tools.json");
writeFileSync(tools, JSON.stringify({ subcommands: ["meet"], park: { meet: "^watch$" }, channels: [{ cmd: "meet", sub: "watch", waits: "person" }] }));
let builder: typeof import("../src/server/builder"), cc: typeof import("../src/server/claude-code");
let reader: typeof import("../src/server/reader"), shell: typeof import("../src/server/shell");
beforeAll(async () => {
  vi.stubEnv("TNI_TOOLS", tools);
  vi.resetModules();
  [builder, cc, reader, shell] = await Promise.all([import("../src/server/builder"), import("../src/server/claude-code"),
    import("../src/server/reader"), import("../src/server/shell")]);
});
afterAll(() => { vi.unstubAllEnvs(); vi.resetModules(); rmSync(dir, { recursive: true, force: true }); });

const LINES: [string, [string, string | null][]][] = [
  ["meet watch --session s1 --since 3 --fields \"id,name\"", [["meet", "watch"]]],
  ["meet consumed --session s1 --since 3; meet watch --session s1 --since 3", [["meet", "consumed"], ["meet", "watch"]]],
  ["meet record start --session s1 *> C:/t/engine.log", [["meet", "record"]]],
  ["meet reprocess --session s1", [["meet", "reprocess"]]],
];

describe("the meeting tool's subcommand is its station", () => {
  it.each(LINES)("'%s'", (line, runs) => {
    expect(shell.normalizeCommand(line)).toEqual(runs);
    expect(reader.parseCommand(line)).toMatchObject({ cmd: "meet", sub: runs[0][1] });
    expect(reader.commandOfRuns(runs)).toEqual({ cmd: "meet", sub: runs[0][1] });
  });
});

const T = Date.parse("2026-11-12T15:01:00Z") / 1000;
/** A lane's calls through the real adapter, then the builder's word for it at `now`. */
function lane(calls: { id: string; tool: string; input: object; t: number }[], now: number) {
  const st = Object.assign(cc.newLogState("s-a"), { started: true, name: "worker-a" });
  const mem = builder.newMemory();
  let seq = 0;
  builder.apply(mem, { seq: ++seq, t: T - 5, agent: "s-a", name: "worker-a", parent: null, kind: "state", state: "working" } as ContractEvent);
  const drafts = calls.flatMap((c) => cc.adaptLine(st, JSON.stringify({ type: "assistant", timestamp: new Date(c.t * 1000).toISOString(), cwd: "D:/x",
    message: { content: [{ type: "tool_use", id: c.id, name: c.tool, input: c.input }] } })));
  for (const e of drafts) builder.apply(mem, { ...e, seq: ++seq } as ContractEvent);
  builder.apply(mem, { seq: ++seq, t: calls.at(-1)!.t, agent: "s-a", name: "worker-a", parent: null, kind: "state", state: "waiting_person" } as ContractEvent);
  return { drafts, agent: builder.build(mem, { now, bridge: null }).agents.find((a) => a.lane === "worker-a")! };
}
const watch = { id: "toolu_w", tool: "PowerShell", input: { command: LINES[1][0] }, t: T };

describe("a meeting watch waits on people, listening, its hand down", () => {
  it("the call waits on a person", () => {
    expect(lane([watch], T + 5).drafts.find((e) => e.kind === "call")!.waits).toBe("person");
  });
  it("in a foreground meeting watch it is idle, since the watch (parked, as in Command Bridge's)", () => {
    expect(lane([watch], T + 30).agent).toMatchObject({ activity: "idle", since: T });
  });
  it("a question to the person during the watch still raises its hand", () => {
    const ask = { id: "toolu_q", tool: "AskUserQuestion", input: { questions: [] }, t: T + 10 };
    expect(lane([watch, ask], T + 40).agent.activity).toBe("waiting");
  });
});
