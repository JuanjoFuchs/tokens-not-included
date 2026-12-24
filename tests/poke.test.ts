// POKE AN AGENT AND IT REACTS (src/web/poke.ts): the motion itself, and how colony.ts uses it, read from its source, since
// the page needs a browser to run: the sprite alone moves, only after a tap, and the tap still does all it did.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HOP, POKE_S, pokedAt, pokeOffset, reducedMotion, STIR } from "../src/web/poke";

const SRC = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
const steps = Array.from({ length: 41 }, (_, i) => (i / 41) * POKE_S);

describe("what a poked agent does", () => {
  it("hops once: up to its height and down to where it stood, never below it nor to a side", () => {
    const hop = steps.map((t) => pokeOffset(t, false)!), top = hop.findIndex((o) => o.y === Math.max(...hop.map((h) => h.y)));
    expect(hop[0]).toEqual({ x: 0, y: 0 });
    expect(hop[top].y).toBeGreaterThan(HOP * 0.99);
    expect(hop[top].y).toBeLessThanOrEqual(HOP);
    expect(hop.every((o, i) => o.x === 0 && o.y >= 0 && (i === 0 || (i <= top ? o.y > hop[i - 1].y : o.y < hop[i - 1].y)))).toBe(true);
    expect(pokeOffset(POKE_S * 0.999, false)!.y).toBeLessThan(HOP * 0.01);
  });
  it("asleep, stirs to both sides, less and less, and never leaves its bed", () => {
    const stir = steps.map((t) => pokeOffset(t, true)!), far = (half: typeof stir) => Math.max(...half.map((o) => Math.abs(o.x)));
    expect(stir.every((o) => o.y === 0 && Math.abs(o.x) <= STIR)).toBe(true);
    expect(Math.min(...stir.map((o) => o.x))).toBeLessThan(-STIR / 4);
    expect(Math.max(...stir.map((o) => o.x))).toBeGreaterThan(STIR / 2);
    expect(far(stir.slice(21))).toBeLessThan(far(stir.slice(0, 21)));
  });
  it("is over after its time, and never starts before its poke", () => {
    for (const asleep of [true, false]) for (const t of [POKE_S, POKE_S + 5, -0.1, NaN]) expect(pokeOffset(t, asleep), `${t}`).toBeNull();
  });
});

describe("a click", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("starts a reaction, and another once it is over; during one it changes nothing", () => {
    expect(pokedAt(null, 10, false)).toBe(10);
    expect(pokedAt(10, 10 + POKE_S / 2, false)).toBe(10);
    expect(pokedAt(10, 10 + POKE_S, false)).toBe(10 + POKE_S);
  });
  it("starts none for a viewer who asked for reduced motion, asked of the system at each click", () => {
    expect(pokedAt(null, 10, true)).toBeNull();
    const ask = vi.fn((q: string) => ({ matches: q === "(prefers-reduced-motion: reduce)" }));
    vi.stubGlobal("matchMedia", ask);
    expect([reducedMotion(), reducedMotion()]).toEqual([true, true]);
    expect(ask).toHaveBeenCalledTimes(2);
    vi.stubGlobal("matchMedia", undefined);
    expect(reducedMotion()).toBe(false);
  });
});

describe("the page", () => {
  const between = (a: string, b: string) => { const i = SRC.indexOf(a), j = SRC.indexOf(b, i); expect(i >= 0 && j > i, a).toBe(true); return SRC.slice(i, j); };
  const tap = between("const tapped = agentAt(", "tap0 = null;"), drawn = between("if (o.poked != null) {", "o.mesh.visible = sleepDebug.hide");
  it("pokes the agent tapped, and there alone; the tap still follows it and still holds its card", () => {
    expect(tap).toContain("if (tapped) { const o = workers.get(tapped); o.poked = pokedAt(o.poked ?? null, clock.now(), reducedMotion()); }");
    expect(SRC.match(/\.poked = pokedAt\(/g)).toHaveLength(1);
    expect(tap).toContain("followLane = tapped ? clickLane(workers.get(tapped)) : null;");
    expect(tap).toContain("holdHeat(e.clientX, e.clientY)");
  });
  it("moves only the sprite and its blanket, asks for smooth frames only while it does, and forgets a poke that is over", () => {
    const set = [...drawn.matchAll(/([\w.]+) (?:[-+*/]?=) /g)].map((m) => m[1]).filter((n) => n !== "off");
    expect(set.sort()).toEqual(["m.position.x", "m.position.y", "o.hop", "o.poked"]);
    expect(drawn).toContain("of blankets ? [o.mesh, o.blanket] : [o.mesh])");
    expect(drawn.match(/pace\.always\(\)/g)).toHaveLength(1);
    expect(drawn.indexOf("pace.always()")).toBeGreaterThan(drawn.indexOf("if (off) {"));
    expect(drawn.indexOf("pace.always()")).toBeLessThan(drawn.indexOf("} else o.poked = null;"));
  });
  it("is no part of the record the worm overlay keeps of where each agent was drawn", () => {
    const kept = between("function recordWorms(now) {", "function dropStamp(");
    for (const a of ["x", "y"]) expect(kept).toContain(`d${a}: o.mesh.position.${a} - o.${a} - (o.hop?.${a} ?? 0)`);
  });
  it("sends nothing: the module calls no network, storage or message", () => {
    const code = readFileSync(join(__dirname, "..", "src", "web", "poke.ts"), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "");
    expect(code).not.toMatch(/fetch|import|XMLHttp|WebSocket|sendBeacon|Storage|postMessage/);
  });
});
