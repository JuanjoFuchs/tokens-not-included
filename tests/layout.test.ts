// The renderer's pure geometry: how a wing is cut from its art, and how a floor's labels share their row.
import { describe, expect, it } from "vitest";
import { assignSlots, MOVE_POSES, STAND_IN, stillRow, camOf, followAt, followsOf, frameFloors, bedOf, bestStationLine, blanketOf, bunksFor, FIT_PAD, frameFit, carry, inBody, shoulderOf, fitLines, layoutRow, linesThatFit, meetingSpot, plateH, plateW, pack, queueX, roomPieces, startFloor, startFloors, stationLine, unfix, walkPace, wingNeed, wings, withQueued } from "../src/web/layout";

const covered = (pieces: number[][]) => pieces.reduce((n, [u0, u1]) => n + u1 - u0, 0);

describe("carry: the floors re-lay and nobody jumps", () => {
  const reach = () => 2000;
  it("moves an agent with its floor when a floor appears above it", () => {
    expect(carry({ x: 1200, y: -530, floor: 1 }, ["a", "b"], ["new", "a", "b"], 1000, 1000, 500, reach)).toEqual({ x: 1200, y: -1030, floor: 2 });
  });
  it("keeps its place from the ladder when the building changes width", () => {
    expect(carry({ x: 1200, y: -30, floor: 0 }, ["a"], ["a"], 1000, 700, 500, reach)).toEqual({ x: 900, y: -30, floor: 0 });
  });
  it("leaves it in the same place when the floor under it goes", () => {
    expect(carry({ x: 1200, y: -530, floor: 1 }, ["a", "b", "c"], ["a", "c"], 1000, 1000, 500, reach)).toEqual({ x: 1200, y: -530, floor: 1 });
  });
  it("brings it inside a floor that got narrower", () => {
    expect(carry({ x: 1900, y: -30, floor: 0 }, ["a"], ["a"], 1000, 1000, 500, () => 700).x).toBe(1700);
  });
});

describe("startFloors", () => {
  it("shows every floor when they all get their height", () => {
    expect(startFloors(6, 900)).toBe(6);
  });
  it("shows only as many as stand tall enough in the frame: 19 floors in a 699 px tab is 7", () => {
    expect(startFloors(19, 699)).toBe(7);
  });
  it("gives a floor exactly its minimum when the frame divides evenly", () => {
    expect(startFloors(19, 880)).toBe(10);
    expect(startFloors(19, 879)).toBe(9);
  });
  it("always shows one, however small the frame", () => {
    expect(startFloors(19, 40)).toBe(1);
  });
});

describe("startFloor", () => {
  it("opens on the floors with the most agents at work", () => {
    expect(startFloor([0, 0, 0, 2, 3, 0, 0, 0], 2)).toBe(3);
  });
  it("takes the run that holds the most, not the floor that holds the most", () => {
    expect(startFloor([4, 0, 0, 0, 3, 2, 0, 0], 3)).toBe(3);
  });
  it("opens at the top when nobody is at work", () => {
    expect(startFloor([0, 0, 0, 0, 0], 2)).toBe(0);
  });
  it("keeps to the top of two equal runs", () => {
    expect(startFloor([1, 0, 0, 0, 1], 2)).toBe(0);
  });
  it("can end on the last floor", () => {
    expect(startFloor([0, 0, 0, 0, 5], 2)).toBe(3);
  });
  it("opens at the top when every floor is shown", () => {
    expect(startFloor([0, 0, 1], 3)).toBe(0);
  });
});

describe("roomPieces", () => {
  const SLICES: [number, number][] = [[330, 500], [500, 700], [380, 780], [820, 1030]];
  it("makes a wing exactly as wide as asked, whichever art it's cut from, so every floor ends level", () => {
    for (const s of SLICES) for (const w of [900, 950, 1019, 1020, 1021, 1500, 3987]) {
      const r = roomPieces(1200, 180, s, w);
      expect(r.w).toBe(w);
      expect(covered(r.pieces)).toBe(w);
    }
  });
  it("lays its pieces edge to edge from the shaft", () => {
    const { pieces } = roomPieces(1200, 180, [330, 500], 1400);
    expect(pieces).toEqual([[180, 500, 0], [330, 500, 320], [330, 500, 490], [330, 370, 660], [500, 1200, 700]]);
  });
  it("never shows the art left of the cut, where the pipes run down beside the ladder", () => {
    for (const s of SLICES) for (const w of [900, 1020, 2000]) {
      expect(Math.min(...roomPieces(1200, 180, s, w).pieces.map(([u0]) => u0))).toBe(180);
    }
  });
});

