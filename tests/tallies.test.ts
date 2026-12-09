// THE STREAM'S TALLIES, KEPT BY THE GATHERER (tallies.ts). JJ: "I would assume the counting comes from the gatherer." A server
// takes them whole at its start and then only what changed after the seq it holds, so it never reads the kept week to count
// it again; what it ends up holding must be exactly what the gatherer counted, and what it drew from documents meanwhile must
// survive.
import { describe, expect, it } from "vitest";
import type { ContractEvent } from "../src/server/builder";
import { StationCounter } from "../src/server/counts";
import { scoreAt } from "../src/server/kinds";
import { Runs, runsOf } from "../src/server/runs";
import { applyTallies, Tallies, TalliesFeed, type Ask, type TalliesDoc } from "../src/server/tallies";
import { newCounts, type Counts, type World } from "../src/server/world";

const T = 1795000000;
const ROOT = "D:/dev/repo/";
const files = (p: string) => (p.startsWith(ROOT) ? { repo: "repo", note: null, rel: p.slice(ROOT.length) } : { repo: null, note: null });

let seq = 0;
const ev = (o: Partial<ContractEvent> & { t: number }): ContractEvent =>
  ({ seq: ++seq, agent: "s-vega", name: "vega", parent: null, kind: "call", tool: "Read", op: "read", path: null, cmd: null, sub: null, runs: [], call: `c${seq}`, bg: false, ...o });
const read = (file: string, t: number, o: Partial<ContractEvent> = {}) => ev({ t, path: `${ROOT}${file}`, ...o });
const bash = (cmd: string, sub: string, t: number, o: Partial<ContractEvent> = {}) => ev({ t, tool: "Bash", op: "run", cmd, sub, runs: [[cmd, sub]], ...o });
const done = (call: string, t: number, s: number) => ev({ t, kind: "result", call, duration_s: s, outcome: "ok" } as Partial<ContractEvent> & { t: number });

/** A stream of a few hours: reads of four files by two lanes, git and npm runs with their results. */
function stream(from: number, n: number): ContractEvent[] {
  const out: ContractEvent[] = [];
  for (let i = 0; i < n; i++) {
    const t = from + i * 37;
    const lane = i % 3 ? { agent: "s-vega", name: "vega" } : { agent: "s-rigel", name: "rigel" };
    out.push(read(`src/f${i % 4}.ts`, t, lane));
    const run = i % 2 ? bash("git", "status", t + 1, lane) : bash("npm", "test", t + 1, lane);
    out.push(run, done(run.call!, t + 2 + (i % 5), 1 + (i % 5)));
  }
  return out;
}

/** Everything a counts holds, as plain data, in a fixed order. */
const plain = (c: Counts) => ({
  repos: [...c.repos].map(([k, r]) => [k, r.t, [...r.objects.values()].map((th) => ({ ...th })).sort((a, b) => a.id.localeCompare(b.id))]).sort(),
  cmds: [...c.cmds].map(([k, s]) => [k, [...s.values()].map((th) => ({ ...th })).sort((a, b) => a.id.localeCompare(b.id))]).sort(),
  seq: c.seq,
});
const WORLD = (keys: string[]) => ({ floors: [{ key: "repo", stations: keys.filter((k) => k.startsWith("repo|")).map((key) => ({ key })) },
  { key: "$ commands", stations: keys.filter((k) => k.startsWith("$")).map((key) => ({ key })) }] }) as unknown as Pick<World, "floors">;
const KEYS = ["repo|o|src/f0.ts", "repo|o|src/f1.ts", "repo|o|src/f2.ts", "repo|o|src/f3.ts", "$ commands|m|git", "$ commands|m|npm"];

