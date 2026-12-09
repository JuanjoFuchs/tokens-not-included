// A shot is ready only when everyone in it is drawn as themselves (src/web/clock.ts): the floors drawn, the shot's clock at
// its time, and each named agent's sheets settled. Before this, `__ready` went true once the generic workers could draw, so a
// still of a named cast could catch an agent missing or frozen in its stand frame. And a staged scene's clock starts only
// once its whole cast is in (`castOf`, `castSettled`), so a late sheet doesn't make an agent join mid-scene; the live page,
// which has no scene, starts as before.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CAST_WAIT_S, castOf, castSettled, readyToShoot, sheetsFor, waitForCast } from "../src/web/clock";
import type { World } from "../src/web/world";

/** The names a file imports from its own modules (`./x`), and the names it declares: functions (generic too) and their
 *  parameters, classes, const/let/var (destructured too, and in for-of/in), arrow parameters (async too) and catch
 *  bindings. A return-type annotation (`): At =>`) isn't a declaration. */
function shadowed(src: string): string[] {
  const imported = [...src.matchAll(/import\s*\{([^}]*)\}\s*from\s*"\.[^"]*"/g)].flatMap((m) => m[1].split(","))
    .map((s) => s.replace(/\btype\b/, "").trim().split(/\s+as\s+/).pop()!).filter(Boolean);
  const names = (list: string) => list.split(",").map((p) => p.split(/[=:]/)[0].trim().replace(/^\.\.\./, ""));
  const declared = new Set<string>([
    ...[...src.matchAll(/\bfunction\s*\*?\s*(\w+)\s*(?:<[^>]*>)?\s*\(/g)].map((m) => m[1]),
    ...[...src.matchAll(/\bfunction\s*\*?\s*\w*\s*(?:<[^>]*>)?\s*\(([^()]*)\)/g)].flatMap((m) => names(m[1])),
    ...[...src.matchAll(/\bclass\s+(\w+)/g)].map((m) => m[1]),
    ...[...src.matchAll(/\b(?:const|let|var)\s+(\w+)\s*(?:[=;,]|\b(?:of|in)\b)/g)].map((m) => m[1]),
    ...[...src.matchAll(/\b(?:const|let|var)\s*[{[]([^}\]]*)[}\]]\s*(?:=|\b(?:of|in)\b)/g)]
      .flatMap((m) => m[1].split(",").map((p) => p.split(":").pop()!.split("=")[0].trim().replace(/^\.\.\./, ""))),
    ...[...src.matchAll(/\(([^()]*)\)\s*=>/g)].flatMap((m) => names(m[1])),
    ...[...src.matchAll(/(?<!:\s*)\b(\w+)\s*=>/g)].map((m) => m[1]),
    ...[...src.matchAll(/\bcatch\s*\(\s*(\w+)/g)].map((m) => m[1]),
  ].filter((n) => /^\w+$/.test(n)));
  return [...new Set(imported.filter((n) => declared.has(n)))];
}

describe("a file tsc doesn't check never shadows its own imports", () => {
  // colony.ts declared its own `waitFor` (a worker's queued walk), which shadowed the clock's imported one;
  // the cast wait called the walk, got undefined, and a staged scene's clock never started (a shot waited 300 s for
  // nothing). colony.ts is @ts-nocheck, so tsc couldn't say; the unit tests above import the clock directly, so only the
  // page caught it. Every @ts-nocheck file under src/ is held to it, for every kind of declaration.
  const nocheck = ["web", "server"].flatMap((d) => readdirSync(join(__dirname, "..", "src", d))
    .filter((f) => f.endsWith(".ts")).map((f) => join(__dirname, "..", "src", d, f)))
    .filter((p) => readFileSync(p, "utf8").includes("@ts-nocheck"));
  it("has colony.ts among them", () => expect(nocheck.some((p) => p.endsWith("colony.ts"))).toBe(true));
  for (const p of nocheck) it(p.split(/[\\/]/).slice(-2).join("/"), () => expect(shadowed(readFileSync(p, "utf8"))).toEqual([]));
  it("catches each kind of shadowing, and not a return type", () => {
    const imp = 'import { a, b, c, d, e, f as g, type T } from "./m";\n';
    expect(shadowed(imp + "function a() {}")).toEqual(["a"]);
    expect(shadowed(imp + "const b = 1;")).toEqual(["b"]);
    expect(shadowed(imp + "let { x, c } = o;")).toEqual(["c"]);
    expect(shadowed(imp + "const f2 = (q, d) => q;")).toEqual(["d"]);
    expect(shadowed(imp + "xs.map(e => e);")).toEqual(["e"]);
    expect(shadowed(imp + "const h = (q): T => q;")).toEqual([]);
    expect(shadowed(imp + "const g = 2;")).toEqual(["g"]);
  });
  // the kinds a review found the first version missed, each its own case so each is seen red alone
  const imp2 = 'import { a, b, c, d, e, f, h, i } from "./m";\n';
  it.each([
    ["a generic function", "function a<X>(q: X) { return q; }", "a"],
    ["a class", "class b {}", "b"],
    ["for-of", "for (const c of xs) {}", "c"],
    ["for-in", "for (let d in o) {}", "d"],
    ["a destructured for-of", "for (const [q, h] of pairs) {}", "h"],
    ["a plain function parameter", "function run(q, e) {}", "e"],
    ["a catch binding", "try {} catch (f) {}", "f"],
    ["an async arrow's parameter", "const go = async i => i;", "i"],
  ])("catches %s", (_kind, code, name) => {
    expect(shadowed(imp2 + code)).toEqual([name]);
  });
});

