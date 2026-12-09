// A Command Bridge mid-restart is "still looking" (undefined), never "no Command Bridge" (null), and watching for it
// costs a handful of searches, not one a second.
//
// Found on TNI stage 4: during a CB restart the gatherer read `status` as "no bridge" and dropped
// the lanes only Command Bridge names (such a lane's floor blinked every restart). CB now answers a planned restart with
// `code: server_restarting` (exit 4) for as long as one can take, 180 s at most, then reads as down. Two
// readings here turned that into null: findServer took the answer's missing `url` for none, and a /status fetch to a
// known address that failed (the old server just went down) returned null at once.
//
// Found on the first fix: re-searching every 2 s spawned ~90 `command-bridge status` Pythons per reader per
// restart, and a busy CB timing out cost 8 searches a minute. So a restart is watched at `/health` (a plain fetch), the
// search re-runs only when that answers or at min(until, 15 s on), and a busy CB (`/health` up, `/status` slow) is
// still looking, with no search at all.
import { describe, expect, it } from "vitest";
import { BUSY_MAX_MS, HttpStatusError, RESTART_SEARCH_MS, RETRY_MS, statusAnswer, statusReader, type Found } from "../src/server/voice.js";

const URL_A = "http://127.0.0.1:8765/?token=a", URL_B = "http://127.0.0.1:8765/?token=b";
const restarting = (untilMs: number | null): Found => ({ restarting: true, until: untilMs });

describe("statusAnswer: what `command-bridge status` printed", () => {
  it("a running server is its url", () => expect(statusAnswer(JSON.stringify({ url: URL_A }))).toBe(URL_A));
  it("a planned restart is still looking, with when its mark lapses", () =>
    expect(statusAnswer(JSON.stringify({ code: "server_restarting", running: false, since: 1000, until: 1180, old_pid: 7 })))
      .toEqual({ restarting: true, until: 1_180_000 }));
  it("no server is none", () => expect(statusAnswer(JSON.stringify({ code: "server_unreachable", running: false }))).toBeNull());
  it("nothing readable is none", () => { expect(statusAnswer("")).toBeNull(); expect(statusAnswer("Traceback ...")).toBeNull(); });
});

/** /health as this Command Bridge answers it: `true` is the Command Bridge whose /status gave FACTS (server_id s1), `false`
 * nothing listening, an object any other body. */
type Health = boolean | Record<string, unknown>;
const THIS_CB = { ok: true, service: "command-bridge", server_id: "s1" };

/** A reader whose search, /status and /health answer from the clock `t` (ms): no process, no network. */
function rig(world: { find: (t: number) => Found; status: (t: number, url: string) => any; health: (t: number) => Health }) {
  let t = 0;
  const calls = { finds: 0, probes: 0 };
  const { read } = statusReader({
    find: async () => { calls.finds++; return world.find(t); },
    fetchStatus: async (url) => { const s = world.status(t, url); if (s instanceof Error) throw s; return s; },
    probe: async () => { calls.probes++; const h = world.health(t); return h === true ? THIS_CB : h === false ? null : h; },
    now: () => t,
  });
  return { read: () => read(), calls, at: (ms: number) => { t = ms; } };
}

const FACTS = { server_id: "s1", lanes: ["magnus", "rigel"] };
const refused = () => new Error("ECONNREFUSED");

