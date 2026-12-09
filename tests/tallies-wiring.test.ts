// THE SERVER'S COUNTS AND RUNS COME FROM THE GATHERER'S TALLIES, AND ITS FOLLOWER READS ONLY THE LAST HOURS, AS main.ts WIRES
// THEM (main.ts runs a server when imported, so its wiring is read as text; tallies.ts and follow.ts hold the behaviour).
// Unwired, a server would count nothing at all, or read the kept week again at every start.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const MAIN = readFileSync(join(__dirname, "..", "src", "server", "main.ts"), "utf8");

describe("main.ts takes its counts from the gatherer and follows only the last hours", () => {
  it("one tallies feed, from the gatherer it follows, into the one count and the call runs", () => {
    expect(MAIN).toContain("const tallies = new TalliesFeed((path) => getText(`${GATHERER_URL}${path}`, 5000), counts, callRuns);");
  });
  it("the follower starts from a job's 6 h back, never from the kept week", () => {
    expect(MAIN).toContain("follower.fromS = BG_MAX_S;");
    // (set before the follower starts, so its first connect already asks by time)
    expect(MAIN.indexOf("follower.fromS = BG_MAX_S;")).toBeLessThan(MAIN.indexOf("follower.start();"));
  });
  it("the gatherer reads who the last run knew before its start's marker replaces it, and its stream loop counts with them", () => {
    const AGENTS = readFileSync(join(__dirname, "..", "src", "server", "agents-main.ts"), "utf8");
    const read = AGENTS.indexOf("const names = namesKnown(entitiesFile);"), marker = AGENTS.indexOf("await writeAgentState(entitiesFile, entities)");
    expect([read > 0, read < marker]).toEqual([true, true]);
    expect(AGENTS).toContain("{ workerData: { loop: name, names } satisfies LoopStart }");
    expect(AGENTS).toContain("else void streamLoop(parentPort!, start.names);");
    expect(AGENTS).toContain("fsCache: cache, names });");
  });
  // (beside the attribution, its trail: the same two hours' calls and turns, for a bucket of the heat card opened
  // (src/server/spike.ts). It keeps what the attribution keeps, for as long; no count of a station's or a run's lifetime)
  it("nothing counts stations or runs from the stream in the server any more: only the spend attribution and its two-hour trail are fed, and each event asks for its count", () => {
    expect(MAIN).toContain("const feeding = countFollowed(follower, { event: (e) => { spend.fed(e); trail.fed(e); tallies.behind(e.seq); }, snapshot: (s) => spend.snapshot(s) });");
    expect(MAIN).not.toMatch(/StationCounter|liveCounter|callRuns\.event/);
  });
});