describe("pack: a floor's stations start at the ladder", () => {
  const STATIONS = { first: 300, tail: 150, step: 300 };
  it("needs a wing as wide as its stations at their pitch", () => {
    expect(wingNeed(2, STATIONS)).toBe(1050);
  });
  it("stands the first by the ladder and each next one a pitch further out", () => {
    expect(pack(3, STATIONS)).toEqual([300, 600, 900]);
  });
  it("stands a lone station by the ladder", () => {
    expect(pack(1, STATIONS)).toEqual([300]);
  });
});

describe("queueX: a queue passes over a meeting", () => {
  it("lines up a step apart from its start with no meeting about", () => {
    expect([0, 1, 2].map((k) => queueX(k, 100, 72, 1, []))).toEqual([100, 172, 244]);
  });
  it("skips the spots inside a meeting's span and carries on past it, either way", () => {
    expect([0, 1, 2].map((k) => queueX(k, 100, 72, 1, [{ lo: 150, hi: 400 }]))).toEqual([100, 400, 472]);
    expect([0, 1].map((k) => queueX(k, 1000, 72, -1, [{ lo: 700, hi: 950 }]))).toEqual([1000, 700]);
  });
});

describe("assignSlots: each station keeps its place, no wing runs empty", () => {
  it("lays a new floor out from the ladder, right then left", () => {
    expect(wings(assignSlots([], ["a", "b", "c", "d", "e"]))).toEqual({ right: ["a", "c", "e"], left: ["b", "d"] });
  });
  it("keeps every station in its slot when one arrives", () => {
    expect(assignSlots(["a", "b", "c", "d", "e"], ["f", "a", "b", "c", "d", "e"])).toEqual(["a", "b", "c", "d", "e", "f"]);
  });
  it("closes the gap a station leaves, the others keeping their order", () => {
    expect(wings(assignSlots(["a", "b", "c", "d", "e", "f"], ["a", "b", "d", "e", "f"]))).toEqual({ right: ["a", "e"], left: ["b", "d", "f"] });
  });
  it("moves the outermost of a wing two heavier to the far end of the other", () => {
    expect(wings(assignSlots(["a", "b", "c", "d", "e"], ["a", "c", "d", "e"]))).toEqual({ right: ["a", "c"], left: ["d", "e"] });
  });
  it("puts a newcomer in the lighter wing's free slot nearest the ladder", () => {
    expect(wings(assignSlots(["a", null, "c", "d", null, "e"], ["a", "c", "d", "e", "g", "h"]))).toEqual({ right: ["a", "c", "g"], left: ["h", "d", "e"] });
  });
  it("a newcomer never pushes a station out: a gap closes when it opens, so the new one goes at the end", () => {
    const closed = assignSlots(["a", "b", "c", "d", "e", "f"], ["a", "b", "d", "e", "f"]);
    const next = assignSlots(closed, ["a", "b", "d", "e", "f", "g"]);
    closed.forEach((k, i) => { if (k) expect(next[i]).toBe(k); });
  });

  // JJ: "manifestation is being used while the agent is on it yes it should stay there But as soon as the agent
  // finishes with it, it can move closer to the ladder, right? I would assume because there's a space."
  const slots = ["a", "b", "c", "d", "e", "f"], without = (k: string) => slots.filter((x) => x !== k);
  it("a station in use stays where it is when a nearer one goes, leaving the space", () => {
    expect(wings(assignSlots(slots, without("c"), new Set(["e"])))).toEqual({ right: ["a", null, "e"], left: ["b", "d", "f"] });
  });
  it("and moves toward the ladder once it's free", () => {
    const held = assignSlots(slots, without("c"), new Set(["e"]));
    expect(wings(assignSlots(held, without("c")))).toEqual({ right: ["a", "e"], left: ["b", "d", "f"] });
  });
  it("nothing passes a station in use: the one behind it waits its turn", () => {
    const seven = ["a", "b", "c", "d", "e", "f", "g"], list = seven.filter((x) => x !== "c");
    expect(wings(assignSlots(seven, list, new Set(["e"]))).right).toEqual(["a", null, "e", "g"]);
  });
  it("a station that isn't in use still closes up", () => {
    expect(wings(assignSlots(slots, without("c"), new Set(["a"])))).toEqual({ right: ["a", "e"], left: ["b", "d", "f"] });
  });
  it("a station in use doesn't cross to the other wing: the outermost free one crosses instead", () => {
    const s = assignSlots(["a", "b", "c", "d", "e"], ["a", "c", "d", "e"], new Set(["e"]));
    expect(wings(s).right).toContain("e");
    expect(wings(s).left).toContain("c");
  });
  it("every station in use: nothing can cross, and it ends", () => {
    const all = new Set(["a", "c", "e", "d"]);
    expect(wings(assignSlots(["a", "b", "c", "d", "e"], ["a", "c", "d", "e"], all))).toEqual({ right: ["a", "c", "e"], left: [null, "d"] });
  });
  it("a newcomer can take the space a station in use has left", () => {
    expect(wings(assignSlots(["a", "b", null, "d", "e"], ["a", "b", "d", "e", "g"], new Set(["e"])))).toEqual({ right: ["a", "g", "e"], left: ["b", "d"] });
  });
});