describe("statusReader through a restart", () => {
  it("a 60 s restart reads as still looking throughout, costs a handful of searches, and finds the new server", async () => {
    const UP_AT = 60_000;
    const r = rig({
      find: (t) => (t < 1000 ? URL_A : t >= UP_AT ? URL_B : restarting(180_000)),
      status: (t, url) => (url === URL_A && t < 1000 ? FACTS : url === URL_B && t >= UP_AT ? FACTS : refused()),
      health: (t) => t >= UP_AT,
    });
    expect(await r.read()).toEqual(FACTS);                    // before the restart, on its old address
    const seen: unknown[] = [];
    let backAt = -1;
    for (let t = 1000; t <= 70_000; t += 200) {               // the page's /voice pace
      r.at(t);
      const v = await r.read();
      if (backAt < 0 && v) backAt = t;
      if (backAt < 0) seen.push(v);
    }
    expect(seen.every((v) => v === undefined)).toBe(true);    // never "no Command Bridge" while it restarts
    expect(backAt).toBeGreaterThanOrEqual(UP_AT);
    expect(backAt).toBeLessThanOrEqual(UP_AT + 2200);         // caught by /health within a probe interval
    expect(r.calls.finds).toBeLessThanOrEqual(1 + Math.ceil(UP_AT / RESTART_SEARCH_MS) + 1);   // 6, against ~30 at 2 s
  });

  it("the next search comes at the restart's own until when that is sooner", async () => {
    const r = rig({ find: () => restarting(5_000), status: () => refused(), health: () => false });
    expect(await r.read()).toBeUndefined();
    r.at(4_800); await r.read();
    expect(r.calls.finds).toBe(1);
    r.at(5_000); await r.read();
    expect(r.calls.finds).toBe(2);
  });

  it("the known server going away for good is none, once the search says so", async () => {
    const r = rig({ find: (t) => (t < 1000 ? URL_A : null), status: (t) => (t < 1000 ? FACTS : refused()), health: () => false });
    expect(await r.read()).toEqual(FACTS);
    r.at(1000);
    expect(await r.read()).toBeNull();
  });

  it("a busy Command Bridge (/status timing out, /health up) is still looking, with no search", async () => {
    const r = rig({ find: () => URL_A, status: (t) => (t < 1000 ? FACTS : new Error("TimeoutError")), health: () => true });
    expect(await r.read()).toEqual(FACTS);
    for (let t = 1000; t <= 61_000; t += 1000) { r.at(t); expect(await r.read()).toBeUndefined(); }
    expect(r.calls.finds).toBe(1);
  });

  it("a /status refused with a status (a new token after a quick restart) searches again, even with /health up", async () => {
    const r = rig({
      find: (t) => (t < 1000 ? URL_A : URL_B),
      status: (t, url) => (url === URL_B || t < 1000 ? FACTS : new HttpStatusError("403")),
      health: () => true,
    });
    expect(await r.read()).toEqual(FACTS);
    r.at(1000);
    expect(await r.read()).toEqual(FACTS);
    expect(r.calls.finds).toBe(2);
  });

  it("busy has a bound: /status hung past BUSY_MAX_MS while /health answers reads as none, then recovers", async () => {
    // Found on the rework: without a bound, heldSource showed hour-old lanes as current
    let hung = true;
    const r = rig({ find: () => URL_A, status: (t) => (t < 1000 || !hung ? FACTS : new Error("TimeoutError")), health: () => true });
    expect(await r.read()).toEqual(FACTS);
    r.at(1000);
    expect(await r.read()).toBeUndefined();                   // the busy streak starts
    r.at(1000 + BUSY_MAX_MS - 1000);
    expect(await r.read()).toBeUndefined();                   // inside the bound: still looking
    r.at(1000 + BUSY_MAX_MS);
    expect(await r.read()).toBeNull();                        // past it: none, so the hold lets go
    expect(r.calls.finds).toBe(1);                            // and still no search: the address is the right one
    hung = false;
    r.at(1000 + BUSY_MAX_MS + 1000);
    expect(await r.read()).toEqual(FACTS);
  });

  it("an address that keeps refusing /status backs off like a search that found nothing, never a tight loop", async () => {
    // Found on the rework: /status 403 or 500 forever with /health fine ran 120 searches a minute
    const r = rig({ find: () => URL_A, status: () => new HttpStatusError("500"), health: () => true });
    let nulls = 0;
    for (let t = 0; t <= 60_000; t += 200) { r.at(t); if ((await r.read()) === null) nulls++; }
    expect(nulls).toBeGreaterThan(0);
    expect(r.calls.finds).toBeLessThanOrEqual(2 * (1 + Math.ceil(60_000 / RETRY_MS)));    // ~10, against ~600
  });

  it("busy needs /health from THIS Command Bridge: another process on the address, or another pid, is not busy", async () => {
    // Found in review: a stale address answered by another process kept it still-looking forever
    for (const other of [{ ok: true }, { ok: true, service: "command-bridge", server_id: "s2" }, { ok: true, service: "command-bridge" }, { status: "up" }]) {
      const r = rig({ find: (t) => (t < 1000 ? URL_A : null), status: (t) => (t < 1000 ? FACTS : new Error("TimeoutError")), health: () => other });
      expect(await r.read()).toEqual(FACTS);
      r.at(1000);
      expect(await r.read()).toBeNull();                      // searched, and nothing there: none
    }
  });

  it("during a restart, /health from something that isn't a Command Bridge never sets off searches", async () => {
    const r = rig({ find: (t) => (t < 1000 ? URL_A : restarting(180_000)), status: (t) => (t < 1000 ? FACTS : refused()), health: (t) => (t < 1000 ? true : { ok: true }) });
    await r.read();
    for (let t = 1000; t <= 61_000; t += 200) { r.at(t); expect(await r.read()).toBeUndefined(); }
    expect(r.calls.finds).toBeLessThanOrEqual(1 + 1 + Math.ceil(60_000 / RESTART_SEARCH_MS));   // the 15 s searches only
  });

  it("no Command Bridge stays none between searches, asked again only after the retry", async () => {
    const r = rig({ find: () => null, status: () => refused(), health: () => false });
    expect(await r.read()).toBeNull();
    r.at(1000);
    expect(await r.read()).toBeNull();
    expect(r.calls.finds).toBe(1);
  });
});

// A COMMAND BRIDGE INSTALLED BUT NOT RUNNING (voice.ts downWait): each search is two processes, so the searches thin out,
// 15 s, then 30, 60, 120, 240 and 300 s at most between them; one started again where it last answered is still found
// within 15 s, through /health
describe("statusReader with a Command Bridge installed but down", () => {
  it("half an hour read every second costs ten searches, not 121", async () => {
    const r = rig({ find: () => null, status: () => refused(), health: () => false });
    for (let t = 0; t <= 1_800_000; t += 1000) { r.at(t); expect(await r.read()).toBeNull(); }
    // (searches at 0, 15, 45, 105, 225, 465, 765, 1065, 1365 and 1665 s)
    expect(r.calls.finds).toBe(10);
  });
  it("one started again where it last answered, after ten minutes down, is found within 15 s of coming up", async () => {
    const DOWN = 1000, UP = 600_000;
    const r = rig({ find: (t) => (t < DOWN || t >= UP ? URL_A : null), status: (t) => (t < DOWN || t >= UP ? FACTS : refused()), health: (t) => t >= UP });
    expect(await r.read()).toEqual(FACTS);
    let back = -1;
    for (let t = DOWN; t <= UP + 60_000 && back < 0; t += 1000) {
      r.at(t);
      const s = await r.read();
      if (t < UP) expect(s).toBeNull();
      else if (s) back = t;
    }
    expect(back).toBeGreaterThanOrEqual(UP);
    expect(back - UP).toBeLessThanOrEqual(RETRY_MS);
  });
});
