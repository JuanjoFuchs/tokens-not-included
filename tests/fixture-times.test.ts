// THE FIXTURES HAVE A CLOCK OF THEIR OWN: every moment in tests/fixtures (a log's timestamps, a contract
// slice's and a golden's times, in seconds or milliseconds) sits on the fixtures' own clock: a weekend of 2020, from
// Saturday 06:00 to Monday 11:00 UTC. A test needs only how
// far apart two moments are; a fixture cut or regenerated with a real moment in it fails here.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");
// (the fixtures under tests/ and the page's under web/, the worlds and agent states made from them included)
const FIXES = [join(__dirname, "fixtures"), join(ROOT, "web", "fixtures")];
const CLOCK_END = Date.parse("2021-01-01T00:00:00Z") / 1000;   // the fixtures' clock runs in 2020
const CLOCK_START = Date.parse("2020-01-01T00:00:00Z") / 1000;
const FAR = Date.parse("2100-01-01T00:00:00Z") / 1000;
// (ten-digit numbers in a test's code that are no moments, each with why: the scan would read them as times)
const NOT_MOMENTS = new Set([
  "2654435761",   // Knuth's multiplicative hash constant (model.test.ts), a 2054 moment only by its digits
  "2147483646",   // a process id past any real one, 2^31 - 2 (temp-root.test.ts), a 2038 moment only by its digits
]);
const ISO = /(?<![\w-])(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(\.\d+)?Z?(?![\w:])/g;
// (a number after a hyphen is read too where the hyphen follows a number, as a tag "7-<seconds>" writes one: a moment
// so joined slipped through once; after a letter, it is part of a name or an id)
const EPOCH_S = /(?<![\w.]|[A-Za-z_.]-)(\d{10})(\.\d+)?(?![\w.])/g;
const EPOCH_MS = /(?<![\w.]|[A-Za-z_.]-)(\d{13})(?![\w.])/g;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.jsonl?$/.test(n) ? [p] : [];
  });
}

/** Whether a moment is on the fixtures' weekend clock: in 2020, from a Saturday's 06:00 to the Monday's 11:00 UTC. */
export function onWeekendClock(t: number): boolean {
  const d = new Date(t * 1000), day = d.getUTCDay(), hour = d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
  return t < CLOCK_END && d.getUTCFullYear() === 2020 && ((day === 6 && hour >= 6) || day === 0 || (day === 1 && hour < 11));
}

/** Whether a moment is in the fixtures' year, 2020: test code's clock. THE WEEKEND IS THE FIXTURES' CLOCK, NOT TEST CODE'S:
 *  a recorded run is moved into one weekend so it says no day anyone worked; a test's own constants say nothing of when
 *  anyone worked, only the year, and a test of the stream's kept days needs more than a weekend (its days a week apart). */
export function inClockYear(t: number): boolean {
  return t >= CLOCK_START && t < CLOCK_END;
}

/** The moments in `text` off `clock` (the fixtures' weekend, or for test code the year 2020), as written. */
export function offClock(written: string, clock: (t: number) => boolean = onWeekendClock): string[] {
  // (digit separators dropped first, so 1_796_000_017.5 is read as the moment it is: a test's code writes some so)
  const text = written.replace(/(?<=\d)_(?=\d)/g, "");
  // (a number before 2020 is a test's round placeholder, as 1000000000 is, never a moved moment: only 2020 on is a clock)
  const off = (t: number) => t >= CLOCK_START && t < FAR && !clock(t);
  return [
    ...[...text.matchAll(ISO)].filter((m) => off(Date.parse(`${m[1]}Z`) / 1000)).map((m) => m[0]),
    ...[...text.matchAll(EPOCH_S)].filter((m) => !NOT_MOMENTS.has(m[0]) && off(Number(m[1]))).map((m) => m[0]),
    ...[...text.matchAll(EPOCH_MS)].filter((m) => off(Math.floor(Number(m[1]) / 1000))).map((m) => m[0]),
  ];
}

