// A COLD BOOT OF THE LIVE PAGE (scripts/cold_boot.py --live): the staged scene asks its whole cast's sheets at the floors
// (colony.ts castReady), so its first agent and the art in before it were not the colony tab's. Live, the page on `/` reads
// the world its own gatherer folds from session logs written for the same cast (`live_logs`). Checked here: those logs
// name every lane of the cast, each working on its own tool and target under the throwaway home, and the run asks `/`
// with no fixture. That the gatherer folds them into the cast is the browser run's: it refuses to time a world without it.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

const SCRIPTS = join(__dirname, "..", "scripts"), CAST = join(__dirname, "..", "web", "fixtures", "agents", "cold-boot-cast.json");
function py(expr: string, argv: string[] = []) {
  const code = `import sys, json; sys.argv = ["cold_boot.py", *${JSON.stringify(argv)}]; import cold_boot as c; print(json.dumps(${expr}))`;
  const r = spawnSync(PYTHON, ["-c", code], { cwd: SCRIPTS, encoding: "utf8", timeout: 30_000 });
  expect(r.stderr).toBe("");
  return JSON.parse(r.stdout);
}

describe("cold_boot --live: the cast as live sessions", () => {
  const cast = JSON.parse(readFileSync(CAST, "utf8"));
  const [logs, repos] = py(`c.live_logs(json.load(open(${JSON.stringify(CAST)}))[0], "/r", 1000000000)`);
  it("one log per lane of the cast, each named for its lane", () => {
    expect(Object.keys(logs).sort()).toEqual(cast[0].agents.map((a: any) => `${a.lane}-session.jsonl`).sort());
    for (const a of cast[0].agents) expect(logs[`${a.lane}-session.jsonl`][0]).toEqual({ type: "agent-name", agentName: a.lane });
  });
  it("each working: its own tool on its own target, moved under the home, a few seconds old", () => {
    for (const a of cast[0].agents) {
      const rec = logs[`${a.lane}-session.jsonl`][1], use = rec.message.content[0];
      expect(use.name).toBe(a.doing.tool);
      expect(use.input.file_path.replaceAll("\\", "/")).toBe(a.doing.target.replace("D:/work/", "/r/"));
      const age = 1000000000 - Date.parse(rec.timestamp) / 1000;
      expect(age).toBeGreaterThan(0); expect(age).toBeLessThan(10);
    }
  });
  it("the cast's repositories, to be made git repositories as theirs are", () => {
    expect(repos).toEqual([...new Set(cast[0].agents.map((a: any) => a.doing.target.split("/")[2]))].sort());
  });
  it("a target outside D:/work/<repo>/ is refused, never guessed", () => {
    const code = `import sys; sys.argv = ["cold_boot.py"]; import cold_boot as c\ntry:\n  c.live_logs({"agents": [{"lane": "a", "doing": {"tool": "Read", "target": "C:/x.ts"}}]}, "/r", 0)\nexcept ValueError as e: print(e)`;
    const r = spawnSync(PYTHON, ["-c", code], { cwd: SCRIPTS, encoding: "utf8", timeout: 30_000 });
    expect(r.stdout.trim()).toBe("a: a target under <drive>/work/<repo>/ is needed, not 'C:/x.ts'");
  });
  it("--live is read from the command line, and the run asks / with no fixture, after the live world has the cast", () => {
    expect(py("c.LIVE", ["--live"])).toBe(true);
    expect(py("c.LIVE")).toBe(false);
    const src = readFileSync(join(SCRIPTS, "cold_boot.py"), "utf8").replaceAll("\r\n", "\n");
    expect(src).toMatch(/if LIVE:\n.*\n\s+url = f"http:\/\/127\.0\.0\.1:\{PORT\}\/"\n/);
    expect(src).toMatch(/if not live_ready\(f"http:\/\/127\.0\.0\.1:\{PORT\}\/world\?peek=1", LANES, 60\):/);
    expect(src).toContain('"TNI_HERDR": "off"');
  });
  // (a rig never touches a live server: the shell it runs from may hand it Command Bridge's URL, or leave it to search)
  it("the rig's server and gatherer never ask a live Command Bridge or herdr, whatever the shell it runs from says", () => {
    for (const shell of [{}, { TNI_BRIDGE: "auto" }, { TNI_BRIDGE: "http://127.0.0.1:8790/?token=x" }]) {
      const env = py(`c.rig_env("/rig", ${JSON.stringify({ ...shell, PATH: "/bin" })})`);
      expect([env.TNI_BRIDGE, env.TNI_HERDR, env.HOME, env.PATH], JSON.stringify(shell)).toEqual(["off", "off", "/rig", "/bin"]);
    }
    const src = readFileSync(join(SCRIPTS, "cold_boot.py"), "utf8");
    expect(src).toContain("env = rig_env(tmp, os.environ)");
  });
  // (--cast N: a busy world draws twenty or so agents, the cast 5, and the floors wait on each one's still: a run at that
  // size needs that many characters, each with art of its own)
  it("--cast N widens the live cast to N working agents, its own first, then named characters not already in it", () => {
    const names = ["altair", "lyra", "magnus", "nova", "rigel", "vega", "zed"];
    const doc = py(`c.widen(json.load(open(${JSON.stringify(CAST)}))[0], 8, ${JSON.stringify(names)})`);
    expect(doc.agents.map((a: any) => a.lane)).toEqual([...cast[0].agents.map((a: any) => a.lane), "altair", "nova", "zed"]);
    // (each added agent at one of the cast's own calls in turn, so its log is written as theirs are)
    expect(doc.agents.slice(5).map((a: any) => a.doing)).toEqual(cast[0].agents.slice(0, 3).map((a: any) => a.doing));
    expect(py(`c.widen(json.load(open(${JSON.stringify(CAST)}))[0], 3, [])`).agents.length).toBe(3);
  });
  it("--cast N with more agents than characters is refused, never repeated", () => {
    const code = `import sys, json; sys.argv = ["cold_boot.py"]; import cold_boot as c\ntry:\n  c.widen(json.load(open(${JSON.stringify(CAST)}))[0], 9, ["a", "b"])\nexcept ValueError as e: print(e)`;
    const r = spawnSync(PYTHON, ["-c", code], { cwd: SCRIPTS, encoding: "utf8", timeout: 30_000 });
    expect(r.stdout.trim()).toBe("--cast 9: the cast has 7 characters");
  });
  it("--cast is read with --live, the page waits for all N, and without --live it is refused and nothing runs", () => {
    expect(py("[c.CAST_N, c.LANES]", ["--live", "--cast", "14"])).toEqual([14, 14]);
    expect(py("[c.CAST_N, c.LANES]", ["--live"])).toEqual([0, 5]);
    const r = spawnSync(PYTHON, ["-c", `import sys; sys.argv = ["cold_boot.py", "--cast", "14"]; import cold_boot`], { cwd: SCRIPTS, encoding: "utf8", timeout: 30_000 });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("--cast N needs --live");
  });
  // (the warmed fringe worker is paid by every page load: a page with nobody to draw made none before)
  it("--idle: the live page with no session written, measured once its floors are in and it has settled", () => {
    expect(py("[c.IDLE, c.LIVE, c.IDLE_SETTLE_S]", ["--idle"])).toEqual([true, false, 3]);
    const src = readFileSync(join(SCRIPTS, "cold_boot.py"), "utf8").replaceAll("\r\n", "\n");
    // (no logs: the session files are written only under --live)
    expect(src).toMatch(/    if LIVE:\n        cast = json\.loads/);
    expect(src).toMatch(/        if IDLE:\n            return idle_runs\(f"http:\/\/127\.0\.0\.1:\{PORT\}\/"\)\n/);
    expect(src).toContain(`page.wait_for_function("performance.getEntriesByName('tni:floors', 'mark').length > 0 || !!window.__fatal"`);
    expect(src).toContain(`"workers": len(page.workers), "browser_uss_mb": round(mb, 1),`);
  });
});