const named = new Set(["vega", "rigel"]), acts = new Set(["vega"]);
const keys = (lane: string, awake: boolean) => sheetsFor(lane, awake, named, acts).map(([k]) => k);

describe("the sheets a lane is drawn from", () => {
  it("are none for a generic worker", () => {
    expect(keys("worker-a", true)).toEqual([]);
  });
  it("are the still atlas asleep, and the run and actions awake", () => {
    expect(keys("vega", false)).toEqual(["c-vega"]);
    expect(keys("vega", true)).toEqual(["c-vega", "cm-vega", "ca-vega"]);
    expect(keys("rigel", true)).toEqual(["c-rigel", "cm-rigel"]);   // no actions sheet: not waited for
  });
});

describe("ready to shoot", () => {
  const world = [{ lane: "vega", awake: true }, { lane: "rigel", awake: false }, { lane: "worker-a", awake: true }];
  const all = new Set(["c-vega", "cm-vega", "ca-vega", "c-rigel"]);
  const ready = (settled: Set<string>, drawable = true, done = true) =>
    readyToShoot(drawable, done, world, named, acts, (k) => settled.has(k));

  it("waits for the floors and the shot's clock", () => {
    expect(ready(all, false, true)).toBe(false);
    expect(ready(all, true, false)).toBe(false);
    expect(ready(all)).toBe(true);
  });
  it("waits for every named agent's still atlas: missing, it isn't in the picture", () => {
    expect(ready(new Set([...all].filter((k) => k !== "c-rigel")))).toBe(false);
  });
  it("waits for an awake agent's run and actions: missing, it's frozen in its stand frame", () => {
    expect(ready(new Set([...all].filter((k) => k !== "cm-vega")))).toBe(false);
    expect(ready(new Set([...all].filter((k) => k !== "ca-vega")))).toBe(false);
  });
  it("doesn't wait for a sleeper's run, or for anything of a generic worker's", () => {
    expect(ready(all)).toBe(true);
    expect(readyToShoot(true, true, [{ lane: "worker-a", awake: true }], named, acts, () => false)).toBe(true);
  });
});

// a world of agents at given places: a bed is asleep, a floor or the cafe awake
const doc = (t: number, agents: [string, "bed" | "cafe" | "floor"][]): World => ({
  t, floors: [], beds: 4,
  agents: agents.map(([lane, at]) => ({ lane, at: at === "bed" ? { bed: 0 } : at === "cafe" ? "cafe" : { floor: "f", station: "s", pose: "work" } })) as any,
});

describe("a scene's cast: whose sheets its clock waits for", () => {
  it("is every lane any document names, awake if awake in any", () => {
    const scene = [doc(0, [["vega", "bed"], ["worker-a", "cafe"]]), doc(4, [["vega", "floor"]]), doc(9, [["rigel", "bed"]])];
    expect(castOf(scene)).toEqual([{ lane: "vega", awake: true }, { lane: "worker-a", awake: true }, { lane: "rigel", awake: false }]);
  });
  it("is nobody on the live page, which has no scene: its clock starts as the floors draw, as before", () => {
    expect(castOf(null)).toEqual([]);
    expect(castSettled(castOf(null), named, acts, () => false)).toBe(true);
  });
  it("holds the clock for an agent who only wakes later in the scene, until its run is in", () => {
    const cast = castOf([doc(0, [["rigel", "bed"]]), doc(6, [["rigel", "floor"]])]);
    expect(castSettled(cast, named, acts, (k) => k === "c-rigel")).toBe(false);
    expect(castSettled(cast, named, acts, (k) => k === "c-rigel" || k === "cm-rigel")).toBe(true);
  });
  it("counts an agent awake early and back in bed by the last document as awake: its run is in for the early part", () => {
    const scene = [doc(0, [["rigel", "floor"]]), doc(5, [["rigel", "bed"]])];
    expect(castOf(scene)).toEqual([{ lane: "rigel", awake: true }]);
    expect(castSettled(castOf(scene), named, acts, (k) => k === "c-rigel")).toBe(false);
  });
  it("holds the clock for an agent who first appears later in the scene", () => {
    const cast = castOf([doc(0, [["worker-a", "cafe"]]), doc(6, [["vega", "bed"]])]);
    expect(castSettled(cast, named, acts, () => false)).toBe(false);
    expect(castSettled(cast, named, acts, (k) => k === "c-vega")).toBe(true);
  });
});

describe("the cast's wait", () => {
  afterEach(() => { vi.useRealTimers(); });
  const state = (p: Promise<void>) => { let over = false; void p.then(() => { over = true; }); return () => over; };

  it("ends as soon as the cast is in", async () => {
    vi.useFakeTimers();
    let inNow = false;
    const over = state(waitForCast(() => inNow));
    await vi.advanceTimersByTimeAsync(200);
    expect(over()).toBe(false);
    inNow = true;
    await vi.advanceTimersByTimeAsync(50);
    expect(over()).toBe(true);
  });
  it("ends at CAST_WAIT_S when a sheet never settles, and not before, so a hung fetch can't hold the scene forever", async () => {
    vi.useFakeTimers();
    const over = state(waitForCast(() => false));
    await vi.advanceTimersByTimeAsync(CAST_WAIT_S * 1000 - 100);
    expect(over()).toBe(false);
    await vi.advanceTimersByTimeAsync(150);
    expect(over()).toBe(true);
  });
});
