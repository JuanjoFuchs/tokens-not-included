// A BUCKET OF AN AGENT'S HEAT CARD, OPENED, ON THE PAGE (src/web/heat.ts; the owner: "Click a token spike in the heat map
// to see the turns right before it"). The page's decisions, held with nothing drawn: which buckets are marked, which one
// a click means, what is asked of the server, and how a row reads.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Attribution, SETTLE_S } from "../src/server/attribution";
import type { ContractEvent } from "../src/server/builder";
import { heatSeriesOf } from "../src/server/heat";
import { SPIKE_BACK_S, SPIKE_MIN_PER_MIN, SPIKE_TIMES as SERVER_TIMES, spikeAsk, spikeOf, Trail } from "../src/server/spike";
import type { World } from "../src/server/world";
import { HEAT_MIN_PER_MIN, HeatHold, SPIKE_CARD, SPIKE_LIST, SPIKE_TIMES, SPIKE_TURNS_SHOWN, sparkBucket, spikeMarks, spikeName, spikePhone, spikeRows, spikeTokens, spikeUrl, type PageSpike } from "../src/web/heat";

const NOW = 1584774000;
const COLONY = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");

describe("which buckets of the sparkline are marked spikes", () => {
  const flat = [0, 0, 0, 100_000, 0, 0, 0, 0, 0, 200_000, 100_000, 1_300_000];
  it("one at three times the usual of the others that had any, and none of the usual ones", () => {
    expect(spikeMarks(flat, 300)).toEqual([false, false, false, false, false, false, false, false, false, false, false, true]);
  });
  it("never one under the heat's floor, however many times its usual; and none in a series with nothing to be usual against", () => {
    expect(spikeMarks([10, 10, 10, 150], 300)).toEqual([false, false, false, false]);     // (150 in 5 minutes is 30 a minute)
    expect(spikeMarks([10, 10, 10, 1500], 300)).toEqual([false, false, false, true]);
    expect(spikeMarks([0, 0, 0, 900_000], 300)).toEqual([false, false, false, false]);
    expect(spikeMarks([], 300)).toEqual([]);
  });
  it("is the server's own mark, bucket for bucket, on one stream", () => {
    expect([SPIKE_TIMES, HEAT_MIN_PER_MIN]).toEqual([SERVER_TIMES, SPIKE_MIN_PER_MIN]);
    let seq = 0;
    const world = { floors: [] } as unknown as Pick<World, "floors">;
    /** Both sides' marks for an hour of `per` tokens a bucket, oldest first, each held to `want`. */
    const both = (per: number[], want: number[]) => {
      const a = new Attribution(() => ({ repo: null, note: null })), trail = new Trail((e) => a.stationsOf(e));
      per.forEach((tokens, b) => {
        if (!tokens) return;
        const msg = `m${++seq}`, t = NOW - (12 - b) * 300 + 10;
        const events: ContractEvent[] = [
          { seq, t, agent: "S1", name: "vega", parent: null, kind: "spend", msg, model: "claude-opus-5-5", tokens: { input: tokens, output: 0, cache_read: 0, cache_write_5m: 0, cache_write_1h: 0 } },
          { seq: ++seq, t, agent: "S1", name: "vega", parent: null, kind: "call", tool: "Read", op: "read", path: "D:/x/a.ts", runs: [], call: `c${seq}`, msg }];
        for (const e of events) { a.fed(e); trail.fed(e); }
      });
      a.settle(NOW + SETTLE_S + 1);
      const series = heatSeriesOf(world, a, { agent: "vega" }, NOW);
      const page = spikeMarks(series.tokens, series.step_s), server = per.map((_, b) => spikeOf(world, a, trail, { agent: "vega" }, b, NOW).spike);
      const on = (marks: boolean[]) => marks.flatMap((m, b) => (m ? [b] : []));
      expect([on(page), on(server)], JSON.stringify(per)).toEqual([want, want]);
    };
    // (a usual hour with one tall bucket and one at exactly three times; one just under three times is not)
    both([1000, 0, 1000, 150, 1000, 3000, 0, 1000, 900, 1000, 100_000, 2999], [5, 10]);
    // (fifteen times a tiny usual, and under the heat's floor of 200 tokens in five minutes: no spike on either side)
    both([0, 0, 0, 0, 0, 0, 0, 0, 10, 10, 10, 150], []);
    // (two buckets only: three times the OTHER one is a spike; counted among its own usual it would be 1.5 times)
    both([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1000, 3000], [11]);
  });
});