describe("the gatherer's tallies, to a server", () => {
  it("counts exactly what the server's own counter counted from the same stream", () => {
    const es = stream(T, 60), g = new Tallies(files), own = newCounts(), counter = new StationCounter(own, files);
    for (const e of es) { g.event(e); counter.event(e); }
    expect(plain(g.counts)).toEqual(plain(own));
  });
  // (with who is who given to both first, as a server's counter had it from the snapshot it read before its replay: a
  // session's calls before its name record count for its name on both sides, never "other" on one)
  it("given the same names first, counts what the server's own counter counted for sessions named only later", () => {
    const names = [{ id: "s-x", name: "deneb", parent: null }];
    const es = stream(T, 20).map((e) => (e.agent === "s-rigel" ? { ...e, agent: "s-x", name: null } : e));
    const g = new Tallies(files), own = newCounts(), counter = new StationCounter(own, files);
    g.snapshot({ seq: 0, agents: names }); counter.snapshot({ seq: 0, agents: names });
    for (const e of es) { g.event(e); counter.event(e); }
    expect(plain(g.counts)).toEqual(plain(own));
    expect(JSON.stringify(plain(g.counts))).toContain("deneb");
  });
  // (a session that starts while the gatherer runs: nothing named it before its first calls, and its name record comes after
  // them; once it comes, those calls are its name's, and a server holding the seq before it is told)
  it("a session's calls before its name record become its name's once the name comes, and a server is sent those stations", () => {
    const g = new Tallies(files);
    g.event(read("src/a.ts", T, { agent: "s-new", name: null }));
    g.event(read("src/a.ts", T + 1, { agent: "s-new", name: null }));
    g.event(read("src/c.ts", T + 2, { agent: "s-new", name: null }));
    const before = g.seq;
    expect(g.counts.repos.get("repo")!.objects.get("src/a.ts")!.shares).toEqual({ other: 2 });
    g.event(read("src/b.ts", T + 3, { agent: "s-new", name: "deneb" }));
    const th = (f: string) => g.counts.repos.get("repo")!.objects.get(f)!.shares;
    expect([th("src/a.ts"), th("src/c.ts"), th("src/b.ts")]).toEqual([{ deneb: 2 }, { deneb: 1 }, { deneb: 1 }]);
    expect(g.doc(before).repos.flatMap(([, r]) => r.objects.map((x) => x.id)).sort()).toEqual(["src/a.ts", "src/b.ts", "src/c.ts"]);
  });
  // (a session never named, a claude -p or a script, would be kept for the gatherer's whole life: its touches go with the
  // week, as its station's count does)
  it("a nameless session's touches are let go a week after its last call there, and a name that comes later takes nothing", () => {
    const g = new Tallies(files), counter = (g as unknown as { counter: { unnamedSessions: number } }).counter;
    g.event(read("src/a.ts", T, { agent: "s-anon", name: null }));
    g.event(read("src/a.ts", T + 1, { agent: "s-script", name: null }));
    expect(counter.unnamedSessions).toBe(2);
    // (a.ts kept alive by a named session; s-script calls again a week on, s-anon never)
    g.event(read("src/a.ts", T + 8 * 24 * 3600 - 10, { agent: "s-script", name: null }));
    g.event(read("src/a.ts", T + 8 * 24 * 3600, { agent: "s-vega", name: "vega" }));
    expect(counter.unnamedSessions).toBe(1);
    g.event(read("src/b.ts", T + 8 * 24 * 3600 + 1, { agent: "s-anon", name: "deneb" }));
    expect(g.counts.repos.get("repo")!.objects.get("src/a.ts")!.shares).toEqual({ other: 3, vega: 1 });
  });
  it("another session's own 'other' calls at the same station stay other", () => {
    const g = new Tallies(files);
    g.event(read("src/a.ts", T, { agent: "s-new", name: null }));
    g.event(read("src/a.ts", T + 1, { agent: "s-anon", name: null }));
    g.event(read("src/b.ts", T + 2, { agent: "s-new", name: "deneb" }));
    expect(g.counts.repos.get("repo")!.objects.get("src/a.ts")!.shares).toEqual({ other: 1, deneb: 1 });
  });
  it("a server that took them whole once, then each change after the seq it holds, holds what one taking them whole at the end does", () => {
    const es = stream(T, 90), g = new Tallies(files);
    const server = { counts: newCounts(), runs: new Runs(files) }, whole = { counts: newCounts(), runs: new Runs(files) };
    for (const e of es.slice(0, 120)) g.event(e);
    applyTallies(server.counts, server.runs, g.doc(), T + 9000);
    for (const [a, b] of [[120, 150], [150, 151], [151, 270]]) {
      for (const e of es.slice(a, b)) g.event(e);
      const d = g.doc(server.counts.seq!);
      expect(d.full).toBe(false);
      applyTallies(server.counts, server.runs, d, T + 9000);
    }
    applyTallies(whole.counts, whole.runs, g.doc(), T + 9000);
    expect(plain(server.counts)).toEqual(plain(whole.counts));
    expect(plain(server.counts)).toEqual(plain(g.counts));
    const now = es.at(-1)!.t + 60;
    expect(runsOf(WORLD(KEYS), server.runs, now)).toEqual(runsOf(WORLD(KEYS), whole.runs, now));
    expect(runsOf(WORLD(KEYS), server.runs, now).stations["$ commands|m|npm"].n).toBe(45);
  });
  it("a change carries only the stations touched and the runs ended after the seq asked for", () => {
    const g = new Tallies(files);
    for (const e of stream(T, 10)) g.event(e);
    const at = g.seq;
    g.event(read("src/f1.ts", T + 1000));
    const d = g.doc(at);
    expect([d.full, d.repos.map(([f, r]) => [f, r.objects.map((th) => th.id)]), d.cmds, d.runs]).toEqual([false, [["repo", ["src/f1.ts"]]], [], []]);
    const run = bash("npm", "test", T + 1001);
    g.event(run); g.event(done(run.call!, T + 1004, 3));
    const d2 = g.doc(at);
    expect([d2.cmds.map(([c, th]) => [c, th.map((x) => x.id)]), d2.runs]).toEqual([[["npm", ["test"]]], [["$ npm|m|test", T + 1001, 3]]]);
  });
  it("a seq it hasn't reached yet (another stream's) is answered whole", () => {
    const g = new Tallies(files);
    for (const e of stream(T, 5)) g.event(e);
    expect(g.doc(g.seq + 100).full).toBe(true);
  });
  it("a station the server dated later from a document keeps that time, the count's score carried to it, and the page's fields", () => {
    const g = new Tallies(files);
    g.event(read("src/a.ts", T)); g.event(read("src/a.ts", T + 10));
    const counts = newCounts(), runs = new Runs(files);
    counts.repos.set("repo", { t: T + 500, objects: new Map([["src/a.ts", { id: "src/a.ts", kind: "ts", top: "x", t: T + 500, n: 0, lit: true, shares: {} }]]) });
    applyTallies(counts, runs, g.doc(), T + 600);
    const th = counts.repos.get("repo")!.objects.get("src/a.ts")!, gth = g.counts.repos.get("repo")!.objects.get("src/a.ts")!;
    expect([th.n, th.shares, th.t, th.top, th.lit, counts.repos.get("repo")!.t]).toEqual([2, { vega: 2 }, T + 500, "x", true, T + 500]);
    expect(th.f).toBeCloseTo(scoreAt(gth, T + 500), 12);
  });
  it("taken whole, a counted station the tallies don't hold is gone, and one the server only furnished stays", () => {
    const g = new Tallies(files);
    g.event(read("src/a.ts", T));
    const counts = newCounts(), runs = new Runs(files);
    const thing = (id: string, n: number) => ({ id, kind: "ts", top: "", t: T, n, lit: false, shares: (n ? { vega: n } : {}) as Record<string, number> });
    counts.repos.set("repo", { t: T, objects: new Map([["src/old.ts", thing("src/old.ts", 3)], ["src/new.ts", thing("src/new.ts", 0)]]) });
    counts.cmds.set("make", new Map([["all", thing("all", 2)]]));
    applyTallies(counts, runs, g.doc(), T + 1);
    expect([[...counts.repos.get("repo")!.objects.keys()].sort(), counts.cmds.has("make")]).toEqual([["src/a.ts", "src/new.ts"], false]);
  });
  it("the server's feed asks whole first, then since the seq it holds, and ends up holding what the gatherer counted", async () => {
    const es = stream(T, 40), g = new Tallies(files), asked: string[] = [];
    const ask: Ask = async (path) => {
      asked.push(path);
      const since = new URL(path, "http://x").searchParams.get("since");
      return { status: 200, text: JSON.stringify(g.doc(since === null ? undefined : Number(since))) };
    };
    const counts = newCounts(), runs = new Runs(files), feed = new TalliesFeed(ask, counts, runs, () => T + 9000, () => {});
    for (const e of es.slice(0, 60)) g.event(e);
    await feed.poll();
    const first = g.seq;
    for (const e of es.slice(60)) g.event(e);
    await feed.poll();
    expect(asked).toEqual(["/tallies", `/tallies?since=${first}`]);
    expect([feed.seq, plain(counts)]).toEqual([g.seq, plain(g.counts)]);
  });
  it("after a failed ask (no gatherer, its 503, an answer that isn't JSON) the next ask is whole; not-JSON is said once a streak", async () => {
    const g = new Tallies(files), asked: string[] = [], logged: string[] = [];
    for (const e of stream(T, 5)) g.event(e);
    const answers: (() => Promise<{ status: number; text: string }>)[] = [
      async () => ({ status: 200, text: JSON.stringify(g.doc()) }),
      () => Promise.reject(new Error("ECONNREFUSED")),
      async () => ({ status: 200, text: JSON.stringify(g.doc()) }),
      async () => ({ status: 503, text: "" }),
      async () => ({ status: 200, text: JSON.stringify(g.doc()) }),
      async () => ({ status: 200, text: "id: 1\n\n" }),
      async () => ({ status: 200, text: "id: 2\n\n" }),
      async () => ({ status: 200, text: JSON.stringify(g.doc()) }),
      async () => ({ status: 200, text: "id: 3\n\n" }),
    ];
    const ask: Ask = (path) => { asked.push(path); return answers[asked.length - 1](); };
    const feed = new TalliesFeed(ask, newCounts(), new Runs(files), () => T + 9000, (s) => logged.push(s));
    for (let i = 0; i < answers.length; i++) await feed.poll();
    const since = `/tallies?since=${g.seq}`;
    expect(asked).toEqual(["/tallies", since, "/tallies", since, "/tallies", since, "/tallies", "/tallies", since]);
    expect(logged).toHaveLength(2);
    expect(feed.seq).toBeNull();
  });
  it("a gatherer older than the server (no /tallies, a 404) is said once, and again only after one has answered", async () => {
    const g = new Tallies(files), logged: string[] = [];
    const statuses = [404, 404, 200, 404, 404];
    let i = 0;
    const ask: Ask = async () => ({ status: statuses[i++], text: JSON.stringify(g.doc()) });
    const feed = new TalliesFeed(ask, newCounts(), new Runs(files), () => T, (s) => logged.push(s));
    for (const _ of statuses) await feed.poll();
    expect(logged).toHaveLength(2);
    expect(logged[0]).toMatch(/older than this server/);
  });
  it("one ask at a time: a poll while one is out asks nothing", async () => {
    const g = new Tallies(files);
    let asks = 0, answer: (r: { status: number; text: string }) => void = () => {};
    const ask: Ask = () => { asks++; return new Promise((ok) => { answer = ok; }); };
    const feed = new TalliesFeed(ask, newCounts(), new Runs(files), () => T, () => {});
    const out = feed.poll();
    await feed.poll();
    expect(asks).toBe(1);
    answer({ status: 200, text: JSON.stringify(g.doc()) });
    await out;
    // (the next ask goes out once the first is answered; left unanswered, it is not awaited)
    void feed.poll();
    expect(asks).toBe(2);
  });
  // AN EVENT APPLIED ASKS FOR ITS COUNT AT ONCE (NFR4): with only the second's poll, a new station waited up to a second
  // for its count, and a floor shows its 12 most used, so a log line took two gatherer steps to /world
  const settle = () => new Promise((ok) => setImmediate(ok));
  const served = (g: Tallies, asked: string[]): Ask => async (path) => {
    asked.push(path);
    const since = new URL(path, "http://x").searchParams.get("since");
    return { status: 200, text: JSON.stringify(g.doc(since === null ? undefined : Number(since))) };
  };
  it("an event the follower applies past what the count holds is asked for at once, and its count is held", async () => {
    const g = new Tallies(files), asked: string[] = [];
    for (const e of stream(T, 5)) g.event(e);
    const feed = new TalliesFeed(served(g, asked), newCounts(), new Runs(files), () => T, () => {});
    await feed.poll();
    const e = read("src/new.ts", T + 60);
    g.event({ ...e, seq: g.seq + 1 });
    feed.behind(g.seq);
    expect(asked).toHaveLength(2);
    await settle();
    expect(feed.seq).toBe(g.seq);
  });
  it("an event applied while an ask is out is asked for when that ask comes back, once", async () => {
    const g = new Tallies(files);
    for (const e of stream(T, 5)) g.event(e);
    let asks = 0, answer: () => void = () => {};
    const ask: Ask = () => { asks++; const doc = JSON.stringify(g.doc()); return new Promise((ok) => { answer = () => ok({ status: 200, text: doc }); }); };
    const feed = new TalliesFeed(ask, newCounts(), new Runs(files), () => T, () => {});
    const first = feed.poll();
    answer(); await first;
    g.event({ ...read("src/x.ts", T + 60), seq: g.seq + 1 });
    feed.behind(g.seq);
    expect(asks).toBe(2);
    g.event({ ...read("src/y.ts", T + 61), seq: g.seq + 1 });
    feed.behind(g.seq); feed.behind(g.seq);
    expect(asks).toBe(2);
    answer(); await settle();
    expect(asks).toBe(3);
    answer(); await settle();
    expect([asks, feed.seq]).toEqual([3, g.seq]);
  });
  it("asks nothing for an event at or below what it holds, nor before its first answer", async () => {
    const g = new Tallies(files), asked: string[] = [];
    for (const e of stream(T, 5)) g.event(e);
    const feed = new TalliesFeed(served(g, asked), newCounts(), new Runs(files), () => T, () => {});
    feed.behind(g.seq);
    expect(asked).toHaveLength(0);
    await feed.poll();
    feed.behind(g.seq); feed.behind(g.seq - 1);
    expect(asked).toHaveLength(1);
  });
  it("an answer that brings nothing past what it held is asked again a little later, at most RETRIES times", async () => {
    const g = new Tallies(files), asked: string[] = [], later: (() => void)[] = [];
    for (const e of stream(T, 5)) g.event(e);
    const feed = new TalliesFeed(served(g, asked), newCounts(), new Runs(files), () => T, () => {});
    feed.later = (f) => { later.push(f); };
    await feed.poll();
    // (the follower has an event the gatherer's serving thread hasn't taken yet: every answer is the same seq)
    feed.behind(g.seq + 1);
    await settle();
    for (let i = 0; i < 10 && later.length; i++) { later.shift()!(); await settle(); }
    expect(asked).toHaveLength(2 + TalliesFeed.RETRIES);
    expect(later).toHaveLength(0);
  });
  it("a station untouched for a week goes from the tallies, and is never served again", () => {
    const g = new Tallies(files);
    g.event(read("src/a.ts", T));
    g.event(read("src/b.ts", T + 8 * 24 * 3600));
    const d: TalliesDoc = g.doc();
    expect(d.repos.flatMap(([, r]) => r.objects.map((th) => th.id))).toEqual(["src/b.ts"]);
  });
});
