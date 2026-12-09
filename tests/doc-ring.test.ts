// The gatherer's ring of the file side's last documents (`DocRing`): bounded by count and by bytes, so a
// gatherer running for days holds 10 minutes of them and no more, however heavy the documents get.
import { describe, expect, it } from "vitest";
import { DocRing, RING_MAX, RING_MAX_BYTES } from "../src/server/doc-ring";

const doc = (t: number, pad = 0) => JSON.stringify({ t, agents: [], pad: "x".repeat(pad) });

describe("the file side's ring of documents", () => {
  it("gives the documents after a time, oldest first, as one JSON array", () => {
    const r = new DocRing();
    for (let t = 1; t <= 5; t++) r.push(t, doc(t));
    expect((JSON.parse(r.since(2)) as { t: number }[]).map((d) => d.t)).toEqual([3, 4, 5]);
    expect(JSON.parse(r.since(5))).toEqual([]);
  });

  it("keeps no more than its count, the oldest going first", () => {
    const r = new DocRing(3);
    for (let t = 1; t <= 10; t++) r.push(t, doc(t));
    expect(r.size.count).toBe(3);
    expect((JSON.parse(r.since(0)) as { t: number }[]).map((d) => d.t)).toEqual([8, 9, 10]);
  });

  it("and no more than its bytes, but always the newest", () => {
    const r = new DocRing(100, 2500);
    for (let t = 1; t <= 10; t++) r.push(t, doc(t, 1000));
    expect(r.size.bytes).toBeLessThanOrEqual(2500);
    expect(r.size.count).toBe(2);
    const huge = new DocRing(100, 10);
    huge.push(1, doc(1, 1000));
    expect(huge.size.count).toBe(1);
  });

  it("drops a document no newer than the newest it has", () => {
    const r = new DocRing();
    r.push(5, doc(5)); r.push(5, doc(5)); r.push(4, doc(4));
    expect(r.size.count).toBe(1);
  });

  it("its defaults: 10 minutes and a minute over, at most 16 MB", () => {
    expect(RING_MAX).toBe(660);
    expect(RING_MAX_BYTES).toBe(16 * 2 ** 20);
  });
});
