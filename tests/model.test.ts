// /state -> the colony's model.
import { describe, expect, it } from "vitest";
import type { State, Worker } from "../src/server/reader";
import { newMemory, toModel } from "../src/server/model";

const thing = (id: string, kind: string, top = "") => ({ id, kind, top, t: 1, n: 1, lit: true, shares: { vega: 1 } });
const worker = (w: Partial<Worker>): Worker => ({ id: "s1", name: "vega", status: "working", tokens: 1, last: 999, home: "a", at: null, thinking: false, up: true, ...w });
const state = (workers: Worker[], extra: Partial<State> = {}): State => ({
  now: 1000, workers, meets: [], voice: null,
  floors: [{ repo: "a", t: 1, objects: [thing("src/x.ts", "source")], machines: [] },
           { repo: "$ git", command: true, t: 0, objects: [], machines: [thing("status", "git")] }, { repo: "$ command-bridge", command: true, t: 0, objects: [], machines: [thing("reload", "bridge")] }],
  ...extra,
});

describe("toModel", () => {
  it("puts a worker at its thing, and that thing shows the file", () => {
    const m = toModel(state([worker({ at: { floor: "a", object: "src/x.ts", op: "write", file: "x.ts" } })]));
    expect(m.workers[0].at).toEqual({ room: "floor", floor: "a", thing: "a|o|src/x.ts", pose: "vwrite" });
    expect(m.floors[0].things[0]).toMatchObject({ touching: "x.ts", label: "x.ts" });
    expect(m.floors[1].things[0].touching).toBeNull();
  });
  it("gives every up agent a place the building has, however floors and stations come and go", () => {
    const mem = newMemory(), seq = (n: number) => (n * 2654435761) >>> 0;
    const floorsAt = (i: number) => state([]).floors.filter((_, f) => seq(i + f) % 3 > 0);
    for (let i = 0; i < 400; i++) {
      const now = 1000 + i * 37, floors = floorsAt(i), f = floors[seq(i) % Math.max(1, floors.length)];
      const at = !f || seq(i) % 5 === 0 ? null : f.command ? { floor: f.repo, machine: f.machines[0].id, family: "git", op: "run" } : { floor: f.repo, object: f.objects[0].id, op: "read", file: "x.ts" };
      const m = toModel(state([worker({ at, status: seq(i) % 4 ? "working" : "idle", home: seq(i) % 7 ? "a" : "gone" })], { now, floors }), 6, now, {}, mem);
      const keys = new Set(m.floors.flatMap((x) => x.things.map((t) => t.key))), a = m.workers[0].at;
      expect(a.room === "cafe" || (a.room === "floor" && keys.has(a.thing))).toBe(true);
    }
  });
  it("reads and writes differently, and works each machine and station its own way", () => {
    const pose = (at: Worker["at"]) => (toModel(state([worker({ at })])).workers[0].at as { pose: string }).pose;
    expect(pose({ floor: "a", object: "src/x.ts", op: "read" })).toBe("vread");
    expect(pose({ floor: "$ git", machine: "status", family: "git", op: "run" })).toBe("lever");
    expect(pose({ floor: "$ command-bridge", machine: "reload", family: "bridge", op: "run" })).toBe("crank");
  });
  it("sends an idle worker to coffee, and one nobody has up to its bed", () => {
    expect(toModel(state([worker({ status: "idle" })])).workers[0].at).toEqual({ room: "cafe" });
    expect(toModel(state([worker({ up: false })])).workers[0].at).toEqual({ room: "sleep", bed: 0 });
  });
  // JJ's audit: an agent, working by Command Bridge with nothing of its own, stood reading at its home floor's
  // first station (the notes repo's "project") for 27 samples. It had never touched it
  it("never puts a working agent with nothing current at a station it didn't touch", () => {
    for (const w of [worker({}), worker({ status: "blocked" }), worker({ home: "elsewhere" }), worker({ at: { floor: "$ gone", machine: "tool", family: "script", op: "run" } })])
      expect(toModel(state([w])).workers[0].at.room).not.toBe("floor");
  });
  it("puts a working agent with nothing current where it last really was, in no action's pose", () => {
    const was = { floor: "$ git", machine: "status", family: "git", op: "run" };
    expect(toModel(state([worker({ was })])).workers[0].at).toEqual({ room: "floor", floor: "$ git", thing: "$ git|m|status", pose: "stand" });
  });
  it("sends an idle worker at a thing that didn't make the floor to coffee, never out of the building", () => {
    expect(toModel(state([worker({ status: "idle", at: { floor: "a", object: "gone:", op: "read" } })])).workers[0].at).toEqual({ room: "cafe" });
  });
  it("never cuts a floor someone stands on, however many there are", () => {
    const floors = Array.from({ length: 8 }, (_, i) => ({ repo: `r${i}`, t: 1, objects: [thing("x.py", "source")], machines: [] }));
    const workers = floors.map((f, i) => worker({ id: String(i), name: `w${i}`, at: { floor: f.repo, object: "x.py", op: "read" } }));
    expect(toModel(state(workers, { floors })).workers.map((w) => (w.at as { floor: string }).floor)).toEqual(floors.map((f) => f.repo));
  });
  it("gives the same agent the same look", () => {
    const a = toModel(state([worker({})])).workers[0], b = toModel(state([worker({ id: "other" })])).workers[0];
    expect([a.look, a.color]).toEqual([b.look, b.color]);
  });
  it("raises a hand when blocked", () => {
    expect(toModel(state([worker({ status: "blocked" })])).workers[0].waiting).toBe(true);
  });
  it("gives the live agent the radio to its ear only while the user speaks", () => {
    const m = (voice: State["voice"]) => toModel(state([worker({})], { voice })).workers[0].radio;
    expect(m({ live: "vega", speakers: [], heSpeaks: false })).toBeUndefined();
    expect(m({ live: "vega", speakers: [], heSpeaks: true })).toBe("listen");
    expect(m({ live: "other", speakers: [], heSpeaks: true })).toBeUndefined();
  });
  // JJ: "right now I see Vega speaking. But their turn played already a while ago". A lead was drawn
  // with its radio up for over a minute past its clip's receipt, while Command Bridge called it idle
  // ...and JJ: "the agents that have been promoted and can talk to me. They should hold the radio, same as
  // Magnus": quiet, a lead holds it still (`hold`); it moves only for a clip or the user's voice
  it("has an agent talk exactly while Command Bridge says its clip plays, live or not, and a quiet lead only holds its radio", () => {
    // (lyra is a lead asleep: nothing to hold)
    const voice = (speakers: string[], heSpeaks = false) => ({ live: "magnus", speakers, heSpeaks, leads: ["magnus", "vega", "lyra"] });
    const radios = (v: State["voice"]) => Object.fromEntries(toModel(state([worker({ name: "vega" }), worker({ id: "s2", name: "magnus" }), worker({ id: "s3", name: "rigel" }), worker({ id: "s4", name: "lyra", up: false })], { voice: v })).workers.map((w) => [w.lane, w.radio]));
    expect(radios(voice(["vega"]))).toEqual({ vega: "talk", magnus: "hold", rigel: undefined, lyra: undefined });
    expect(radios(voice([], true))).toEqual({ vega: "hold", magnus: "listen", rigel: undefined, lyra: undefined });
    expect(radios(voice([]))).toEqual({ vega: "hold", magnus: "hold", rigel: undefined, lyra: undefined });
  });
  it("gives a roster agent its own colour, and a bed even if it's never been up", () => {
    const m = toModel(state([worker({ name: "vega" })]), undefined, 0, { vega: "#123456", altair: "#abcdef" });
    expect(m.workers.find((w) => w.lane === "vega")?.color).toBe("#123456");
    expect(m.workers.find((w) => w.lane === "altair")).toMatchObject({ color: "#abcdef", at: { room: "sleep", bed: 0 } });
    expect(m.beds).toBe(2);
  });
  it("keeps a meeting's walker and places when the reply comes and work moves on", () => {
    const mem = newMemory(), S = "a|o|src/x.ts", at = (o: string) => ({ floor: "a", object: o, op: "read" });
    const a = worker({ name: "a", id: "1", at: at("src/x.ts") }), b = worker({ name: "b", id: "2", at: { floor: "$ git", machine: "status", family: "git", op: "run" } });
    const one = toModel(state([a, b], { meets: [{ from: "a", to: "b", t0: 990 }] }), undefined, 50, {}, mem);
    // b replies, and b's work moves to another thing: nobody swaps and nobody moves
    const two = toModel(state([a, { ...b, at: at("src/x.ts") }], { meets: [{ from: "b", to: "a", t0: 995 }, { from: "a", to: "b", t0: 990 }] }), undefined, 55, {}, mem);
    expect(two.workers[0].meet).toEqual(one.workers[0].meet && { ...one.workers[0].meet, t0: 45 });
    expect(two.workers[1].at).toEqual(one.workers[1].at);
    expect(one.workers[0].at).toMatchObject({ thing: S });
  });
  it("never sends a working agent to the coffee and back", () => {
    const mem = newMemory(), at = { floor: "a", object: "src/x.ts", op: "write" };
    expect(toModel(state([worker({ at })]), undefined, 0, {}, mem).workers[0].at).toMatchObject({ room: "floor" });
    expect(toModel(state([worker({ at: null })]), undefined, 0, {}, mem).workers[0].at).toMatchObject({ room: "floor" });
  });
  const replay = (phases: number[], mem = newMemory(), floors = (_working: boolean, s: State) => s.floors) => {
    const rooms: string[] = [];
    let now = 1000;
    phases.forEach((secs, i) => {
      // (an idle record's since is when its work stopped, the phase's start: the grace runs from it)
      const start = now;
      for (let t = 0; t < secs; t++, now++) {
        const working = i % 2 === 0, s = state([worker(working ? { at: { floor: "a", object: "src/x.ts", op: "write" } } : { status: "idle", last: start })], { now });
        rooms.push(toModel({ ...s, floors: floors(working, s) }, undefined, 0, {}, mem).workers[0].at.room);
      }
    });
    return rooms;
  };
  // one /fleet/state read is cached 5 s, so a single false sample of idle lasts that long on the page
  it("doesn't send an agent to the coffee on a single sample of idle", () => {
    expect(replay([20, 5, 20, 5, 20])).not.toContain("cafe");
  });
  // JJ: "sometimes the agents are going idle, just to immediately go to something else. I thought we were going
  // to add a timeout there so that that run back to the cafeteria isn't necessary". Half the gaps between agents' turns
  // in a morning's logs were 30 s or less
  it("waits out a gap between turns where it is, and goes for coffee once the grace is up", () => {
    expect(replay([20, 25, 20])).not.toContain("cafe");
    const rooms = replay([20, 60]), left = rooms.indexOf("cafe");
    expect(left).toBe(20 + 30);
  });
  it("waits out the grace where it last really was, when the page first sees it idle", () => {
    const was = { floor: "a", object: "src/x.ts", op: "write" };
    expect(toModel(state([worker({ status: "idle", was, last: 995 })])).workers[0].at).toMatchObject({ room: "floor", thing: "a|o|src/x.ts" });
    expect(toModel(state([worker({ status: "idle", was, last: 900 })])).workers[0].at).toEqual({ room: "cafe" });
  });
  // ...and drawn in the cafe while working in 3: a 30 s minimum stay and 10 s of work to walk back
  it("goes to its real work at once, however briefly it had coffee", () => {
    const rooms = replay([20, 35, 20]), left = rooms.indexOf("cafe"), back = rooms.indexOf("floor", left);
    expect(left).toBeGreaterThan(0);
    expect(back - (20 + 35)).toBeLessThanOrEqual(2);
    expect(rooms.slice(back)).not.toContain("cafe");
  });
  it("keeps a floor that comes and goes with one agent's flips, and the place on it", () => {
    const mem = newMemory(), python = { repo: "$ python", command: true, t: 0, objects: [], machines: [thing("python", "script")] };
    const at = { floor: "$ python", machine: "python", family: "script", op: "run" };
    const tick = (now: number, w: Partial<Worker>, floors: State["floors"]) => toModel(state([worker(w)], { now, floors }), undefined, 0, {}, mem);
    const base = state([]).floors;
    tick(1000, { at }, [...base, python]);
    const blip = tick(1005, { status: "idle" }, base);
    expect(blip.floors.map((f) => f.key)).toContain("$ python");
    expect(blip.workers[0].at).toMatchObject({ room: "floor", floor: "$ python" });
    expect(tick(1500, { status: "idle" }, base).floors.map((f) => f.key)).not.toContain("$ python");
  });
  it("doesn't swap a repo floor in and out as its agent flips", () => {
    const mem = newMemory(), repo = (i: number) => ({ repo: `r${i}`, t: 10 - i, objects: [thing("x.py", "source")], machines: [] });
    const floors = Array.from({ length: 8 }, (_, i) => repo(i));
    const tick = (now: number, status: string, r: string | null) => toModel(state([worker({ status, at: r ? { floor: r, object: "x.py", op: "read" } : null })], { now, floors }), 6, 0, {}, mem).floors.map((f) => f.key);
    const shown = tick(1000, "working", "r7");
    expect(shown).toContain("r7");
    expect(new Set(tick(1500, "idle", null))).toEqual(new Set(shown));
  });
  it("pairs a brief's two agents, but never wakes a sleeper", () => {
    const a = worker({ name: "a", id: "1" }), b = worker({ name: "b", id: "2" });
    const m = toModel(state([a, b], { meets: [{ from: "a", to: "b", t0: 990 }] }), undefined, 50);
    expect(m.workers[0].meet).toEqual({ with: "b", side: 0, t0: 40, talks: true });
    expect(m.workers[1].meet).toEqual({ with: "a", side: 1, t0: 40, talks: false });
    const s = toModel(state([a, { ...b, up: false }], { meets: [{ from: "a", to: "b", t0: 990 }] }));
    expect(s.workers[0].meet).toBeUndefined();
  });
});
