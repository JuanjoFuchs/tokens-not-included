// A BUCKET OF AN AGENT'S HEAT CARD, OPENED (src/server/spike.ts; the owner: "Click a token spike in the heat map to see
// the turns right before it, so you see what sent usage up (an agent rereading the same build log, rerunning one failing
// test)"). Held on a generated stream: an agent that reads one file nine times in five minutes.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Attribution, SETTLE_S } from "../src/server/attribution";
import type { ContractEvent } from "../src/server/builder";
import { heatSeriesOf } from "../src/server/heat";
import { SPIKE_TURNS, spikeAsk, spikeOf, Trail, TRAIL_MAX_CALLS, TRAIL_MAX_TURNS, TURN_TOP } from "../src/server/spike";
import type { World } from "../src/server/world";

// (PLANTED: a folder above the repository, where the owner keeps it on disk. A call's whole path travels in the stream;
// a station is named by the file's place inside its repository, and the folders above it are no answer's to tell)
const NOW = 1793743600, PLANTED = "XYZZYPLANTEDWORD", ROOT = `D:/${PLANTED}/shop/`;
const files = (p: string) => (p.startsWith(ROOT) ? { repo: "shop", note: null, rel: p.slice(ROOT.length) } : { repo: null, note: null });
let seq = 0;
const who = (agent: string) => ({ agent, name: agent === "S1" ? "vega" : agent === "S2" ? "rigel" : null, parent: agent === "S1a" ? "S1" : null });
const spend = (t: number, msg: string, agent = "S1", tokens = 100_000): ContractEvent =>
  ({ seq: ++seq, t, ...who(agent), kind: "spend", msg, model: "claude-opus-5-5", tokens: { input: tokens, output: 0, cache_read: 0, cache_write_5m: 0, cache_write_1h: 0 } });
const read = (t: number, msg: string, file: string, agent = "S1"): ContractEvent =>
  ({ seq: ++seq, t, ...who(agent), kind: "call", tool: "Read", op: "read", path: `${ROOT}${file}`, runs: [], call: `c${seq}`, msg });
const run = (t: number, msg: string, cmd: string, sub: string, agent = "S1"): ContractEvent =>
  ({ seq: ++seq, t, ...who(agent), kind: "call", tool: "Bash", op: "run", path: null, cmd, sub, runs: [[cmd, sub]], call: `c${seq}`, msg });
const prompt = (t: number, agent = "S1"): ContractEvent => ({ seq: ++seq, t, ...who(agent), kind: "message", channel: "prompt", from: "person", to: [agent] });
const reply = (t: number, agent = "S1"): ContractEvent => ({ seq: ++seq, t, ...who(agent), kind: "message", channel: "reply", from: agent, to: ["person"] });
const station = (key: string) => ({ key, art: "", label: "", lit: true, touching: [], shares: {} });
const WORLD = { floors: [{ key: "shop", label: "shop", stations: [station("shop|o|build.log")] }, { key: "$ commands", label: "commands", stations: [station("$ commands|m|git")] }] } as unknown as Pick<World, "floors">;

/** vega's hour: two quiet turns, then one that reads build.log nine times and runs git status twice, with a sub-agent's
 *  read under it, still running at NOW; rigel reads the same log meanwhile. */
function hour(extra: (feed: (e: ContractEvent) => void) => void = () => {}) {
  const a = new Attribution(files), trail = new Trail((e) => a.stationsOf(e));
  const feed = (e: ContractEvent) => { a.fed(e); trail.fed(e); };
  feed(prompt(NOW - 2690)); feed(spend(NOW - 2680, "q1")); feed(read(NOW - 2680, "q1", "src/b.ts")); feed(reply(NOW - 2600));
  feed(prompt(NOW - 880)); feed(spend(NOW - 870, "q2", "S1", 200_000)); feed(read(NOW - 870, "q2", "src/b.ts")); feed(reply(NOW - 800));
  // (one message exactly on a bucket's edge, NOW - 600: the older bucket's, as the heat card counts it)
  feed(spend(NOW - 600, "e1", "S1", 10_000)); feed(read(NOW - 600, "e1", "src/b.ts"));
  feed(prompt(NOW - 420)); feed(spend(NOW - 410, "q3")); feed(read(NOW - 410, "q3", "src/b.ts")); feed(reply(NOW - 290));
  feed(prompt(NOW - 285));
  for (let i = 0; i < 9; i++) { feed(spend(NOW - 280 + i * 10, `r${i}`)); feed(read(NOW - 280 + i * 10, `r${i}`, "build.log")); }
  for (let i = 0; i < 2; i++) { feed(spend(NOW - 150 + i * 10, `g${i}`, "S1", 50_000)); feed(run(NOW - 150 + i * 10, `g${i}`, "git", "status")); }
  feed(spend(NOW - 100, "s1", "S1a", 300_000)); feed(read(NOW - 100, "s1", "src/a.ts", "S1a"));
  feed(spend(NOW - 90, "o1", "S2", 700_000)); feed(read(NOW - 90, "o1", "build.log", "S2"));
  extra(feed);
  a.settle(NOW + SETTLE_S + 1);
  return { a, trail, spike: (bucket = 11, agent = "vega") => spikeOf(WORLD, a, trail, { agent }, bucket, NOW) };
}

