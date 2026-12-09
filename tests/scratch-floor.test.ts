// THE SCRATCH FLOOR (the project owner: "I think we should have like a floor that is like trash ... that represents that
// scratch pad slash no-repo. You know, it is a floor that is disorganized, it does not have stations per se." · "there must be
// some piling or stacking, you know, because the scratch pads had a lot of files" · "I would not want the scratch pad floor to
// cause the colony to grow." · "that floor should accommodate to whatever size the colony is at and the boxes should pile up,
// as necessary"): a file outside every repository is a place. The rule is the engine's (src/server/kinds.ts scratchThings,
// world.ts touchOf and step), the page only draws the boxes the world counts (src/web/layout.ts boxPile).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AgentRecord, AgentState } from "../src/server/agents";
import { doingOf } from "../src/server/builder";
import { PILE_ROWS as ENGINE_ROWS, SCRATCH_FLOOR, SCRATCH_PILE, SCRATCH_STACK_MAX, byScore, isAbsolutePath, pileCounts, pileId, pilePlaces, pileStacks, scratchId, scratchThings, taskOutputId } from "../src/server/kinds";
import { drawnKey, powerOf } from "../src/server/power";
import { SCRATCH_ART, SCRATCH_PILE_KEY, scratchLook, touchOf, transform, type World } from "../src/server/world";
import { BOX_SCALE, PILE_ROWS, boxPile, pileExtent, thingBoxes, wingNeed } from "../src/web/layout";
import { parseWorld, worldModel } from "../src/web/world";

const T = 1584781200;
const rec = (r: Partial<AgentRecord>): AgentRecord => ({ lane: "worker-a", up: true, lead: null, leads: false, activity: "working", since: T - 20, doing: null, recent: [], voice: null, briefing: null, jobs: [], ...r });
const file = (target: string, repo: string | null, t: number, op: "read" | "write" = "write") => ({ tool: op === "read" ? "Read" : "Edit", target, repo, note: null, command: null, sub: null, op, t });
const scratch = (name: string, t: number, op: "read" | "write" = "write") => file(`C:/tmp/pad/${name}`, null, t, op);
const repoFile = (name: string, t: number) => file(`D:/work/shop/src/${name}`, "shop", t);
const boxKey = (name: string) => `${SCRATCH_FLOOR}|o|${scratchId(`C:/tmp/pad/${name}`)}`;
/** The world after each document, each a list of agent records at its time. */
const worlds = (...docs: [number, Partial<AgentRecord>[]][]): World[] => transform(docs.map(([t, agents]) => ({ t, agents: agents.map(rec) })));
const floorOf = (w: World, key: string) => w.floors.find((f) => f.key === key);
const at = (w: World, lane: string) => w.agents.find((a) => a.lane === lane)!.at;

describe("which call is scratch work (touchOf)", () => {
  it("a read or a write of a file outside every repository: the scratch floor, by its id, either separator the same", () => {
    expect(touchOf(scratch("probe.py", T))).toEqual({ at: { floor: SCRATCH_FLOOR, object: scratchId("C:/tmp/pad/probe.py"), op: "write", file: "probe.py" }, kind: "source" });
    expect(touchOf(file("C:\\tmp\\pad\\out.log", null, T, "read"))!.at).toEqual({ floor: SCRATCH_FLOOR, object: scratchId("C:/tmp/pad/out.log"), op: "read", file: "out.log" });
    expect(touchOf(file("/tmp/pad/notes.md", null, T, "read"))!.at.floor).toBe(SCRATCH_FLOOR);
  });
  // A WORLD IS SAVED IN FIXTURES, SHOTS AND REPORTS: a repository's file goes out by its path inside the repository, and a
  // scratch file has only its whole path, which names a home folder. So its id is a hash and its name, never the path
  it("NO PATH LEAVES: a scratch file's id is a short hash and its name; one name in two folders is two things", () => {
    const home = "C:/Users/someone/AppData/Local/Temp/claude/abc/scratchpad/probe.py";
    expect(scratchId(home)).toMatch(/^[0-9a-f]{8}\/probe\.py$/);
    expect(scratchId(home.replaceAll("/", "\\"))).toBe(scratchId(home));
    expect(scratchId("C:/tmp/a/probe.py")).not.toBe(scratchId("C:/tmp/b/probe.py"));
    const [w] = worlds([T, [{ doing: file(home, null, T - 1) }]], [T + 5, [{ doing: file("C:/Users/someone/notes/old.txt", null, T + 4) }]]).slice(-1);
    expect(JSON.stringify(w)).not.toMatch(/someone|AppData|Users/);
    expect(floorOf(w, SCRATCH_FLOOR)!.stations.map((s) => s.label).sort()).toEqual(["old.txt", "probe.py"]);
  });
  it("a file in a repository is its repository's, as ever", () => {
    expect(touchOf(repoFile("cart.ts", T))!.at.floor).toBe("shop");
  });
  it("a path relative to nobody knows where is no place", () => {
    expect(touchOf(file("pad/probe.py", null, T))).toBeNull();
    expect([isAbsolutePath("C:/x"), isAbsolutePath("C:\\x"), isAbsolutePath("/x"), isAbsolutePath("x/y"), isAbsolutePath("./x")]).toEqual([true, true, true, false, false]);
  });
  // (the user's ruling on a script: one run from a repository shows in that repository; outside every one it stays its command)
  it("a shell call that runs a file outside every repository stays its command", () => {
    const run = { tool: "Bash", target: null, repo: null, note: null, command: "probe.py", sub: null, op: null, t: T };
    expect(touchOf(run)!.at).toMatchObject({ floor: "$ probe.py", machine: "probe.py" });
    // (and a call with a target but no read or write of its own, a job's, is never scratch)
    expect(touchOf({ ...run, command: null, target: "C:/tmp/pad/probe.py" })).toBeNull();
  });
});

