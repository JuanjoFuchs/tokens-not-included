// THE CURSOR FOR A TIME NEVER HOLDS THE GATHERER'S LOOP (stream.ts `seqBefore`): a since_t 6 h back on a 171 MB day, read in
// one go before the replay, held the loop 0.8 to 1.3 s at every server's first follow, the stall the yielding replay had
// removed. A STALL IS MEASURED AS ONE: the worst gap between the ticks of a 5 ms timer running beside the call (the event
// loop's delay histogram read 20 ms over a 366 ms hold, so a test bound on it passed with the fix taken out). On a busy
// synthetic day whose cursor is near its end, the unyielding read is several times the bound; the yielding one stays a
// piece's read, under it.
import { closeSync, mkdtempSync, openSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Stream } from "../../src/server/stream";

const DAY = "2026-11-02", START = new Date(`${DAY}T00:00:00`).getTime() / 1000;
// (400,000 events of about 400 bytes over the first 20 hours of a day: about 160 MB, its cursor half an hour before the
// last event, the last fortieth)
const N = 400_000, SPAN = 20 * 3600, PAD = "x".repeat(300);
const TICK_MS = 5, BOUND_MS = 100;

describe("the cursor for a time on a busy day", () => {
  it("is found with the loop never held longer than a piece's read", async () => {
    // (the 160 MB day goes with the test, pass or fail: each run left it in the temp folder)
    const dir = mkdtempSync(join(tmpdir(), "since-t-big-"));
    try {
      const fd = openSync(join(dir, `${DAY}.jsonl`), "w");
      try {
        let buf = "";
        for (let i = 0; i < N; i++) {
          buf += JSON.stringify({ seq: i + 1, t: START + Math.floor((i * SPAN) / N), harness: "claude-code", schema: 1, agent: PAD, name: null, parent: null, kind: "compact" }) + "\n";
          if (buf.length > 1 << 22) { writeSync(fd, buf); buf = ""; }
        }
        writeSync(fd, buf);
      } finally { closeSync(fd); }
      const s = new Stream(dir, () => new Date(`${DAY}T21:00:00`), true);
      const at = START + 19.5 * 3600;
      // (the worst gap between two ticks, the call's own start and end counted as ticks: a hold with no tick in it at all
      // is the whole call)
      let last = performance.now(), worst = 0;
      const timer = setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last); last = now; }, TICK_MS);
      let got: number;
      try {
        got = await s.seqBefore(at);
        worst = Math.max(worst, performance.now() - last);
      } finally { clearInterval(timer); }
      expect(got).toBe(Math.ceil(((at - START) * N) / SPAN));
      expect(worst).toBeLessThan(BOUND_MS);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 120_000);
});
