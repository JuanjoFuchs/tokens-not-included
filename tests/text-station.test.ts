// THE TEXT SHOWN IS THE CALL'S AT THE STATION THE AGENT STANDS AT (src/server/text-station.ts): the world plays an agent's
// calls one at a time, so in a run of them it stands at the first while its log's newest is already the third. The page's
// server is given the lane's last file calls by name, picks the newest whose station is the one the agent stands at, and
// asks for that one call's text. At a command's station, in the cafe or in bed, none is picked and no text is asked for.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { FileFacts } from "../src/server/agents";
import type { CallName, CallText } from "../src/server/text";
import { answerCalls, answerText, callShown, shownAt, textShown, worksAt } from "../src/server/text-station";
import type { World } from "../src/server/world";

const files: FileFacts = (p) => (p.replaceAll("\\", "/").startsWith("/work/shop/") ? { repo: "shop", note: null, rel: p.replaceAll("\\", "/").slice("/work/shop/".length) } : { repo: null, note: null });
const name = (call: string, tool: string, file: string): CallName => ({ call, tool, op: tool === "Read" ? "read" : "write", path: `/work/shop/src/${file}` });
// (a run of calls, newest first: an edit of c.ts, before it a read of b.ts, before that a read of a.ts)
const BURST = [name("toolu_3", "Edit", "c.ts"), name("toolu_2", "Read", "b.ts"), name("toolu_1", "Read", "a.ts")];
type Small = Pick<World, "floors" | "agents">;
/** A world with shop's three files and git drawn, and vega at `at`. */
const world = (at: unknown): Small => ({
  floors: [{ key: "shop", stations: [{ key: "shop|o|src/a.ts" }, { key: "shop|o|src/b.ts" }, { key: "shop|o|src/c.ts" }] }, { key: "$ commands", stations: [{ key: "$ commands|m|git" }] }],
  agents: [{ lane: "vega", at }],
}) as unknown as Small;
const station = (key: string, pose = "vread") => ({ floor: key.split("|")[0], station: key, pose });
const shown = (at: unknown, calls = BURST, lane = "vega") => callShown(calls, lane, world(at), files)?.call ?? null;

describe("which call's text is asked for", () => {
  it("a run of calls: at the first one's station its call, then the second's, then the newest's", () => {
    expect(shown(station("shop|o|src/a.ts"))).toBe("toolu_1");
    expect(shown(station("shop|o|src/b.ts"))).toBe("toolu_2");
    expect(shown(station("shop|o|src/c.ts", "vwrite"))).toBe("toolu_3");
  });
  it("a file touched twice in the run: the newest call at that station", () => {
    const twice = [name("toolu_9", "Edit", "a.ts"), name("toolu_2", "Read", "b.ts"), name("toolu_1", "Read", "a.ts")];
    expect(shown(station("shop|o|src/a.ts"), twice)).toBe("toolu_9");
  });
  it("at a command's station, whatever file calls came before: none", () => {
    expect(shown(station("$ commands|m|git", "lever"))).toBeNull();
  });
  it("at a station none of its last file calls is at: none", () => {
    expect(shown(station("shop|o|src/a.ts"), [name("toolu_3", "Edit", "c.ts")])).toBeNull();
  });
  it("in the cafe, in bed, a lane the world has not, no world yet, or no file call at all: none", () => {
    expect(shown("cafe")).toBeNull();
    expect(shown({ bed: 2 })).toBeNull();
    expect(shown(station("shop|o|src/a.ts"), BURST, "rigel")).toBeNull();
    expect(callShown(BURST, "vega", null, files)).toBeNull();
    expect(shown(station("shop|o|src/a.ts"), [])).toBeNull();
  });
});

describe("where a lane stands, and what the gatherer's answers hold", () => {
  const text: CallText = { ...BURST[1], lines: ["b"], more: 0 };
  it("the station it works at, by its key; null off the floors, and for one only standing at its last station", () => {
    expect(worksAt(world(station("shop|o|src/a.ts")), "vega")).toBe("shop|o|src/a.ts");
    expect(worksAt(world("cafe"), "vega")).toBeNull();
    expect(worksAt(world(station("shop|o|src/a.ts", "stand")), "vega")).toBeNull();
  });
  it("standing at the station of its last read, its work there over: no call is picked", () => {
    expect(shown(station("shop|o|src/a.ts", "stand"))).toBeNull();
  });
  it("the calls named: each one's four names and nothing more; none for a body that is no such answer", () => {
    expect(answerCalls(JSON.stringify({ lane: "vega", calls: BURST }))).toEqual(BURST);
    expect(answerCalls(JSON.stringify({ lane: "vega", calls: [{ ...BURST[0], lines: ["stowed away"] }, { call: 3 }, null, "x"] }))).toEqual([BURST[0]]);
    expect(answerCalls("<html>")).toEqual([]);
    expect(answerCalls(JSON.stringify({ calls: "words" }))).toEqual([]);
  });
  it("the text: none for a null text or a body that is no such answer", () => {
    expect(answerText(JSON.stringify({ lane: "vega", text }))).toEqual(text);
    expect(answerText(JSON.stringify({ lane: "vega", text: null }))).toBeNull();
    expect(answerText("<html>")).toBeNull();
    expect(answerText(JSON.stringify({ text: "words" }))).toBeNull();
  });
  it("the text sent on is the picked call's: another call's, or none, is none", () => {
    expect(textShown(text, BURST[1])).toBe(text);
    expect(textShown(text, BURST[0])).toBeNull();
    expect(textShown(null, BURST[1])).toBeNull();
  });
  it("asked with a station, the text names it back; another call's is still none", () => {
    expect(textShown(text, BURST[1], "shop|o|src/b.ts")).toEqual({ ...text, at: "shop|o|src/b.ts" });
    expect(textShown(text, BURST[0], "shop|o|src/b.ts")).toBeNull();
  });
});