// A READ OF ITS OWN BACKGROUND JOB'S OUTPUT IS THAT JOB'S (kinds.ts TASK_OUTPUT; the stream's `output_of`, by which spend is
// placed too): a lead reads its watch's output file at every wake, and would live on the scratch floor
describe("a background job's own output is no scratch work", () => {
  const out = "C:/Users/someone/AppData/Local/Temp/claude/x/tasks/b1jo7t3kd.output";
  it("the one pattern names a job's output file and its id, either separator, and nothing else", () => {
    expect([taskOutputId(out), taskOutputId(out.replaceAll("/", "\\")), taskOutputId("C:/tmp/tasks/notes.md"), taskOutputId("C:/tmp/b1.output")]).toEqual(["b1jo7t3kd", "b1jo7t3kd", undefined, undefined]);
  });
  it("the call record carries it from the stream's event (doingOf), and the world places nothing for it (touchOf)", () => {
    const call = { tool: "Read", op: "read", path: out, runs: [] as [string, string | null][], t: T };
    const files = () => ({ repo: null, note: null });
    expect(doingOf({ ...call, output: true }, files)).toMatchObject({ target: out, repo: null, op: "read", output: true });
    expect("output" in doingOf(call, files)).toBe(false);
    expect(touchOf(doingOf({ ...call, output: true }, files))).toBeNull();
    expect(touchOf(doingOf(call, files))!.at.floor).toBe(SCRATCH_FLOOR);
  });
  it("an agent that reads its job's output stays where it was: no scratch floor comes up for it", () => {
    const read = { ...file(out, null, T + 69, "read"), output: true as const };
    const w = worlds([T, [{ doing: repoFile("cart.ts", T - 1) }]], [T + 70, [{ doing: read }]]);
    expect(floorOf(w[1], SCRATCH_FLOOR)).toBeUndefined();
    expect(at(w[1], "worker-a")).toEqual({ floor: "shop", station: "shop|o|src/cart.ts", pose: "stand" });
  });
  it("the station counter and the attribution read the event's `output_of` into the same record", () => {
    // (attribution.ts callStations: the one rule every overlay that places a call reads, the spend and the runs)
    for (const [f, tail] of [["counts.ts", "this.files"], ["attribution.ts", "files"]]) expect(readFileSync(join(__dirname, "..", "src", "server", f), "utf8"), f).toContain(`output: !!e.output_of, t: e.t }, ${tail});`);
    expect(readFileSync(join(__dirname, "..", "src", "server", "builder.ts"), "utf8")).toContain("...(e.output_of ? { output: true as const } : {}), waits:");
  });
});