describe("a bucket of an agent's hour, opened", () => {
  it("where its tokens went: the file read nine times first, with its tool and its count, then the rest, summing to the bucket", () => {
    const s = hour().spike();
    expect(s).toMatchObject({ agent: "vega", bucket: 11, from: NOW - 300, to: NOW, step_s: 300 });
    expect(s.tokens).toBeCloseTo(900_000 + 100_000 + 300_000, 3);
    expect(s.stations[0]).toMatchObject({ key: "shop|o|build.log", drawn: "shop|o|build.log", times: 9, tools: [{ tool: "Read", times: 9 }] });
    expect(s.stations[0].tokens).toBeCloseTo(900_000, 3);
    expect(s.stations[0].share).toBeCloseTo(9 / 13, 6);
    expect(s.stations.map((x) => [x.key, x.times])).toEqual([["shop|o|build.log", 9], ["shop|o|src/a.ts", 1], ["$ git|m|status", 2]]);
    expect(s.stations.reduce((n, x) => n + x.tokens, 0)).toBeCloseTo(s.tokens, 3);
    // (a command is named as far as the colony names it, the command and its first word, and drawn where the world draws it)
    expect(s.stations.find((x) => x.key === "$ git|m|status")).toMatchObject({ drawn: "$ commands|m|git", tools: [{ tool: "Bash", times: 2 }] });
    // (a station the world draws nowhere now is still named, by the attribution's own key)
    expect(s.stations.find((x) => x.key.endsWith("src/a.ts"))?.drawn).toBeNull();
  });
  it("is the same five minutes as the heat card's bucket: the same tokens, bucket for bucket", () => {
    const h = hour(), series = heatSeriesOf(WORLD, h.a, { agent: "vega" }, NOW).tokens;
    for (let b = 0; b < 12; b++) expect(h.spike(b).tokens, `bucket ${b}`).toBeCloseTo(series[b], 3);
    // (a message on the edge between two is the older one's, here as there)
    expect([h.spike(9).tokens, h.spike(10).tokens].map(Math.round)).toEqual([210_000, 100_000]);
  });
  it("a sub-agent's tokens and calls are its parent's lane's, and another agent's are not in it", () => {
    const h = hour();
    expect(h.spike().stations.find((x) => x.key.endsWith("src/a.ts"))).toMatchObject({ times: 1, tools: [{ tool: "Read", times: 1 }] });
    expect(h.spike(11, "rigel").stations).toMatchObject([{ key: "shop|o|build.log", times: 1 }]);
    expect(h.spike(11, "rigel").tokens).toBeCloseTo(700_000, 3);
  });
  it("the turns that ran in it, newest first: the one still running, marked so, with what it did most; then the one that ended in it", () => {
    const s = hour().spike();
    expect(s.turns.map((t) => [t.t0, t.t1, t.running])).toEqual([[NOW - 285, null, true], [NOW - 420, NOW - 290, false]]);
    expect(s.turns[0].did).toEqual([
      { tool: "Read", key: "shop|o|build.log", drawn: "shop|o|build.log", times: 9 },
      { tool: "Bash", key: "$ git|m|status", drawn: "$ commands|m|git", times: 2 },
      { tool: "Read", key: "shop|o|src/a.ts", drawn: null, times: 1 }]);
    expect(s.turns[0].tokens).toBeCloseTo(1_300_000, 3);
    // (the turn before it began in the bucket before: its own tokens and its own one read, whenever they were)
    expect(s.turns[1].did).toEqual([{ tool: "Read", key: "shop|o|src/b.ts", drawn: null, times: 1 }]);
    expect(s.turns[1].tokens).toBeCloseTo(100_000, 3);
  });
  it("a turn that never ran in the bucket is not listed, and a bucket lists at most five turns, each at most three things done", () => {
    expect(hour().spike(9).turns.map((t) => t.t0)).toEqual([NOW - 880]);
    const many = hour((feed) => {
      for (let i = 0; i < 8; i++) {
        feed(prompt(NOW - 80 + i * 10)); feed(spend(NOW - 79 + i * 10, `m${i}`, "S1", 1000));
        for (const f of ["a", "b", "c", "d"]) feed(read(NOW - 79 + i * 10, `m${i}`, `src/${f}${i}.ts`));
      }
    }).spike();
    expect(many.turns).toHaveLength(SPIKE_TURNS);
    expect(many.turns[0].t0).toBe(NOW - 10);
    expect(many.turns.every((t) => t.did.length <= TURN_TOP)).toBe(true);
    // (a prompt ends the turn before it: only the newest runs)
    expect(many.turns.map((t) => t.running)).toEqual([true, false, false, false, false]);
  });
  it("against its usual: the median of the hour's other buckets that had any tokens, and a spike at three times it", () => {
    const s = hour().spike();
    expect(s.usual).toBeCloseTo(100_000, 3);                                     // (100k, 200k and 100k in three other buckets)
    expect(s.times_usual).toBeCloseTo(13, 6);
    expect(s.spike).toBe(true);
    expect(hour().spike(9)).toMatchObject({ spike: false });                     // (210k against a usual of 100k: about twice)
    const alone = new Attribution(files), trail = new Trail((e) => alone.stationsOf(e));
    for (const e of [spend(NOW - 100, "x1"), read(NOW - 100, "x1", "build.log")]) { alone.fed(e); trail.fed(e); }
    alone.settle(NOW + SETTLE_S + 1);
    // (nothing else in the hour to be usual against: said as null, and never called a spike)
    expect(spikeOf(WORLD, alone, trail, { agent: "vega" }, 11, NOW)).toMatchObject({ usual: null, times_usual: null, spike: false });
  });
  // (the stream carries no text of a prompt or a reply, and of a command only its name and first word, which the colony
  // draws as a station already. What it does carry beyond that is each call's whole path)
  it("NOTHING BUT NAMES THE COLONY ALREADY DRAWS: every word in an answer is the agent's lane, a tool's name or a station's key, and no path above a repository", () => {
    const h = hour();
    // (and the fixed words for what woke a turn: the three ways, and the channel a message came on)
    const keys = new Set(h.a.sharesIn(NOW - 7200, NOW).map((s) => s.station)), tools = new Set(["Read", "Bash", "prompt", "job", "message", "note", "mail", "speech"]);
    const words = (v: unknown): string[] => typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(words) : [];
    for (let b = 0; b < 12; b++) {
      const s = h.spike(b);
      expect(JSON.stringify(s)).not.toContain(PLANTED);
      for (const w of words(s)) expect(w === "vega" || tools.has(w) || keys.has(w) || w === "$ commands|m|git", `"${w}" in bucket ${b}`).toBe(true);
    }
    expect(JSON.stringify(h.trail.callsIn(NOW - 3600, NOW))).not.toContain(PLANTED);
    expect(Object.keys(h.spike().stations[0]).sort()).toEqual(["drawn", "key", "share", "times", "tokens", "tools"]);
    expect(Object.keys(h.spike().turns[0]).sort()).toEqual(["did", "running", "t0", "t1", "tokens", "woke"]);
  });
  it("the kept shares are read from after a moment to a moment: one on the first edge is out, one on the last is in", () => {
    const { a } = hour();
    const at = (from: number, to: number) => a.sharesIn(from, to).map((s) => s.t);
    expect(at(NOW - 600, NOW - 410)).toEqual([NOW - 410]);                       // (the one at NOW - 600 is not after it)
    expect(at(NOW - 601, NOW - 600)).toEqual([NOW - 600]);
    expect(at(NOW - 2680, NOW - 870)).toEqual([NOW - 870]);
    // (each as its own tokens, its lane and its station, and a copy: changing one changes nothing kept)
    const got = a.sharesIn(NOW - 601, NOW - 600);
    expect(got).toEqual([{ t: NOW - 600, lane: "vega", station: "shop|o|src/b.ts", tokens: 10_000, calls: 1 }]);
    got[0].tokens = 0;
    expect(a.sharesIn(NOW - 601, NOW - 600)[0].tokens).toBe(10_000);
  });
});

