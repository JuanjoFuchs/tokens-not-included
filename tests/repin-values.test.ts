// The world-fixture pinner's --values mode (scripts/repin_values.ts): only the named fields' values change, every other
// character of a hand-formatted fixture stays, and anything it can't re-pin exactly is refused, never half-written.
import { describe, expect, it } from "vitest";
import { repinValues } from "../scripts/repin_values";

const TEXT = '[{ "t": 1,\n  "agents": [{ "lane": "a", "at": { "station": "s", "pose": "vwrite" } }],\n  "floors": [{ "stations": [{ "key": "s", "working": true, "clock": {"since":0,"jobs":[]} }] }] }]\n';
const worlds = (pose: string, working: boolean, clock: unknown) =>
  [{ t: 1, agents: [{ lane: "a", at: { station: "s", pose } }], floors: [{ stations: [{ key: "s", working, clock }] }] }];

describe("repinValues", () => {
  it("re-pins several fields where they stand, every other character kept", () => {
    const r = repinValues(TEXT, worlds("stand", false, null), ["clock", "working", "pose"]);
    expect(r).toEqual({ next: TEXT.replace('"pose": "vwrite"', '"pose": "stand"').replace('"working": true', '"working": false').replace('"clock": {"since":0,"jobs":[]}', '"clock": null') });
  });
  it("unchanged worlds give the same text", () => {
    expect(repinValues(TEXT, worlds("vwrite", true, { since: 0, jobs: [] }), ["clock", "working", "pose"])).toEqual({ next: TEXT });
  });
  it("keys in another order in the text than in the worlds: each field re-pinned in its own pass", () => {
    const text = '[{ "clock": null, "working": true }]\n';
    expect(repinValues(text, [{ working: false, clock: { since: 1, jobs: [] } }], ["clock", "working"])).toEqual({ next: '[{ "clock": {"since":1,"jobs":[]}, "working": false }]\n' });
  });
  it("a field nested compact in another one being re-pinned goes with it", () => {
    const text = '[{ "since": 1, "clock": {"since":0,"jobs":[]} }]\n';
    expect(repinValues(text, [{ since: 2, clock: { since: 5, jobs: [] } }], ["since", "clock"])).toEqual({ next: '[{ "since": 2, "clock": {"since":5,"jobs":[]} }]\n' });
  });
  it("a compact object that isn't re-pinned keeps its place in the order: a nested field in it is re-pinned where it is", () => {
    const text = '[{ "run": {"since":3,"job":false}, "since": 1 }]\n';
    expect(repinValues(text, [{ run: { since: 4, job: false }, since: 2 }], ["since"])).toEqual({ next: '[{ "run": {"since":4,"job":false}, "since": 2 }]\n' });
  });
  it("refuses worlds the text doesn't have the shape of", () => {
    const two = [...worlds("stand", false, null), ...worlds("stand", false, null)];
    expect(repinValues(TEXT, two, ["pose"])).toEqual({ refused: "the edited text is not the worlds" });
  });
  it("refuses a field the worlds have and the text doesn't", () => {
    expect(repinValues('[{ "a": 1 }]\n', [{ a: 1, pose: "stand" }], ["pose"])).toEqual({ refused: "$.0.pose: not in the text" });
  });
  it("refuses when another field differs too: the result must be exactly the worlds", () => {
    expect(repinValues(TEXT, worlds("stand", false, null), ["pose"])).toEqual({ refused: "the edited text is not the worlds" });
  });
});
