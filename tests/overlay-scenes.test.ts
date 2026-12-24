// THE OVERLAY SCENES SAY WHAT JJ ASKED (scripts/overlay_world.py; JJ, and the second cut,
// JJ): each scene read through the same builder, transform and overlays /world?contract= serves (contract-fixture.ts),
// and held to its beat on the layers' own scales, so a recalibration that flattens a gradient goes red (a first cut put
// every station near $60/h and every heat tint at the top). Regenerate with `python scripts/overlay_world.py`.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { clockClashes } from "../scripts/scene_clocks";
import { readContract, sceneCache, withOverlays } from "../src/server/contract-fixture";
import { transform } from "../src/server/world";
import { bandOf, RUN_COLORS } from "../src/web/run-bands";
import { POWER_GREEN, POWER_RED, POWER_YELLOW, powerColor } from "../src/web/power";
import { donutsOf } from "../src/web/runs";
import { publicRepos } from "./public-repos";

const DEMO = join(__dirname, "..", "web", "fixtures", "demo");
const SCALE = JSON.parse(readFileSync(join(__dirname, "..", "src", "web", "power-scale.json"), "utf8"));
const scene = (name: string) => {
  const fx = readContract(DEMO, name)!;
  const roster = JSON.parse(readFileSync(join(DEMO, name, "roster.json"), "utf8"));
  return withOverlays(transform(fx.docs, roster, undefined, fx.workShare), fx);
};
// (each scene's worlds start its pre-roll before its second 0: the world at a scene second, by its time)
const T0 = 1_584_806_400;
const at = (ws: ReturnType<typeof scene>, s: number) => ws.find((w) => w.t === T0 + s)!;
const perHour =(w: ReturnType<typeof scene>[number], key: string) => (w.power.stations[key]?.usd ?? 0) * 3600 / w.power.window_s;
const CB = (rel: string) => `command-bridge|o|${rel}`;
type W = ReturnType<typeof scene>[number];
const stationOf = (a: W["agents"][number]) => (typeof a.at === "object" && "station" in a.at ? a.at.station : null);
const inCafe = (w: W) => w.agents.filter((a) => a.at === "cafe").length;
/** Agents sharing a station with another (JJ: "There shouldn't be agents on top of agents"). */
const stacked = (w: W) => {
  const n = new Map<string, number>();
  for (const a of w.agents) { const s = stationOf(a); if (s) n.set(s, (n.get(s) ?? 0) + 1); }
  return [...n].filter(([, c]) => c > 1).map(([s]) => s);
};
const repoFloors = (w: W) => new Set(w.agents.map((a) => (typeof a.at === "object" && "floor" in a.at ? a.at.floor : null)).filter((f) => f && !f.startsWith("$")));

