// THE FIRST DOCUMENT'S WAIT, EACH BOUND RELEASED BY THE TEST (src/server/first-wait.ts, over the real status reader and the
// real held source): the discovery's deadline, the search's answer, /status's answer and the wait's own bound are each a
// promise this test settles, so "found in time", "past its deadline" and "too late together" are an order of events, never
// a number of milliseconds. Against a real gatherer and a stand-in Command Bridge they were margins on the test's clock
// (a /status of 1450 ms inside its 1500, a discovery of 3 s inside a bound of 8), and a busy machine moved them; the slow
// tier keeps the real programs at margins a machine's pace cannot reach (tests/slow/tick.test.ts).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bridgeFrom, heldSource, type Bridge } from "../src/server/agents";
import { firstWait } from "../src/server/first-wait";
import { statusReader, type Found } from "../src/server/voice";

const T = 1793740000, URL_ = "http://127.0.0.1:8765/?token=a";
const STATUS = { lane: "vega", lanes: ["vega"], liaisons: {}, lane_states: { vega: "speaking" } };
interface Gate<V = void> { p: Promise<V>; open: (v: V) => void }
const gate = <V = void>(): Gate<V> => { let open!: (v: V) => void; const p = new Promise<V>((ok) => { open = ok; }); return { p, open }; };
/** Everything already released has run: every promise chain behind it, to its next wait. */
const settle = () => new Promise<void>((ok) => setImmediate(ok));

/** The wait, started, over a status reader whose search, /status and deadline are gates, and a herdr that is one too. */
function rig() {
  const find = gate<Found>(), status = gate<unknown>(), herdr = gate(), bound = gate();
  const deadlines: Gate[] = [], calls = { finds: 0, statuses: 0 };
  const { read } = statusReader({
    find: () => { calls.finds++; return find.p; },
    fetchStatus: () => { calls.statuses++; return status.p; },
    probe: async () => null,
    now: () => 0,
    deadline: () => { const d = gate(); deadlines.push(d); return { late: d.p, done: () => {} }; },
  });
  const bridge = heldSource<Bridge>(async () => bridgeFrom(await read()), 1, 5);
  const wait: { over: { herdr: boolean; bridge: boolean } | null } = { over: null };
  void firstWait(() => herdr.p, bridge, bound.p, () => T).then((w) => { wait.over = w; });
  return { find, status, herdr, bound, deadlines, calls, bridge, wait };
}

describe("the first document's wait, each bound released by the test", () => {
  it("its own bound: found in time and /status on its way in time, but the bound passes first, and the document is not held", async () => {
    const r = rig();
    r.herdr.open();
    r.find.open(URL_);                        // found, the discovery's deadline not passed
    await settle();
    expect(r.calls.statuses).toBe(1);         // /status asked, and not yet answered
    expect(r.wait.over).toBeNull();           // still inside the bound: the document waits
    r.bound.open();
    await settle();
    expect(r.wait.over).toEqual({ herdr: true, bridge: false });
    expect(r.bridge.read(T)).toBeNull();      // the first document is written without its facts
    r.status.open(STATUS);
    await settle();
    expect(r.bridge.read(T)?.speakers).toEqual(["vega"]);   // and a later one has them
  });

  it("a \"still looking\" is no word: past the discovery's deadline and inside the bound, Command Bridge is asked again, and its facts are in the first document", async () => {
    const r = rig();
    r.herdr.open();
    await settle();
    expect(r.deadlines.length).toBe(1);
    r.deadlines[0].open();                    // the discovery's deadline passes: this read says "still looking"
    await settle();
    expect(r.wait.over).toBeNull();           // not a word: the document still waits
    expect(r.deadlines.length).toBe(2);       // asked again
    expect(r.calls.finds).toBe(1);            // of the one search, still running
    r.find.open(URL_);
    r.status.open(STATUS);
    await settle();
    expect(r.wait.over).toEqual({ herdr: true, bridge: true });   // the bound never passed
    expect(r.bridge.read(T)?.speakers).toEqual(["vega"]);
  });

  it("the bound passes while it is still looking: the document goes without it, and the wait asks no more", async () => {
    const r = rig();
    r.herdr.open();
    await settle();
    r.deadlines[0].open();
    await settle();
    r.bound.open();
    await settle();
    expect(r.wait.over).toEqual({ herdr: true, bridge: false });
    const asked = r.deadlines.length;
    r.deadlines[asked - 1].open();            // the ask that was out when the bound passed says "still looking" too
    await settle();
    expect(r.deadlines.length).toBe(asked);
  });

  it("no Command Bridge is a word at once; a herdr that has not answered does not hold the document past the bound", async () => {
    const r = rig();
    r.find.open(null);
    await settle();
    expect(r.wait.over).toBeNull();           // herdr's word is still awaited, inside the bound
    r.bound.open();
    await settle();
    expect(r.wait.over).toEqual({ herdr: false, bridge: true });
  });

  it("both answered: the wait is over at once, the bound never reached", async () => {
    const r = rig();
    r.herdr.open();
    r.find.open(null);
    await settle();
    expect(r.wait.over).toEqual({ herdr: true, bridge: true });
  });

  it("the gatherer starts the wait before its warm-up and writes no document until it is over", () => {
    const src = readFileSync(join(__dirname, "..", "src", "server", "agents-main.ts"), "utf8").replaceAll("\r\n", "\n");
    const at = (text: string) => { const i = src.indexOf(text); expect(i, text).toBeGreaterThan(-1); expect(src.indexOf(text, i + 1), `once: ${text}`).toBe(-1); return i; };
    const order = [at("const late = new Promise<void>((ok) => { timer = setTimeout(ok, FIRST_WAIT_MS); });"),
      at("const waited = firstWait(herdr.ask, bridge, late);"), at("const warmed = reader.warm("), at("  const answered = await waited;\n"), at("  const tick = async () => {")];
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
});
