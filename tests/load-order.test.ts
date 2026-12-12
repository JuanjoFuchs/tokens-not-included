// THE LOAD ORDER (src/web/load-order.ts): on a phone link the first agent waited 18.6 s behind every floor sheet after its
// own still was in at 9.7 s, the stills sharing the link with 5 MB. So the agents are placed early, always. Checked here: the
// gate opens when the first world's stills are in, at once for nobody, and at its wait whatever happens; the page holds the
// floor sheets at the gate, puts the building up at it and hides a sheet not in yet, with no switch back to the old order.
// That the first agent comes sooner is the phone run's.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";
import { bunkArt, gateWorkers, stillsGate, STILLS_WAIT_MS } from "../src/web/load-order";

const tick = () => new Promise((ok) => setTimeout(ok, 0));

describe("the colony's load order", () => {
  it("the gate opens once every still of the first world is in, a failed one counted as in", async () => {
    const timers: number[] = [];
    const g = stillsGate(STILLS_WAIT_MS, (_f, ms) => { timers.push(ms); });
    let a!: () => void, b!: (e: Error) => void;
    g.stills([new Promise<void>((ok) => { a = ok; }), new Promise<void>((_ok, no) => { b = no; })]);
    a(); await tick();
    expect(g.opened).toBe(false);
    b(new Error("404")); await tick();
    expect(g.opened).toBe(true);
    expect(timers).toEqual([STILLS_WAIT_MS]);
  });
  it("the stills the floors wait for are the first world's agents not asleep: at work, in the cafe, anywhere but the bunks", () => {
    const w = (lane: string, room: string) => ({ lane, at: { room } });
    const world = [w("a", "floor"), w("b", "sleep"), w("c", "cafe"), w("d", "sleep"), w("e", "floor")];
    expect(gateWorkers(world).map((x) => x.lane)).toEqual(["a", "c", "e"]);
    expect(gateWorkers([w("z", "sleep")])).toEqual([]);
  });
  it("a world with nobody in it opens it at once; a still that never answers holds it only until the wait", async () => {
    const empty = stillsGate(STILLS_WAIT_MS, () => {});
    empty.stills([]);
    expect(empty.opened).toBe(true);
    let fire!: () => void;
    const stuck = stillsGate(STILLS_WAIT_MS, (f) => { fire = f; });
    stuck.stills([new Promise(() => {})]);
    await tick();
    expect(stuck.opened).toBe(false);
    fire();
    await stuck.gate;
    expect(stuck.opened).toBe(true);
  });
});

// (placed early, the made bunk sheet can land before the bare one; a bunk with a sleeper read the bare one's image and
// threw inside the draw, which skipped every worker after the bunks until it landed)
describe("the bunks while their sheets land", () => {
  it("with a sleeper's bunk drawn from both sheets, one missing draws every bunk made; no made sheet, none", () => {
    expect(bunkArt(true, true)).toBe("both");
    expect(bunkArt(true, false)).toBe("made");
    expect(bunkArt(false, true)).toBe("none");
    expect(bunkArt(false, false)).toBe("none");
  });
  it("the page reads it: a bunk counts as taken, so drawn bare with a pillow, only when both are in", () => {
    const colony = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
    expect(colony).toContain("const bunks = bunkArt(!!props.bunk, !!props.bunkBare);");
    expect(colony).toContain('if (bunks !== "none") {');
    expect(colony).toContain('const used = bunks === "both" && [...taken].some((i) => bedOf(i).bunk === b);');
    // (the pillow, the bare frame and the ladder are drawn only for a used bunk)
    expect([...colony.matchAll(/pillowOf\(tier\)/g)]).toHaveLength(1);
    expect(colony).toMatch(/if \(used\) for \(let i = b \* BED_TIERS;/);
  });
});

describe("the page places the agents early, always", () => {
  const colony = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
  it("the floor sheets wait at the gate, and ready is the gate", () => {
    expect(colony).toMatch(/const restLoaded = stillsFirst\.gate\r?\n/);
    expect(colony).toContain("const ready = stillsFirst.gate.then(() => { if (!isReady) floorsUp(); });");
    // (the first world's stills feed it, once, the sleepers' left for after the floors)
    expect(colony).toMatch(/if \(!gateFed\) \{ gateFed = true; stillsFirst\.stills\(stills\); \}/);
    expect(colony).toContain("const stills = gateWorkers(model.workers || []).map((w) => wantArt(characterOf(w), true));");
    // (each floor sheet drawn as it lands)
    expect(colony).toMatch(/T\[k\] = await orNullAfter\(load\(n\), REST_LOAD_MS\); floorArtLanded\(\);/);
    // (a sheet not in yet is hidden, never a white box)
    expect(colony).toContain("if (!tex) m.visible = false;");
    // (the runs and actions go out only once every floor sheet is in)
    expect(colony).toContain("if (isReady && restIn && firstDrawn && !restStarted)");
  });
  it("there is no switch back to the old order: the page's address chooses nothing", () => {
    expect(colony).not.toMatch(/loadOrder|order=/);
    expect(readFileSync(join(__dirname, "..", "src", "web", "load-order.ts"), "utf8")).not.toMatch(/location|search/);
  });
  // (the look: what appears when, a picture a second on a phone-sized page, so two builds lie side by side)
  it("cold_boot.py --stills: a picture each second, named by label and second, phone-sized, before the timed runs", () => {
    const code = `import sys, json; sys.argv = ["cold_boot.py", "--stills", "3", "--stills-dir", "D", "--label", "early"]; import cold_boot as c; print(json.dumps([c.STILLS, c.STILLS_SIZE, [(s, p.replace("\\\\", "/")) for s, p in c.still_paths(c.STILLS_DIR, c.LABEL, c.STILLS)]]))`;
    const r = spawnSync(PYTHON, ["-c", code], { cwd: join(__dirname, "..", "scripts"), encoding: "utf8", timeout: 30_000 });
    expect(r.stderr).toBe("");
    expect(JSON.parse(r.stdout)).toEqual([3, { width: 390, height: 844 }, [[1, "D/early-01s.png"], [2, "D/early-02s.png"], [3, "D/early-03s.png"]]]);
    const boot = readFileSync(join(__dirname, "..", "scripts", "cold_boot.py"), "utf8");
    // (taken before the timed runs, so their medians never include it, with the page's errors beside the pictures)
    expect(boot).toMatch(/if STILLS:\r?\n\s*still_errors: list\[str\] = \[\]\r?\n\s*print\(json\.dumps\(\{"label": LABEL, "stills": stills_pass\(b, url, still_errors\), "page_errors": still_errors\}\), flush=True\)\r?\n\s*for i in range\(RUNS\):/);
    // (each timed run reports the page's own errors: a throw inside a draw skips what comes after it)
    expect(boot).toContain('page.on("pageerror", lambda e: page_errors.append(str(e)))');
    expect(boot).toContain('row["page_errors"] = page_errors');
  });
});
