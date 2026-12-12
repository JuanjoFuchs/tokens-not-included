// NO TEST HANDS ON A PORT IT FREED (./ports.ts, ./gatherer-port.ts): a port asked of the system, closed, and used a moment
// later can be taken in between by any connection on the machine, and a gatherer started on a taken port says "already
// running" and exits 0, so a test went on following a stranger. A child that can bind 0 does; a number needed up front
// comes from its file's block below the dynamic range; and no test file keeps the freed-port shape.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { boundPort } from "./gatherer-port";
import { BLOCKS, DYNAMIC_FROM, NAMED } from "./ports";

describe("each file's block of ports", () => {
  const blocks = Object.entries(BLOCKS);
  it("below the system's dynamic range, and none empty", () => {
    for (const [file, [from, to]] of blocks) expect([from < to, to <= DYNAMIC_FROM], file).toEqual([true, true]);
  });
  it("apart from every other block and from every port held by name", () => {
    for (const [a, [af, at]] of blocks) {
      for (const [b, [bf, bt]] of blocks) if (a !== b) expect(af < bt && bf < at, `${a} and ${b}`).toBe(false);
      for (const p of NAMED) expect(p >= af && p < at, `${a} holds ${p}`).toBe(false);
    }
  });
});

// THE PAUSE CHECK'S STUB SERVER IN THE TEST SERVERS' RANGE (8788-8799, where the browser checks' servers stand), held by name
// here so no block takes it; it stood at 8784, outside the range a machine's other tools keep clear for tests
it("the pause check's stub port is in the test servers' range and held by name", () => {
  const port = Number(/^PORT = (\d+)/m.exec(readFileSync(join(__dirname, "..", "scripts", "pause_check.py"), "utf8"))?.[1]);
  expect(port).toBeGreaterThanOrEqual(8788);
  expect(port).toBeLessThanOrEqual(8799);
  expect(NAMED).toContain(port);
});

describe("a test-started gatherer's port, from its first line", () => {
  it("the port it bound", () => {
    expect(boundPort("tni-agents: http://127.0.0.1:61234/agents, writing C:/x/agents.json\n")).toBe(61234);
  });
  it("another process on the port: a throw that names the line, never a port", () => {
    expect(() => boundPort("tni-agents: already running on 127.0.0.1:56703\n")).toThrow(/no port of its own.*already running/);
    expect(() => boundPort("")).toThrow(/no port of its own/);
  });
});

// (the freed-port shape: listen on 0, then resolve the port from inside the close, so the number outlives the listener)
const FREED = new RegExp(String.raw`listen\(0[\s\S]{0,200}?\.close\(\(\)\s*=>\s*\w+\(`);
describe("no test file frees a port and hands it on", () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (e.name === "fixtures" ? [] : files(join(dir, e.name))) : /\.(ts|mjs|js)$/.test(e.name) ? [join(dir, e.name)] : []);
  it("finds the shape where it is", () => {
    // (split so this file's own text doesn't carry the shape it looks for)
    expect(FREED.test("const s = tcp().listen(" + `0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); });`)).toBe(true);
  });
  it("in none of tests/", () => {
    expect(files(__dirname).filter((f) => FREED.test(readFileSync(f, "utf8")))).toEqual([]);
  });
});
