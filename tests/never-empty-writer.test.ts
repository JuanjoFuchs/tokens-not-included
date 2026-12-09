// THE NEVER-EMPTY SLOW TEST WRITES ITS AGENT STATE WHOLE, AND READS A STATUS BEFORE A WORLD
// (tests/slow/file-world-never-empty.test.ts): it rewrote agents.json in place every half second, so the file was empty for an instant at each write,
// and a /world asked for in that instant was a 503 with no agents. That failed its last read once in a full run with
// nothing wrong in the server, and would fail again one run in many, so the two rules are held here by the source,
// every run: a torn write shows only when a read lands on it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SLOW = readFileSync(join(__dirname, "slow", "file-world-never-empty.test.ts"), "utf8").replaceAll("\r\n", "\n");

describe("the never-empty slow test's own agent state", () => {
  it("is written as the gatherer writes it, a file beside it and then a rename, and never in place", () => {
    expect(SLOW).toContain(`const write = () => writeAgentState(join(state, "agents.json"), JSON.stringify({ ...DOC, t: Date.now() / 1000 }));`);
    expect(SLOW).toContain(`import { writeAgentState, type AgentState } from "../../src/server/agents";`);
    expect(SLOW).not.toMatch(/writeFileSync/);
  });
  // (the writer's file beside it has one name for the process: a second write begun while the first still waits on its
  // rename takes that file from under it, and the first then fails on a file that is gone)
  it("one write at a time: the next begins half a second after the last has ended, never on a timer of its own", () => {
    expect(SLOW).toContain(`fresh = (async () => { while (writing) { await sleep(500); if (writing) await write(); } })().catch((e) => { writeFailed = String(e); });`);
    expect(SLOW).not.toMatch(/setInterval/);
    expect(SLOW.match(/\bwrite\(\)/g)).toHaveLength(2);
    expect(SLOW.match(/await write\(\)/g)).toHaveLength(2);
    expect(SLOW).toContain(`writing = false; await fresh; stub?.close();`);
  });
  it("a write that gave up fails the test, said at its end", () => {
    expect(SLOW).toContain(`expect(writeFailed).toBe("");`);
  });
  it("its last read is held to its status before its agents", () => {
    const status = SLOW.indexOf("expect(after.status, JSON.stringify(after.body)).toBe(200);");
    expect(status).toBeGreaterThan(-1);
    expect(SLOW.indexOf("expect(after.body.agents.length)")).toBeGreaterThan(status);
  });
});