describe("which bucket a click on the sparkline means", () => {
  it("the one whose point is nearest, a line of 12 buckets 160 px wide", () => {
    const step = 160 / 11;
    expect(sparkBucket(0, 160, 12)).toBe(0);
    expect(sparkBucket(160, 160, 12)).toBe(11);
    expect(sparkBucket(step * 9, 160, 12)).toBe(9);
    expect(sparkBucket(step * 9 + step * 0.49, 160, 12)).toBe(9);
    expect(sparkBucket(step * 9 + step * 0.51, 160, 12)).toBe(10);
  });
  it("half a step past either end is still the end one, further out is none, and a line of one bucket is that bucket", () => {
    const step = 160 / 11;
    expect([sparkBucket(-step * 0.4, 160, 12), sparkBucket(160 + step * 0.4, 160, 12)]).toEqual([0, 11]);
    expect([sparkBucket(-step * 0.6, 160, 12), sparkBucket(160 + step * 0.6, 160, 12)]).toEqual([null, null]);
    expect([sparkBucket(80, 160, 1), sparkBucket(80, 160, 0), sparkBucket(NaN, 160, 12), sparkBucket(5, 0, 12)]).toEqual([0, null, null, null]);
  });
});

describe("what the page asks for an opened bucket", () => {
  const series = { tokens: Array(12).fill(1), now: NOW - 240 };
  it("the agent's bucket of the series it drew, by that series' own now, the lane escaped", () => {
    expect(spikeUrl("vega", 9, series)).toBe(`./heat?agent=vega&bucket=9&now=${NOW - 240}`);
    expect(spikeUrl("a b&c", 0, series)).toBe(`./heat?agent=a%20b%26c&bucket=0&now=${NOW - 240}`);
  });
  it("nothing, for a series with no now or a bucket it does not have: never the wrong five minutes", () => {
    expect(spikeUrl("vega", 9, { tokens: series.tokens })).toBeNull();
    expect(spikeUrl("vega", 12, series)).toBeNull();
    expect(spikeUrl("vega", -1, series)).toBeNull();
  });
  it("and the server opens that bucket at the series' now, not its own clock's: the same five minutes four minutes later", () => {
    const url = new URL(spikeUrl("vega", 9, series)!, "http://x/");
    const asked = spikeAsk(url.searchParams.get("bucket"), true, url.searchParams.get("now"), NOW);
    expect(asked).toEqual({ bucket: 9, now: NOW - 240 });
    expect(spikeAsk("9", true, null, NOW)).toEqual({ bucket: 9, now: NOW });
  });
  it("a now from the future, older than the kept hour, or no number, is a mistake said, never another moment", () => {
    for (const bad of [String(NOW + 60), String(NOW - SPIKE_BACK_S - 1), "soon", "", "Infinity"]) {
      expect(spikeAsk("9", true, bad, NOW), bad).toMatchObject({ bucket: null, error: expect.stringContaining("now") });
    }
    expect(spikeAsk("9", true, String(NOW - SPIKE_BACK_S), NOW).bucket).toBe(9);
    expect(spikeAsk("9", true, String(NOW + 2), NOW).bucket).toBe(9);
  });
  it("the series the server answers carries its now", () => {
    const a = new Attribution(() => ({ repo: null, note: null }));
    expect(heatSeriesOf({ floors: [] } as unknown as Pick<World, "floors">, a, { agent: "vega" }, NOW).now).toBe(NOW);
  });
});

