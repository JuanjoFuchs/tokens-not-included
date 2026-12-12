// The page's side of the world (spec 002 stage 3): the loader and the fixture player. The transform's own tests, and the
// server's voice over the world (stage 4: the page keeps no radio rule), are tests/world.test.ts.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { characterOf, due, parseWorld, sequence, worldModel, type World } from "../src/web/world";

// the spec's own `/world` example (spec 002, Usage Examples), with the fields stage 2's schema adds and spec 003's
// one action (worker-b listened while in the meeting there; one action at a time, it now only meets, and worker-d listens)
const EXAMPLE = (): World => ({
  t: 1584781200.0,
  floors: [{ key: "repo", label: "repo", stations: [{ key: "repo|o|src/app.ts", art: "machine:script", label: "app.ts", lit: true, touching: "app.ts", shares: { "worker-a": 3, "worker-b": 1 } }] }],
  agents: [
    { lane: "worker-a", color: "#4f8fe0", at: { floor: "repo", station: "repo|o|src/app.ts", pose: "vwrite" }, since: 1584781190.0, arrive: 1584781191.5,
      action: { kind: "meeting", with: "worker-b", side: 1, since: 1584781180.0, talks: false }, hold: false, waiting: false, thinking: false, context: 0.5, working: true },
    { lane: "worker-b", color: "#e0a13c", at: "cafe", since: 1584781135.0, arrive: 1584781135.0, action: { kind: "meeting", with: "worker-a", side: 0, since: 1584781180.0, talks: true }, hold: false, waiting: false, thinking: false, context: null, working: false },
    { lane: "worker-c", color: "#888888", at: { bed: 2 }, since: 1584771200.0, arrive: 1584771200.0, action: null, hold: false, waiting: false, thinking: false, context: null, working: false },
    { lane: "worker-d", color: "#40c0b0", at: "cafe", since: 1584781135.0, arrive: 1584781135.0, action: { kind: "listen" }, hold: false, waiting: false, thinking: false, context: 0, working: false },
  ],
  beds: 3,
});
const FIXTURES = join(__dirname, "..", "web", "fixtures");
const fixtures = (layer: string) => readdirSync(join(FIXTURES, layer)).filter((n) => n.endsWith(".json"))
  .map((n) => [n, sequence(JSON.parse(readFileSync(join(FIXTURES, layer, n), "utf8")))] as const);

