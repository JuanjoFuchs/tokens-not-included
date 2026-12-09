// A BROWSER CHECK ZOOMS ON THE AGENTS IT MEASURES: the page zooms about the pointer (colony.ts zoomAt), so heat_check's zoom,
// once aimed at a fixed spot on the phone's screen, landed wherever the camera started, and with the hot agents off the
// frame its over-the-agent checks had nothing to measure, on any tree. scripts/browser_aim.py picks the point (an agent of
// the measured lanes on screen, the middle one by height); heat_check moves the pointer there before it zooms.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

const SCRIPTS = join(import.meta.dirname, "..", "scripts");
const aim = (drawn: object[], lanes: string[], w = 390, h = 844) => {
  const r = spawnSync(PYTHON, ["-c", `import json, sys, browser_aim as ba
d = json.loads(sys.argv[1]); print(json.dumps(ba.aim_point(d["drawn"], set(d["lanes"]), d["w"], d["h"])))`, JSON.stringify({ drawn, lanes, w, h })],
  { cwd: SCRIPTS, encoding: "utf8", timeout: 30_000 });
  expect(r.stderr).toBe("");
  return JSON.parse(r.stdout) as [number, number];
};
const agent = (lane: string, x: number, y: number, more: object = {}) => ({ lane, x, y, h: 60, inScene: true, visible: true, ...more });

describe("where a browser check aims its zoom (browser_aim.aim_point)", () => {
  it("at one of the measured agents on screen, the middle one by height: on a floor that has them, never between two", () => {
    const drawn = [agent("hot-1", 120, 200), agent("hot-2", 260, 205), agent("hot-3", 80, 500), agent("hot-4", 300, 505), agent("hot-5", 190, 510),
      agent("cold", 10, 10), agent("hot-off", -50, 400), agent("hot-hidden", 200, 300, { visible: false }), agent("hot-out", 200, 320, { inScene: false })];
    expect(aim(drawn, ["hot-1", "hot-2", "hot-3", "hot-4", "hot-5", "hot-off", "hot-hidden", "hot-out"])).toEqual([80, 500]);
  });
  it("only the given lanes count: an unmeasured agent is never aimed at", () => {
    // (the unmeasured one sits between the two by height, so counting it would aim at it)
    expect(aim([agent("hot-b", 100, 100), agent("cold", 40, 400), agent("hot", 350, 700)], ["hot", "hot-b"])).toEqual([350, 700]);
  });
  it("none of them on screen: the screen's centre", () => {
    expect(aim([agent("cold", 40, 40), agent("hot", 500, 900)], ["hot"])).toEqual([195, 422]);
  });
});

describe("a walk counted by the frames that drew it somewhere new (browser_aim.drawn_steps)", () => {
  const steps = (samples: (number[] | null)[]) => {
    const r = spawnSync(PYTHON, ["-c", `import json, sys, browser_aim as ba
print(ba.drawn_steps(json.loads(sys.argv[1])))`, JSON.stringify(samples)], { cwd: SCRIPTS, encoding: "utf8", timeout: 30_000 });
    expect(r.stderr).toBe("");
    return Number(r.stdout.trim());
  };
  it("a frame at the same place as the one before is the same drawing; frames where it wasn't drawn don't count", () => {
    // (five callbacks at one place, then three moves with a repeat between, and two frames with no walker: 3 steps)
    expect(steps([[10, 5, 0, 0], [10, 5, 0, 0], [10, 5, 0, 0], [10, 5, 0, 0], [10, 5, 0, 0], [20, 5, 0, 0], [20, 5, 0, 0], null, [30, 6, 0, 0], null, [40, 6, 0, 0]])).toBe(3);
  });
  it("however many callbacks ran, a sprite that never moved took no step", () => {
    expect(steps(Array.from({ length: 200 }, () => [50, 50, 50, 50]))).toBe(0);
  });
});

describe("heat_check applies it", () => {
  it("counts the walk by its drawn steps, never by how many callbacks ran", () => {
    const src = readFileSync(join(SCRIPTS, "heat_check.py"), "utf8");
    expect(src).toMatch(/steps = drawn_steps\(hs\)\r?\n\s*check\(steps >= WALK_STEPS and moved > 60,/);
    expect(src).toMatch(/check\(steps >= WALK_STEPS and off_by <= 2,/);
    expect(src).not.toMatch(/len\(hs\) > \d+/);
  });
  it("moves the pointer to the hot agents before it zooms, and never to a fixed spot", () => {
    const src = readFileSync(join(SCRIPTS, "heat_check.py"), "utf8");
    const zoom = /def zoom_in\(pg\):[\s\S]*?(?:\r?\n){3}/.exec(src)![0];
    expect(zoom).toMatch(/x, y = aim_point\(pg\.evaluate\("window\.__tni\.drawnDebug\(\)"\), HEAT\["agents"\], w, h\)\r?\n\s*pg\.mouse\.move\(x, y\)/);
    expect(zoom).not.toMatch(/mouse\.move\(\d+, \d+\)/);
  });
});
