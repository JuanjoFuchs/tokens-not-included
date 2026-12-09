// THE AGENT-STATE WRITE WAITS OUT A READER BY ITS CLOCK (agents.ts writeAgentState; the AC17
// flake): a Windows reader holding the file refuses the rename. The old wait, 51 tries 5 ms apart, gave up when a reader
// read in a tight loop under a commit hook's load, and the stress writer threw after its first write.
// NO TEST HERE WAITS ON REAL TIME (a limit found: the writer test was still bounded by
// wall clock, RENAME_WAIT_MS against setTimeout tries, a 1.7x margin over a measured hook load): the writer's clock is a
// parameter, and these drive it with a clock whose time moves only when the writer pauses, so a hold, the give-up and
// the yield are each the same on an idle machine and under any load.
import { mkdtempSync, readdirSync, readFileSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { REAL_CLOCK, RENAME_WAIT_MS, writeAgentState, type WriteClock } from "../src/server/agents";

const refused = (code: string) => Object.assign(new Error(code), { code });
const fresh = () => join(mkdtempSync(join(tmpdir(), "tni-write-")), "agents.json");
/** A clock that moves `step` ms each time the writer pauses, and only then; `yields` hands each pause to the event loop. */
function fakeClock(step = 2, yields = false) {
  const c: { t: number; pauses: number; clock: WriteClock } = { t: 1_000_000, pauses: 0, clock: {
    now: () => c.t,
    pause: () => { c.pauses++; c.t += step; return yields ? new Promise<void>((ok) => setImmediate(ok)) : Promise.resolve(); },
  } as WriteClock };
  return c;
}
/** A rename refused (`code`) until the clock reads `ms` past its start, then the real one; counts its tries. */
function heldFor(c: { t: number }, ms: number, code = "EPERM") {
  const t0 = c.t, r = { tries: 0, rename: (a: string, b: string) => { r.tries++; if (c.t - t0 < ms) throw refused(code); renameSync(a, b); } };
  return r;
}
/** A rename refused for its first `n` tries, then the real one: a reader's hold measured in the writer's own work. */
function heldTries(n: number) {
  const r = { tries: 0, rename: (a: string, b: string) => { r.tries++; if (r.tries <= n) throw refused("EPERM"); renameSync(a, b); } };
  return r;
}

describe("writing the agent-state file past a reader", () => {
  it("a rename a reader refuses for 600 ms of the writer's clock still lands, the whole document", async () => {
    const path = fresh(), c = fakeClock(), held = heldFor(c, 600);
    await writeAgentState(path, '{"t":1}', held.rename, c.clock);
    expect(readFileSync(path, "utf8")).toBe('{"t":1}');
    // (300 pauses of 2 ms, then the try that lands)
    expect([held.tries, c.pauses]).toEqual([301, 300]);
  });

  // NOT BY A COUNT OF TRIES: the old writer gave up after 51 tries; one refused 60 times lands.
  it("it never gives up by a count: a rename refused 60 times, past the old 51, still lands", async () => {
    const path = fresh(), c = fakeClock(), held = heldTries(60);
    await writeAgentState(path, '{"t":2}', held.rename, c.clock);
    expect(readFileSync(path, "utf8")).toBe('{"t":2}');
    expect(held.tries).toBe(61);
  });

  it("gives up once its clock reaches RENAME_WAIT_MS, not a pause before; a refusal of another kind throws at once", async () => {
    const path = fresh(), c = fakeClock(), t0 = c.t, held = heldFor(c, RENAME_WAIT_MS + 5000);
    await expect(writeAgentState(path, "{}", held.rename, c.clock)).rejects.toThrow("EPERM");
    expect(c.t - t0).toBe(RENAME_WAIT_MS);
    expect(held.tries).toBe(RENAME_WAIT_MS / 2 + 1);
    const o = fakeClock(), other = heldFor(o, 10_000, "ENOSPC");
    await expect(writeAgentState(path, "{}", other.rename, o.clock)).rejects.toThrow("ENOSPC");
    expect([other.tries, o.pauses]).toEqual([1, 0]);
    // (either way, no `<path>.<pid>.tmp` is left behind)
    expect(readdirSync(dirname(path))).toEqual([]);
  });

  // (the gatherer serves /agents and /events from the same loop: the wait never holds it)
  it("while it waits, the event loop keeps serving: it awaits its clock's pause between every two tries", async () => {
    const path = fresh(), c = fakeClock(2, true), held = heldTries(50);
    let turns = 0, on = true;
    const spin = () => { if (on) { turns++; setImmediate(spin); } };
    setImmediate(spin);
    try { await writeAgentState(path, "{}", held.rename, c.clock); } finally { on = false; }
    expect(c.pauses).toBe(50);
    expect(turns).toBeGreaterThanOrEqual(25);
  });

  // (the loop is held past the 2 ms wait on purpose, as a loaded machine holds it: the ordering is then the same on every
  // run, where an idle loop let a bare timer pass and a busy one didn't)
  it("the real clock's pause hands the loop a turn: a callback queued before it has run when it resolves", async () => {
    for (const i of [0, 19, 20]) {
      let ran = false;
      setImmediate(() => { ran = true; });
      const paused = REAL_CLOCK.pause(i);
      const until = performance.now() + 10;
      while (performance.now() < until) { /* the loop held, as under load */ }
      await paused;
      expect(ran, `pause(${i})`).toBe(true);
    }
  });
});