describe("the world loader (AC8, AC9 seam)", () => {
  it("takes every world fixture, each document of a sequence", () => {
    const all = fixtures("world");
    expect(all.length).toBeGreaterThan(0);
    for (const [n, seq] of all) for (const w of seq) expect(() => parseWorld(w), n).not.toThrow();
  });

  it("refuses a world placing an agent at a station that doesn't exist", () => {
    const w = EXAMPLE();
    w.agents[0].at = { floor: "repo", station: "repo|o|src/gone.ts", pose: "vwrite" };
    expect(() => parseWorld(w)).toThrow(/worker-a: no station "repo\|o\|src\/gone.ts"/);
  });

  it("refuses a station named on the wrong floor", () => {
    const w = EXAMPLE();
    w.floors.push({ key: "other", label: "other", stations: [] });
    w.agents[0].at = { floor: "other", station: "repo|o|src/app.ts", pose: "vwrite" };
    expect(() => parseWorld(w)).toThrow(/no station/);
  });

  it("refuses a bed past the world's beds", () => {
    const w = EXAMPLE();
    w.agents[2].at = { bed: 3 };
    expect(() => parseWorld(w)).toThrow(/worker-c: bed 3 of 3/);
  });

  it("refuses a working that isn't true or false, and reads one absent (an older recording) as not at work", () => {
    const w = EXAMPLE();
    (w.agents[0] as { working: unknown }).working = "yes";
    expect(() => parseWorld(w)).toThrow(/worker-a: working "yes"/);
    const old = EXAMPLE();
    delete old.agents[0].working;
    expect(worldModel(parseWorld(old)).workers[0].working).toBe(false);
    expect(worldModel(parseWorld(EXAMPLE())).workers.map((x) => x.working)).toEqual([true, false, false, false]);
  });

  it("refuses a meeting with an agent not in the world", () => {
    const w = EXAMPLE();
    w.agents[0].action = { kind: "meeting", with: "worker-z", side: 1, since: 1, talks: false };
    expect(() => parseWorld(w)).toThrow(/meeting with "worker-z"/);
  });

  // `beside` (JJ): a listener stands by the one it walked to; never by a sleeper's bed (a host
  // gone down drew a ghost spot), nor by an agent not in the world, nor in a meeting at once
  it("takes a listener beside an up host, and refuses one beside a sleeper, a stranger, or in a meeting", () => {
    const ok = EXAMPLE();
    ok.agents[3].beside = "worker-a";
    expect(() => parseWorld(ok)).not.toThrow();
    expect(worldModel(parseWorld(ok)).workers.find((x) => x.lane === "worker-d")?.beside).toBe("worker-a");
    const bed = EXAMPLE();
    bed.agents[3].beside = "worker-c";
    expect(() => parseWorld(bed)).toThrow(/worker-d: beside "worker-c"/);
    const stranger = EXAMPLE();
    stranger.agents[3].beside = "worker-z";
    expect(() => parseWorld(stranger)).toThrow(/worker-d: beside "worker-z"/);
    const meeting = EXAMPLE();
    meeting.agents[0].beside = "worker-c";
    expect(() => parseWorld(meeting)).toThrow(/worker-a: beside/);
  });

  // spec 003: one action at a time, which the world carries in one field; what that field can't say, the loader refuses
  it("refuses a meeting the other side isn't in, or is in on the same side", () => {
    const w = EXAMPLE();
    w.agents[1].action = { kind: "listen" };
    expect(() => parseWorld(w)).toThrow(/worker-a: meeting with "worker-b"/);
    const v = EXAMPLE();
    v.agents[1].action = { kind: "meeting", with: "worker-a", side: 1, since: 1584781180.0, talks: true };
    expect(() => parseWorld(v)).toThrow(/worker-a: meeting with "worker-b"/);
  });

  it("refuses a held radio during an action, and an action the contract doesn't have", () => {
    const w = EXAMPLE();
    w.agents[3].hold = true;
    expect(() => parseWorld(w)).toThrow(/worker-d: holds its radio during an action/);
    const v = EXAMPLE() as any;
    v.agents[3].action = { kind: "shout" };
    expect(() => parseWorld(v)).toThrow(/worker-d: action/);
  });

  it("refuses an agent missing a field", () => {
    for (const field of ["since", "waiting", "thinking"]) {
      const w = EXAMPLE() as any;
      delete w.agents[1][field];
      expect(() => parseWorld(w), field).toThrow(/worker-b/);
    }
  });

  it("refuses a meeting with no start, and a station with no shares", () => {
    const w = EXAMPLE() as any;
    delete w.agents[0].action.since;
    expect(() => parseWorld(w)).toThrow(/worker-a: meeting/);
    const v = EXAMPLE() as any;
    delete v.floors[0].stations[0].shares;
    expect(() => parseWorld(v)).toThrow(/station "repo\|o\|src\/app.ts"/);
  });

  it("draws each agent where the world puts it", () => {
    const m = worldModel(parseWorld(EXAMPLE()));
    const by = Object.fromEntries(m.workers.map((w) => [w.lane, w]));
    expect(by["worker-a"].at).toEqual({ room: "floor", floor: "repo", thing: "repo|o|src/app.ts", pose: "vwrite" });
    expect(by["worker-b"].at).toEqual({ room: "cafe" });
    expect(by["worker-c"].at).toEqual({ room: "sleep", bed: 2 });
    expect(m.beds).toBe(3);
  });

  it("keeps the world's colours and meeting sides, and draws only each agent's one action (spec 003)", () => {
    const by = Object.fromEntries(worldModel(EXAMPLE()).workers.map((w) => [w.lane, w]));
    expect([by["worker-a"].color, by["worker-a"].radio, by["worker-a"].meet?.with, by["worker-a"].meet?.side]).toEqual(["#4f8fe0", undefined, "worker-b", 1]);
    expect([by["worker-b"].radio, by["worker-b"].meet?.side]).toEqual([undefined, 0]);
    expect([by["worker-c"].radio, by["worker-c"].meet]).toEqual([undefined, undefined]);
    expect([by["worker-d"].radio, by["worker-d"].meet]).toEqual(["listen", undefined]);
  });

  it("puts a meeting's start on the page's clock", () => {
    // the world is at 1584781200, the meeting began 20 s before it; the page's clock reads 500 s
    const m = worldModel(EXAMPLE(), 500);
    expect(m.workers.map((w) => w.meet?.t0)).toEqual([480, 480, undefined, undefined]);
  });

  it("raises the hand of an agent waiting", () => {
    const w = EXAMPLE();
    w.agents[0] = { ...w.agents[0], waiting: true };
    expect(worldModel(w).workers.map((x) => x.waiting)).toEqual([true, false, false, false]);
  });

  it("thinks exactly where the world says it does, whatever its radio (the server already ruled on that)", () => {
    const w = EXAMPLE();
    w.agents[0].thinking = true;
    w.agents[3].thinking = true;       // (worker-d listens: the page doesn't overrule the world)
    expect(worldModel(w).workers.map((x) => x.thinking)).toEqual([true, false, false, true]);
  });

  it("gives each station its share bar", () => {
    const w = EXAMPLE();
    w.floors.push({ key: "$ git", label: "$ git", stations: [{ key: "$ git|m|status", art: "machine:git", label: "status", lit: false, touching: null, shares: {} }] });
    expect(worldModel(w).shares).toEqual({ "repo|o|src/app.ts": { "worker-a": 3, "worker-b": 1 }, "$ git|m|status": {} });
  });

  it("names a touched station by the file worked on, and gives the floors in the world's order", () => {
    const w = EXAMPLE();
    w.floors[0].stations[0] = { key: "repo|o|guide:", art: "vstation:guide", label: "guide", lit: true, touching: "Style Guide.md", shares: {} };
    w.agents[0].at = { floor: "repo", station: "repo|o|guide:", pose: "vread" };
    w.floors.push({ key: "$ git", label: "$ git", stations: [{ key: "$ git|m|status", art: "machine:git", label: "status", lit: false, touching: null, shares: {} }] });
    const m = worldModel(w);
    expect(m.floors.map((f) => f.key)).toEqual(["repo", "$ git"]);
    expect(m.floors[0].things[0]).toEqual({ key: "repo|o|guide:", art: "vstation:guide", label: "guide", lit: true, touching: "Style Guide.md", working: false, workedBy: [] });
    expect(m.floors[1].things[0].touching).toBeNull();
  });

  it("takes your own hues over the world's colours", () => {
    const m = worldModel(EXAMPLE(), 0, { hues: { "worker-b": "#123456" } });
    expect(m.workers.map((w) => w.color)).toEqual(["#4f8fe0", "#123456", "#888888", "#40c0b0"]);
    expect(m.colors["worker-b"]).toBe("#123456");
  });

  it("takes a lead's held radio, with no action", () => {
    const w = EXAMPLE();
    w.agents[2].hold = true;
    expect(worldModel(parseWorld(w)).workers.map((x) => x.radio)).toEqual([undefined, undefined, "hold", "listen"]);
  });

  // A FACE (src/server/faces.ts): the cast character the world gave an agent with none of its own
  it("draws an agent as the face the world gave it, and any other by its own name", () => {
    const w = EXAMPLE();
    w.agents[0].face = "vega";
    const m = worldModel(parseWorld(w));
    expect(m.workers.map((x) => x.face)).toEqual(["vega", undefined, undefined, undefined]);
    expect(m.workers.map(characterOf)).toEqual(["vega", "worker-b", "worker-c", "worker-d"]);
    expect(m.workers[0].lane).toBe("worker-a");
  });

  it("refuses a face that isn't a plain name: it names a file on the page", () => {
    for (const face of ["../x", "a/b", "", "vega.webp", 3, null]) {
      const w = EXAMPLE() as any;
      w.agents[0].face = face;
      expect(() => parseWorld(w), JSON.stringify(face)).toThrow(/worker-a: face/);
    }
  });
});

describe("the fixture player (FR7)", () => {
  const at = (t: number) => ({ t });
  const SEQ = [at(100), at(110), at(135)];

  it("plays each document at its own time after the first, the last holding", () => {
    expect([0, 9.9, 10, 34.9, 35, 1000].map((s) => due(SEQ, s).t)).toEqual([100, 100, 110, 110, 135, 135]);
  });

  it("takes one document as a sequence of one", () => {
    expect(sequence(at(5))).toEqual([at(5)]);
  });

  it("refuses a sequence out of time order, or an empty one", () => {
    expect(() => sequence([at(5), at(4)])).toThrow(/document 1 out of time order/);
    expect(() => sequence([])).toThrow(/empty/);
  });
});
