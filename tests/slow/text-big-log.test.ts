// AN ASK FOR AN AGENT'S TEXT ON A BIG LOG DOES NOT HOLD THE THREAD THAT ANSWERS IT (src/server/text.ts textOf): the gatherer
// answers /text on the thread that serves its documents, about once a second while someone is looked at. Reading a log's
// last 2 MB whole and parsing every line of it held that thread each time; now the look is short first, off the thread's
// turn, and only the lines that can matter are parsed.
// MEASURED AGAINST A TWIN, NEVER AGAINST A NUMBER: the same asks made the old way (the whole tail, read and parsed in one
// go), in this same process, on this same log, right before. How long either takes is the machine's pace; that the new way
// holds the loop for a fraction of the old is the code's. The log is generated here, its size a real long session's.
import { closeSync, fstatSync, openSync, readSync, rmSync, writeFileSync, appendFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TAIL_BYTES, textOf } from "../../src/server/text";

const dir = mkdtempSync(join(tmpdir(), "tni-text-big-")), log = join(dir, "s1.jsonl");
const rec = (o: object) => JSON.stringify(o) + "\n";
const LOG_MB = 64, ASKS = 20;

beforeAll(() => {
  // (a command and its output per record pair, 4 KB of made-up output each: what a long session's log is mostly made of)
  const pair = (i: number) => rec({ type: "assistant", timestamp: new Date(1.7e12 + i * 1000).toISOString(), message: { content: [{ type: "tool_use", id: `toolu_c${i}`, name: "Bash", input: { command: `npm test -- file-${i}` } }] } })
    + rec({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: `toolu_c${i}`, content: `ok ${i} `.repeat(500) }] } });
  let chunk = "";
  for (let i = 0; i < 200; i++) chunk += pair(i);
  writeFileSync(log, "");
  for (let written = 0; written < LOG_MB << 20; written += chunk.length) appendFileSync(log, chunk);
  appendFileSync(log, rec({ type: "assistant", message: { content: [{ type: "tool_use", id: "toolu_w", name: "Write", input: { file_path: "/shop/a.ts", content: "const a = 1;\nconst b = 2;\n" } }] } }));
}, 120_000);
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

/** The old way, kept here as the twin: the log's last TAIL_BYTES read in one blocking read, and every line of it parsed. */
function oldWay(path: string): string | null {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size, from = Math.max(0, size - TAIL_BYTES), buf = Buffer.alloc(size - from);
    readSync(fd, buf, 0, buf.length, from);
    let newest: string | null = null;
    for (const line of buf.toString("utf8").split("\n")) {
      if (!line.startsWith("{")) continue;
      try { const r = JSON.parse(line); for (const b of r?.message?.content ?? []) if (b?.type === "tool_use" && b.name === "Write") newest = b.id; } catch { /* a cut line */ }
    }
    return newest;
  } finally { closeSync(fd); }
}

/** Active event-loop milliseconds over the same requests. A delay histogram sums elapsed sampling intervals,
 *  including time when the loop is idle waiting for asynchronous disk reads and can serve another request. */
async function held(ask: () => unknown): Promise<number> {
  const start = performance.eventLoopUtilization();
  for (let i = 0; i < ASKS; i++) { await ask(); await new Promise((ok) => setImmediate(ok)); }
  return performance.eventLoopUtilization(start).active;
}

describe("an ask for text on a big log", () => {
  it("gives the newest file call from a 64 MB log, and holds the loop a fraction of what reading the whole tail did", async () => {
    expect(oldWay(log)).toBe("toolu_w");
    expect(await textOf(log)).toMatchObject({ call: "toolu_w", lines: ["const a = 1;", "const b = 2;"] });
    const old = await held(() => oldWay(log)), now = await held(() => textOf(log));
    expect(now, `the loop held ${now.toFixed(1)} ms over ${ASKS} asks now, ${old.toFixed(1)} ms the old way`).toBeLessThan(old / 3);
  }, 120_000);
});