describe("the fixtures keep their own clock", () => {
  it("the fixtures' clock is a 2020 weekend, Saturday 06:00 to Monday 11:00 UTC, and nothing else", () => {
    const at = (iso: string) => Date.parse(iso) / 1000;
    expect(onWeekendClock(at("2020-01-04T06:00:00Z"))).toBe(true);    // (a Saturday, the window's first moment)
    expect(onWeekendClock(at("2020-01-05T23:59:59Z"))).toBe(true);    // (the Sunday)
    expect(onWeekendClock(at("2020-01-06T10:59:59Z"))).toBe(true);    // (the Monday, its last second)
    expect(onWeekendClock(at("2020-01-04T05:59:59Z"))).toBe(false);   // (the Saturday, before 06:00)
    expect(onWeekendClock(at("2020-01-06T11:00:00Z"))).toBe(false);   // (the Monday, at 11:00)
    expect(onWeekendClock(at("2020-01-08T12:00:00Z"))).toBe(false);   // (a Wednesday noon)
    expect(onWeekendClock(at("2021-01-02T07:00:00Z"))).toBe(false);   // (a weekend, but not of 2020)
  });
  it("reads a moment in each way a fixture writes one, and lets the fixtures' clock and plain numbers be", () => {
    expect(offClock('{"timestamp":"2021-03-06T05:06:07.890Z"}')).toEqual(["2021-03-06T05:06:07.890Z"]);
    expect(offClock('{"t":1700000000.25,"startTime":1700000000123}')).toEqual(["1700000000.25", "1700000000123"]);
    expect(offClock('{"timestamp":"2020-01-08T12:00:00Z"}')).toEqual(["2020-01-08T12:00:00Z"]);
    expect(offClock('{"timestamp":"2020-02-29T07:00:00.940Z","t":1582959600.94,"n":1234567890123456,"window_s":315360000}')).toEqual([]);
    // (a test's code may write a moment with digit separators, as 1_796_000_017.5; it is read as the number it is)
    expect(offClock("cardUrl(x, 1_796_000_017.5); at(1_793_740_000_000); ok(1_584_774_007.5)")).toEqual(["1796000017.5", "1793740000000"]);
  });
  it("no moment in tests/fixtures or web/fixtures falls off the fixtures' clock", () => {
    const all = FIXES.flatMap(files);
    expect(all.length).toBeGreaterThan(100);   // (a scan of nothing finds nothing)
    const off = all.flatMap((f) => offClock(readFileSync(f, "utf8")).slice(0, 1).map((m) => `${relative(ROOT, f)}: ${m}`));
    expect(off).toEqual([]);
  });
  it("test code's clock is the year 2020: a weekday of 2020 is on it, any moment after 2020, round or not, is off it", () => {
    expect(offClock('"2020-11-04T12:00:00Z" 1604491200 1604491200000', inClockYear)).toEqual([]);   // (a Wednesday of 2020)
    expect(offClock('{"round":1700000000,"half":1700000000.5,"ms":1700000000000,"iso":"2022-03-01T10:00:00.000Z"}', inClockYear))
      .toEqual(["2022-03-01T10:00:00.000Z", "1700000000", "1700000000.5", "1700000000000"]);
    expect(offClock("2021-01-01T00:00:00Z", inClockYear)).toEqual(["2021-01-01T00:00:00Z"]);
  });
  // (a test's own moments too: every one written into a test's code, as a constant or an expected value, round or captured;
  // a round constant says nothing of when anyone worked, but it still says the year)
  it("no moment written in a test's code falls outside the fixtures' year, 2020", () => {
    const tests = [...readdirSync(__dirname).filter((n) => /\.test\.ts$/.test(n)).map((n) => join(__dirname, n)),
                   ...readdirSync(join(__dirname, "slow")).filter((n) => /\.test\.ts$/.test(n)).map((n) => join(__dirname, "slow", n))];
    expect(tests.length).toBeGreaterThan(100);
    const off = tests.filter((f) => f !== __filename)
      .flatMap((f) => offClock(readFileSync(f, "utf8"), inClockYear).map((m) => `${relative(ROOT, f)}: ${m}`));
    expect(off).toEqual([]);
  });
});
