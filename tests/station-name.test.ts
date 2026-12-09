// THE NAME OF THE STATION THE FOLLOWED AGENT IS AT IS ALWAYS SHOWN (the owner: "whenever a focused agent is interacting
// with a file ... Or with a station, the name of the station should be visible right now, it is not."). On a narrow view
// (a phone, or the page in a narrow pane) a station's name showed only for a few seconds after a tap near it; the
// followed agent's own tag was let through that rule, its station's name never was, so the agent stood named at a thing
// with no name. And on any view a crowded row hid the least important names first, by a rank that knew nothing of who is
// followed.
// AND EVERY AGENT AT WORK AT A STATION, FOLLOWED OR NOT, ON ANY VIEW (the owner: "Whenever an agent is working on a
// station ... the agent label and the station label should be visible" · "even if the agent is not selected" · "and it
// should be at its font size" · "phone should be similar behavior to desktop."): its tag shows, and so does its station's name, laid out before the rest of its row and,
// where it still can't be, whole over its station. The rules are layout's (`stationName`, `workedAt`, `labelShown`,
// `tipKeys`); the page reads them (colony.ts placeLabels, placeStations, placeTips).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { labelShown, standsAt, stationName, tipKeys, tipLine, workedAt } from "../src/web/layout";

const base = { narrow: false, revealed: false, followedAt: false, worked: false, touched: false, fromLadder: 400 };

describe("whether a station's name is asked for this frame", () => {
  it("on a narrow view: not by itself, after a tap near it, whenever the followed agent is at it, and whenever an agent works at it", () => {
    expect(stationName({ ...base, narrow: true }).asked).toBe(false);
    expect(stationName({ ...base, narrow: true, touched: true }).asked).toBe(false);
    expect(stationName({ ...base, narrow: true, revealed: true }).asked).toBe(true);
    expect(stationName({ ...base, narrow: true, followedAt: true }).asked).toBe(true);
    expect(stationName({ ...base, narrow: true, worked: true }).asked).toBe(true);
  });
  it("on a wide view: every one", () => {
    expect(stationName(base).asked).toBe(true);
    expect(stationName({ ...base, followedAt: true }).asked).toBe(true);
    expect(stationName({ ...base, worked: true }).asked).toBe(true);
  });
});

// ON ARRIVAL, NOT ON THE WAY (the owner's words are "interacting with a station"): the world names an agent's place from
// the start of its trip, so a name shown by that place stood over a station the agent was still walking to
describe("the station an agent stands at", () => {
  it("the one it arrived at, while it stands there", () => {
    expect(standsAt({ arrived: "shop|o|a.ts", walking: false, walkFor: "shop|o|a.ts" })).toBe("shop|o|a.ts");
  });
  it("none while it walks to another: not the one it left, not the one it is going to", () => {
    expect(standsAt({ arrived: "shop|o|a.ts", walking: true, walkFor: "shop|o|b.ts" })).toBeNull();
  });
  it("still that one through a step to another seat at the same station", () => {
    expect(standsAt({ arrived: "shop|o|a.ts", walking: true, walkFor: "shop|o|a.ts" })).toBe("shop|o|a.ts");
  });
  it("none before it has arrived anywhere, or at a meeting's spot", () => {
    expect(standsAt({ arrived: null, walking: false, walkFor: null })).toBeNull();
    expect(standsAt({ arrived: null, walking: true, walkFor: "shop|o|a.ts" })).toBeNull();
  });
});

describe("where agents work now", () => {
  const stations = [{ key: "shop|o|a.ts", workedBy: ["vega"] }, { key: "shop|o|b.ts", workedBy: [] }, { key: "shop|o|c.ts", workedBy: ["rigel"] }];
  it("an agent the world names at work at a station, standing there, and that station", () => {
    const w = workedAt(stations, [{ lane: "vega", at: "shop|o|a.ts" }, { lane: "rigel", at: null }]);
    expect([[...w.stations], [...w.lanes]]).toEqual([["shop|o|a.ts"], ["vega"]]);
  });
  it("not one standing where nobody works, nor one the world names at work that is still drawn walking there", () => {
    const w = workedAt(stations, [{ lane: "vega", at: "shop|o|b.ts" }, { lane: "rigel", at: null }]);
    expect([[...w.stations], [...w.lanes]]).toEqual([[], []]);
  });
  // (a bystander: the world's working is per agent, so one only standing beside the worker gets no tag the owner didn't
  // ask for)
  it("not an agent only standing beside the one who works there, at the same station", () => {
    const w = workedAt(stations, [{ lane: "vega", at: "shop|o|a.ts" }, { lane: "deneb", at: "shop|o|a.ts" }]);
    expect([[...w.stations], [...w.lanes]]).toEqual([["shop|o|a.ts"], ["vega"]]);
  });
});

describe("an agent's tag", () => {
  const tag = { kind: "worker" as const, narrow: false, followed: false, revealed: false, hovered: false, linePx: 20 };
  it("shows while it works at a station, selected or not", () => {
    expect(labelShown(tag)).toBe(false);
    expect(labelShown({ ...tag, working: true })).toBe(true);
  });
  it("on a narrow view too, as on a wide one", () => {
    expect(labelShown({ ...tag, narrow: true })).toBe(false);
    expect(labelShown({ ...tag, narrow: true, working: true })).toBe(true);
  });
});

