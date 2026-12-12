// A CONTRACT FIXTURE'S OVERLAYS, AS LIVE (contract-fixture.ts withOverlays; the ruling: "contract fixtures fed
// through the same Attribution as live is the proper fix, since the scenes then show the real pipeline"). A recorded scene's
// heat, power and git chart are what the engine computes from its stream at each world's own time: never a spend from a
// later moment (the stream fed in order, up to each world), and each repo floor's commits as of that world.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { Attribution, priceOf } from "../src/server/attribution";
import { readContract, sceneCache, sceneWorldAt, spendAt, withOverlays } from "../src/server/contract-fixture";
import { heatOf } from "../src/server/heat";
import { powerOf } from "../src/server/power";
import { transform } from "../src/server/world";

const T = 1584774000, ID = "00000000-0000-4000-8000-00000000000a";
const tok = (input: number) => ({ input, output: 0, cache_read: 0, cache_write_5m: 0, cache_write_1h: 0 });
// (the events never name vega: its name is the snapshot's alone, entities.json, so a feed without the snapshot spends as
// "other" and the agent never glows)
const who = { harness: "claude-code", schema: 1, agent: ID, name: null, parent: null };
const ENTITIES = { t: T - 30, seq: 0, oldest: null, agents: [{ id: ID, name: "vega", parent: null, started: T - 30, ended: null, state: "working", since: T - 30 }] };
const read = (t: number, msg: string, call: string, file: string) => [
  { t, ...who, kind: "spend", msg, model: "claude-opus-5-5", tokens: tok(1_000_000) },
  { t, ...who, kind: "call", tool: "Read", op: "read", path: `D:/w/shop/${file}`, cmd: null, sub: null, runs: [], chars: 20, call, bg: false, msg },
  { t: t + 0.5, ...who, kind: "result", call, chars: 10, duration_s: 0.5, outcome: "ok" },
];
const EVENTS = [
  { t: T - 20, harness: "claude-code", schema: 1, kind: "terminals", names: ["vega"] },
  { t: T - 10, ...who, kind: "state", state: "working" },
  ...read(T + 1, "m1", "c1", "src/a.ts"),
  ...read(T + 5, "m2", "c2", "src/a.ts"),
  // OUT OF ORDER, AS THE GATHERER'S STREAM CAN BE (a catch-up reads a sub-agent's log after its parent's): m3 dated T+2,
  // arriving after T+5's. Arrival order is the rule, the one the builder dates the documents by (readContract's prefix), so
  // its spend counts from the first world that has it, T+6, never back at T+2
  ...read(T + 2, "m3", "c3", "src/a.ts"),
].map((e, i) => ({ seq: i + 1, ...e }));
const FIXTURE = {
  repos: { "D:/w/shop": "shop" },
  commits: { shop: [{ hash: "a".repeat(40), t: T + 3, added: 50, removed: 5 }, { hash: "b".repeat(40), t: T + 20, added: 9, removed: 9 }] },
  moments: Array.from({ length: 9 }, (_, i) => ({ t: T + i })),
};
const root = mkdtempSync(join(tmpdir(), "tni-contract-overlays-"));
mkdirSync(join(root, "scene"));
writeFileSync(join(root, "scene", "events.jsonl"), EVENTS.map((e) => JSON.stringify(e)).join("\n") + "\n");
writeFileSync(join(root, "scene", "fixture.json"), JSON.stringify(FIXTURE));
writeFileSync(join(root, "scene", "entities.json"), JSON.stringify(ENTITIES));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const fx = readContract(root, "scene")!;
const worlds = withOverlays(transform(fx.docs), fx);
const at = (t: number) => worlds.find((w) => w.t === T + t)!;
const usd = (w: (typeof worlds)[number]) => Object.values(w.power.stations).reduce((s, x) => s + x.usd, 0);
const ONE = priceOf("claude-opus-5-5", tok(1_000_000))!;

