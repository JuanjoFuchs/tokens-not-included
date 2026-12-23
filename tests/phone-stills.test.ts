// A NARROW SCREEN'S STILLS AT HALF SIZE (src/web/load-order.ts phoneStills, stillFile): a phone's cold colony waited its
// floors' whole cap on fourteen stills of about 270 KB each, while it draws an agent some 110 device px tall against the
// atlas's 332 px cell. Checked here: which screens ask for the phone stills and which file each sheet comes from; the page
// and the bar both fetch that one file; a zoom past the phone still's pixels asks for the full one. That the look holds at
// a phone's size is the side-by-side still's; that the floors come sooner, the phone run's.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { drawnAs, PhoneStillState, phoneStills, stillFile } from "../src/web/load-order";
import { portraitOf } from "../src/web/agent-bar";

const SRC = join(__dirname, "..", "src", "web");
const read = (f: string) => readFileSync(join(SRC, f), "utf8").replaceAll("\r\n", "\n");

describe("a narrow screen's stills at half size", () => {
  it("a screen narrower than the colony's own narrow test asks for the phone stills; a wider one, none", () => {
    expect([...phoneStills(390, 844, ["vega", "rigel"])]).toEqual(["vega", "rigel"]);
    expect([...phoneStills(1920, 1080, ["vega", "rigel"])]).toEqual([]);
    // (the colony's narrow fit: width over height under 1.2, ./colony.ts narrow)
    expect(phoneStills(1190, 1000, ["vega"]).size).toBe(1);
    expect(phoneStills(1200, 1000, ["vega"]).size).toBe(0);
    // (a frame not yet sized asks for the full stills, as before)
    expect(phoneStills(0, 0, ["vega"]).size).toBe(0);
  });
  it("a character's still comes from phone/ when it has a phone still here; every other sheet as it was", () => {
    const phone = new Set(["vega"]);
    expect(stillFile("char-vega.webp", phone)).toBe("phone/char-vega.webp");
    expect(stillFile("char-rigel.webp", phone)).toBe("char-rigel.webp");
    expect(["charmove-vega.webp", "characts-vega.webp", "machine-git.webp"].map((n) => stillFile(n, phone)))
      .toEqual(["charmove-vega.webp", "characts-vega.webp", "machine-git.webp"]);
  });
  it("the page decides once, from its frame, and the colony and the bar both fetch that one file", () => {
    const main = read("main.ts"), colony = read("colony.ts"), roster = read("roster.ts");
    expect(main).toContain("const phone = phoneStills(innerWidth, innerHeight, own?.phone ?? []);");
    expect(main).toMatch(/mountRoster\([^\n]*, phone\);/);
    expect(main).toContain("view = await mount(document.getElementById(\"colony\")!, own && { ...own, phone_now: [...phone] }, boot);");
    expect(colony).toContain("const phone = new Set((own && own.phone_now) || []), stills = new PhoneStillState(phone);");
    expect(colony).toContain("PRIVATE + (file ?? stillFile(n, phone))");
    expect(roster).toContain("const p = portraitOf(own, lane, look, (f) => stillFile(f, phone));");
    expect(portraitOf(true, "vega", "a", (f) => stillFile(f, new Set(["vega"]))).file).toBe(`./cast/${stillFile("char-vega.webp", new Set(["vega"]))}`);
  });
});

describe("the full still on a narrow frame (PhoneStillState, drawnAs)", () => {
  const ROWS = 4;
  it("a phone still's cell is its sheet's height over the rows, and an agent drawn past it on screen asks for the full still once", () => {
    const s = new PhoneStillState(new Set(["vega"]));
    expect(s.landed("vega", 664, ROWS)).toBe(true);
    // (166 px a cell: drawn 166 px tall holds, 167 asks)
    expect(s.wantsFull("vega", 166, true)).toBe(false);
    expect(s.wantsFull("vega", 167, true)).toBe(true);
    expect(s.wantsFull("vega", 400, true)).toBe(false);
  });
  it("off screen, nothing is asked for, however big it is drawn; back on screen, it is", () => {
    const s = new PhoneStillState(new Set(["vega"]));
    s.landed("vega", 664, ROWS);
    expect(s.wantsFull("vega", 400, false)).toBe(false);
    expect(s.wantsFull("vega", 400, true)).toBe(true);
  });
  it("a character with no phone still, or whose phone still is not in yet, never asks", () => {
    const s = new PhoneStillState(new Set(["vega"]));
    expect(s.wantsFull("vega", 400, true)).toBe(false);
    s.landed("rigel", 1328, ROWS);
    expect(s.wantsFull("rigel", 4000, true)).toBe(false);
  });
  it("once the full still is in, a phone still landing late is not taken; before it, one is", () => {
    const s = new PhoneStillState(new Set(["vega"]));
    expect(s.landed("vega", 664, ROWS)).toBe(true);
    s.fullLanded("vega");
    expect(s.landed("vega", 664, ROWS)).toBe(false);
    expect(new PhoneStillState(new Set(["vega"])).landed("rigel", 1328, ROWS)).toBe(true);
  });
  it("every agent drawn as the character takes its still, its own art only", () => {
    const ws = [{ id: 1, art: "vega", own: true }, { id: 2, art: "rigel", own: true }, { id: 3, art: "vega", own: true }, { id: 4, art: "vega", own: false }];
    expect(drawnAs(ws, "vega").map((o) => o.id)).toEqual([1, 3]);
  });
  it("the page applies them: a landed still through landed(), the full one asked by wantsFull(), every taker by drawnAs()", () => {
    const colony = read("colony.ts");
    expect(colony).toContain('if (k.startsWith("c-") && t && !stills.landed(lane, t.image.height, NR)) return;');
    expect(colony).toMatch(/if \(o\.own && stills\.wantsFull\(o\.art, CH \* view\.k \* renderer\.getPixelRatio\(\)[^\n]*, onScreen\)\) wantFullStill\(o\.art\);/);
    expect(colony).toContain("stills.fullLanded(lane);");
    expect(colony.match(/for \(const o of drawnAs\(workers\.values\(\), lane\)\)/g)?.length).toBe(2);
    expect(colony).toContain("o.still = out; o.half = undefined; o.standFr = undefined;");
  });
});