// THE STATION IS THE ONE THE PAGE DRAWS IT AT (text-station.ts shownAt): the world here runs about half a second ahead of
// the page, so by its own station the next station's text stood beside an agent still drawn at the last one
describe("asked with the station the page draws it at", () => {
  const at = (drawn: string, where: unknown, calls = BURST, lane = "vega") => callShown(calls, lane, world(where), files, drawn)?.call ?? null;
  it("the newest call at that station, though the world has it at the next already, or off the floors", () => {
    expect(at("shop|o|src/a.ts", station("shop|o|src/b.ts"))).toBe("toolu_1");
    expect(at("shop|o|src/a.ts", station("$ commands|m|git", "lever"))).toBe("toolu_1");
    expect(at("shop|o|src/c.ts", "cafe")).toBe("toolu_3");
    expect(at("shop|o|src/a.ts", station("shop|o|src/a.ts"))).toBe("toolu_1");
  });
  it("only that agent's calls, and only at that station: a station none of them is at, or a command's, none", () => {
    expect(at("shop|o|src/a.ts", station("shop|o|src/a.ts"), [name("toolu_3", "Edit", "c.ts")])).toBeNull();
    expect(at("$ commands|m|git", station("$ commands|m|git", "lever"))).toBeNull();
    expect(at("no such station", station("shop|o|src/a.ts"))).toBeNull();
    expect(at("", station("shop|o|src/a.ts"))).toBeNull();
  });
  it("a lane the world has not, or no world: none, whatever station is named", () => {
    expect(at("shop|o|src/a.ts", station("shop|o|src/a.ts"), BURST, "rigel")).toBeNull();
    expect(callShown(BURST, "vega", null, files, "shop|o|src/a.ts")).toBeNull();
  });
  it("the world's pose is not read: standing there in the world already, the page still draws it working and asks", () => {
    expect(at("shop|o|src/a.ts", station("shop|o|src/a.ts", "stand"))).toBe("toolu_1");
  });
  it("shownAt: the page's station; the world's own when none is named", () => {
    expect(shownAt(world(station("shop|o|src/b.ts")), "vega", "shop|o|src/a.ts")).toBe("shop|o|src/a.ts");
    expect(shownAt(world(station("shop|o|src/b.ts")), "vega", null)).toBe("shop|o|src/b.ts");
    expect(shownAt(world("cafe"), "vega", null)).toBeNull();
  });
});

describe("the page's server applies it, and decides nothing itself", () => {
  const main = readFileSync(join(__dirname, "..", "src", "server", "main.ts"), "utf8").replaceAll("\r\n", "\n");
  const at = main.indexOf(`} else if (path === "/text") {`), route = main.slice(at, main.indexOf("} else if (path ===", at + 10));
  it("names first, the pick by callShown for the world it serves, then that one call's text by its id", () => {
    const order = ["const names = who ? await gatherer(\"\") : null;",
      "const picked = names?.status === 200 ? callShown(answerCalls(names.text), who!, lanes[SOURCE].last, (p) => reader.placeOf(p), drawnAt) : null;",
      "const got = picked ? await gatherer(`&call=${encodeURIComponent(picked.call)}`) : null;",
      "text: picked && got ? textShown(answerText(got.text), picked, drawnAt) : null }));"].map((line) => route.indexOf(line));
    expect(order.every((i) => i > -1), JSON.stringify(order)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
  it("the station is the one the page's ask names, and the gatherer is never sent it", () => {
    expect(route).toContain(`const who = url.searchParams.get("lane"), drawnAt = url.searchParams.get("at");`);
    expect(route.match(/drawnAt/g)).toHaveLength(3);
  });
  it("no text is asked for unless a call was picked: the one ask with a call's id is the picked call's", () => {
    expect(route.match(/&call=/g)).toHaveLength(1);
    expect(route.match(/getText\(/g)).toHaveLength(1);
    expect(route.match(/gatherer\(/g)).toHaveLength(2);
  });
});