describe("which name gives way first in a crowded row", () => {
  it("the followed agent's station first, then a tapped one, one an agent works at, one somebody is at, the rest", () => {
    const rank = (o: object) => stationName({ ...base, ...o }).rank;
    const order = [rank({ followedAt: true, fromLadder: 3000 }), rank({ revealed: true, fromLadder: 3000 }), rank({ worked: true, fromLadder: 3000 }),
      rank({ touched: true, fromLadder: 3000 }), rank({ fromLadder: 0 })];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(new Set(order).size).toBe(5);
  });
  it("among equals, the one nearer the ladder", () => {
    expect(stationName({ ...base, fromLadder: 100 }).rank).toBeLessThan(stationName({ ...base, fromLadder: 900 }).rank);
  });
});

describe("the names shown whole over their stations, each whose plate is cut or could not be laid out", () => {
  const cut = (keys: string[]) => (k: string) => keys.includes(k);
  it("the station under the pointer, then the followed agent's, then each one worked at, each once", () => {
    expect(tipKeys("a", "b", ["c", "b", "d"], cut(["a", "b", "c", "d"]))).toEqual(["a", "b", "c", "d"]);
  });
  it("only those cut: the pointer's showing whole leaves the followed agent's and the worked ones", () => {
    expect(tipKeys("a", "b", ["c"], cut(["b", "c"]))).toEqual(["b", "c"]);
    expect(tipKeys(null, null, ["c", "d"], cut(["d"]))).toEqual(["d"]);
  });
  it("none when all show whole, or nothing is pointed at, followed or worked at", () => {
    expect(tipKeys("a", "b", ["c"], cut([]))).toEqual([]);
    expect(tipKeys(null, null, [], cut(["a"]))).toEqual([]);
  });
});

// AT ITS FONT SIZE (the owner: "and it should be at its font size"): a worked station's whole name over it is a station
// title, so it takes the titles' shared line, not a size of its own
describe("a whole-name tip's size", () => {
  it("a worked station's: the station titles' line this frame", () => {
    expect(tipLine(true, 21, 34)).toBe(21);
    expect(tipLine(true, 48, 34)).toBe(48);
  });
  it("with the titles too small to show (no line), the tip's own grown line", () => {
    expect(tipLine(true, 0, 34)).toBe(34);
  });
  it("the hovered or followed station's keeps its own grown line, so a name asked for whole reads whole", () => {
    expect(tipLine(false, 21, 34)).toBe(34);
  });
});

describe("the page reads them from layout, with where each agent stands", () => {
  const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
  it("placeStations asks stationName for each station, the followed agent's place its `followedAt`, the worked ones `worked`", () => {
    expect(src).toContain("const fo = followLane ? workers.get(followLane) : null;");
    expect(src).toContain("const followedAt = fo ? standsAt({ arrived: fo.arrPlace ?? null, walking: fo.path.length > 0, walkFor: fo.forPlace ?? null }) : null;");
    // (where it arrived is kept by the walk's own end, the place that walk was for, and by a first sight: nowhere else)
    expect(src.match(/o\.arrPlace = [^;]+;/g)).toEqual(["o.arrPlace = o.place;", "o.arrPlace = o.meet ? null : o.forPlace ?? null;"]);
    expect(src).toContain("const name = stationName({ narrow: narrow(), revealed: l.revealUntil > now, followedAt: l.key === followedAt, worked: worked.has(l.key), touched: l.station.touched, fromLadder: Math.abs(l.bx - LADDER_X) });");
    expect(src).toContain("if (!name.asked) continue;");
    expect(src).not.toContain("if (narrow() && !(l.revealUntil > now)) continue;");
  });
  it("placeLabels takes who works where from workedAt, by where each agent stands, and shows those agents' tags", () => {
    expect(src).toContain("const worked = workedAt((model?.floors || []).flatMap((fl) => fl.things),");
    expect(src).toContain("[...workers.values()].map((o) => ({ lane: o.lane, at: standsAt({ arrived: o.arrPlace ?? null, walking: o.path.length > 0, walkFor: o.forPlace ?? null }) })));");
    expect(src).toContain("working: !!l.worker && worked.lanes.has(l.lane), pinned: !!l.pinned });");
    expect(src).toContain("placeStations(MIN_PX, plateEnd, plateEndRight, worked.stations);");
  });
  it("placeTips shows tipKeys' stations, the worked ones among them", () => {
    expect(src).toContain("const at = tipKeys(hoverThing, followedAt, worked, (k) => { const l = list.find((x) => x.key === k); return !!spots[k]?.label && (!l || l.cut); });");
    expect(src).toContain("placeTips(MIN_PX, list, followedAt, worked, line);");
    expect(src).toContain("const line = tipLine(t.worked, stationLine, Math.min(Math.max(34, MIN_PX / view.k), 34 * LABEL_GROW))");
    expect(src).toContain("t.key = k; t.worked = k !== hoverThing && k !== followedAt;");
  });
});