// JJ: "the most recent you know machines slash artifacts should appear closest to the ladder and the rest
// should, you know, slide" · "Frequency and recency, maybe." The list comes most wanted first (the world's frecency).
describe("assignSlots with a band: the most wanted stand nearest the ladder", () => {
  // (ten laid out: right a c e g i, left b d f h j; the band is a, c and b, d)
  const ten = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];
  /** `ten` with these first, in this order, and the rest after in theirs. */
  const first = (...ks: string[]) => [...ks, ...ten.filter((x) => !ks.includes(x))];
  it("a newcomer the list puts first goes in the band, not at the far end, and the rest slide out one", () => {
    // the right wing's band is two it still wants, a and c; the left's d it no longer does, so k goes there and d slides
    const s = assignSlots(ten, first("k", "a", "b", "c"), new Set(), 4);
    expect(wings(s)).toEqual({ right: ["a", "c", "e", "g", "i"], left: ["b", "k", "d", "f", "h", "j"] });
  });
  it("without a band, the same newcomer goes to the far end, as before", () => {
    expect(wings(assignSlots(ten, ["k", ...ten])).right.at(-1)).toBe("k");
  });
  it("the band's own wanted ones hold their slots: a third coming in takes the other wing rather than push one out", () => {
    // h and j already in the left wing's band; b, which the list also wants, comes in on the right
    const s = assignSlots(["a", "h", "c", "j", "e", "b", "g", "d", "i", "f"], ["h", "j", "b", "a", "c", "d", "e", "f", "g", "i"], new Set(), 4);
    expect(wings(s).left.slice(0, 2)).toEqual(["h", "j"]);
    expect(wings(s).right.slice(0, 2).sort()).toEqual(["a", "b"]);
  });
  it("one touched again that sits far out comes into its wing's band once free, the ones between sliding out", () => {
    const s = assignSlots(ten, first("i", "a", "b", "d"), new Set(), 4);
    expect(wings(s)).toEqual({ right: ["a", "i", "c", "e", "g"], left: ["b", "d", "f", "h", "j"] });
  });
  it("in use, it holds still until free", () => {
    expect(assignSlots(ten, first("i", "a", "b", "d"), new Set(["i"]), 4)).toEqual(ten);
  });
  it("nothing slides past a station in use: with one in use between, it stays out until that's free", () => {
    expect(assignSlots(ten, first("i", "a", "b", "d"), new Set(["e"]), 4)).toEqual(ten);
  });
  it("one in the band slides out for it, but not while it's in use: then the one coming in waits", () => {
    expect(wings(assignSlots(ten, first("i", "b", "c", "d"), new Set(), 4)).right).toEqual(["i", "c", "a", "e", "g"]);
    expect(wings(assignSlots(ten, first("i", "b", "c", "d"), new Set(["a"]), 4)).right).toEqual(["a", "c", "e", "g", "i"]);
  });
  it("two an agent goes back and forth between never swap: both in the band, neither moves", () => {
    let s = assignSlots(ten, first("h", "j", "a", "b"), new Set(), 4);
    const settled = s;
    for (const k of ["j", "h", "j", "h", "j"]) {
      s = assignSlots(s, first(k, k === "h" ? "j" : "h", "a", "b"), new Set(), 4);
      expect(s).toEqual(settled);
    }
    for (const k of ["h", "j", "a", "b"]) expect(s.indexOf(k) >> 1).toBeLessThan(2);
  });
  it("one already in the band keeps its slot when it becomes the most wanted", () => {
    expect(assignSlots(ten, first("c", "a", "b", "d"), new Set(), 4)).toEqual(ten);
  });
});