describe("how an opened bucket reads", () => {
  const s: PageSpike = {
    tokens: 1_300_000, usual: 100_000, times_usual: 13, spike: true, to: NOW,
    stations: [{ key: "shop|o|logs/build.log", tokens: 900_000, share: 9 / 13, times: 9, tools: [{ tool: "Read", times: 9 }] },
      { key: "$ git|m|status", tokens: 100_000, share: 1 / 13, times: 2, tools: [{ tool: "Bash", times: 2 }] },
      { key: "shop|o|src/a.ts", tokens: 300_000, share: 3 / 13, times: 0, tools: [] }],
    turns: [{ t0: NOW - 285, t1: null, running: true, tokens: 1_300_000, did: [{ tool: "Read", key: "shop|o|logs/build.log", times: 9 }, { tool: "Bash", key: "$ git|m|status", times: 1 }] },
      { t0: NOW - 420, t1: NOW - 290, running: false, tokens: 100_000, did: [] }],
  };
  it("a station: its name, what was done at it and how many times, its tokens and its share, its bar against the first", () => {
    expect(spikeRows(s).stations.map((st) => [st.name, st.did, st.tokens, Math.round(st.bar * 100)])).toEqual([
      ["build.log", "Read 9 times", "900.0k · 69%", 100],
      ["git status", "Bash 2 times", "100.0k · 8%", 11],
      ["a.ts", "no call of its own", "300.0k · 23%", 33]]);
  });
  it("a turn by how long before the bucket's end it began, whether it still runs, what it did most and its tokens", () => {
    expect(spikeRows(s).turns).toEqual([
      { lead: "began 5 min before", woke: "", tail: ", still running", did: "Read build.log 9 times, Bash git status once", tokens: "1.3M" },
      { lead: "began 7 min before", woke: "", tail: "", did: "", tokens: "100.0k" }]);
  });
  it("its head: its tokens, and how many times its usual when it has one", () => {
    expect(spikeRows(s).head).toBe("1.3M tokens in these 5 minutes, 13x its usual");
    expect(spikeRows({ ...s, tokens: 250, times_usual: 2.44 }).head).toBe("250 tokens in these 5 minutes, 2.4x its usual");
    expect(spikeRows({ ...s, usual: null, times_usual: null }).head).toBe("1.3M tokens in these 5 minutes");
  });
  it("each list under its own head, and no head over an empty list", () => {
    expect([spikeRows(s).stationsHead, spikeRows(s).turnsHead, spikeRows(s).stack]).toEqual(["Where they went", "Turns that ran in it, newest first", false]);
    const none = spikeRows({ ...s, stations: [], turns: [] });
    expect([none.stationsHead, none.turnsHead, none.more, none.moreTurns]).toEqual([null, null, null, null]);
  });
  it("a station's name: a file's last part, a command with its first word, a tool by its name", () => {
    expect([spikeName("shop|o|src/deep/a.ts"), spikeName("$ git|m|status"), spikeName("$ tools|m|TodoWrite"), spikeName("$ commands|m|git")])
      .toEqual(["a.ts", "git status", "TodoWrite", "git"]);
    expect([spikeTokens(999), spikeTokens(1000), spikeTokens(999_949), spikeTokens(2_500_000)]).toEqual(["999", "1.0k", "999.9k", "2.5M"]);
  });
  // (three things a real bucket showed that a made-up one had hidden: sixteen stations in one bucket, a tool with no target
  // reading "Bash: Bash once", and a script run by its own name reading "smoke.py smoke.py")
  it("lists the first five stations, three on a phone, and counts the rest with their tokens; never silently fewer", () => {
    const many = { ...s, stations: Array.from({ length: 16 }, (_, i) => ({ key: `shop|o|f${i}.ts`, tokens: 1000 * (16 - i), share: 0.05, times: 1, tools: [{ tool: "Read", times: 1 }] })) };
    const laptop = spikeRows(many), phone = spikeRows(many, true);
    expect([laptop.stations.length, laptop.more]).toEqual([5, "and 11 more stations, 66.0k tokens"]);
    expect([phone.stations.length, phone.more]).toEqual([3, "and 13 more stations"]);
    expect(laptop.stations[0]).toEqual({ name: "f0.ts", did: "Read once", tokens: "16.0k · 5%", bar: 1 });
    expect(spikeRows(s).more).toBeNull();
    expect(spikeRows({ ...many, stations: many.stations.slice(0, 6) }).more).toBe("and 1 more station, 11.0k tokens");
    expect(SPIKE_LIST).toEqual({ laptop: 5, phone: 3 });
  });
  it("a tool with no target is said once, and a script run by its own name is named once", () => {
    const odd = { ...s, stations: [{ key: "$ tools|m|Bash", tokens: 4850, share: 0.05, times: 1, tools: [{ tool: "Bash", times: 1 }] },
      { key: "$ smoke.py|m|smoke.py", tokens: 967, share: 0.01, times: 1, tools: [{ tool: "Bash", times: 1 }] }],
      turns: [{ t0: NOW - 60, t1: null, running: true, tokens: 5000, did: [{ tool: "Bash", key: "$ tools|m|Bash", times: 2 }, { tool: "Bash", key: "$ smoke.py|m|smoke.py", times: 1 }] }] };
    expect(spikeRows(odd).stations.map((st) => [st.name, st.did, st.tokens])).toEqual([["Bash", "once", "4.8k · 5%"], ["smoke.py", "Bash once", "967 · 1%"]]);
    expect(spikeRows(odd).turns.map((t) => t.did)).toEqual(["Bash 2 times, Bash smoke.py once"]);
    expect(spikeName("$ smoke.py|m|smoke.py")).toBe("smoke.py");
  });
  it("a turn says what woke it: a prompt, a job returning by its name, a message, a person's voice", () => {
    const turn = (woke: PageSpike["turns"][number]["woke"], phone = false) => {
      const t = spikeRows({ ...s, turns: [{ t0: NOW - 120, t1: NOW - 60, running: false, tokens: 1000, did: [], woke }] }, phone).turns[0];
      return t.lead + t.woke + t.tail;
    };
    expect(turn({ by: "prompt" })).toBe("began 2 min before at a prompt");
    expect(turn({ by: "job", key: "$ command-bridge|m|watch" })).toBe("began 2 min before when command-bridge watch returned");
    expect(turn({ by: "job", key: null })).toBe("began 2 min before when a background job returned");
    expect(turn({ by: "message", channel: "note" })).toBe("began 2 min before at a message from another agent");
    expect(turn({ by: "message", channel: "speech" })).toBe("began 2 min before when a person spoke to it");
    expect(turn(undefined)).toBe("began 2 min before");
    // (a phone's fewer words: what returned by its last name)
    expect([turn({ by: "prompt" }, true), turn({ by: "job", key: "$ command-bridge|m|watch" }, true), turn({ by: "job", key: null }, true),
      turn({ by: "message", channel: "note" }, true), turn({ by: "message", channel: "speech" }, true), turn(undefined, true)])
      .toEqual(["2 min before, a prompt", "2 min before, watch returned", "2 min before, a job returned", "2 min before, a message", "2 min before, a person spoke", "2 min before"]);
  });
});