describe("the floor's things (scratchThings): boxes in use, the rest on one pile", () => {
  const th = (id: string, t: number, shares: Record<string, number> = { a: 1 }) => ({ id, kind: "source", top: "", t, n: 1, lit: false, shares });
  const by = byScore(T);
  it("a file someone stands at is a loose box; every other file of the window is on the pile, counted", () => {
    const all = [th("p/a.py", T - 5), th("p/b.py", T - 4000), th("p/c.py", T - 90000)];
    const s = scratchThings(all, (x) => x.id === "p/a.py", 12, T - 900, by);
    expect(s.things.map((x) => x.id)).toEqual(["p/a.py", SCRATCH_PILE]);
    expect([s.files, [...s.piled].sort()]).toEqual([2, ["p/b.py", "p/c.py"]]);
    expect(s.things.every((x) => x.lit)).toBe(true);
  });
  it("nobody at any, but one touched in the last 15 minutes: the pile alone", () => {
    const s = scratchThings([th("p/a.py", T - 60), th("p/b.py", T - 4000)], () => false, 12, T - 900, by);
    expect([s.things.map((x) => x.id), s.files]).toEqual([[SCRATCH_PILE], 2]);
  });
  it("nobody at any and none touched since: no floor at all", () => {
    const s = scratchThings([th("p/a.py", T - 901), th("p/b.py", T - 4000)], () => false, 12, T - 900, by);
    expect([s.things, s.files, s.piled.size]).toEqual([[], 0, 0]);
  });
  it("every file stood at, and they fit: boxes, no empty pile", () => {
    const s = scratchThings([th("p/a.py", T - 5), th("p/b.py", T - 6)], () => true, 4, T - 900, by);
    expect([s.things.map((x) => x.id).sort(), s.files]).toEqual([["p/a.py", "p/b.py"], 0]);
  });
  it("NEVER MORE THINGS THAN `most`, the pile included: the files stood at past it are on the pile", () => {
    const all = Array.from({ length: 9 }, (_, i) => th(`p/f${i}.py`, T - 10 - i));
    for (const most of [2, 3, 5, 9]) {
      const s = scratchThings(all, () => true, most, T - 900, by);
      expect(s.things.length, `most ${most}`).toBeLessThanOrEqual(most);
      // (a file's id has a `/`, a place of the pile none: every file is a box or on the pile, none twice, none lost)
      expect(s.things.filter((x) => x.id.includes("/")).length + s.files, `most ${most}`).toBe(9);
    }
    // (nor with files nobody stands at, however many: the pile takes the places there are and no more)
    for (const [files, most] of [[1, 4], [30, 4], [5000, 4], [5000, 12], [5000, 0]]) {
      const lots = Array.from({ length: files }, (_, i) => th(`q/f${i}.py`, T - 10 - i));
      expect(scratchThings(lots, () => false, most, T - 900, by).things.length, `${files} files, most ${most}`).toBeLessThanOrEqual(Math.max(2, most));
    }
    // (all nine stood at with room for nine: nine boxes, no pile)
    expect(scratchThings(all, () => true, 9, T - 900, by).things.map((x) => x.id)).not.toContain(SCRATCH_PILE);
    // (the colony with no other floor at all: a box and the pile, the least a scratch floor is)
    expect(scratchThings(all, () => true, 0, T - 900, by).things.map((x) => x.id)).toEqual(["p/f0.py", SCRATCH_PILE]);
  });
  it("the pile's shares are its files' summed, its time its newest file's", () => {
    const s = scratchThings([th("p/a.py", T - 50, { vela: 2 }), th("p/b.py", T - 20, { vela: 1, castor: 3 })], () => false, 12, T - 900, by);
    expect(s.things[0]).toMatchObject({ id: SCRATCH_PILE, t: T - 20, shares: { vela: 3, castor: 3 } });
  });
});

// THE FLOOR'S WHOLE WIDTH BEFORE ITS HEIGHT IS CAPPED (the ruling on the pile, from "that floor should accommodate to whatever
// size the colony is at"): a box a file; the pile lies along every place the floor has left, one row across them all before
// any place has a second; only past what the places hold does the count alone carry the rest
describe("the pile: a box a file, the floor's width before its height (pilePlaces, pileStacks)", () => {
  it("it takes as many places as its first row needs, to the room there is; one at least", () => {
    expect([[1, 5], [3, 5], [4, 5], [9, 5], [15, 5], [16, 5], [100, 5], [100, 1], [100, 0]].map(([files, room]) => pilePlaces(files, room))).toEqual([1, 1, 2, 3, 5, 5, 5, 1, 1]);
  });
  it("a row fills across every place before the next begins above it, from the first place on", () => {
    expect([[1, 1], [3, 1], [4, 1], [6, 1], [4, 2], [7, 3], [9, 3], [10, 3], [14, 3], [16, 3], [18, 3]].map(([files, places]) => pileStacks(files, places)))
      .toEqual([[1], [3], [4], [6], [3, 1], [3, 3, 1], [3, 3, 3], [4, 3, 3], [5, 5, 4], [6, 5, 5], [6, 6, 6]]);
  });
  it("the places a pile is given never outnumber its files (pilePlaces), so none is left with no box", () => {
    for (let files = 1; files <= 40; files++) for (const room of [1, 2, 5, 12]) expect(pileStacks(files, pilePlaces(files, room)).every((n) => n >= 1), `${files} files, room ${room}`).toBe(true);
  });
  it("a box a file to what the places hold, and never a box more however many files", () => {
    for (const [files, places] of [[1, 1], [5, 2], [17, 3], [18, 3], [19, 3], [5000, 3], [5000, 12]]) {
      const boxes = pileStacks(files, places);
      expect(boxes.reduce((a, b) => a + b, 0), `${files} files on ${places}`).toBe(Math.min(files, places * SCRATCH_STACK_MAX));
      expect(Math.max(...boxes), `${files} files on ${places}`).toBeLessThanOrEqual(SCRATCH_STACK_MAX);
    }
  });
  it("as the rule gives them: 20 files with six places free lie along all six, five boxes then threes; 2 files take one", () => {
    const lots = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `q/f${i}.py`, kind: "source", top: "", t: T - 10 - i, n: 1, lit: false, shares: { a: 1 } }));
    const wide = scratchThings(lots(20), () => false, 6, T - 900, byScore(T));
    expect(wide.things.map((x) => [x.id, wide.stacks.get(x.id)])).toEqual([["pile", 5], ["pile-2", 3], ["pile-3", 3], ["pile-4", 3], ["pile-5", 3], ["pile-6", 3]]);
    // (the count, the shares and the touches are the first place's alone, so no sum over the floor counts them twice)
    expect(wide.things.map((x) => [x.n, Object.keys(x.shares).length])).toEqual([[20, 1], ...Array(5).fill([0, 0])]);
    const few = scratchThings(lots(2), () => false, 6, T - 900, byScore(T));
    expect(few.things.map((x) => [x.id, few.stacks.get(x.id)])).toEqual([["pile", 2]]);
    expect([pileId(0), pileId(1), pileId(5)]).toEqual([SCRATCH_PILE, "pile-2", "pile-6"]);
  });
  it("the page's rows are the engine's", () => {
    expect([...PILE_ROWS]).toEqual([...ENGINE_ROWS]);
    expect(SCRATCH_STACK_MAX).toBe(6);
  });
});