describe("fitLines", () => {
  it("leaves a name that fits alone", () => {
    expect(fitLines("REFERENCE", 14)).toEqual(["REFERENCE"]);
  });
  it("breaks at a word, not through it", () => {
    expect(fitLines("REGIONAL PLANS STYLE GUIDE", 14)).toEqual(["REGIONAL PLANS", "STYLE GUIDE"]);
    expect(fitLines("tokens-not-included", 14)).toEqual(["tokens-not-", "included"]);
  });
  it("cuts a word with no break in it where the line ends", () => {
    expect(fitLines("ABCDEFGHIJ", 4)).toEqual(["ABCD", "EFGH", "IJ"]);
  });
  it("ends in … when the lines run out", () => {
    expect(fitLines("REGIONAL PLANS STYLE GUIDE", 11, 1)).toEqual(["REGIONAL P…"]);
    expect(fitLines("REGIONAL PLANS STYLE GUIDE", 9, 2)).toEqual(["REGIONAL", "PLANS ST…"]);
  });
});

describe("linesThatFit", () => {
  it("counts the lines a plate can have in the space over a station", () => {
    expect(linesThatFit(100, 34)).toBe(3);
    expect(linesThatFit(60, 34)).toBe(2);
    expect(linesThatFit(30, 34)).toBe(1);
  });
  it("is none when one line won't go", () => {
    expect(linesThatFit(20, 34)).toBe(0);
  });
  it("never stands taller than the space it was given", () => {
    for (const band of [30, 60, 90, 100, 140]) for (const line of [34, 60, 100]) {
      const n = linesThatFit(band, line);
      if (n) expect(plateH(n, line)).toBeLessThanOrEqual(band);
    }
  });
});

describe("stationLine", () => {
  const WALLS = [92, 94, 120];   // what the real art leaves over its tallest and shortest stations
  it("shows names in Command Bridge's 1280 x 642 frame, in the wall and over no station", () => {
    const line = stationLine(0.116, 20, WALLS);
    expect(line * 0.116).toBeGreaterThanOrEqual(12);
    expect(plateH(1, line)).toBeLessThanOrEqual(92);
  });
  it("keeps the world size when zoomed in", () => {
    expect(stationLine(1, 20, WALLS)).toBe(34);
  });
  it("hides them when even the whole wall is a smear", () => {
    expect(stationLine(0.06, 20, WALLS)).toBe(0);
  });
  it("takes the smaller size that wraps when the bigger one cuts names", () => {
    const one = stationLine(0.3, 20, WALLS), two = stationLine(0.3, 20, WALLS, 2);
    expect(two).toBeLessThan(one);
    expect(bestStationLine(0.3, 20, WALLS, (l) => (l === one ? 12 : 0))).toBe(two);
  });
  it("drops to the smallest readable size when two lines can't fit the wall but more characters would help", () => {
    const k = 0.139, line = bestStationLine(k, 20, WALLS, (l) => (l * k > 12.5 ? 13 : 0));
    expect(line * k).toBeCloseTo(12);
  });
  it("keeps the bigger size when wrapping saves nothing", () => {
    expect(bestStationLine(0.3, 20, WALLS, () => 3)).toBe(stationLine(0.3, 20, WALLS));
  });
  it("never picks an unreadable size to save a name", () => {
    expect(bestStationLine(0.116, 20, WALLS, (l) => (l >= 100 ? 9 : 0))).toBe(stationLine(0.116, 20, WALLS));
  });
});

describe("withQueued: a walk and the one queued behind it at one pace (found at 1.3-1.4x at the end)", () => {
  // a case as the page measured it: home 3,200 units in 2.92 s, then `python` 2,100 units due 1.42 s after
  it("a queued walk due sooner than this one's pace would make it: both ways, up to its time", () => {
    expect(withQueued(3200, 2.92, 2100, 4.34)).toEqual([5300, 4.34]);
  });
  it("so the second leg goes no faster than the first", () => {
    const [way, left] = withQueued(3200, 2.92, 2100, 4.34), pace = way / left!;
    const firstTakes = 3200 / pace;
    expect(2100 / (4.34 - firstTakes)).toBeCloseTo(pace, 6);
  });
  it("a queued walk with time to spare: this walk on its own", () => {
    expect(withQueued(3200, 2.92, 1000, 6)).toEqual([3200, 2.92]);
  });
  it("nothing queued, or untimed, or past its time: this walk on its own", () => {
    expect(withQueued(3200, 2.92, 0, 4)).toEqual([3200, 2.92]);
    expect(withQueued(3200, 2.92, 2100, null)).toEqual([3200, 2.92]);
    expect(withQueued(3200, 2.92, 2100, -1)).toEqual([3200, 2.92]);
  });
  it("this walk untimed, the queued one timed: both, up to its time", () => {
    expect(withQueued(3200, null, 2100, 4)).toEqual([5300, 4]);
  });
});