// A TURN BEGINS AT WHATEVER WOKE THE AGENT: a real spike of an agent led through another program listed one turn of 39
// seconds for five minutes of work, since nobody types to it; it is woken by the watch it left running, or by a brief
describe("what begins a turn", () => {
  const handed = (t: number, call: string, agent = "S1"): ContractEvent => ({ seq: ++seq, t, ...who(agent), kind: "result", call, job: "handed" as never });
  const said = (t: number, channel: string, agent = "S1"): ContractEvent => ({ seq: ++seq, t, ...who(agent), kind: "message", channel, from: "S2", to: [agent] });
  const led = () => {
    const a = new Attribution(files), trail = new Trail((e) => a.stationsOf(e));
    const feed = (e: ContractEvent) => { a.fed(e); trail.fed(e); };
    // (a watch left running; it hands back twice, each time the agent reads a file; then a brief arrives; then a prompt)
    const watch = run(NOW - 280, "w0", "command-bridge", "watch"); feed(spend(NOW - 281, "w0", "S1", 1000)); feed(watch);
    feed(handed(NOW - 250, watch.call!)); feed(spend(NOW - 249, "h1")); feed(read(NOW - 249, "h1", "build.log"));
    feed(handed(NOW - 200, watch.call!)); feed(spend(NOW - 199, "h2")); feed(read(NOW - 199, "h2", "build.log"));
    feed(said(NOW - 150, "note")); feed(spend(NOW - 149, "n1")); feed(read(NOW - 149, "n1", "src/a.ts"));
    feed(prompt(NOW - 100)); feed(spend(NOW - 99, "p1")); feed(read(NOW - 99, "p1", "src/b.ts")); feed(reply(NOW - 90));
    feed(handed(NOW - 50, "a-call-never-kept"));
    a.settle(NOW + SETTLE_S + 1);
    return { feed, spike: () => spikeOf(WORLD, a, trail, { agent: "vega" }, 11, NOW) };
  };
  it("a background job's end handed back, a message that reaches it, and a prompt: each begins one, and says which", () => {
    const turns = led().spike().turns;
    expect(turns.map((t) => [t.t0, t.t1, t.woke])).toEqual([
      [NOW - 50, null, { by: "job", key: null, drawn: null }],
      [NOW - 100, NOW - 90, { by: "prompt" }],
      [NOW - 150, NOW - 100, { by: "message", channel: "note" }],
      [NOW - 200, NOW - 150, { by: "job", key: "$ command-bridge|m|watch", drawn: null }],
      [NOW - 250, NOW - 200, { by: "job", key: "$ command-bridge|m|watch", drawn: null }]]);
  });
  it("each turn has what was done from its waking to the next, and its tokens", () => {
    const turns = led().spike().turns;
    expect(turns[4].did).toEqual([{ tool: "Read", key: "shop|o|build.log", drawn: "shop|o|build.log", times: 1 }]);
    expect(turns[2].did).toEqual([{ tool: "Read", key: "shop|o|src/a.ts", drawn: null, times: 1 }]);
    expect(turns.map((t) => Math.round(t.tokens))).toEqual([0, 100_000, 100_000, 100_000, 100_000]);
  });
  it("two wakings in one instant are one turn, begun by the first: a watch handing back the brief it carried", () => {
    const a = new Attribution(files), trail = new Trail((e) => a.stationsOf(e));
    for (const e of [handed(NOW - 60, "x"), said(NOW - 60, "note"), said(NOW - 60, "speech")]) { a.fed(e); trail.fed(e); }
    expect(trail.turnsIn(NOW - 300, NOW).map((t) => [t.t0, t.woke.by])).toEqual([[NOW - 60, "job"]]);
  });
  // (the stream writes a message an agent SENDS on that agent's own log too, with the agent as its sender)
  it("a message an agent sends mid-turn wakes nobody: its turn stays one, and only a message that names it as receiver begins one", () => {
    const a = new Attribution(files), trail = new Trail((e) => a.stationsOf(e));
    const sent = (t: number, channel: string): ContractEvent => ({ seq: ++seq, t, ...who("S1"), kind: "message", channel, from: "S1", to: ["S2"] });
    const overheard = (t: number): ContractEvent => ({ seq: ++seq, t, ...who("S1"), kind: "message", channel: "note", from: "S2", to: ["S3"] });
    // (what an agent sends by mail is addressed by an address written out, never by an id: it wakes nobody here either)
    const mailed: ContractEvent = { seq: ++seq, t: NOW - 175, ...who("S1"), kind: "message", channel: "mail", from: "S1", to: [{ kind: "address", value: "S1" }] };
    const events = [prompt(NOW - 200), read(NOW - 190, "x1", "a.ts"), sent(NOW - 180, "note"), mailed, sent(NOW - 170, "mail"), sent(NOW - 160, "speech"),
      overheard(NOW - 150), read(NOW - 140, "x2", "a.ts"), said(NOW - 100, "note"), read(NOW - 90, "x3", "a.ts")];
    for (const e of events) { a.fed(e); trail.fed(e); }
    expect(trail.turnsIn(NOW - 300, NOW).map((t) => [t.t0, t.t1, t.woke.by])).toEqual([[NOW - 200, NOW - 100, "prompt"], [NOW - 100, null, "message"]]);
  });
  it("a sub-agent's start and its return wake nobody, a reply ends a turn, and a sub-agent is never woken itself", () => {
    const a = new Attribution(files), trail = new Trail((e) => a.stationsOf(e));
    const events = [said(NOW - 80, "spawn"), said(NOW - 70, "return"), said(NOW - 60, "reply"), handed(NOW - 50, "x", "S1a"), said(NOW - 40, "note", "S1a")];
    for (const e of events) { a.fed(e); trail.fed(e); }
    expect(trail.size().turns).toBe(0);
  });
});