describe("a contract fixture's worlds carry the overlays live would serve at their time", () => {
  it("power: each message's cost at its station from the world after its call, never before; a late one from when it came", () => {
    expect(usd(at(0))).toBe(0);
    expect(usd(at(2))).toBeCloseTo(ONE, 9);
    expect(usd(at(4))).toBeCloseTo(ONE, 9);
    expect(usd(at(6))).toBeCloseTo(3 * ONE, 9);
  });

  it("power and heat: each world's as a fresh Attribution, given the snapshot and fed the stream as it had arrived by then", () => {
    for (const w of worlds) {
      const a = new Attribution(fx.files);
      a.snapshot(ENTITIES);
      for (const e of fx.events) { if (e.t > w.t) break; a.fed(e); }
      a.settle(w.t);
      expect(w.power, `t+${w.t - T}`).toEqual(powerOf(w, a, w.t));
      expect(w.heat, `t+${w.t - T}`).toEqual(heatOf(w, a, w.t));
    }
  });

  it("heat: the agent glows by its own tokens once it has spent", () => {
    expect(at(0).heat.agents.vega ?? 0).toBe(0);
    expect(at(6).heat.agents.vega).toBe(3_000_000);
  });

  it("git: each repo floor's commits as of the world's time, the later one never counted early", () => {
    expect(at(2).git.floors.shop?.commits ?? 0).toBe(0);
    expect(at(4).git.floors.shop).toMatchObject({ commits: 1, added: 50, removed: 5 });
    expect(at(8).git.floors.shop).toMatchObject({ commits: 1, added: 50, removed: 5 });
    expect(at(8).git.now).toBe(T + 8);
  });

  it("a fixture with no commits charts no floor", () => {
    expect(withOverlays(transform(fx.docs), { ...fx, commits: new Map() }).at(-1)!.git.floors).toEqual({});
  });

  it("a scene's cards: the Attribution at a time is the one its world was made from, the late message included only once it came", () => {
    for (const w of worlds) {
      const a = spendAt(fx, w.t);
      expect(powerOf(w, a, w.t), `t+${w.t - T}`).toEqual(w.power);
      expect(heatOf(w, a, w.t), `t+${w.t - T}`).toEqual(w.heat);
    }
  });
});

describe("a scene is built once, until its files change (JJ: \"it's hitting the CPU like crazy\")", () => {
  const web = mkdtempSync(join(tmpdir(), "tni-scene-cache-"));
  afterAll(() => rmSync(web, { recursive: true, force: true }));
  const dir = join(web, "fixtures", "demo", "film");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "events.jsonl"), EVENTS.map((e) => JSON.stringify(e)).join("\n") + "\n");
  writeFileSync(join(dir, "fixture.json"), JSON.stringify(FIXTURE));
  writeFileSync(join(dir, "entities.json"), JSON.stringify(ENTITIES));
  writeFileSync(join(dir, "roster.json"), JSON.stringify(["vega"]));
  let builds = 0;
  const scene = sceneCache(web, (docs, roster) => { builds++; return transform(docs, roster); });

  it("serves the same worlds and body without building again", () => {
    const a = scene("film")!, b = scene("film")!;
    expect(builds).toBe(1);
    expect(b).toBe(a);
    expect(JSON.parse(a.body)).toEqual(withOverlays(transform(fx.docs, ["vega"]), fx));
    expect(sceneWorldAt(a, T + 4.5).t).toBe(T + 4);
    expect(sceneWorldAt(a, T - 100).t).toBe(T);
  });

  it("builds again once a file changes, and answers null for none or a bad name", () => {
    scene("film");
    const n = builds;
    writeFileSync(join(dir, "fixture.json"), JSON.stringify({ ...FIXTURE, moments: FIXTURE.moments.slice(0, 4) }));
    expect(scene("film")!.worlds.length).toBe(4);
    expect(builds).toBe(n + 1);
    expect(scene("nothing")).toBeNull();
    expect(scene("../film")).toBeNull();
  });
});