describe("walkPace: a slow frame doesn't decide (a case: 578 units, its clip hurried it, 0.05 s left, a 0.16 s frame: own run, +0.54 s)", () => {
  const RUN = 1020;
  it("a walk with its time still running is timed, whatever the frame", () => {
    expect(walkPace(null, 578, 0.05, RUN, false)).toBe(4 * RUN);
    expect(walkPace(null, 578, 0.2, RUN, false)).toBeCloseTo(2890, 6);
  });
  // Found: 3 of 10 late at +0.56 to +0.61 s, set off 0.02-0.04 s before its time: a line in front of no time left
  // only moves the race. A walk that sets off as its time runs out takes the world's own hurried window, 0.25 s
  it("a time just up, or a hair from it, takes the hurried window, never under its run", () => {
    expect(walkPace(null, 578, 0.02, RUN, false)).toBeCloseTo(2312, 6);
    expect(walkPace(null, 578, 0, RUN, false)).toBeCloseTo(2312, 6);
    expect(walkPace(null, 578, -0.2, RUN, false)).toBeCloseTo(2312, 6);
    expect(walkPace(null, 100, 0.01, RUN, false)).toBe(RUN);
    expect(walkPace(null, 9000, 0.01, RUN, false)).toBe(4 * RUN);
  });
  it("a time long past is no time: its own run", () => {
    expect(walkPace(null, 578, -0.3, RUN, false)).toBe(RUN);
    expect(walkPace(null, 578, null, RUN, false)).toBe(RUN);
  });
  it("set once: a walk under way keeps its pace as its time runs out", () => {
    expect(walkPace(1000, 300, 0.01, RUN, false)).toBe(1000);
    expect(walkPace(1000, 300, -0.1, RUN, false)).toBe(1000);
  });
});

describe("walkPace: one steady pace per walk", () => {
  const RUN = 1020;
  it("walks one the world hurried before it set off at the pace that meets its time, up to four times the run", () => {
    // a briefer's walk back, as measured: 3,245 units in 0.96 s
    expect(walkPace(null, 3245, 0.96, RUN,false)).toBeCloseTo(3245 / 0.96, 6);
    expect(walkPace(null, 9000, 0.96, RUN,false)).toBe(4 * RUN);
  });
  it("keeps that pace to the end while it makes its time, so nothing bursts at the end", () => {
    const p = walkPace(null, 3245, 0.96, RUN,false);
    expect(walkPace(p, 3245 * 0.2, 0.96 * 0.2, RUN,true)).toBe(p);
  });
  it("walks its own run with no time, four times it with its clip on", () => {
    expect(walkPace(null, 500, null, RUN,false)).toBe(RUN);
    expect(walkPace(null, 500, null, RUN,true)).toBe(4 * RUN);
  });
});

describe("meetingSpot", () => {
  const first = { x: 100 }, later = { x: 900 };
  it("doesn't choose while the host is on its way", () => {
    expect(meetingSpot(new Map(), "a|b", true, () => first)).toBeNull();
  });
  it("sends the walker to one spot for the whole meeting, whatever comes after", () => {
    const fixed = new Map();
    meetingSpot(fixed, "a|b", false, () => first);
    expect(meetingSpot(fixed, "a|b", false, () => later)).toBe(first);
    expect(meetingSpot(fixed, "a|b", true, () => later)).toBe(first);
  });
  it("chooses again at once when the floors moved its spot mid-meeting, though the host is stepping to its re-laid seat", () => {
    const fixed = new Map<string, { x: number } | null>();
    meetingSpot(fixed, "a|b", false, () => first);
    unfix(fixed);
    expect(meetingSpot(fixed, "a|b", true, () => later)).toBe(later);
    // ...and a new meeting still waits for its host
    expect(meetingSpot(fixed, "c|d", true, () => later)).toBeNull();
  });
  it("gives each meeting its own", () => {
    const fixed = new Map();
    meetingSpot(fixed, "a|b", false, () => first);
    expect(meetingSpot(fixed, "c|d", false, () => later)).toBe(later);
  });
});

