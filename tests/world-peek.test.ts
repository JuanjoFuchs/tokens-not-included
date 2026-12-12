// A PEEK AT /world CHANGES NOTHING: a move's arrival is dated from when it is first served (`withVoice`'s
// `served`), and a meeting's walk from when a fold first makes it (`heard`), so e2e's walker diagnostics, polling /world every
// 0.25 s, dated both before the page ever read them: an observer changing what it observes. `?peek=1` answers what the page
// would get, from copies; a move never yet served is late by 0 in it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { newWorldMemory, withVoice, type Served, type World } from "../src/server/world";
import { MEETINGS, replay } from "./replays";

const T = 1582957959;
const world = (): World => ({ t: T, floors: [], beds: 1,
  agents: [{ lane: "a", color: "#888888", at: "cafe", since: T, arrive: T + 5, action: null, hold: false, waiting: false, thinking: false, context: null, working: false, run: null }] });

describe("a peek at /world changes nothing", () => {
  it("a peek leaves the served record empty, and the page's own first read still dates the move", () => {
    const served: Served = new Map(), heard = new Map<string, number>(), mem = newWorldMemory();
    const first = withVoice(world(), mem, null, T + 0.25, heard, served, true);   // (two peeks, early)
    withVoice(world(), mem, null, T + 0.5, heard, served, true);
    expect(served.size).toBe(0);
    expect(first.agents[0].arrive).toBe(T + 5);                                  // (never served: late by 0)
    const page = withVoice(world(), mem, null, T + 1.5, heard, served);
    expect(page.agents[0].arrive).toBeCloseTo(T + 5 + 1.5);                      // late by its own first serve, as with no peeks
    const after = withVoice(world(), mem, null, T + 2, heard, served, true);
    expect(after.agents[0].arrive).toBeCloseTo(T + 5 + 1.5);                     // (served now: the page's own lateness)
  });
  it("the meetings case, its whole window, read by a page with and without a 4 Hz peek: the same arrivals and actions, frame for frame", () => {
    const pick = (fs: ReturnType<typeof replay>["frames"]) => fs.map((f) => f.w.agents.map((a) => [a.lane, a.arrive, JSON.stringify(a.action)]));
    const plain = replay(MEETINGS, 0, 4, MEETINGS.to, 0.6).frames;
    const peeked = replay(MEETINGS, 0, 4, MEETINGS.to, 0.6, 4).frames;
    expect(plain.some((f) => f.w.agents.some((a) => a.action?.kind === "meeting"))).toBe(true);
    expect(pick(peeked)).toEqual(pick(plain));
    // A BACKSTOP, NOT A MEASURE: two replays of a 7.5-minute case at 4 Hz, every time the fixture's
    // own; 0.9 s alone, past vitest's 5 s default in a loaded fast tier at 76% CPU. No clock to inject: the work is the test
  }, 60_000);
  it("main.ts serves a peek as a peek", () => {
    const src = readFileSync(join(__dirname, "..", "src", "server", "main.ts"), "utf8");
    expect(src).toMatch(/withVoice\(lane\.last!, lane\.mem, v, now, lane\.heard, lane\.served, peek\)/);
  });
});