describe("the world's scratch floor (step)", () => {
  it("an agent on a scratch file stands at that file's box, named for the file, on a floor that was not there before", () => {
    const [before, after] = worlds([T, [{ doing: repoFile("cart.ts", T - 1) }]], [T + 70, [{ doing: scratch("probe.py", T + 69) }]]);
    expect(floorOf(before, SCRATCH_FLOOR)).toBeUndefined();
    expect(at(after, "worker-a")).toEqual({ floor: SCRATCH_FLOOR, station: boxKey("probe.py"), pose: "vwrite" });
    expect(floorOf(after, SCRATCH_FLOOR)!.stations).toMatchObject([{ key: boxKey("probe.py"), art: SCRATCH_ART, label: "probe.py", touching: "probe.py", stack: 1, lit: true }]);
  });
  it("reading it is the read pose", () => {
    const [w] = worlds([T, [{ doing: scratch("out.log", T - 1, "read") }]]);
    expect(at(w, "worker-a")).toEqual({ floor: SCRATCH_FLOOR, station: boxKey("out.log"), pose: "vread" });
  });
  // (beside a floor of four stations, so the scratch floor has room: its limit is the next tests')
  const shop4 = [0, 1, 2, 3].map((i) => repoFile(`s${i}.ts`, T - 60 + i));
  // ONE MOVE AT A TIME (spec 003): the box an agent was last drawn at stays one document more, since it may still be walking
  // to it; a box that left under a walk made the next place due before that walk was (tests/walks.test.ts)
  it("the file it left goes on the pile once its agent is drawn elsewhere, a document later, and the pile says how many it holds", () => {
    const one = (name: string, t: number, more: object[] = []) => [{ doing: scratch(name, t), recent: [scratch(name, t), ...more] }] as Partial<AgentRecord>[];
    const w = worlds([T, one("a.py", T - 1, shop4)], [T + 5, one("b.py", T + 4)], [T + 10, one("c.py", T + 9)], [T + 15, one("c.py", T + 9)]);
    const pad = (x: World) => floorOf(x, SCRATCH_FLOOR)!.stations.map((s) => [s.key, s.label, s.stack]).sort();
    expect(w.map(pad)).toEqual([
      [[boxKey("a.py"), "a.py", 1]],
      [[boxKey("a.py"), "a.py", 1], [boxKey("b.py"), "b.py", 1]],
      [[boxKey("b.py"), "b.py", 1], [boxKey("c.py"), "c.py", 1], [SCRATCH_PILE_KEY, "1 file", 1]],
      [[boxKey("c.py"), "c.py", 1], [SCRATCH_PILE_KEY, "2 files", 2]],
    ].map((row) => row.sort()));
    expect(w.map((x) => (at(x, "worker-a") as { station: string }).station)).toEqual([boxKey("a.py"), boxKey("b.py"), boxKey("c.py"), boxKey("c.py")]);
    // (the pile is never named for a file, nor says an agent's file)
    expect(floorOf(w[3], SCRATCH_FLOOR)!.stations.find((s) => s.key === SCRATCH_PILE_KEY)).toMatchObject({ touching: null, art: SCRATCH_ART, lit: true });
  });
  it("on a full floor the box it is still drawn at comes before a new one: its agent stands at the pile for that document, then at its new box", () => {
    // (no other floor: a box and one place of the pile, the least a scratch floor is)
    const w = worlds([T, [{ doing: scratch("a.py", T - 1) }]], [T + 5, [{ doing: scratch("b.py", T + 4) }]], [T + 10, [{ doing: scratch("c.py", T + 9) }]], [T + 15, [{ doing: scratch("c.py", T + 9) }]]);
    expect(w.map((x) => floorOf(x, SCRATCH_FLOOR)!.stations.length)).toEqual([1, 2, 2, 2]);
    expect(w.slice(2).map((x) => (at(x, "worker-a") as { station: string }).station)).toEqual([SCRATCH_PILE_KEY, boxKey("c.py")]);
  });
  it("no other floor carries a stack", () => {
    const [w] = worlds([T, [{ doing: scratch("a.py", T - 1), recent: [scratch("a.py", T - 1), repoFile("cart.ts", T - 2)] }]]);
    expect(floorOf(w, "shop")!.stations.every((s) => !("stack" in s))).toBe(true);
    expect(floorOf(w, SCRATCH_FLOOR)!.stations.every((s) => typeof s.stack === "number")).toBe(true);
  });
  // "I would not want the scratch pad floor to cause the colony to grow."
  it("NEVER WIDER THAN THE WIDEST OTHER FLOOR: five agents on five scratch files beside a floor of two stations are a box and the pile", () => {
    const lanes = ["a", "b", "c", "d", "e"];
    const agents = lanes.map((lane, i) => ({ lane, doing: scratch(`f${i}.py`, T - 1 - i), recent: [scratch(`f${i}.py`, T - 1 - i), ...(i === 0 ? [repoFile("cart.ts", T - 30), repoFile("pay.ts", T - 31)] : [])] }));
    const [w] = worlds([T, agents]);
    const shop = floorOf(w, "shop")!.stations.length, pad = floorOf(w, SCRATCH_FLOOR)!.stations;
    expect(shop).toBe(2);
    expect(pad.length).toBeLessThanOrEqual(shop);
    expect(pad.map((s) => s.key).sort()).toEqual([boxKey("f0.py"), SCRATCH_PILE_KEY].sort());
    // (the four with no box of their own stand at the pile, which holds their four files)
    expect(lanes.map((l) => (at(w, l) as { station: string }).station)).toEqual([boxKey("f0.py"), ...Array(4).fill(SCRATCH_PILE_KEY)]);
    expect(pad.find((s) => s.key === SCRATCH_PILE_KEY)).toMatchObject({ label: "4 files", stack: 4 });
    // (and the page's own measure of a floor's width, its stations a wing: the scratch floor needs no more than the shop)
    const need = (n: number) => wingNeed(Math.ceil(n / 2), { first: 300, tail: 150, step: 300 });
    expect(need(pad.length)).toBeLessThanOrEqual(need(shop));
  });
  // EVERY GROUP SAYS HOW MANY IT HOLDS (the first look: only the first place had a count, "13 FILES", the other groups none)
  it("beside a floor of six stations, twenty scratch files lie along the six places: a box in use and the pile on the other five, each place named by its own files", () => {
    const pad = Array.from({ length: 20 }, (_, i) => scratch(`f${i}.py`, T - 40 + i)), shop = Array.from({ length: 6 }, (_, i) => repoFile(`s${i}.ts`, T - 60 + i));
    const [w] = worlds([T, [{ doing: pad[19], recent: [...pad].reverse().concat(shop) }]]);
    const stations = floorOf(w, SCRATCH_FLOOR)!.stations;
    expect(floorOf(w, "shop")!.stations).toHaveLength(6);
    expect(stations).toHaveLength(6);
    expect(at(w, "worker-a")).toMatchObject({ station: boxKey("f19.py") });
    const piles = stations.filter((s) => s.key !== boxKey("f19.py")).sort((a, b) => (a.key < b.key ? -1 : 1));
    // (19 files on five places: a first row of three across all five, then four more from the first place on)
    expect(piles.map((s) => [s.key.split("|o|")[1], s.label, s.stack, s.touching])).toEqual([["pile", "5 files", 5, null], ["pile-2", "5 files", 5, null], ["pile-3", "3 files", 3, null], ["pile-4", "3 files", 3, null], ["pile-5", "3 files", 3, null]]);
    expect(piles.reduce((n, s) => n + s.stack!, 0)).toBe(19);
    expect(piles.reduce((n, s) => n + Number(s.label.split(" ")[0]), 0)).toBe(19);
  });
  it("hundreds of files: the same two things, the count on the pile, its boxes at their most", () => {
    const many = Array.from({ length: 300 }, (_, i) => scratch(`gen/f${i}.py`, T - 400 + i));
    const docs = Array.from({ length: 30 }, (_, d): [number, Partial<AgentRecord>[]] => [T - 400 + (d + 1) * 10, [{ doing: many[(d + 1) * 10 - 1], recent: many.slice(d * 10, (d + 1) * 10).reverse() }]]);
    const w = worlds(...docs).at(-1)!;
    // (its calls play one at a time, spec 003, so the box is the file whose call is playing, not the newest written)
    // (and on a floor this full it may stand at the pile for a document: the test above)
    const stations = floorOf(w, SCRATCH_FLOOR)!.stations, box = stations.find((s) => s.key !== SCRATCH_PILE_KEY)!;
    expect(stations).toHaveLength(2);
    expect(stations.find((s) => s.key === SCRATCH_PILE_KEY)).toMatchObject({ label: "299 files", stack: SCRATCH_STACK_MAX });
    expect(stations.map((s) => s.key)).toContain((at(w, "worker-a") as { station: string }).station);
    expect([box.stack, box.label]).toEqual([1, expect.stringMatching(/^f\d+\.py$/)]);
  });
  it("a world with a scratch floor is one the page takes, its stacks carried to the renderer's model", () => {
    const w = worlds([T, [{ doing: scratch("a.py", T - 1) }]], [T + 5, [{ doing: scratch("b.py", T + 4) }]])[1];
    const m = worldModel(parseWorld(JSON.parse(JSON.stringify(w))));
    expect(m.floors.find((f) => f.key === SCRATCH_FLOOR)!.things.map((t) => t.stack).sort()).toEqual([1, 1]);
    expect(() => parseWorld({ ...w, floors: w.floors.map((f) => ({ ...f, stations: f.stations.map((s) => ({ ...s, stack: 0 })) })) })).toThrow("malformed");
  });
});