describe("the trail is bounded", () => {
  const trail = () => new Trail(() => ["shop|o|a.ts"]);
  it("by time: calls and ended turns older than two hours are let go, a turn still running is kept", () => {
    const t = trail();
    t.fed(prompt(NOW - 3 * 3600)); t.fed(read(NOW - 3 * 3600, "a", "a.ts")); t.fed(reply(NOW - 3 * 3600 + 5));
    t.fed(prompt(NOW - 3 * 3600 + 10, "S2")); t.fed(read(NOW - 3 * 3600 + 10, "b", "a.ts", "S2"));
    t.fed(read(NOW, "c", "a.ts"));
    expect(t.size()).toEqual({ calls: 1, turns: 1 });
    expect(t.turnsIn(NOW - 300, NOW).map((x) => x.agent)).toEqual(["S2"]);
  });
  it("by count: never more than its most calls or its most turns, the oldest let go first, however fast they come", () => {
    const t = trail();
    for (let i = 0; i < TRAIL_MAX_CALLS + 500; i++) t.fed(read(NOW + i / 1000, `m${i}`, "a.ts"));
    for (let i = 0; i < TRAIL_MAX_TURNS + 50; i++) t.fed(prompt(NOW + 600 + i / 1000));
    expect(t.size()).toEqual({ calls: TRAIL_MAX_CALLS, turns: TRAIL_MAX_TURNS });
    expect(t.callsIn(NOW - 1, NOW + 0.4999)).toEqual([]);                        // (the first 500 are the ones gone)
    expect(t.callsIn(NOW + 0.4999, NOW + 0.5001)).toHaveLength(1);
    expect(t.turnsIn(NOW, NOW + 3600)[0].t0).toBeCloseTo(NOW + 600 + 50 / 1000, 6);
  });
});

