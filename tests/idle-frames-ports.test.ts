// THE IDLE MEASURE NEVER TAKES A LIVE PORT (scripts/idle_frames.py `check_ports`). A rig started on the live server's or
// the live gatherer's port would drive or shadow the colony the owner is watching, so both are refused before anything
// starts, as is the same port twice; the rig's own defaults pass.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

function check(...ports: number[]): string {
  const py = "import json, sys; sys.path.insert(0, sys.argv[1]); import idle_frames as f\n"
    + "try:\n    f.check_ports(*json.load(sys.stdin)); print('ok')\nexcept SystemExit as e: print(e)";
  return execFileSync(PYTHON, ["-c", py, join(__dirname, "..", "scripts")], { input: JSON.stringify(ports), encoding: "utf8" }).trim();
}

// --ticks: every offer over a walk, so "is that a lost frame" is answered from the log, not a share alone.
function walkTicks(ticks: [number, number, number | null][], set: number, at: number): Record<string, unknown> {
  const py = "import json, sys; sys.path.insert(0, sys.argv[1]); from idle_frames import walk_ticks; "
    + "a = json.load(sys.stdin); print(json.dumps(walk_ticks(a['ticks'], a['set'], a['at'])))";
  return JSON.parse(execFileSync(PYTHON, ["-c", py, join(__dirname, "..", "scripts")], { input: JSON.stringify({ ticks, set, at }), encoding: "utf8" }));
}

describe("the walk's offers, logged", () => {
  it("counts an offer inside the page's walk window that drew no new frame, and only inside it", () => {
    // page clock 9.9 (before the walk, a still page: not counted), then 10.0 to 10.4: one offer at 10.2 draws nothing
    const ticks: [number, number, number | null][] = [[1, 5, 9.9], [2, 5, 9.95], [3, 6, 10.0], [4, 7, 10.1],
      [5, 7, 10.1], [6, 8, 10.3], [7, 9, 10.4], [8, 9, 10.45], [9, 9, null]];
    const got = walkTicks(ticks, 10.0, 10.4);
    expect(got.offers_inside).toBe(4);
    expect(got.skipped_inside).toBe(1);
    expect((got.ticks as unknown[]).length).toBe(8);   // the margin either side kept, a tick with no page clock left out
  });
});

// The flag end to end: main parses --ticks and hands it down, and the walk's count appends one line per walk with its
// run and bob mode. The browser half of `run` is stood in for by a fake page, so the real `count` does the writing and
// nothing starts a server or a browser; the network is refused, so the /world poll inside the walk fails at once.
const MAIN_WITH_TICKS = `
import json, sys
sys.path.insert(0, sys.argv[1]); import idle_frames as f
class Page:
    def evaluate(self, js):
        if js.startswith("[window.__frames"): return [0, 0]
        if js == "window.__ticks": return [[1, 5, 9.9], [3, 6, 10.0], [4, 7, 10.1], [5, 7, 10.2], [6, 8, 10.4]]
        if js.startswith("window.__tni.takeArrivals"): return [{"lane": "rigel", "set": 10.0, "at": 10.4}]
        raise AssertionError(js)
class Cdp:
    def send(self, *a): return {"metrics": [{"name": "TaskDuration", "value": 0}, {"name": "ScriptDuration", "value": 0}]}
def no_network(*a, **k): raise OSError("no network in this test")
f.urllib.request.urlopen = no_network
def browserless(repo, seconds, bob, n, viewport=(1600, 900), ticks_out=None):
    return [f.count(Page(), Cdp(), seconds, (f.PORT, "rigel", "ship.py"), (ticks_out, n, bob) if ticks_out else None)]
f.run = browserless
f.main(sys.argv[2:])
`;

function mainWithTicks(...extra: string[]): Record<string, unknown>[] {
  const dir = mkdtempSync(join(tmpdir(), "idle-ticks-"));
  const file = join(dir, "ticks.jsonl");
  try {
    execFileSync(PYTHON, ["-c", MAIN_WITH_TICKS, join(__dirname, "..", "scripts"), "--ticks", file, "--seconds", "0.01",
      ...extra], { encoding: "utf8" });
    return readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("--ticks, through main", () => {
  it("appends one line a walk, each saying which run and which bob mode it came from", () => {
    const lines = mainWithTicks("--runs", "2", "--bob", "smooth");
    expect(lines.map(l => [l.run, l.bob])).toEqual([[1, "smooth"], [2, "smooth"]]);
    expect(lines[0].offers_inside).toBe(3);      // 10.0 to 10.4 on the page's clock
    expect(lines[0].skipped_inside).toBe(1);     // the offer at 10.2 drew nothing new
    expect((lines[0].ticks as unknown[]).length).toBe(5);
  });
});

describe("the idle measure's ports", () => {
  it("refuses the live gatherer's and the live server's port", () => {
    expect(check(8788, 8792, 8793)).toMatch(/8792 is the live gatherer/);
    expect(check(8790, 8789, 8793)).toMatch(/8790 is the live server/);
  });
  it("refuses one port twice, and takes its own defaults", () => {
    expect(check(8788, 8788, 8793)).toMatch(/must differ/);
    expect(check(8788, 8789, 8793)).toBe("ok");
  });
});