// THE OPENED CARD AS THE APPROVED MOCK DRAWS IT (the heat card with a bucket opened, a laptop's and a phone's: 107.4k
// tokens in five minutes over sixteen stations, five turns each begun when a watch returned; the files' names here are
// made up). Every word expected here is written out from that mock, never worked out the way the code does.
describe("the opened bucket reads as the approved mock does", () => {
  const st = (key: string, tokens: number, tools: [string, number][]) => ({ key, tokens, share: tokens / 107_400, times: tools.reduce((n, t) => n + t[1], 0), tools: tools.map(([tool, times]) => ({ tool, times })) });
  const watch = "$ command-bridge|m|watch", brief = "$ command-bridge|m|brief", woke = { by: "job" as const, key: watch };
  const real: PageSpike = {
    tokens: 107_400, usual: 5_966, times_usual: 18, spike: true, to: NOW,
    stations: [st("scratch|o|prompt-notes.txt", 13_900, [["Read", 1]]), st(watch, 12_400, [["Bash", 7], ["Read", 6]]),
      st("scratch|o|working-notes.md", 9_900, [["Read", 1]]), st("scratch|o|setup.md", 9_900, [["Read", 1]]), st(brief, 8_800, [["Bash", 8]]),
      ...Array.from({ length: 11 }, (_, i) => st(`scratch|o|more${i}.md`, i === 0 ? 2_500 : 5_000, [["Read", 1]]))],
    turns: [
      { t0: NOW - 60, t1: NOW - 10, running: false, tokens: 17_900, woke, did: [{ tool: "Read", key: "scratch|o|prompt-notes.txt", times: 1 }, { tool: "Bash", key: watch, times: 1 }, { tool: "Read", key: watch, times: 1 }] },
      { t0: NOW - 70, t1: NOW - 61, running: false, tokens: 6_500, woke, did: [{ tool: "Read", key: "scratch|o|design.md", times: 1 }, { tool: "Read", key: "scratch|o|spot_check.py", times: 1 }, { tool: "Bash", key: brief, times: 1 }] },
      { t0: NOW - 110, t1: NOW - 71, running: false, tokens: 1_900, woke, did: [{ tool: "Bash", key: watch, times: 1 }, { tool: "Read", key: watch, times: 1 }] },
      { t0: NOW - 130, t1: NOW - 111, running: false, tokens: 3_800, woke, did: [{ tool: "Bash", key: brief, times: 3 }, { tool: "Bash", key: watch, times: 1 }, { tool: "Read", key: watch, times: 1 }] },
      { t0: NOW - 170, t1: NOW - 131, running: false, tokens: 3_400, woke, did: [{ tool: "Bash", key: brief, times: 3 }, { tool: "Bash", key: watch, times: 1 }, { tool: "Read", key: watch, times: 1 }] }],
  };
  it("on a laptop: five stations with their share and the rest counted with their tokens, five turns in whole words", () => {
    const l = spikeRows(real);
    expect([l.stack, l.head, l.stationsHead, l.turnsHead]).toEqual([false, "107.4k tokens in these 5 minutes, 18x its usual", "Where they went", "Turns that ran in it, newest first"]);
    expect(l.stations.map((s) => [s.name, s.did, s.tokens])).toEqual([
      ["prompt-notes.txt", "Read once", "13.9k · 13%"],
      ["command-bridge watch", "Bash 7 times, Read 6 times", "12.4k · 12%"],
      ["working-notes.md", "Read once", "9.9k · 9%"],
      ["setup.md", "Read once", "9.9k · 9%"],
      ["command-bridge brief", "Bash 8 times", "8.8k · 8%"]]);
    // (each bar against the first station's tokens: 12.4 of 13.9, 9.9 of 13.9, 8.8 of 13.9)
    expect(l.stations.map((s) => Math.round(s.bar * 100))).toEqual([100, 89, 71, 71, 63]);
    expect(l.more).toBe("and 11 more stations, 52.5k tokens");
    expect(l.turns).toEqual([
      { lead: "began 1 min before ", woke: "when command-bridge watch returned", tail: "", did: "Read prompt-notes.txt once, Bash command-bridge watch once, Read command-bridge watch once", tokens: "17.9k" },
      { lead: "began 1 min before ", woke: "when command-bridge watch returned", tail: "", did: "Read design.md once, Read spot_check.py once, Bash command-bridge brief once", tokens: "6.5k" },
      { lead: "began 2 min before ", woke: "when command-bridge watch returned", tail: "", did: "Bash command-bridge watch once, Read command-bridge watch once", tokens: "1.9k" },
      { lead: "began 2 min before ", woke: "when command-bridge watch returned", tail: "", did: "Bash command-bridge brief 3 times, Bash command-bridge watch once, Read command-bridge watch once", tokens: "3.8k" },
      { lead: "began 3 min before ", woke: "when command-bridge watch returned", tail: "", did: "Bash command-bridge brief 3 times, Bash command-bridge watch once, Read command-bridge watch once", tokens: "3.4k" }]);
    expect(l.moreTurns).toBeNull();
  });
  it("on a phone: three stations with no share and the rest only counted, three turns in fewer words and the rest counted", () => {
    const p = spikeRows(real, true);
    expect([p.stack, p.head, p.stationsHead, p.turnsHead]).toEqual([true, "107.4k tokens, 18x its usual", "Where they went", "Turns"]);
    expect(p.stations.map((s) => [s.name, s.did, s.tokens])).toEqual([
      ["prompt-notes.txt", "Read once", "13.9k"], ["command-bridge watch", "Bash 7 times, Read 6 times", "12.4k"], ["working-notes.md", "Read once", "9.9k"]]);
    expect(p.more).toBe("and 13 more stations");
    expect(p.turns).toEqual([
      { lead: "1 min before, ", woke: "watch returned", tail: "", did: "Read prompt-notes.txt once, …", tokens: "17.9k" },
      { lead: "1 min before, ", woke: "watch returned", tail: "", did: "Read design.md once, …", tokens: "6.5k" },
      { lead: "2 min before, ", woke: "watch returned", tail: "", did: "Bash command-bridge watch once, …", tokens: "1.9k" }]);
    expect(p.moreTurns).toBe("and 2 more turns");
    expect(SPIKE_TURNS_SHOWN).toEqual({ laptop: 5, phone: 3 });
  });
  it("a phone is a page under 600 px wide, where the page's labels take their phone size", () => {
    expect([spikePhone(390), spikePhone(599), spikePhone(600), spikePhone(1280)]).toEqual([true, true, false, false]);
    expect(COLONY).toContain("const minPx = () => (CWpx < 600 ? 15 : 20);");
  });
});