describe("what /heat is asked", () => {
  it("no bucket is the series; a bucket from 0 to 11 opens it, for an agent", () => {
    expect(spikeAsk(null, true, null, NOW)).toEqual({ bucket: null, now: NOW });
    expect(spikeAsk(null, false, null, NOW)).toEqual({ bucket: null, now: NOW });
    expect([spikeAsk("0", true, null, NOW).bucket, spikeAsk("11", true, null, NOW).bucket]).toEqual([0, 11]);
  });
  it("a bucket that is no such number, or one asked of a station, is a mistake said, never the series", () => {
    for (const bad of ["12", "-1", "1.5", "", "latest"]) expect(spikeAsk(bad, true, null, NOW), bad).toMatchObject({ bucket: null, error: expect.stringContaining("0 to 11") });
    expect(spikeAsk("3", false, null, NOW)).toMatchObject({ bucket: null, error: expect.stringContaining("agent") });
  });
  it("main.ts answers it from the one attribution and the trail fed beside it, after the attribution has placed the call", () => {
    const main = readFileSync(join(import.meta.dirname, "..", "src", "server", "main.ts"), "utf8");
    expect(main).toContain("const trail = new Trail((e) => spend.stationsOf(e));");
    expect(main).toContain("event: (e) => { spend.fed(e); trail.fed(e); tallies.behind(e.seq); }");
    expect(main).toContain("const asked = spikeAsk(url.searchParams.get(\"bucket\"), !!agent, url.searchParams.get(\"now\"), Date.now() / 1000);");
    // (at the moment the page's series was drawn at, when it says so: never the server's clock in its place)
    expect(main).toContain("spikeOf(lane.last, spend, trail, { agent: agent! }, asked.bucket, asked.now)");
    expect(main.indexOf("if (asked.error)")).toBeLessThan(main.indexOf("heatSeriesOf(lane.last, spend"));
  });
});