// THE SCENE TO WATCH IT BY (scripts/demo_world.py `scratch`, played at /?agents=demo-scratch): made-up files in a made-up
// scratchpad, through the same transform as any fixture
describe("the demo scene shows it", () => {
  const docs = JSON.parse(readFileSync(join(__dirname, "..", "web", "fixtures", "demo", "demo-scratch.json"), "utf8")) as AgentState[];
  const roster = JSON.parse(readFileSync(join(__dirname, "..", "web", "fixtures", "demo", "demo-scratch.roster.json"), "utf8")) as string[];
  const all = transform(docs, roster);
  const padOf = (w: World) => floorOf(w, SCRATCH_FLOOR)!.stations;
  it("the scratch floor is there from the first second to the last, never with more things than the widest other floor", () => {
    for (const w of all) {
      const widest = Math.max(...w.floors.filter((f) => f.key !== SCRATCH_FLOOR).map((f) => f.stations.length));
      expect(padOf(w).length, `t ${w.t}`).toBeLessThanOrEqual(widest);
      expect(padOf(w).length, `t ${w.t}`).toBeGreaterThan(1);
    }
  });
  it("its pile says how many files it holds, a box a file, more by the end than at the start, along several places", () => {
    // (the pile's count is its places' counts together, each place saying its own)
    const counted = (w: World) => padOf(w).filter((s) => !s.key.includes("/")).reduce((n, s) => n + Number(/^(\d+) files?$/.exec(s.label)![1]), 0);
    const boxes = (w: World) => padOf(w).filter((s) => !s.key.includes("/")).reduce((n, s) => n + s.stack!, 0);
    const first = all[0], last = all.at(-1)!;
    expect(counted(first)).toBeGreaterThanOrEqual(12);
    expect(counted(last)).toBeGreaterThan(counted(first) + 6);
    for (const w of [first, last]) expect(boxes(w), `t ${w.t}`).toBe(counted(w));
    expect(padOf(last).filter((s) => !s.key.includes("/")).length).toBeGreaterThan(2);
  });
  // (the first look at this scene: two agents on one floor "both show 5:00, identical clocks again". The clock's own rule
  // is tests/station-clock.test.ts; this holds the scene: nobody is at work beside another from the same second)
  it("no two station clocks read the same at any second of the scene, and none begins minutes in", () => {
    for (const w of all) {
      const reads = w.floors.flatMap((f) => f.stations).filter((s) => s.clock).map((s) => s.clock!.held ?? w.t - s.clock!.since);
      expect(new Set(reads).size, `t ${w.t}: ${JSON.stringify(reads)}`).toBe(reads.length);
      for (const r of reads) expect(r, `t ${w.t}`).toBeLessThan(60);
    }
    expect(all.filter((w) => w.floors.flatMap((f) => f.stations).filter((s) => s.clock).length >= 2).length).toBeGreaterThan(10);
  });
  it("the one writing probes stands at a probe's box, and the one that went back to the repo is on the repo's floor", () => {
    const last = all.at(-1)!, sirius = at(last, "sirius") as { station: string };
    expect(padOf(last).find((s) => s.key === sirius.station)!.label).toMatch(/^probe-\d\d\.py$/);
    expect(at(last, "orion")).toMatchObject({ floor: "command-bridge" });
  });
});