describe("layoutRow", () => {
  const row = { x0: 0, x1: 3000, line: 40, gap: 12 };
  const item = (id: string, x: number, text: string, rank = 1, maxLines = 1) => ({ id, x, text, rank, maxLines });
  it("shows a whole name when the row has room", () => {
    expect(layoutRow([item("a", 300, "MEETING")], row).get("a")).toEqual(["MEETING"]);
  });
  it("keeps a name of any length whole when the row has room, at any size", () => {
    for (let n = 1; n <= 21; n++) for (let line = 20; line < 130; line += 7) {
      const text = "m".repeat(n);
      expect(layoutRow([item("a", 1500, text)], { ...row, line }).get("a")).toEqual([text]);
    }
  });
  it("shortens two close neighbours, each by its own …", () => {
    const out = layoutRow([item("a", 300, "REGIONAL PLANS STYLE GUIDE"), item("b", 600, "REFERENCE GUIDE NOTES")], { ...row, line: 60 });
    expect(out.get("a")![0]).toMatch(/…$/);
    expect(out.get("b")![0]).toMatch(/…$/);
  });
  it("lets a short name leave its room to a long neighbour", () => {
    const out = layoutRow([item("a", 300, "LOG"), item("b", 600, "REGIONAL PLANS STYLE GUIDE")], { ...row, line: 40 });
    expect(out.get("a")).toEqual(["LOG"]);
    expect(out.get("b")![0].length).toBeGreaterThan(11);
  });
  it("hides the lowest-ranked name when there's no room for a readable one", () => {
    const out = layoutRow([item("touched", 300, "REFERENCE", 0), item("lit", 400, "PROJECT NOTES", 5)], { ...row, line: 60 });
    expect(out.get("touched")).toEqual(["REFERENCE"]);
    expect(out.has("lit")).toBe(false);
  });
  it("hides a name squeezed against the row's end", () => {
    expect(layoutRow([item("a", 20, "REFERENCE")], { ...row, line: 60 }).has("a")).toBe(false);
  });
  it("wraps onto the lines it's allowed", () => {
    expect(layoutRow([item("a", 300, "REGIONAL PLANS STYLE GUIDE", 1, 3)], { ...row, x1: 600, x0: 0, line: 34 }).get("a")).toEqual(["REGIONAL PLANS STYLE", "GUIDE"]);
  });
  it("never lets two plates touch, nor one leave the row, at any zoom or crowding", () => {
    let seed = 12345;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const NAMES = ["LOG", "MEETING", "REFERENCE", "REGIONAL PLANS STYLE GUIDE", "examples-ledger-reconciliation.ts", "x", "behaviour.py"];
    for (let run = 0; run < 400; run++) {
      const line = 20 + rnd(110), n = 1 + rnd(7);
      const items = Array.from({ length: n }, (_, i) => item(String(i), 150 + i * 300, NAMES[rnd(NAMES.length)], rnd(9)));
      const o = { x0: 0, x1: 150 + n * 300, line, gap: 12 };
      const out = layoutRow(items, o);
      const shown = items.filter((i) => out.has(i.id)).map((i) => {
        const half = plateW(Math.max(...out.get(i.id)!.map((s) => s.length)), line) / 2;
        return [i.x - half, i.x + half];
      });
      for (let i = 0; i < shown.length; i++) {
        expect(shown[i][0]).toBeGreaterThanOrEqual(o.x0 - 1e-6);
        expect(shown[i][1]).toBeLessThanOrEqual(o.x1 + 1e-6);
        if (i) expect(shown[i][0] - shown[i - 1][1]).toBeGreaterThanOrEqual(o.gap - 1e-6);
      }
    }
  });
});

describe("bunks three high (JJ: \"I think we should drop to three\")", () => {
  it("puts the fourth bed in the second bunk, on its floor tier", () => {
    expect(bedOf(3)).toEqual({ bunk: 1, tier: 0 });
  });
  it("fills a bunk floor, middle, top", () => {
    expect([0, 1, 2].map((i) => bedOf(i))).toEqual([{ bunk: 0, tier: 0 }, { bunk: 0, tier: 1 }, { bunk: 0, tier: 2 }]);
  });
  it("needs eight bunks for a roster of 23, and two for four beds", () => {
    expect([bunksFor(23), bunksFor(4), bunksFor(3), bunksFor(0)]).toEqual([8, 2, 1, 1]);
  });
});