describe("the overlay scenes hold their beats", () => {
  // (THE COLONY IS THE FRAME'S SHAPE, JJ: "reduce the amount of floors and increase the
  // amount of stations": two repo floors at most, the stations packed onto them; busy three, its eight bunks already wider)
  it("1 busy: twenty at their own stations over three repo floors and the commands, some in the cafeteria, the stations green to red", () => {
    for (const s of [0, 5, 10, 15, 20]) {
      const w = at(scene("overlay-busy"), s);
      expect(w.agents.length, `${s}s`).toBeGreaterThanOrEqual(20);
      expect(stacked(w), `${s}s`).toEqual([]);
      expect(inCafe(w), `${s}s`).toBeGreaterThanOrEqual(3);
      expect(repoFloors(w).size, `${s}s`).toBe(3);
      expect(w.floors.length, `${s}s`).toBe(4);
    }
    const w = at(scene("overlay-busy"), 10), usd = Object.keys(w.power.stations).map((k) => perHour(w, k));
    expect(Math.min(...usd)).toBeLessThan(SCALE.amber_per_h);
    expect(Math.max(...usd)).toBeGreaterThan(SCALE.red_per_h);
    // (heat a gradient too: a quarter of the stations cool, under 1,000 tokens a minute on overlay 7's log scale from 40, and
    // the hottest near its top; a first cut started every station at ~4,000, so the whole building glowed in the stills)
    const h = Object.values(at(scene("overlay-busy"), 6).heat.stations).sort((a, b) => a - b);
    expect(h[Math.floor(h.length / 4)]).toBeLessThan(1000);
    expect(h.at(-1)).toBeGreaterThan(50_000);
  });

  it("1 busy: agents meet and move in the scene", () => {
    const ws = scene("overlay-busy").filter((w) => w.t >= T0);
    expect(ws.some((w) => w.agents.some((a) => a.action?.kind === "meeting"))).toBe(true);
    const moved = ws[0].agents.filter((a) => stationOf(a) && stationOf(a) !== stationOf(ws.at(-1)!.agents.find((b) => b.lane === a.lane)!));
    expect(moved.length).toBeGreaterThanOrEqual(2);
  });

  it("2 usual: fewer agents, over one repo floor and the commands, each at its own station, two in the cafeteria", () => {
    for (const s of [0, 10, 20]) {
      const w = at(scene("overlay-usual"), s);
      expect(w.agents.length, `${s}s`).toBe(8);
      expect(stacked(w), `${s}s`).toEqual([]);
      expect(inCafe(w), `${s}s`).toBe(2);
      expect(repoFloors(w).size, `${s}s`).toBe(1);
      expect(w.floors.length, `${s}s`).toBe(2);
    }
  });

  it("3 heat: the heat pools at the reader's three files and the test, ten times the cool stations or more", () => {
    const h = at(scene("overlay-heat"), 14).heat.stations;
    const hot = [CB("README.md"), CB("command_bridge/fleet.py"), CB("command_bridge/cli.py"), "$ commands|m|pytest"].map((k) => h[k] ?? 0);
    const cool = Object.entries(h).filter(([k]) => !/command-bridge|pytest/.test(k)).map(([, v]) => v);
    expect(cool.length).toBeGreaterThan(0);
    expect(Math.min(...hot)).toBeGreaterThan(10 * Math.max(...cool));
  });

  it("4 power: orion's server.py red, sirius's fleet.py amber, the rest under amber", () => {
    const w = at(scene("overlay-power"), 14);
    expect(perHour(w, CB("command_bridge/server.py"))).toBeGreaterThan(SCALE.red_per_h);
    const mid = perHour(w, CB("command_bridge/fleet.py"));
    expect(mid).toBeGreaterThan(SCALE.amber_per_h);
    expect(mid).toBeLessThan(SCALE.red_per_h);
    for (const k of Object.keys(w.power.stations).filter((k) => !/server\.py|fleet\.py/.test(k))) expect(perHour(w, k), k).toBeLessThan(SCALE.amber_per_h);
  });

  // (the scale file holds plain round numbers, a fork's own to set: rounding them moved no station of any scene into
  // another colour, so each scene's layer reads as it did. Each colour's count of station-moments, over every world)
  it("the scale's round numbers keep every scene's stations in the colours they were drawn in", () => {
    const names = ["overlay-busy", "overlay-usual", "overlay-heat", "overlay-power", "overlay-git", "overlay-runs"];
    const counts = Object.fromEntries(names.map((name) => {
      const c: Record<string, number> = { [POWER_GREEN]: 0, [POWER_YELLOW]: 0, [POWER_RED]: 0 };
      for (const w of scene(name)) for (const k of Object.keys(w.power.stations)) c[powerColor(perHour(w, k))]++;
      return [name, [c[POWER_GREEN], c[POWER_YELLOW], c[POWER_RED]]];
    }));
    // (busy's green count is 890 since its clocks were settled again for a stay that begins with a call counting from the
    // call's start, a few calls moved by seconds, still no yellow; git's is 1733 since a command floor is earned by two
    // subcommands showing, all of them still green)
    expect(counts).toEqual({
      "overlay-busy": [890, 0, 153], "overlay-usual": [164, 0, 153], "overlay-heat": [377, 169, 8],
      "overlay-power": [388, 56, 56], "overlay-git": [1733, 0, 0], "overlay-runs": [148, 695, 29],
    });
  });

  it("every repo floor in every scene is one of the user's public repos, never a made-up one like a shop", () => {
    // (JJ: "not to show a shop but instead to show my public repos"; github.com/JuanjoFuchs)
    // (the one list, tests/public-repos.test.ts pins it)
    const PUBLIC = new Set(publicRepos());
    for (const name of ["overlay-busy", "overlay-usual", "overlay-heat", "overlay-power", "overlay-git"]) {
      const floors = new Set(scene(name).flatMap((w) => w.floors.map((f) => f.label)).filter((l) => !l.startsWith("$")));
      expect(floors.size, name).toBeGreaterThan(0);
      expect([...floors].filter((f) => !PUBLIC.has(f)), name).toEqual([]);
    }
  });

  it("5 git: every commit lands with its committer at git commit, on git's own floor beside add, diff and status", () => {
    // (JJ: "If we're showing those commits in real time, the agents should be operating like
    // commit scripts, right, or the git commit.")
    // (JJ: "I see commits appear but I don't see the commit station being activated ... I'd like
    // to make sure that the stats and the gatherer output make sense, so that the animation makes sense as well": the
    // moment before each bar lands, the commit is running, rigel at the commit station and the station working)
    const ws = scene("overlay-git").filter((w) => w.t >= T0);
    const total = (w: W) => Object.values(w.git.floors).reduce((n, f) => n + f.commits, 0);
    let landed = 0;
    for (let i = 1; i < ws.length; i++) {
      if (total(ws[i]) === total(ws[i - 1])) continue;
      landed++;
      const was = ws[i - 1], rigel = was.agents.find((a) => a.lane === "rigel")!;
      expect(stationOf(rigel), `${was.t - T0}s`).toMatch(/^\$ git\|.*commit$/);
      expect(rigel.thinking, `${was.t - T0}s`).toBe(false);
      const station = was.floors.flatMap((f) => f.stations).find((s) => s.key === stationOf(rigel));
      expect(station?.working, `${was.t - T0}s`).toBe(true);
    }
    expect(landed).toBeGreaterThanOrEqual(15);
    // (and every step of every commit in the scene shows: its station working at a moment while its call runs)
    const events = readFileSync(join(DEMO, "overlay-git", "events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const ends = new Map(events.filter((e) => e.kind === "result").map((e) => [e.call, e.t]));
    const steps = events.filter((e) => e.kind === "call" && e.cmd === "git" && e.t >= T0 && ends.get(e.call)! <= ws.at(-1)!.t);
    expect(steps.length).toBeGreaterThan(4 * 15);
    for (const e of steps) {
      const shown = ws.some((w) => w.t > e.t && w.t < ends.get(e.call)! && w.floors.some((f) => f.stations.some((s) => s.key === `$ git|m|${e.sub}` && s.working)));
      expect(shown, `git ${e.sub} at ${e.t - T0}`).toBe(true);
    }
    for (const w of ws.filter((_, i) => i % 20 === 0)) {
      expect(stacked(w), `${w.t - T0}s`).toEqual([]);
      const gits = w.agents.filter((a) => (stationOf(a) ?? "").startsWith("$ git|")).map((a) => a.lane).sort();
      expect(gits, `${w.t - T0}s`).toEqual(["castor", "rigel", "sirius", "vega"]);
      expect(repoFloors(w).size, `${w.t - T0}s`).toBe(2);
    }
  });

  it("5 git: every bar of the chart is a git commit call in the gatherer's stream, ending as it lands, after its status, diff and add in that order", () => {
    const dir = join(DEMO, "overlay-git");
    const events = readFileSync(join(dir, "events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const fx = JSON.parse(readFileSync(join(dir, "fixture.json"), "utf8"));
    const results = new Map(events.filter((e) => e.kind === "result").map((e) => [e.call, e.t]));
    const gits = events.filter((e) => e.kind === "call" && e.cmd === "git");
    const commits = gits.filter((e) => e.sub === "commit");
    const bars = Object.entries(fx.commits as Record<string, { t: number }[]>).flatMap(([floor, cs]) => cs.map((c) => ({ floor, t: c.t })));
    expect(bars.length).toBeGreaterThan(20);
    // (one commit call for each bar, no more: each with its floor's repo, its result at the bar's time)
    expect(commits.length).toBe(bars.length);
    const used = new Set<string>();
    for (const b of bars) {
      const c = commits.find((e) => results.get(e.call) === b.t);
      expect(c, `bar at ${b.t - T0} on ${b.floor}`).toBeDefined();
      expect(c.commit, `bar at ${b.t - T0}`).toBe(true);
      expect(c.commit_dirs.map((d: string) => d.split("/").at(-1)), `bar at ${b.t - T0}`).toEqual([b.floor]);
      // (before it, in that order, an add, a diff and a status, each ended before the next began, all in the seven minutes before
      // the commit started, and none used by another commit)
      let next = c;
      for (const sub of ["add", "diff", "status"]) {
        const s = gits.filter((e) => e.sub === sub && results.get(e.call)! <= next.t).at(-1);
        expect(s, `bar at ${b.t - T0}: its ${sub}`).toBeDefined();
        expect(c.t - s.t, `bar at ${b.t - T0}: its ${sub}`).toBeLessThan(420);
        expect(used.has(s.call), `bar at ${b.t - T0}: its ${sub}`).toBe(false);
        used.add(s.call);
        next = s;
      }
    }
  });

  it("5 git: a small colony and dozens of commits in the scene, adding and removing, close together", () => {
    const ws = scene("overlay-git"), first = at(ws, 0), last = ws.at(-1)!;
    expect(Object.keys(last.git.floors).length).toBe(2);
    expect(last.agents.length).toBeLessThanOrEqual(8);
    for (const [k, f] of Object.entries(last.git.floors)) {
      const was = first.git.floors[k];
      expect(f.commits - (was?.commits ?? 0), k).toBeGreaterThanOrEqual(12);
      expect(f.added - (was?.added ?? 0), k).toBeGreaterThan(f.removed - (was?.removed ?? 0));
      expect(f.removed - (was?.removed ?? 0), k).toBeGreaterThan(1000);
    }
  });
});

// EACH CLOCK READS ITS OWN STAY (scripts/overlay_world.py Scene.breaks): every agent worked through the whole history, so every
// station's clock read the same 17 minutes in red; each working agent's short break in the pre-roll starts its stay again
// NO CLOCK MOVES BESIDE A STATION NOBODY WORKS AT (JJ: "on the first scene, on the busy scene, even when agents are not
// interacting with the station, I see the clocks running. That is weird, that does not make sense"): from one world to
// the next, a clock at a station whose working flag is off reads the same; a call running there is the exception, a
// background job's (its dot) or its agent's own while called away
// THE PRE-ROLL'S BREAKS STAY IN THE PRE-ROLL (scripts/overlay_world.py Scene.breaks): a break drawn over an agent's call
// still running took it from that call's station to git in the shown scene (the runs scene: a 30 s pytest at -8 s, its
// break at -8 s, at git from second 6 to 11). Read from each scene's events: a break is a `git status` in the pre-roll
// followed by its agent's next call BREAK_S later (the way back); none overlaps a call of its agent, and each ends before
// that agent's last call begun before second 0
describe("no pre-roll break shows in a scene", () => {
  const BREAK_S = 4;
  type Ev = { t: number; kind: string; agent?: string; call?: string; cmd?: string; sub?: string };
  for (const name of ["overlay-busy", "overlay-usual", "overlay-heat", "overlay-power", "overlay-runs"]) {
    it(`${name}: every break clear of its agent's calls, and over before its last call before second 0`, () => {
      const evs: Ev[] = readFileSync(join(DEMO, name, "events.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
      const ends = new Map(evs.filter((e) => e.kind === "result").map((e) => [e.call, e.t]));
      const calls = evs.filter((e) => e.kind === "call").map((e) => ({ ...e, end: ends.get(e.call) ?? e.t }));
      const bad: string[] = [];
      let breaks = 0;
      for (const b of calls.filter((c) => c.cmd === "git" && c.sub === "status" && c.t >= T0 - 60 && c.t < T0)) {
        const mine = calls.filter((c) => c.agent === b.agent), back = mine.find((c) => Math.abs(c.t - (b.t + BREAK_S)) < 0.05);
        if (!back) continue;
        breaks++;
        const over = mine.filter((c) => c !== b && c !== back && c.t < back.end && c.end > b.t);
        const final = Math.max(...mine.filter((c) => c !== b && c !== back && c.t < T0).map((c) => c.t));
        if (over.length || back.end > final) bad.push(`${b.agent} break at ${(b.t - T0).toFixed(1)} s`);
      }
      expect(breaks, "breaks found").toBeGreaterThan(0);
      expect(bad).toEqual([]);
    });
  }
});

describe("the busy scene's clocks hold still while nobody works at their station", () => {
  it("each world to the next, a station not working in either that has a clock and no job shows the same reading", () => {
    const ws = scene("overlay-busy"), reading = (w: W, c: { since: number; held?: number }) => c.held ?? w.t - c.since;
    let checked = 0;
    for (let i = 1; i < ws.length; i++) {
      // (a station not working in both worlds: nobody worked there in between)
      const before = new Map(ws[i - 1].floors.flatMap((f) => f.stations).map((s) => [s.key, s] as const));
      // (and no call running there: an agent's foreground call counts at its station, called away to a meeting or not)
      const calling = new Set(ws[i].agents.filter((a) => a.run).map(stationOf));
      for (const s of ws[i].floors.flatMap((f) => f.stations)) {
        const prev = before.get(s.key), was = prev?.clock;
        if (s.working || prev?.working || calling.has(s.key) || !s.clock || !was || s.clock.jobs.length || was.jobs.length) continue;
        checked++;
        expect(reading(ws[i], s.clock), `${s.key} at ${ws[i].t}`).toBeCloseTo(reading(ws[i - 1], was), 6);
      }
    }
    // (most of the scene is agents between their calls: hundreds of such moments)
    expect(checked).toBeGreaterThan(100);
  });
});

describe("the station clocks at second 0", () => {
  for (const name of ["overlay-busy", "overlay-usual", "overlay-heat", "overlay-power", "overlay-runs"]) {
    it(`${name}: each under a minute, and no two stays alike`, () => {
      const w = at(scene(name), 0), clocks = w.floors.flatMap((f) => f.stations).map((s) => s.clock).filter((c) => c);
      expect(clocks.length, "clocks shown").toBeGreaterThan(3);
      const reads = clocks.map((c) => Math.round(w.t - c!.since));
      expect(Math.max(...reads), JSON.stringify(reads)).toBeLessThan(60);
      // (not all alike: a clock counts only its calls' seconds since its stay began, a handful by second 0, so whole
      // seconds can repeat; one shared history would read the same everywhere)
      expect(new Set(reads).size, JSON.stringify(reads)).toBeGreaterThan(2);
    });
  }
});

// NO TWO CLOCKS READ ALIKE ON SCREEN (the heat scene: three clocks on the floor above sirius all read the same twelve
// seconds, a kind of clock flagged as not making sense), as ruled: no two held clocks alike, no two running in step, a running one passing
// a held one allowed (scripts/scene_clocks.ts, the rule the generator settles each scene by)
describe("no two station clocks read the same on screen", () => {
  for (const name of ["overlay-busy", "overlay-usual", "overlay-heat", "overlay-power", "overlay-runs"]) {
    it(`${name}: no two held clocks alike and no two running in step, at any frame`, () => {
      const bad = clockClashes(scene(name), T0).map((c) => `${c.kind} at ${c.at} s: ${c.keys.join(" and ")} at ${c.reading} s`);
      expect(bad).toEqual([]);
    });
  }
  it("the rule: two held alike clash, two running in step clash, a running one passing a held one doesn't", () => {
    const st = (key: string, clock: { since: number; held?: number }) => ({ key, clock });
    const world = (t: number, ...stations: ReturnType<typeof st>[]) => ({ t, floors: [{ stations }], agents: [], beds: 0 }) as unknown as W;
    const kinds = (w: W) => clockClashes([w], T0).map((c) => c.kind);
    expect(kinds(world(T0, st("a", { since: T0 - 12, held: 12 }), st("b", { since: T0 - 12.5, held: 12.5 })))).toEqual(["held"]);
    expect(kinds(world(T0, st("a", { since: T0 - 12.2 }), st("b", { since: T0 - 12.6 })))).toEqual(["step"]);
    expect(kinds(world(T0, st("a", { since: T0 - 11.5 }), st("b", { since: T0 - 12, held: 12 })))).toEqual([]);
    expect(kinds(world(T0, st("a", { since: T0 - 12, held: 12 }), st("b", { since: T0 - 14, held: 14 })))).toEqual([]);
  });
});

describe("6: the runs scene spans the five bands", () => {
  it("at second 0 its stations' runs fill every band, from the reads under a second to the sync over ten minutes", () => {
    const w = at(scene("overlay-runs"), 0), bands = [0, 0, 0, 0, 0];
    for (const s of Object.values(w.runs.stations)) s.bands_s.forEach((v, i) => (bands[i] += v));
    expect(bands.every((v) => v > 0), JSON.stringify(bands)).toBe(true);
  });
  // EVERY DONUT IS A MIX (JJ: "All the doughnuts have just one partition, like the whole donut is the same colour ... It is
  // hard to understand the purpose of the donut if we only show one color per donut."): a first cut gave each station one
  // pace. Read off the donuts the page draws (src/web/runs.ts donutsOf): a slice counts when it is a tenth of its ring or
  // more, since a sliver of one colour beside the rest still reads as one colour
  const SEEN = 0.1;
  // (as the page gets it: /world's JSON)
  const slicesOf = (w: W) => [...donutsOf(JSON.parse(JSON.stringify(w.runs)))].map(([key, d]) => ({ key, seen: d.slices.filter((s) => s.to - s.from >= SEEN).map((s) => RUN_COLORS.indexOf(s.color)) }));
  it("every donut has two slices or more to see, from the scene's first second to its last", () => {
    const ws = scene("overlay-runs");
    for (const s of [0, 6, 12, 18, 25]) {
      const donuts = slicesOf(at(ws, s));
      expect(donuts.length, `${s}s: donuts`).toBeGreaterThanOrEqual(10);
      expect(donuts.filter((d) => d.seen.length < 2).map((d) => `${d.key}: ${d.seen.length}`), `${s}s`).toEqual([]);
    }
  });
  it("and between them the donuts show all five colours, each as a slice to see, with a donut of three or more", () => {
    const donuts = slicesOf(at(scene("overlay-runs"), 0));
    expect([...new Set(donuts.flatMap((d) => d.seen))].sort()).toEqual([0, 1, 2, 3, 4]);
    expect(Math.max(...donuts.map((d) => d.seen.length))).toBeGreaterThanOrEqual(3);
  });
  it("no station's runs are all of one band in the stream itself: the mix is the data's, not the picture's", () => {
    const events = readFileSync(join(DEMO, "overlay-runs", "events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const calls = new Map(events.filter((e) => e.kind === "call").map((e) => [e.call, e.path ?? `${e.cmd} ${e.sub ?? ""}`.trim()]));
    const bands = new Map<string, Set<number>>();
    for (const e of events) if (e.kind === "result" && e.t <= T0 && typeof e.duration_s === "number") {
      const k = calls.get(e.call)!;
      bands.set(k, (bands.get(k) ?? new Set()).add(bandOf(e.duration_s)));
    }
    expect(bands.size).toBeGreaterThanOrEqual(10);
    expect([...bands].filter(([, b]) => b.size < 2).map(([k]) => k)).toEqual([]);
  });
});

// EACH SCENE KEEPS THE PACE JJ APPROVED IT AT (`work_share` in its fixture.json, scripts/overlay_world.py): its walks to work take
// their full time, though the world's own now take half, so its clocks and cuts stay as they were
describe("a scene's own pace", () => {
  const names = readdirSync(DEMO).filter((n) => n.startsWith("overlay-"));
  it("is written in every overlay scene, and is the full time", () => {
    expect(names.length).toBeGreaterThanOrEqual(6);
    expect(names.map((n) => [n, readContract(DEMO, n)!.workShare])).toEqual(names.map((n) => [n, 1]));
  });
  it("is what the server serves (`sceneCache`), not the world's own", () => {
    const served = sceneCache(join(__dirname, "..", "web"), transform)("overlay-busy")!.worlds;
    const fx = readContract(DEMO, "overlay-busy")!, roster = JSON.parse(readFileSync(join(DEMO, "overlay-busy", "roster.json"), "utf8"));
    const arrivals = (ws: { agents: { arrive: number }[] }[]) => ws.map((w) => w.agents.map((a) => a.arrive));
    expect(arrivals(served)).toEqual(arrivals(transform(fx.docs, roster, undefined, 1)));
    expect(arrivals(served)).not.toEqual(arrivals(transform(fx.docs, roster)));
  });
});