describe("how a scratch thing looks (scratchLook)", () => {
  const boxes = new Map([["pile", 6], ["pile-2", 3]]);
  it("a box: one, by its file; each place of the pile: its boxes, named by the files it holds itself, a box a file", () => {
    expect(scratchLook({ key: boxKey("a.py"), label: "a.py", touching: "a.py" }, 9, boxes)).toEqual({ art: SCRATCH_ART, label: "a.py", touching: "a.py", stack: 1 });
    expect(scratchLook({ key: SCRATCH_PILE_KEY, label: "pile", touching: "a.py" }, 9, boxes)).toEqual({ art: SCRATCH_ART, label: "6 files", touching: null, stack: 6 });
    expect(scratchLook({ key: `${SCRATCH_FLOOR}|o|pile-2`, label: "pile-2", touching: "a.py" }, 9, boxes)).toEqual({ art: SCRATCH_ART, label: "3 files", touching: null, stack: 3 });
    expect(scratchLook({ key: SCRATCH_PILE_KEY, label: "pile", touching: null }, 1, new Map([["pile", 1]])).label).toBe("1 file");
  });
  it("MORE FILES THAN BOXES: the files past the boxes are shared out a place at a time, so the names still add up to the pile", () => {
    const full = new Map([["pile", 6], ["pile-2", 6], ["pile-3", 6]]);
    const names = [SCRATCH_PILE_KEY, `${SCRATCH_FLOOR}|o|pile-2`, `${SCRATCH_FLOOR}|o|pile-3`].map((key) => scratchLook({ key, label: "", touching: null }, 40, full));
    expect(names.map((n) => [n.label, n.stack])).toEqual([["14 files", 6], ["13 files", 6], ["13 files", 6]]);
    expect(pileCounts(40, [6, 6, 6])).toEqual([14, 13, 13]);
    expect(pileCounts(9, [6, 3])).toEqual([6, 3]);
    expect(pileCounts(299, [6])).toEqual([299]);
  });
  it("a place of the pile the rule no longer has (a floor lingering): one box, no name, never a count of none", () => {
    expect(scratchLook({ key: SCRATCH_PILE_KEY, label: "pile", touching: null }, 0, new Map())).toEqual({ art: SCRATCH_ART, label: "", touching: null, stack: 1 });
  });
});

