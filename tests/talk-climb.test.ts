// TALKING IS ITS OWN QUEUED ACTION, NEVER DRAWN ON THE MOVE (JJ: "When you gave me this update, I saw you
// [the lead] climbing the ladder and talking at the same time. That shouldn't happen, right? All the animations should queue
// up one after the other.")
//
// The world owns every move's time: each carries `arrive`, and the page walks to meet it (a private page check checks
// the page itself). Here, the world's side: no talk before its agent is there, a clip that starts on the way hurries it so the
// talk starts within half a second of the user hearing it, no move while a clip plays, and nothing made meanwhile lost.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AgentState } from "../src/server/agents";
import { newWorldMemory, step, transform, withVoice, type World, type WorldAgent } from "../src/server/world";
import { parseWorld } from "../src/web/world";
import { NOON, replay, TEARDOWN } from "./replays";

const lead = (w: World, lane = "worker-a") => w.agents.find((a) => a.lane === lane)!;
const talking = (a: WorldAgent) => a.action?.kind === "talk";
const placeOf = (a: WorldAgent) => JSON.stringify(a.at);
const hms = (t: number) => new Date(t * 1000).toISOString().slice(14, 22);

for (const [name, CASE] of [["a lead's teardown (the fleet of ten)", TEARDOWN], ["four at work (the fleet of seven)", NOON]] as const)
describe(`${name}: the lead's clips and climbs, the live fold four times a second, each answered 0.5 s late`, () => {
  for (const p of [0, 0.5]) {
    const { frames } = replay(CASE, p, 4, CASE.to, 0.5);
    it(`never talks before it is where the world sends it, nor moves while it talks (phase ${p})`, () => {
      const bad: string[] = [];
      frames.forEach(({ t, w }, i) => {
        const a = lead(w);
        if (talking(a) && t < a.arrive) bad.push(`${hms(t)} talks ${(a.arrive - t).toFixed(2)} s before it is there`);
        if (i && talking(a) && talking(lead(frames[i - 1].w)) && placeOf(a) !== placeOf(lead(frames[i - 1].w))) bad.push(`${hms(t)} moves while it talks`);
      });
      expect(bad).toEqual([]);
    });
    // (within 0.5 s, or, on the way when it came, once the way left is walked at the page's hurried run, four times its 1,020
    // units a second, with 15% to spare: a quarter second asked more than the page can do, and it talked late, JJ)
    it(`starts each clip's talk within 0.5 s of the clip, or as soon as the way left can be walked, and keeps it to the clip's end (phase ${p})`, () => {
      for (const [a, b] of CASE.clips["worker-a"].filter(([a, b]) => a >= CASE.from + 1 && b <= CASE.to)) {
        const during = frames.filter(({ t }) => t >= a - 1e-6 && t < b);
        const first = during.find(({ w }) => talking(lead(w)));
        expect(first, hms(a)).toBeDefined();
        // on the way when it came: the arrival the world gives at the clip's first frame (hurried), never over a second on (at
        // the page's hurried run, 4,080 units a second, a long climb's way); it talks from then (+0.25: the fold's next frame)
        const there = Math.max(a, lead(during[0].w).arrive);
        expect(there - a, hms(a)).toBeLessThanOrEqual(1);
        expect(first!.t - a, hms(a)).toBeLessThanOrEqual(Math.max(0.5, there - a + 0.25) + 1e-6);
        expect(during.filter(({ t }) => t >= first!.t).every(({ w }) => talking(lead(w))), hms(a)).toBe(true);
      }
    });
  }
});

