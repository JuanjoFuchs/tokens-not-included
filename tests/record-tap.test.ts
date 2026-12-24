// A RECORDING CAN TAP AN AGENT (scripts/record.py --tap <lane>@<s>): when each tap falls and where on the page it lands. The
// film itself needs a browser.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

function py(call: string, input: unknown): any {
  const r = spawnSync(PYTHON, ["-c", `import json, sys, argparse, record as c
x = json.load(sys.stdin)
def tap(t):
    try: return c.tap_of(t)
    except argparse.ArgumentTypeError as e: return str(e)
print(json.dumps(${call}))`], { cwd: join(import.meta.dirname, "..", "scripts"), encoding: "utf8", input: JSON.stringify(input), timeout: 20_000 });
  expect(r.stderr).toBe("");
  return JSON.parse(r.stdout);
}

describe("a tap in a recording", () => {
  it("is a lane and a second of the scene, on the clock's steps; anything else is refused by name", () => {
    expect(py("[tap(t) for t in x]", ["rigel@8.5", "worker@home@0"])).toEqual([["rigel", 255], ["worker@home", 0]]);
    for (const t of ["rigel", "@3", "rigel@", "rigel@soon", "rigel@-1", "rigel@nan", "rigel@inf"]) expect(py("tap(x)", t), t).toContain(t);
  });
  it("falls once, at the first picture at or after its time, two in the order of their times", () => {
    const taps = [["b", 7], ["a", 6], ["c", 0]];
    expect(py("[c.due([tuple(t) for t in x], lo, lo + 3) for lo in (-1, 2, 5, 8)]", taps)).toEqual([["c"], [], ["a", "b"], []]);
  });
  it("is only taken up to the last picture, which under 30 fps can come before the recording's end", () => {
    // (0 to 8.5 s is 255 steps: at 15 fps the last picture is step 254, and a tap at 255 would never be made)
    expect(py("[c.last_picture(*t) for t in x]", [[0, 255, 2], [0, 255, 1], [10, 255, 30], [7, 7, 2]])).toEqual([254, 255, 250, 7]);
  });
  it("took only if the canvas got it and the page now follows that agent's lane, a copy's its parent's", () => {
    const drawn = [{ lane: "rigel", follow: "rigel" }, { lane: "copy-1", follow: "rigel" }];
    expect(py("[c.missed(x, *t) for t in (('rigel', 'rigel', True), ('copy-1', 'rigel', True))]", drawn)).toEqual([null, null]);
    expect(py("c.missed(x, 'rigel', 'vega', True)", drawn)).toContain("follows vega, not rigel");
    expect(py("c.missed(x, 'rigel', None, True)", drawn)).toContain("follows nobody");
    expect(py("c.missed(x, 'rigel', 'rigel', False)", drawn)).toContain("over the canvas");
  });
  it("lands on the agent as drawn, low on a sleeper; nowhere for one hidden, unknown or off the page", () => {
    const at = (lane: string, more = {}) => ({ lane, x: 100, y: 200, h: 80, visible: true, pose: "walk", ...more });
    const drawn = [at("up"), at("asleep", { pose: "sleep" }), at("hidden", { visible: false }), at("off", { x: 700 }), at("above", { y: -5 })];
    expect(py("[c.tap_point(x, l, 640, 360) for l in ('up', 'asleep', 'hidden', 'off', 'above', 'nobody')]", drawn))
      .toEqual([[100, 200], [100, 228], null, null, null, null]);
  });
});