describe("spend on scratch lands on the scratch floor (power.ts drawnKey), not on `$ tools`", () => {
  it("a scratch file with a box: its box; with none: the pile; with no scratch floor drawn: nowhere", () => {
    const drawn = new Set([boxKey("a.py"), SCRATCH_PILE_KEY]);
    expect(drawnKey(boxKey("a.py"), drawn)).toBe(boxKey("a.py"));
    expect(drawnKey(boxKey("old.py"), drawn)).toBe(SCRATCH_PILE_KEY);
    expect(drawnKey(boxKey("old.py"), new Set([boxKey("a.py")]))).toBeNull();
    expect(drawnKey("shop|o|src/gone.ts", drawn)).toBeNull();
  });
  it("the world's power: the box's own, the pile the rest of the scratch spend, the floor their sum", () => {
    const w = worlds([T, [{ doing: scratch("a.py", T - 1) }]], [T + 5, [{ doing: scratch("b.py", T + 4) }]], [T + 10, [{ doing: scratch("b.py", T + 4) }]])[2];
    const spend = (usd: number) => ({ usd, tokens: usd * 1000, calls: 1, by: new Map([["worker-a", usd]]), tokensBy: new Map([["worker-a", usd * 1000]]) });
    const stations = new Map([[boxKey("b.py"), spend(2)], [boxKey("a.py"), spend(3)], [boxKey("long-gone.py"), spend(5)], ["$ tools|m|Grep", spend(7)]]);
    const p = powerOf(w, { window: () => ({ stations, unplacedUsd: 0, unpriced: new Map() }) }, T + 10);
    expect(p.stations[boxKey("b.py")].usd).toBe(2);
    expect(p.stations[SCRATCH_PILE_KEY].usd).toBe(8);
    expect([p.floors[SCRATCH_FLOOR], p.elsewhere_usd]).toEqual([10, 7]);
  });
});

