// A FACE FOR AN AGENT WITH NO CHARACTER OF ITS OWN (src/server/faces.ts): a stranger's fleet, named for its project folders,
// was all generic workers. The world gives each such agent a cast character to be drawn as, the same one every time, the HD
// ones first, nobody's twice, and a character's own agent before anyone who wears it.
import { describe, expect, it } from "vitest";
import { assignFaces, castFrom, faceOrder, NO_CAST, type Cast } from "../src/server/faces";
import { newWorldMemory, restored, snapshotOf, step } from "../src/server/world";
import { RETAIN_S } from "../src/server/kinds";
import type { AgentState } from "../src/server/agents";

const CAST: Cast = { names: ["altair", "deneb", "lyra", "orion", "rigel", "sirius", "vega"], hd: ["orion", "rigel", "sirius", "vega"] };
const faces = (lanes: string[], named: string[] = lanes, cast: Cast = CAST, held = new Map<string, string>()) => { assignFaces(held, lanes, named, cast); return held; };

describe("the cast a copy can draw (its colony.json)", () => {
  const text = JSON.stringify({ characters: ["vega", "rigel", "deneb", 7], hd: ["vega", "rigel", "lyra"], keep_magenta: ["vega"] });
  it("is the characters it names, and of those the ones listed as HD whose sprites the copy has", () => {
    expect(castFrom(text, (n) => n !== "rigel")).toEqual({ names: ["vega", "rigel", "deneb"], hd: ["vega"] });
    expect(castFrom(text, () => true).hd).toEqual(["vega", "rigel"]);
    expect(castFrom(text, () => false).hd).toEqual([]);
  });
  it("is no cast for a file that isn't one", () => {
    for (const bad of ["", "{", "null", "[]", "3"]) expect(castFrom(bad, () => true), bad).toEqual(NO_CAST);
    expect(castFrom("{}", () => true)).toEqual(NO_CAST);
  });
});

describe("an agent's own order of the cast", () => {
  it("is every character once, the HD ones first", () => {
    for (const lane of ["shop-api a1b2", "notes 9f3c", "x"]) {
      const order = faceOrder(lane, CAST);
      expect([...order].sort()).toEqual([...CAST.names].sort());
      expect([...order.slice(0, 4)].sort()).toEqual([...CAST.hd].sort());
    }
  });
  it("is its name's alone: the same whatever order the cast is listed in, and not the same for every agent", () => {
    const back: Cast = { names: [...CAST.names].reverse(), hd: [...CAST.hd].reverse() };
    expect(faceOrder("shop-api a1b2", back)).toEqual(faceOrder("shop-api a1b2", CAST));
    const firsts = new Set(Array.from({ length: 40 }, (_, i) => faceOrder(`repo-${i} 00aa`, CAST)[0]));
    expect(firsts.size).toBeGreaterThan(1);
  });
});

describe("the faces after a document", () => {
  it("an agent named for a character has no face: it is drawn as itself", () => {
    expect([...faces(["vega", "lyra"])]).toEqual([]);
  });
  it("an unnamed agent takes the first of its order, an HD character", () => {
    const got = faces(["shop-api a1b2"]).get("shop-api a1b2");
    expect(got).toBe(faceOrder("shop-api a1b2", CAST)[0]);
    expect(CAST.hd).toContain(got);
  });
  it("no face is given twice, and the first four unnamed agents are the four HD characters", () => {
    const lanes = ["a 1111", "b 2222", "c 3333", "d 4444"];
    expect([...faces(lanes).values()].sort()).toEqual([...CAST.hd].sort());
  });
  it("keeps its face from one document to the next, whoever else comes and goes", () => {
    const held = faces(["a 1111"]);
    const mine = held.get("a 1111");
    faces(["a 1111", "b 2222", "c 3333"], undefined, CAST, held);
    faces(["a 1111", "c 3333"], undefined, CAST, held);
    expect(held.get("a 1111")).toBe(mine);
  });
  it("does not depend on the order a document names its agents in", () => {
    const lanes = ["a 1111", "b 2222", "c 3333", "d 4444", "e 5555"];
    expect([...faces(lanes)].sort()).toEqual([...faces([...lanes].reverse())].sort());
  });
  it("a character's own agent comes first: whoever wore its face moves to its next free one", () => {
    const held = faces(["a 1111"]);
    const worn = held.get("a 1111")!;
    faces(["a 1111", worn], undefined, CAST, held);
    expect(held.has(worn)).toBe(false);
    expect(held.get("a 1111")).toBe(faceOrder("a 1111", CAST).find((f) => f !== worn));
  });
  it("a character asleep on the roster keeps its face from the others too", () => {
    const first = faces(["a 1111"]).get("a 1111")!;
    expect(faces(["a 1111"], ["a 1111", first]).get("a 1111")).not.toBe(first);
  });
  it("more agents than characters: the ones left over have none, and take one when it comes free", () => {
    const lanes = Array.from({ length: 9 }, (_, i) => `repo-${i} 00aa`);
    const held = faces(lanes);
    expect(held.size).toBe(7);
    expect(new Set(held.values()).size).toBe(7);
    const without = lanes.filter((l) => !held.has(l)), [leaver] = lanes.filter((l) => held.has(l));
    expect(without).toHaveLength(2);
    const freed = held.get(leaver)!;
    held.delete(leaver);                                   // (the world forgot it: forgetLanes)
    faces(lanes.filter((l) => l !== leaver), undefined, CAST, held);
    expect(without.map((l) => held.get(l)).filter(Boolean)).toEqual([freed]);
    expect(held.size).toBe(7);
  });
  it("with no cast there are no faces", () => {
    expect([...faces(["a 1111"], undefined, NO_CAST, new Map([["a 1111", "vega"]]))]).toEqual([]);
  });
});

