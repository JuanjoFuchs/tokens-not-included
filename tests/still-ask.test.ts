// THE STILL SHEETS ARE ASKED FOR ON THE FIRST WORLD, BEFORE MOUNT (the app.js change, cut step 3): an
// agent is drawn once its own still atlas is in, and the roster bar's faces are cut from that same file. The bar asks for
// each named lane's still the moment the first world names it (main.ts `take` -> `draw` -> roster.update, before `mount`),
// at high priority, and art.ts hands the colony that same download when it loads the sheet. A trace: first world
// 68 ms, the four up lanes' char sheets asked for 118-126 ms, mounted 521 ms. Pinned here so a change to either URL, the
// priority, or the order in main.ts can't quietly put the cast's download back after mount.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const src = (f: string) => readFileSync(join(__dirname, "..", "src", "web", f), "utf8");

describe("one download per art file", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });
  it("a second ask for the same file takes the first's download, at the first's priority", async () => {
    const asked: { url: string; priority?: string }[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: { priority?: string }) => {
      asked.push({ url, priority: init?.priority });
      return { ok: true, blob: async () => new Blob([url]) };
    });
    const { artBlob } = await import("../src/web/art");
    const face = artBlob("./cast/char-vega.webp", "high"), sheet = artBlob("./cast/char-vega.webp");
    expect(sheet).toBe(face);
    await sheet;
    expect(asked).toEqual([{ url: "./cast/char-vega.webp", priority: "high" }]);
  });
});

describe("the roster asks for the stills on the first world, and the colony's load is the same file", () => {
  it("the roster's face asks for the lane's still through artBlob, at high priority", () => {
    expect(src("roster.ts")).toContain("artBlob(p.file, \"high\")");
    expect(src("agent-bar.ts")).toContain("own ? { file: `./cast/${still(`char-${character}.webp`)}`");
  });
  // (both name the file through stillFile with the one phone set main.ts decides, so on a narrow frame they share the
  // phone still's download and elsewhere the full one's)
  it("the colony loads a character's still from ./cast/ under the same name, so art.ts shares the one download", () => {
    const colony = src("colony.ts"), clock = src("clock.ts");
    expect(colony).toContain('const BASE = "./art/", PRIVATE = "./cast/";');
    expect(colony).toContain("spriteTexture(ownArt(n) ? PRIVATE + (file ?? stillFile(n, phone)) : BASE + n,");
    expect(colony).toMatch(/const bitmapOf = \(url, upsideDown\) => \{[^\n]*\r?\n\s*return artBlob\(url\)/);
    expect(clock).toContain("[`c-${lane}`, `char-${lane}.webp`]");
  });
  // (since boot-parallel: the first poll starts before mount and is awaited after it, so the world and the colony
  // load side by side, and the roster's ask goes out the moment the first world lands, whether or not mount is done)
  it("main.ts draws the roster from every world it takes, and starts the first poll before it mounts", () => {
    const main = src("main.ts");
    expect(main).toMatch(/function draw\(\) \{[\s\S]*?roster\.update\(m\);[\s\S]*?\n\}/);
    expect(main).toMatch(/function take\(next: World\) \{[\s\S]*?draw\(\);\r?\n\}/);
    const firstPoll = main.indexOf("const firstPoll = poll();"), mount = main.indexOf("view = await mount(");
    expect(firstPoll).toBeGreaterThan(0);
    expect(mount).toBeGreaterThan(firstPoll);
  });
});
