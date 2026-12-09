// A CANVAS THE PAGE READS IS KEPT IN MEMORY (the 325 ms GPU readback as its own item,
// a proper fix and not a workaround). The cold-boot trace's CPU profile put the readback in canvasTex < cachedTex < build2
// < apply, before the first agent was placed: the bunk's ladder and pillow textures read their own canvas, which a plain
// 2D context keeps on the GPU, so each read waited for the GPU to hand every pixel back. Held here: canvasTex keeps a reading
// draw's canvas in memory, every canvasTex draw that reads its pixels asks for that, and every other canvas the page reads
// was made for reading. That the readback is gone from the trace is the browser run's (cold_boot --trace, a slot).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const colony = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");

/** Each call of `name(w, h, (g…) => { … }[, true])` in `src`: its draw's body (to the brace that closes it) and the call's
 *  close after it. Braces are counted, not quotes: the page's comments are full of apostrophes ("the bunk's"), which a
 *  quote-aware scan took for strings, running a call on into the next one (a first run: 5 "reading" draws, not 2). */
function calls(src: string, name: string): { body: string; tail: string }[] {
  const out: { body: string; tail: string }[] = [];
  for (let at = src.indexOf(`${name}(`); at >= 0; at = src.indexOf(`${name}(`, at + 1)) {
    if (/[\w.]/.test(src[at - 1] ?? "") || src.slice(at - 9, at) === "function ") continue;
    const open = src.indexOf("=> {", at) + 3;
    let depth = 0, i = open;
    for (; i < src.length; i++) { if (src[i] === "{") depth++; else if (src[i] === "}" && --depth === 0) break; }
    out.push({ body: src.slice(open, i + 1), tail: /^\s*(, true)?\)/.exec(src.slice(i + 1))?.[0] ?? "" });
  }
  return out;
}

describe("the page reads only canvases made for reading", () => {
  it("canvasTex keeps a reading draw's canvas in memory", () => {
    expect(colony).toContain("function canvasTex(w, h, draw, read = false) {");
    expect(colony).toContain('draw(c.getContext("2d", read ? { willReadFrequently: true } : undefined), w, h);');
  });
  it("every canvasTex draw that reads its own pixels says so; and the two that do (the ladder, the pillow) are found", () => {
    const all = calls(colony, "canvasTex");
    const reading = all.filter((c) => c.body.includes("getImageData"));
    expect(all.length).toBeGreaterThan(5);
    expect(all.every((c) => c.tail !== "")).toBe(true);   // (every call's close found: the scan read each draw whole)
    expect(reading.map((c) => c.body.includes("the cream mattress") || c.body.includes("const same ="))).toEqual([true, true]);
    for (const c of reading) expect(c.tail).toBe(", true)");
    // (and a draw that never reads keeps the GPU's canvas: nothing asked of it that it doesn't need)
    for (const c of all.filter((x) => !x.body.includes("getImageData"))) expect(c.tail).toBe(")");
  });
  it("no other canvas the page reads is the GPU's: each getContext in a reading function asks for willReadFrequently", () => {
    // (a 2D context with no options is the GPU's; the only ones left are canvasTex's own, which `read` decides, and the
    // power labels' and the running clocks' plates, which are drawn and never read)
    const bare = [...colony.matchAll(/getContext\("2d"\)/g)].map((m) => colony.slice(Math.max(0, colony.lastIndexOf("\n", m.index!) + 1), colony.indexOf("\n", m.index!)));
    expect(bare).toHaveLength(2);
    expect(bare[0]).toContain("powerLabels.set(key, p);");
    expect(bare[1]).toContain("clockPlates.set(t.key, p);");
    expect(colony).toContain('const g = c.getContext("2d", { willReadFrequently: true }); blit(g, tex, 0, 0, W, H, 0, 0, W, H);');
  });
});