const doc = (t: number, lanes: string[]): AgentState => ({ t, agents: lanes.map((lane) => ({ lane, up: true, state: "idle", since: 0, doing: null, jobs: [], recent: [] })) } as unknown as AgentState);

describe("the world's agents", () => {
  it("carry their face, and a character's own agent carries none", () => {
    const w = step(newWorldMemory(), doc(100, ["vega", "shop-api a1b2"]), [], CAST);
    const by = Object.fromEntries(w.agents.map((a) => [a.lane, a]));
    expect("face" in by.vega).toBe(false);
    expect(CAST.names).toContain(by["shop-api a1b2"].face);
    expect(by["shop-api a1b2"].face).not.toBe("vega");
  });
  it("never wear the face of a character asleep on the roster", () => {
    const first = faceOrder("a 1111", CAST)[0];
    const w = step(newWorldMemory(), doc(100, ["a 1111"]), [first], CAST);
    expect(w.agents.find((a) => a.lane === "a 1111")!.face).toBe(faceOrder("a 1111", CAST)[1]);
  });
  it("carry none in a world made without a cast, as every fixture's is", () => {
    const w = step(newWorldMemory(), doc(100, ["shop-api a1b2"]));
    expect(w.agents.every((a) => !("face" in a))).toBe(true);
  });
  it("have the same face after a restart: the snapshot keeps it", () => {
    const mem = newWorldMemory();
    // (two agents that would take the same face, so the second's is its second choice: what a fresh start alone would lose
    // if the first were gone by then)
    const first = faceOrder("a 1111", CAST)[0];
    const rival = Array.from({ length: 200 }, (_, i) => `r ${i}`).find((l) => l > "a 1111" && faceOrder(l, CAST)[0] === first)!;
    step(mem, doc(100, ["a 1111", rival]), [], CAST);
    const second = mem.faces.get(rival);
    expect(second).not.toBe(first);
    const back = restored(JSON.parse(JSON.stringify(snapshotOf(mem, 100))), 101)!;
    const w = step(back, doc(102, [rival]), [], CAST);
    expect(w.agents.find((a) => a.lane === rival)!.face).toBe(second);
  });
  it("a snapshot from before faces restores, with none", () => {
    const snap = JSON.parse(JSON.stringify(snapshotOf(newWorldMemory(), 100)));
    delete snap.faces;
    expect(restored(snap, 101)!.faces.size).toBe(0);
    expect(restored({ ...snap, faces: [["a", 3]] }, 101)).toBeNull();
  });
  it("an agent gone for RETAIN_S is forgotten with its face, which is then free", () => {
    const mem = newWorldMemory();
    step(mem, doc(100, ["a 1111", "vega"]), [], CAST);
    expect(mem.faces.has("a 1111")).toBe(true);
    step(mem, doc(200, ["vega"]), [], CAST);
    expect(mem.faces.has("a 1111")).toBe(true);
    step(mem, doc(200 + RETAIN_S + 1, ["vega"]), [], CAST);
    expect(mem.faces.has("a 1111")).toBe(false);
  });
});
