// THE READER PARKS WHAT THE BUILDER PARKS: a background call that only waits places nothing, in both (`onlyWaitsAway`; the
// reader's `away`), but a watch on people talking parks and stays, the listen loop reads it: Command Bridge's watch, and any
// watch a user's `TNI_TOOLS` names in `park` (here a meeting tool's, `meet watch`). The builder once kept that list in its
// own PARK while the reader wrote Command Bridge's alone inline, so a background meeting watch was dropped by the reader (no
// lastCall, not in its calls) and parked by the builder. One list now, the reader's, which the builder imports.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "tni-park-"));
const tools = join(dir, "tools.json");
writeFileSync(tools, JSON.stringify({ subcommands: ["meet"], park: { meet: "^watch$" }, channels: [{ cmd: "meet", sub: "watch", waits: "person" }] }));
let reader: typeof import("../src/server/reader"), builder: typeof import("../src/server/builder"), shell: typeof import("../src/server/shell");
beforeAll(async () => {
  vi.stubEnv("TNI_TOOLS", tools);
  vi.resetModules();
  [reader, builder, shell] = await Promise.all([import("../src/server/reader"), import("../src/server/builder"), import("../src/server/shell")]);
});
afterAll(() => { vi.unstubAllEnvs(); vi.resetModules(); rmSync(dir, { recursive: true, force: true }); });

const T = Date.parse("2026-11-20T22:00:00Z") / 1000;
/** One call in the background through the reader: whether it placed anything. */
function placed(command: string) {
  const s = reader.newSession("D:/x/s1.jsonl");
  reader.ingest(s, JSON.stringify({ type: "assistant", timestamp: new Date(T * 1000).toISOString(), cwd: "D:/x",
    message: { content: [{ type: "tool_use", id: "toolu_bg", name: "PowerShell", input: { command, run_in_background: true } }] } }), T + 5);
  return { last: s.lastCall?.command ?? null, calls: s.calls.length };
}

const MEET = "meet consumed --session s1 --since 3; meet watch --session s1 --since 3";
const CB = "command-bridge watch --lane worker-a --context --background";
const WAIT = "python wait_for_ci.py";

describe("a background watch on people talking parks in the reader, as in the builder", () => {
  it("a parking tool's watch is placed: its last call, in its calls", () => {
    expect(placed(MEET)).toEqual({ last: "meet", calls: 1 });
  });
  it("Command Bridge's watch, as before", () => {
    expect(placed(CB)).toEqual({ last: "command-bridge", calls: 1 });
  });
  it("a wait that parks nothing places nothing, as before", () => {
    expect(placed(WAIT)).toEqual({ last: null, calls: 0 });
  });
  it("the reader and the builder read one list", () => {
    for (const line of [MEET, CB, WAIT]) {
      const away = placed(line).calls === 0;
      expect(builder.onlyWaitsAway({ bg: true, waits: "person", runs: shell.normalizeCommand(line) }), line).toBe(away);
    }
    expect([...reader.PARK.keys()]).toEqual(["command-bridge", "meet"]);
  });
});