describe("the page draws the boxes the world counts (layout.ts boxPile)", () => {
  const W = 210, H = 223, X = 1000, Y = 500;
  it("one box: the art at BOX_SCALE, bottom-centred on the thing's place", () => {
    expect(boxPile(1, W, H, X, Y)).toEqual([{ w: W * BOX_SCALE, h: H * BOX_SCALE, x: X, yBase: Y }]);
  });
  it("it piles UPWARD: a row fills, then the next begins above it, each row centred, none wider than the first", () => {
    const rowsOf = (n: number) => { const ys = boxPile(n, W, H, X, Y).map((b) => b.yBase); return [...new Set(ys)].map((y) => ys.filter((v) => v === y).length); };
    expect([1, 2, 3, 4, 5, 6].map(rowsOf)).toEqual([[1], [2], [3], [3, 1], [3, 2], [3, 2, 1]]);
    for (let n = 1; n <= 6; n++) {
      const boxes = boxPile(n, W, H, X, Y), rows = new Map<number, number[]>();
      for (const b of boxes) rows.set(b.yBase, [...(rows.get(b.yBase) ?? []), b.x]);
      for (const xs of rows.values()) expect(xs.reduce((s, v) => s + v, 0) / xs.length, `${n} boxes`).toBeCloseTo(X);
      expect(pileExtent(boxes).span, `${n} boxes`).toBeLessThanOrEqual(3 * W * BOX_SCALE + 1e-9);
    }
  });
  it("its footprint never grows past the most, whatever the count asks: three boxes wide, inside one station's pitch, three rows high", () => {
    const most = pileExtent(boxPile(SCRATCH_STACK_MAX, W, H, X, Y));
    for (const n of [7, 60, 5000]) expect(pileExtent(boxPile(n, W, H, X, Y))).toEqual(most);
    expect(most.span).toBeLessThan(300);
    expect(most.top - Y).toBeCloseTo(3 * H * BOX_SCALE);
    // (under the ceiling: three rows of the tallest station's art stand lower than one station and a half)
    expect(most.top - Y).toBeLessThan(1.5 * H);
  });
  it("thingBoxes, the page's one call: a station is its art once, whole; a scratch thing its boxes, with their span and top", () => {
    expect(thingBoxes(undefined, W, H, X, Y)).toMatchObject({ boxes: [{ w: W, h: H, x: X, yBase: Y }], span: W, top: Y + H });
    for (const n of [1, 4, 6]) expect(thingBoxes(n, W, H, X, Y)).toMatchObject({ boxes: boxPile(n, W, H, X, Y), ...pileExtent(boxPile(n, W, H, X, Y)) });
  });
  // A NAME IS NEVER BEHIND THE AGENT AT ITS THING (the first look: a box's file name was "covered by the agent head"; "lift it
  // above the sprite like station labels"): a box is knee high, so its name stands where a station's does
  it("a scratch thing's name stands as high as a station's, over the whole art, never just over a low box; over the pile where that is higher", () => {
    const station = thingBoxes(undefined, W, H, X, Y).labelTop;
    expect(station).toBe(Y + H);
    for (const n of [1, 2, 3, 4, 5]) expect(thingBoxes(n, W, H, X, Y).labelTop, `${n} boxes`).toBe(station);
    expect(thingBoxes(1, W, H, X, Y).labelTop).toBeGreaterThan(thingBoxes(1, W, H, X, Y).top + H / 2);
    // (three rows are a little higher than the art: its name over them)
    const full = thingBoxes(6, W, H, X, Y);
    expect(full.labelTop).toBe(full.top);
    expect(full.top).toBeGreaterThan(station);
  });
  it("colony.ts draws every thing through that one call, and stands its name and its agent by what it returns", () => {
    const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
    expect(src).toContain("const drawn = thingBoxes(t.stack, w, h, x, fy - 4);");
    // (every box kept, `boxes`, so overlay 7 tints and the worms light the whole pile: ./heat.ts tintMeshes, ./worm.ts litMeshes)
    expect(src).toContain("const boxes = drawn.boxes.map((b) => dim(sprite(tex, b.w, b.h, b.x, b.yBase), t.lit)), still = boxes[0];");
    expect(src).toContain("const top = drawn.top;");
    expect(src).toContain("span: drawn.span, top, label, art: still, boxes };");
    expect(src).toContain("l.bx = x; l.by = drawn.labelTop + 24; l.key = key;");
    expect(src).toContain("l.station = { top: drawn.labelTop, ceil: roomCeil(fl.key), floor: room.floor, touched: !!t.touching };");
    // (no thing is drawn past it: the still's own sprite call is the only one in the stations' loop that takes `t.lit`)
    expect([...src.matchAll(/dim\(sprite\(tex, /g)]).toHaveLength(1);
  });
});