describe("nothing made while it talks or the user dictates is lost (the review's cases)", () => {
  const T = 1584781200;
  const edit = (file: string, t: number, open = false) => ({ tool: "Edit", target: `D:/work/board/${file}`, repo: "board", note: null, command: null, sub: null, op: "write" as const, t, open });
  const watch = (t: number) => ({ tool: "PowerShell", target: null, repo: null, note: null, command: "command-bridge", sub: "watch", op: null, t, open: true });
  const doc = (t: number, recent: object[], voice: "speaking" | "listening" | null): AgentState => ({ t, agents: [{ lane: "worker-a", up: true, lead: null, leads: true,
    activity: "working", since: T - 100, doing: null, recent: recent as AgentState["agents"][number]["recent"], voice, briefing: null, jobs: [] }] });
  const shownAt = (w: World[], file: string) => w.filter((x) => typeof lead(x).at === "object" && (lead(x).at as { station?: string }).station === `board|o|${file}`).map((x) => x.t - T);

  it("an Edit made during a 10 s clip, then a watch: drawn after the clip, its 3 s", () => {
    const docs: AgentState[] = [];
    for (let s = 0; s <= 20; s++) docs.push(doc(T + s, [...(s >= 4 ? [watch(T + 3.5)] : []), ...(s >= 3 ? [edit("board.html", T + 2.6)] : []), watch(T - 30)], s < 10 ? "speaking" : null));
    const w = transform(docs);
    expect(w.slice(0, 10).every((x) => talking(lead(x)))).toBe(true);
    expect(shownAt(w, "board.html").length).toBeGreaterThanOrEqual(3);
    expect(Math.min(...shownAt(w, "board.html"))).toBeGreaterThanOrEqual(10);
  });
  it("two Edits made while the user dictates for 20 s: both drawn after, in order", () => {
    const docs: AgentState[] = [];
    for (let s = 0; s <= 40; s++) docs.push(doc(T + s, [...(s >= 9 ? [edit("b.md", T + 8.5)] : []), ...(s >= 5 ? [edit("a.md", T + 4.5)] : []), watch(T - 30)], s < 20 ? "listening" : null));
    const w = transform(docs);
    expect(w.slice(0, 20).every((x) => lead(x).action?.kind === "listen")).toBe(true);
    const a = shownAt(w, "a.md"), b = shownAt(w, "b.md");
    expect(a.length).toBeGreaterThanOrEqual(3);
    expect(b.length).toBeGreaterThanOrEqual(3);
    expect(Math.min(...a)).toBeGreaterThanOrEqual(20);
    expect(Math.min(...b)).toBeGreaterThan(Math.max(...a));
  });
  it("a clip already playing is never held back by a move: it talks every document, where it stood, and moves after", () => {
    const docs: AgentState[] = [];
    for (let s = 0; s <= 12; s++) docs.push(doc(T + s, [...(s >= 3 ? [edit("c.md", T + 2.5)] : []), watch(T - 30)], s < 8 ? "speaking" : null));
    const w = transform(docs);
    for (const x of w.slice(0, 8)) expect(lead(x), `${x.t - T}`).toMatchObject({ action: { kind: "talk" }, at: "cafe" });
    expect(shownAt(w, "c.md").length).toBeGreaterThan(0);
  });
  it("holds a talking lead only at a station still standing: its command promoted to a floor of its own mid-clip, every world is a good one", () => {
    // its say and watch on `$ commands`; a third subcommand while its clip plays gives Command Bridge a floor of its own
    const cb = (sub: string, t: number) => ({ tool: "PowerShell", target: null, repo: null, note: null, command: "command-bridge", sub, op: null, t, open: false });
    const docs: AgentState[] = [];
    for (let s = 0; s <= 8; s++) docs.push(doc(T + s, [...(s >= 3 ? [cb("status", T + 2.5)] : []), cb("say", T - 2), cb("watch", T - 1)], s >= 1 && s < 7 ? "speaking" : null));
    const w = transform(docs);
    expect(w.some((x) => x.floors.some((f) => f.key === "$ command-bridge"))).toBe(true);
    for (const x of w) expect(() => parseWorld(x), `${x.t - T}`).not.toThrow();
  });
});

describe("the live fold hurries a climb its clip starts on", () => {
  it("the clip heard 0.05 s into a move of half a second: there 0.3 s after it, talking from then", () => {
    const T = 1584781200;
    const edit = { tool: "Edit", target: "D:/work/board/board.html", repo: "board", note: null, command: null, sub: null, op: "write" as const, t: T - 10, open: false };
    // (a command seen late, so no call of its queue: its newest place, on the shared floor)
    const npm = { tool: "Bash", target: null, repo: null, note: null, command: "npm", sub: "test", op: null, t: T - 1.5, open: false };
    const d = (t: number, recent: object[]): AgentState => ({ t, agents: [{ lane: "worker-a", up: true, lead: null, leads: true, activity: "working", since: T - 100, doing: null,
      recent: recent as AgentState["agents"][number]["recent"], voice: null, briefing: null, jobs: [] }] });
    const mem = newWorldMemory();
    step(mem, d(T, [edit]));
    const w = step(mem, d(T + 1, [npm, edit]));
    // (from the board to the shared floor below it: 1/6 s, a station's width each side at 0.25 s, and a floor at 1/3 s: two
    // thirds of 0.25, 0.375 and 0.5, JJ; and half of that, as it goes to work)
    expect(lead(w)).toMatchObject({ at: { station: "$ commands|m|npm" }, arrive: T + 1.5 });
    const heard = new Map<string, number>(), V = { live: null, heSpeaks: false, speakers: ["worker-a"], leads: ["worker-a"] };
    const at = (f: number) => lead(withVoice(w, mem, V, T + f, heard));
    expect(at(1.05)).toMatchObject({ action: null, arrive: expect.closeTo(T + 1.35, 5) });
    // (0.45 s left, at twice the pace: 0.9 s of way at the world's own, a third of that hurried)
    expect(at(1.36)).toMatchObject({ action: { kind: "talk" } });
  });
});

// The hand-made case at both layers: web/fixtures/agents/talks-right-after-a-climb.json and its world
describe("talks right after a climb (fixture)", () => {
  const load = (layer: string) => JSON.parse(readFileSync(join(__dirname, "..", "web", "fixtures", layer, "talks-right-after-a-climb.json"), "utf8"));
  it("stays where it is for its watch, and talks there, its clip to its end", () => {
    expect(transform(load("agents"))).toEqual(load("world"));
  });
});
