// NFR4'S BOUND MOVES WITH THE RUN'S PACE AND NO FURTHER (tests/nfr4-bound.ts, used by tests/slow/contract.test.ts): one
// stall must not loosen it, and nothing a machine does can take it past 4.5 s.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { nfr4Bound, p95 } from "./nfr4-bound";

const calm = Array.from({ length: 100 }, () => 2);

describe("NFR4's bound for a run", () => {
  it("is 2 s on a calm machine, give or take its timer's few ms", () => {
    expect(nfr4Bound(1, calm)).toBeCloseTo(2.004, 6);
    expect(nfr4Bound(0.5, [])).toBe(2);
  });
  it("is scaled by the run's pace, never past twice", () => {
    expect(nfr4Bound(1.5, [])).toBe(3);
    expect(nfr4Bound(7, [])).toBe(4);
  });
  it("is not moved by one stall of 3 s among a hundred timer ticks", () => {
    expect(nfr4Bound(1, [...calm.slice(1), 3000])).toBeCloseTo(2.004, 6);
  });
  it("takes a timer late all through the run, to a quarter second and no more", () => {
    expect(nfr4Bound(1, Array.from({ length: 100 }, () => 100))).toBeCloseTo(2.2, 6);
    expect(nfr4Bound(2, Array.from({ length: 100 }, () => 5000))).toBeCloseTo(4.5, 6);
  });
  it("p95 is the value 95 of a hundred are at or under", () => {
    expect(p95(Array.from({ length: 100 }, (_, i) => i + 1))).toBe(95);
    expect(p95([7])).toBe(7);
    expect(p95([])).toBe(0);
  });
  // (the rule is only as good as its use: the slow case must hold its p95 to this bound, fed every tick's lateness)
  it("the slow case holds its p95 to it, with every tick's lateness", () => {
    const slow = readFileSync(join(import.meta.dirname, "slow", "contract.test.ts"), "utf8");
    expect(slow).toContain("lates.push(now - lateAt - 50)");
    expect(slow).toContain("expect(lag[47]).toBeLessThanOrEqual(nfr4Bound(mid / calm, lates));");
  });
});
