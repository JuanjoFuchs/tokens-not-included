// THE CURSOR IS WRITTEN WHOLE BY WHAT WAS APPENDED, NOT BY ITS SIZE (src/server/gatherer.ts compactDue): the gatherer's
// cursor is one whole write, then a line a step. Once it was judged by the file's size against a fixed 4 MB, a cursor
// that is itself past 4 MB (weeks of logs, each keeping the ends it gave) was written whole every step, its whole text made
// each second for a change of a few hundred bytes. Made-up logs only.
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compactDue, Gatherer } from "../src/server/gatherer";

const MB = 1 << 20;

describe("when the cursor is written whole", () => {
  const due = (journalled: number, appended: number, snapshot: number) => compactDue({ journalled, every: 300, appended, snapshot, floor: 4 * MB });
  it("at a start, before anything is journalled", () => {
    expect(due(0, 0, 0)).toBe(true);
  });
  it("after its every-so-many steps, however little was appended", () => {
    expect(due(300, 10, 100)).toBe(true);
    expect(due(299, 10, 100)).toBe(false);
  });
  it("a cursor past the floor, a few hundred bytes appended: not yet (the case that wrote 10 MB a second)", () => {
    expect(due(5, 600, 10.7 * MB)).toBe(false);
  });
  it("once the appended lines outgrow the last whole write", () => {
    expect(due(5, 10.7 * MB + 1, 10.7 * MB)).toBe(true);
    expect(due(5, 10.7 * MB, 10.7 * MB)).toBe(false);
  });
  it("and a small cursor goes on to the floor before it is written whole", () => {
    expect(due(5, 4 * MB, 1000)).toBe(false);
    expect(due(5, 4 * MB + 1, 1000)).toBe(true);
  });
});

describe("the gatherer's cursor, past its floor", () => {
  const T = Date.now() / 1000 - 600;
  const home = () => {
    const root = mkdtempSync(join(tmpdir(), "tni-cursor-")), dir = join(root, "projects", "p"), state = join(root, "state");
    mkdirSync(dir, { recursive: true });
    const log = join(dir, "s1.jsonl");
    let n = 0;
    /** One more call in the log, a second after the last: the next step has something to journal. */
    const call = () => {
      n++;
      appendFileSync(log, JSON.stringify({ type: "assistant", timestamp: new Date((T + n) * 1000).toISOString(), cwd: "D:/w/shop",
        message: { content: [{ type: "tool_use", id: `toolu_${n}`, name: "Bash", input: { command: "npm test" } }] } }) + "\n");
      return T + n + 1;
    };
    return { root, state, call };
  };
  // (a floor of 1 byte: the first whole write is already past it, as a 10 MB cursor is past 4 MB)
  const open = (root: string, state: string) => new Gatherer({ configDirs: [root], stateDir: state, since: 0, compactEvery: 10_000, compactBytes: 1 });
  const lines = (state: string) => readFileSync(join(state, "gatherer-cursor.jsonl"), "utf8").split("\n").filter(Boolean);

  it("appends a line a step, never writing the whole of it again, until what it appended outgrows the last whole write", async () => {
    const { root, state, call } = home(), g = open(root, state);
    await g.step(call());
    expect(lines(state)).toHaveLength(1);
    const snapshot = Buffer.byteLength(lines(state)[0]) + 1;
    let before = readFileSync(join(state, "gatherer-cursor.jsonl"), "utf8"), count = 1;
    for (let k = 0; k < 2000; k++) {
      await g.step(call());
      const now = readFileSync(join(state, "gatherer-cursor.jsonl"), "utf8"), got = lines(state).length;
      if (got === 1) {
        // written whole: only once the lines appended since the last whole write had outgrown it
        expect(Buffer.byteLength(before) - snapshot).toBeGreaterThan(snapshot);
        return;
      }
      // appended: the file as it was, and one line more
      expect(now.startsWith(before), `step ${k}`).toBe(true);
      expect(got).toBe(++count);
      expect(Buffer.byteLength(before) - snapshot).toBeLessThanOrEqual(snapshot);
      before = now;
    }
    throw new Error("never written whole again");
  });

  it("a restart goes on counting what was appended, rather than writing the whole cursor again at its next step", async () => {
    const { root, state, call } = home();
    const g = open(root, state);
    for (let k = 0; k < 2; k++) await g.step(call());
    const [snap, ...appended] = lines(state);
    expect(appended).toHaveLength(1);
    // (still under the last whole write, so the next step appends, restarted or not)
    expect(appended.reduce((n, l) => n + Buffer.byteLength(l) + 1, 0)).toBeLessThanOrEqual(Buffer.byteLength(snap) + 1);
    const again = open(root, state);
    await again.step(call());
    expect(lines(state)).toHaveLength(3);
  });

  it("a line cut off by a crash mid-append is never glued to the next one: the first write after it is whole", async () => {
    const { root, state, call } = home(), path = join(state, "gatherer-cursor.jsonl");
    const g = open(root, state);
    for (let k = 0; k < 2; k++) await g.step(call());
    // (the crash: half of a step's line written, no newline)
    appendFileSync(path, '{"seq":99,"logs":{"x":');
    const again = open(root, state);
    await again.step(call());
    const text = readFileSync(path, "utf8");
    // every line whole and its own, so the step after the crash is still there at the next start
    expect(text.endsWith("\n")).toBe(true);
    for (const l of text.split("\n").filter(Boolean)) expect(() => JSON.parse(l), l.slice(0, 80)).not.toThrow();
  });
});
