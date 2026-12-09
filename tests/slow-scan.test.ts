// A SLOW SCAN IS SAID, WITH ITS PARTS (the agent-state document stood 14 s unwritten during a scan, its write waiting
// behind it, and nothing said which part took the time): the reader counts what each scan did and times its parts, and a
// scan past SLOW_SCAN_MS gives the gatherer one line. Made-up logs only.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Reader, SLOW_SCAN_MS, slowScanLine, type ScanParts } from "../src/server/reader";

const at = (t: number) => new Date(t * 1000).toISOString();
const use = (t: number, id: string) => JSON.stringify({ type: "assistant", timestamp: at(t), cwd: "D:/w/shop",
  message: { content: [{ type: "tool_use", id, name: "Bash", input: { command: "npm test" } }] } });

describe("a scan's parts", () => {
  it("counts the logs it listed and the bytes it read, and times the reading apart from the listing", () => {
    const home = mkdtempSync(join(tmpdir(), "tni-slowscan-")), dir = join(home, "projects", "p");
    mkdirSync(dir, { recursive: true });
    const now = Date.now() / 1000;
    const a = use(now - 30, "a") + "\n", b = use(now - 20, "b") + "\n";
    writeFileSync(join(dir, "s1.jsonl"), a);
    writeFileSync(join(dir, "s2.jsonl"), b);
    writeFileSync(join(dir, "notes.txt"), "not a log");
    const r = new Reader([home], async () => ({}));
    // (a clock that moves 1 ms each time it's read: every part takes time, the total is their sum and more)
    let ms = 0;
    r.clock = () => ms++;
    r.scan(now);
    const p = r.lastScan;
    expect([p.logs, p.bytes]).toEqual([2, Buffer.byteLength(a) + Buffer.byteLength(b)]);
    expect(p.readMs).toBeGreaterThan(0);
    expect(p.ms).toBeGreaterThan(p.readMs + p.subMs);
    // (a second scan reads nothing new: its own counts, not the first's added)
    r.scan(now);
    expect([r.lastScan.logs, r.lastScan.bytes]).toEqual([2, 0]);
  });
});

describe("the slow-scan line", () => {
  const parts = (ms: number): ScanParts => ({ ms, logs: 760, bytes: 3 << 20, readMs: 1500, subMs: 500 });
  it("says nothing for a scan under SLOW_SCAN_MS", () => {
    expect(slowScanLine("agent-state", parts(SLOW_SCAN_MS - 1))).toBeNull();
  });
  it("names the loop and each part's time for a slow one: listing and stats are what is left of the total", () => {
    expect(slowScanLine("agent-state", parts(14_000))).toBe(
      "tni-agents: agent-state: a scan took 14.0 s: 760 logs listed and stat'ed in 12.0 s, 3.0 MB read in 1.5 s, sub-agents' logs in 0.5 s");
  });
});