describe("shoulderOf: where a sleeper's head meets its body, by its suit", () => {
  // 100 x 60, lying head left: a skin-coloured head (cols 10-39, rows 10-49) with brown hair over the shoulder (cols 40-54,
  // rows 10 to 24), on a blue suit from col 40 (its top row 20) to col 94, rows 20-55; an arm of the suit under the head (rows
  // 50-55 from col 10)
  const W = 100, H = 60, img = new Uint8Array(W * H * 4);
  const paint = (x0: number, x1: number, y0: number, y1: number, rgb: number[]) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) img.set([...rgb, 255], (y * W + x) * 4);
  };
  paint(40, 95, 20, 56, [40, 70, 220]); paint(10, 40, 50, 56, [40, 70, 220]);
  paint(10, 40, 10, 50, [240, 200, 160]); paint(40, 55, 10, 25, [120, 70, 30]);
  it("finds the suit's first column above the arm, and the shoulder's top past the hair over it", () => {
    // (the hair hides the suit's top to row 25 in cols 40-54; past it, at col 55, the shoulder shows its top, row 20)
    expect(shoulderOf(img, W, H)).toEqual({ x: 40, y: 20 });
  });
  it("puts the hair over the shoulder outside the body, and the shoulder in it", () => {
    const s = shoulderOf(img, W, H)!;
    expect([inBody(s, 45, 15), inBody(s, 45, 30)]).toEqual([false, true]);
  });
  it("gives up on a figure with no suit to tell apart", () => {
    const grey = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) grey.set([128, 128, 128, 255], i * 4);
    expect(shoulderOf(grey, W, H)).toBeNull();
  });
});

describe("blanketOf: a sleeper's blanket per breathing frame", () => {
  // a figure lying head left in a 40 x 20 cell: a head (rows 2-11, cols 2-11) on a body (rows 9-19, cols 12-37) whose
  // chest rises by a row on the second frame
  const W = 40, H = 20;
  const figure = (chest: number) => {
    const a = new Uint8Array(W * H);
    for (let y = 2; y < 12; y++) for (let x = 2; x < 12; x++) a[y * W + x] = 255;
    for (let x = 12; x < 38; x++) for (let y = x < 25 ? chest : 12; y < H; y++) a[y * W + x] = 255;
    return a;
  };
  const frames = [figure(9), figure(8)];
  const { neck, tops } = blanketOf(frames, W, H, 2);
  it("finds the neck where the head ends", () => {
    expect(neck).toBe(12);
  });
  it("covers every body pixel of every frame, with the margin above it", () => {
    for (const [f, a] of frames.entries())
      for (let y = 0; y < H; y++) for (let x = 12; x < 38; x++) if (a[y * W + x]) expect(tops[f][x]).toBeLessThanOrEqual(y - 2);
  });
  it("still covers every body pixel draped, and fills the step at the waist", () => {
    const soft = blanketOf(frames, W, H, 2, 6).tops;
    for (const [f, a] of frames.entries())
      for (let y = 0; y < H; y++) for (let x = 12; x < 38; x++) if (a[y * W + x]) expect(soft[f][x]).toBeLessThanOrEqual(y - 2);
    expect(soft[0][27]).toBeLessThan(tops[0][27]);
  });
  it("leaves the head out", () => {
    expect(tops[0][5]).toBe(H);
  });
  it("rises with the chest", () => {
    expect([tops[0][18], tops[1][18]]).toEqual([7, 6]);
  });
});

// a generic worker's still row (found: in a meeting, two generic workers stood with their backs
// turned, on the fix row's first frame; JJ: "[the worker] still talks in a running position")
describe("stillRow: the still atlas row a pose draws", () => {
  const generic = (r: string) => ["fix", "hammer", "lever", "rummage", "handup", "sleep", "coffee", "walk"].includes(r);
  it("a generic worker's meeting stand holds the walk row's first frame, side-on, never the fix row's back", () => {
    expect(stillRow("stand", generic, true)).toEqual({ row: "walk", still: true });
  });
  it("talk, nod, radio and think too, held still", () => {
    for (const p of ["talk", "nod", "radio_talk", "radio_listen", "think"]) {
      expect(STAND_IN.has(p)).toBe(true);
      expect(stillRow(p, generic, STAND_IN.has(p))).toEqual({ row: "walk", still: true });
    }
  });
  it("a station's action keeps its own animated row", () => {
    expect(stillRow("hammer", generic, false)).toEqual({ row: "hammer", still: false });
    expect(stillRow("vwrite", generic, false)).toEqual({ row: "fix", still: false });
  });
  // AN AGENT ON THE MOVE IS NEVER DRAWN AT WORK (JJ: "I don't know which agent was climbing the stairs while
  // hammering"): the page draws a climb or a walk from the move atlas; while that atlas isn't there (not loaded yet, or a
  // load that timed out to null), the still atlas draws it, and a climb that atlas has no row for fell back to the fix row,
  // a wrench swung on the ladder. A move falls back to a move: the walk row
  it("a climb drawn from the still atlas is the walk row, never a work row", () => {
    expect(stillRow("climb", generic, false)).toEqual({ row: "walk", still: false });
    expect(stillRow("walk", generic, false)).toEqual({ row: "walk", still: false });
  });
  it("no move falls to a work row, whichever rows the atlas lacks", () => {
    const work = new Set(["fix", "hammer", "lever", "rummage", "read", "draw", "aim", "crank", "post", "photograph"]);
    const only = (rows: string[]) => (r: string) => rows.includes(r);
    for (const atlas of [generic, only(["fix", "walk"]), only(["walk"])])
      for (const p of MOVE_POSES) {
        const { row } = stillRow(p, atlas, false);
        expect(work.has(row), `${p} drew ${row}`).toBe(false);
        expect(row).toBe("walk");
      }
    expect([...MOVE_POSES].sort()).toEqual(["climb", "run", "walk"]);
  });
});

