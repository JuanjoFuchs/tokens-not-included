// THE MADE LOGS ARE WHAT made-logs.ts MAKES, AND NOTHING ELSE: each file it names holds exactly its text, and each set it
// makes holds no other file. A log edited by hand, or dropped in beside them, fails here.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { MADE } from "./made-logs";

const FIX = join(__dirname, "fixtures");
const under = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? under(join(dir, n)) : [join(dir, n)]));
// (a Windows checkout may write CRLF: the lines are what is compared)
const held = (path: string) => readFileSync(join(FIX, path), "utf8").replace(/\r\n/g, "\n");

// (the milliseconds a checked duration ends on: invented, and no binary fraction, so one rounded, or not rounded at all, is seen)
const ENDS = ["387", "613", "847", "419", "283", "691", "379", "173"];

describe("the made logs", () => {
  it("each file under tests/fixtures holds exactly what made-logs.ts makes", () => {
    expect(Object.keys(MADE).length).toBeGreaterThan(5);
    for (const [path, text] of Object.entries(MADE)) expect(held(path) === text, path).toBe(true);
  });
  it("a set made-logs.ts makes holds no other file", () => {
    const sets = [...new Set(Object.keys(MADE).map((p) => p.split("/")[0]))];
    const there = sets.flatMap((s) => under(join(FIX, s))).map((p) => relative(FIX, p).replace(/\\/g, "/"));
    // (but AC3's golden, which scripts/fleet_totals.py writes beside the logs it counts)
    expect(there.filter((p) => !(p in MADE) && !/^agent-logs\/fleet-totals(-window)?\.json$/.test(p))).toEqual([]);
  });
  it("every moment in one is on a quarter second, but those that end a checked duration, and those a clock lays out", () => {
    const odd = Object.entries(MADE).filter(([p]) => !/^(agent|min-play)-logs\//.test(p)).flatMap(([p, text]) => [...text.matchAll(/T\d\d:\d\d:\d\d\.(\d+)Z/g)].filter((m) => !["000", "250", "500", "750", ...ENDS].includes(m[1])).map((m) => `${p}: ${m[0]}`));
    expect(odd).toEqual([]);
  });
});