// AN AGENT'S CARD, HELD (src/web/heat.ts HeatHold): what a click or a tap holds, what a click on the held line opens and
// asks, and when it lets go. No page: the state the page paints.
describe("an agent's heat card, held, and a bucket of it opened", () => {
  const series = { step_s: 300, tokens: [1000, 0, 1000, 1000, 0, 1000, 1000, 0, 1000, 1000, 1000, 90_000], tokens_total: 98_000, now: NOW };
  const vega = { id: "agent|vega", perMinute: 18_000 }, LINE = { w: 480, h: 44 }, x = (b: number) => (b * 480) / 11;
  const held = () => { const h = new HeatHold(); h.tap(vega, series); return h; };
  it("a tap on a hot agent holds its card; on a station, or on nothing, none is held and a held one is let go", () => {
    const h = new HeatHold();
    expect([h.id, h.card(1280)]).toEqual([null, null]);
    h.tap({ id: "station|shop|o|a.ts", perMinute: 900 }, series);
    expect(h.id).toBeNull();
    h.tap(vega, series);
    expect(h.id).toBe("agent|vega");
    h.tap({ id: "station|shop|o|a.ts", perMinute: 900 }, series);
    expect(h.id).toBeNull();
    h.tap(vega, series); h.tap(null);
    expect(h.id).toBeNull();
    // (an agent whose lane has a bar in it is still that agent)
    h.tap({ id: "agent|a|b", perMinute: 5 }, series);
    expect(h.point({ x: x(3), y: 10 }, LINE)).toBe(`./heat?agent=a%7Cb&bucket=3&now=${NOW}`);
  });
  it("held, it is the hover card's rate and line, wider, its spike ringed, with a line of help", () => {
    const c = held().card(1280)!;
    expect([c.title, c.rate, c.sparkW, c.sparkH]).toEqual([null, "18.0k tokens/min", 480, 44]);
    expect(c.spark).toEqual(series.tokens.map((t) => t / 90_000));
    expect(c.marks).toEqual([false, false, false, false, false, false, false, false, false, false, false, true]);
    expect([c.open, c.list, c.wait]).toEqual([null, null, null]);
    expect(c.hint).toBe("last hour, 5 minutes a point · the ringed point is a spike · click a point to open it");
  });
  it("the help names a ring only when there is one, is a phone's own on a phone, and is not there for a line no click can open", () => {
    const flat = new HeatHold();
    flat.tap(vega, { ...series, tokens: Array(12).fill(1000) });
    expect(flat.card(1280)!.hint).toBe("last hour, 5 minutes a point · click a point to open it");
    expect(held().card(390)!.hint).toBe("tap a point to open it");
    const none = new HeatHold(), old = new HeatHold();
    none.tap(vega, null);
    old.tap(vega, { step_s: 300, tokens: series.tokens, tokens_total: 1 });
    expect([none.card(1280)!.hint, old.card(1280)!.hint, none.card(1280)!.spark]).toEqual([null, null, []]);
  });
  it("its line is 480 px on a laptop and 300 on a phone, and never wider than the page leaves beside it", () => {
    expect([held().card(1280)!.sparkW, held().card(600)!.sparkW, held().card(390)!.sparkW, held().card(320)!.sparkW, held().card(500)!.sparkW])
      .toEqual([480, 480, 300, 280, 300]);
    expect(SPIKE_CARD).toEqual({ laptop: 480, phone: 300, beside: 40, lineH: 44, reach: 12 });
  });
  it("a click on a point of the held line opens that bucket and says what to ask: that bucket of the series drawn", () => {
    const h = held();
    expect(h.point({ x: x(11), y: 20 }, LINE)).toBe(`./heat?agent=vega&bucket=11&now=${NOW}`);
    expect([h.card(1280)!.open, h.card(1280)!.wait, h.card(1280)!.list]).toEqual([11, "reading these 5 minutes…", null]);
    // (another point: that one instead)
    expect(h.point({ x: x(9) + 3, y: 0 }, LINE)).toBe(`./heat?agent=vega&bucket=9&now=${NOW}`);
    expect(h.card(1280)!.open).toBe(9);
  });
  it("a click a finger's reach above or below the line still means it; further, or past either end, opens nothing", () => {
    const h = held();
    expect(h.point({ x: x(5), y: -13 }, LINE)).toBeNull();
    expect(h.point({ x: x(5), y: 44 + 13 }, LINE)).toBeNull();
    expect(h.point({ x: -40, y: 20 }, LINE)).toBeNull();
    expect(h.card(1280)!.open).toBeNull();
    expect(h.point({ x: x(5), y: -12 }, LINE)).toBe(`./heat?agent=vega&bucket=5&now=${NOW}`);
    expect(h.point({ x: x(6), y: 44 + 12 }, LINE)).toBe(`./heat?agent=vega&bucket=6&now=${NOW}`);
  });
  it("a click on the open point closes it; with none held, or no series, or one with no now, a click opens nothing", () => {
    const h = held();
    h.point({ x: x(11), y: 20 }, LINE);
    expect(h.point({ x: x(11), y: 20 }, LINE)).toBeNull();
    expect([h.card(1280)!.open, h.card(1280)!.wait]).toEqual([null, null]);
    const none = new HeatHold(), bare = new HeatHold(), old = new HeatHold();
    bare.tap(vega, null);
    old.tap(vega, { step_s: 300, tokens: series.tokens, tokens_total: 1 });
    expect([none.point({ x: 0, y: 0 }, LINE), bare.point({ x: 0, y: 0 }, LINE), old.point({ x: 0, y: 0 }, LINE), old.card(1280)!.open]).toEqual([null, null, null, null]);
  });
  const answer: PageSpike = { tokens: 90_000, usual: 1000, times_usual: 90, spike: true, to: NOW, stations: [{ key: "shop|o|logs/build.log", tokens: 90_000, share: 1, times: 9, tools: [{ tool: "Read", times: 9 }] }], turns: [] };
  it("the server's answer is the opened bucket's rows, a phone's on a phone; none is said so", () => {
    const h = held(), url = h.point({ x: x(11), y: 20 }, LINE)!;
    h.answered(url, answer);
    expect([h.card(1280)!.wait, h.card(1280)!.list?.head, h.card(1280)!.list?.stations[0].did]).toEqual([null, "90.0k tokens in these 5 minutes, 90x its usual", "Read 9 times"]);
    expect([h.card(390)!.list?.stack, h.card(390)!.list?.head]).toEqual([true, "90.0k tokens, 90x its usual"]);
    const lost = held(), asked = lost.point({ x: x(11), y: 20 }, LINE)!;
    lost.answered(asked, null);
    expect([lost.card(1280)!.list, lost.card(1280)!.wait]).toEqual([null, "these 5 minutes could not be read"]);
  });
  it("an answer to a point clicked before never lands under the one open now, nor under a closed one", () => {
    const h = held(), first = h.point({ x: x(11), y: 20 }, LINE)!, second = h.point({ x: x(9), y: 20 }, LINE)!;
    h.answered(first, answer);
    expect([h.card(1280)!.open, h.card(1280)!.list, h.card(1280)!.wait]).toEqual([9, null, "reading these 5 minutes…"]);
    h.point({ x: x(9), y: 20 }, LINE);
    h.answered(second, answer);
    expect([h.card(1280)!.open, h.card(1280)!.list]).toEqual([null, null]);
  });
  it("a second tap on the held agent keeps its card and its open bucket; a tap on another agent holds that one, nothing open", () => {
    const h = held(), url = h.point({ x: x(11), y: 20 }, LINE)!;
    h.answered(url, answer);
    h.tap({ id: "agent|vega", perMinute: 5 }, null);
    expect([h.card(1280)!.open, h.card(1280)!.rate, !!h.card(1280)!.list]).toEqual([11, "18.0k tokens/min", true]);
    h.tap({ id: "agent|rigel", perMinute: 600 }, null);
    expect([h.id, h.card(1280)!.open, h.card(1280)!.list, h.card(1280)!.rate, h.card(1280)!.spark]).toEqual(["agent|rigel", null, null, "600 tokens/min", []]);
  });
  it("its last hour, come after it was held, is taken once, for the held agent alone: the held card is a still", () => {
    const h = new HeatHold();
    h.tap(vega, null);
    h.drew("agent|rigel", series);
    expect(h.card(1280)!.spark).toEqual([]);
    h.drew("agent|vega", null);
    h.drew("agent|vega", series);
    h.drew("agent|vega", { ...series, tokens: Array(12).fill(5), now: NOW + 300 });
    expect(h.card(1280)!.spark[11]).toBe(1);
    expect(h.point({ x: x(11), y: 20 }, LINE)).toBe(`./heat?agent=vega&bucket=11&now=${NOW}`);
  });
  it("Escape lets it go, and says so; any other key, or Escape with none held, does nothing", () => {
    const h = held();
    expect([h.key("7"), h.id]).toEqual([false, "agent|vega"]);
    expect([h.key("Escape"), h.id, h.key("Escape")]).toEqual([true, null, false]);
  });
});