// a film's camera (JJ's preview: the whole building in frame, the agents small; the answer: frame one floor)
describe("a shot's camera on some floors", () => {
  it("reads the floors and the wing off the url, and nothing without &cam=", () => {
    expect(camOf("?agents=x&shot=5&cam=%24%20git,shop&camside=right")).toEqual({ floors: ["$ git", "shop"], side: "right" });
    expect(camOf("?cam=cafe&camside=up")).toEqual({ floors: ["cafe"], side: null });
    expect(camOf("?shot=5")).toBeNull();
    expect(camOf("?cam=")).toBeNull();
  });
  it("fits the run of floors named, top to bottom, in the span given", () => {
    // two floors whose tops are 0 and -400, rooms 420 tall: 0 + 20 down to -820 - 20; 1000 wide plus 20 a side
    const v = frameFloors([0, -400], 420, 0, 1000, 1280, 720, 20);
    expect(v.cy).toBeCloseTo(-410, 9);
    expect(v.cx).toBe(500);
    expect(v.k).toBeCloseTo(Math.min(1280 / 1040, 720 / 860), 12);
  });
  it("one floor alone fills far more of the screen than the building does", () => {
    const one = frameFloors([-800], 420, 1000, 2000, 1280, 720), all = frameFloors([0, -4000], 420, 0, 2000, 1280, 720);
    expect(one.k / all.k).toBeGreaterThan(2.5);
  });
});

// JJ: "the camera follows the agent the same way as in Command Bridge" · "follow a couple of agents"
describe("a shot's follow camera", () => {
  it("reads whom to follow from when, in time order, and nothing without &follow=", () => {
    expect(followsOf("?shot=20&follow=vega@12,rigel@7")).toEqual([{ lane: "rigel", at: 7 }, { lane: "vega", at: 12 }]);
    expect(followsOf("?follow=rigel")).toEqual([{ lane: "rigel", at: 0 }]);
    expect(followsOf("?follow=rigel@x")).toEqual([]);
    expect(followsOf("?shot=20")).toEqual([]);
  });
  it("follows nobody before the first time, then each from its own", () => {
    const fs = followsOf("?follow=rigel@7,vega@12");
    expect([0, 6.9, 7, 11.99, 12, 30].map((t) => followAt(fs, t))).toEqual([null, null, "rigel", "rigel", "vega", "vega"]);
  });
});

// A STAGED SCENE FILLS ITS FRAME (JJ: the story's buttons "over some weird green
// background"; "the size of the colony fits or describes the ratio of the resolution we're aiming for")
describe("frameFit", () => {
  const geo = { step: 389, rh: 435, shaft: 78 }, hd = { w: 1920, h: 1080 };
  const ratio = (wing: number, floors: number) => (2 * wing + geo.shaft) / ((floors - 1) * geo.step + geo.rh);
  it("live: the wings the stations want, and the pad round the building", () => {
    expect(frameFit(false, 1050, 5, hd, geo)).toEqual({ wing: 1050, pad: FIT_PAD });
  });
  it("staged: no pad, and wings stretched until the building has the frame's ratio, to the pixel", () => {
    for (const [wing, floors] of [[900, 4], [1050, 5], [1650, 5], [900, 7]]) {
      const f = frameFit(true, wing, floors, hd, geo);
      expect(f.pad).toBe(0);
      expect(f.wing).toBeGreaterThan(wing);
      expect(ratio(f.wing, floors)).toBeGreaterThanOrEqual(16 / 9);
      // (one more unit of wing is under a pixel across a 1920 frame)
      expect(ratio(f.wing - 1, floors)).toBeLessThan(16 / 9);
    }
  });
  it("staged: a building already wider than the frame keeps its wings", () => {
    expect(frameFit(true, 2000, 4, hd, geo)).toEqual({ wing: 2000, pad: 0 });
  });
  it("staged with no frame yet (a page not yet sized): as live", () => {
    expect(frameFit(true, 900, 4, { w: 0, h: 0 }, geo)).toEqual({ wing: 900, pad: FIT_PAD });
  });
});