// THE PAGE ONLY APPLIES THEM (decisions in the helpers above, the wiring held here as text)
describe("colony.ts applies the held card", () => {
  it("a tap on overlay 7 shows the hover's own card at that point and tells HeatHold what was hit, never on a staged page", () => {
    expect(COLONY).toMatch(/if \(heatView\(overlay, model\.heat\)\.tip && !staged\) holdHeat\(e\.clientX, e\.clientY\);/);
    expect(COLONY).toMatch(/const hit = showHeat\(px, py\);\r?\n\s*hold\.tap\(hit, hit \? seriesOf\.get\(heatUrl\(hit\.id\)\)\?\.series \?\? null : null\);\r?\n\s*if \(hold\.id\) paintHeld\(\); else if \(!hit\) letGo\(\);/);
    expect(COLONY).toMatch(/if \(!hit\) \{ card\.style\.display = "none"; return null; \}/);
    expect(COLONY).toMatch(/return \{ id, perMinute: g\.perMinute \};/);
  });
  it("the held card is painted from HeatHold's own card, at the page's width, by the one paintCard", () => {
    expect(COLONY).toMatch(/function paintHeld\(\) \{\r?\n\s*const c = hold\.card\(container\.getBoundingClientRect\(\)\.width\);\r?\n\s*if \(!c\) return;\r?\n\s*paintCard\(c\);/);
    expect(COLONY).toMatch(/const held = c\.sparkW != null, w = held \? c\.sparkW : 160 \* ck, h = held \? c\.sparkH : 28 \* ck, n = c\.spark\.length;/);
    expect(COLONY).toMatch(/card\.style\.width = held \? `\$\{w\}px` : ""; card\.style\.pointerEvents = held \? "auto" : "none";/);
    expect(COLONY).toMatch(/const rings = \(c\.marks \?\? \[\]\)\.map\(\(m, i\) => \(m && i < n \? `<circle /);
    expect(COLONY).toMatch(/const dot = c\.open != null && c\.open < n \? `<circle /);
    expect(COLONY).toMatch(/if \(c\.hint\) under\(c\.hint, [^\n]*\r?\n\s*if \(c\.wait\) under\(c\.wait, [^\n]*\r?\n\s*if \(c\.list\) paintList\(c\.list\);\r?\n\s*if \(cardAt\) placeCard\(cardAt\.px, cardAt\.py\);/);
  });
  it("a click on the held card goes to HeatHold.point, measured from the line as drawn, and its answer back to it", () => {
    expect(COLONY).toMatch(/const b = s\.getBoundingClientRect\(\), url = hold\.point\(\{ x: e\.clientX - b\.left, y: e\.clientY - b\.top \}, \{ w: b\.width, h: b\.height \}\);\r?\n\s*paintHeld\(\);/);
    expect(COLONY).toMatch(/if \(url\) void fetch\(url, \{ cache: "no-store" \}\)\.then\(\(r\) => \(r\.ok \? r\.json\(\) : null\)\)\.catch\(\(\) => null\)\.then\(\(got\) => \{ hold\.answered\(url, got\); paintHeld\(\); \}\);/);
  });
  it("every word of the opened bucket is set as text, each row's parts as spikeRows gives them", () => {
    expect(COLONY).toMatch(/const put = \(parent, tag, text, css\) => \{ const d = document\.createElement\(tag\); if \(text\) d\.textContent = text; d\.style\.cssText = css; parent\.append\(d\); return d; \};/);
    expect(COLONY).toMatch(/put\(box, "div", l\.head, /);
    expect(COLONY).toMatch(/if \(l\.stationsHead\) put\(box, "div", l\.stationsHead, sub\);/);
    expect(COLONY).toMatch(/const r = row\(\), name = put\(r, "div", st\.name, [^\n]*\r?\n\s*second\(name, st\.did, [^\n]*\r?\n\s*tokens\(r, st\.tokens\);\r?\n\s*put\(r, "div", "", `[^`]*width:\$\{Math\.round\(st\.bar \* 100\)\}%`\);/);
    expect(COLONY).toMatch(/if \(l\.more\) put\(box, "div", l\.more, /);
    expect(COLONY).toMatch(/if \(l\.turnsHead\) put\(box, "div", l\.turnsHead, sub\);/);
    expect(COLONY).toMatch(/const r = row\(\), name = put\(r, "div", t\.lead, [^\n]*\r?\n\s*if \(t\.woke\) put\(name, "span", t\.woke, [^\n]*\r?\n\s*if \(t\.tail\) put\(name, "span", t\.tail, ""\);\r?\n\s*second\(name, t\.did, dim\);\r?\n\s*tokens\(r, t\.tokens\);/);
    expect(COLONY).toMatch(/if \(l\.moreTurns\) put\(box, "div", l\.moreTurns, /);
    expect(COLONY).toMatch(/if \(l\.stack\) put\(name, "br", "", ""\); else put\(name, "span", " · ", dim\);/);
  });
  it("held, the card stays while the pointer moves or leaves the canvas; its last hour, come late, is the held card's", () => {
    expect(COLONY).toMatch(/hoverAt\(e\.clientX, e\.clientY\); if \(!hold\.id\) showCard\(hoverThing, e\.clientX, e\.clientY\); \}/);
    expect(COLONY).toMatch(/hoverLane = hoverThing = null; if \(!hold\.id\) card\.style\.display = "none"; \}\);/);
    expect(COLONY).toMatch(/if \(hold\.id === id\) \{ hold\.drew\(id, s\); paintHeld\(\); \} else if \(!hold\.id\) paintCard\(heatCard\(g\.perMinute, s\)\);/);
  });
  it("Escape, another overlay, or 7 taken off lets it go: hidden, and a hover card's again", () => {
    expect(COLONY).toMatch(/const onKey = \(e\) => \{ if \(hold\.key\(e\.key\)\) letGo\(\); const next = onOverlayKey\(e, overlay\);/);
    expect(COLONY).toMatch(/overlay = next;\r?\n\s*if \(hold\.id\) letGo\(\);/);
    expect(COLONY).toMatch(/function letGo\(\) \{\r?\n\s*hold\.tap\(null\);\r?\n\s*card\.style\.display = "none"; card\.style\.pointerEvents = "none";\r?\n\s*card\.style\.width = ""; card\.style\.maxHeight = ""; card\.style\.overflowY = "";/);
  });
});
