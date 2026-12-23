// THE BOOT'S ASKS GO OUT AT ONCE (the app.js card): on main the page waited for the cast files, then the first world,
// then mount fetched the art's colony.json, and only then the four rooms, four serial waits on a phone's 150 ms link before
// the view existed. `startBoot` (src/web/boot.ts) asks for the art's colony.json and the rooms the moment the script runs,
// and nothing is asked for before app.js itself (the phone measure). The wiring is held by source checks: main.ts starts
// the boot before its first await and hands it to mount, and doesn't hold mount behind the first world.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BOOT_ROOMS, roomUrl, startBoot } from "../src/web/boot";

const ROOT = join(__dirname, "..");
const read = (f: string) => readFileSync(join(ROOT, f), "utf8");

describe("the boot's first asks", () => {
  it("every one goes out before anything is awaited: the art's colony.json and each room", () => {
    const fetched: string[] = [], art: string[] = [];
    const meta = startBoot({
      fetch: (url) => { fetched.push(url); return Promise.resolve({ json: async () => ({ floor_y: 7 }) }); },
      art: (url) => { art.push(url); return Promise.resolve(new Blob()); },
    });
    // (synchronously: nothing waited for anything)
    expect(fetched).toEqual(["./art/colony.json"]);
    expect(art).toEqual(BOOT_ROOMS.map(roomUrl));
    return expect(meta).resolves.toEqual({ floor_y: 7 });
  });
  // (with the catch planted out, every test still passed and only the run's exit code
  // said 1, so no test owned it and a crash would read the same; this one listens for the rejection itself)
  it("a room that fails is no unhandled rejection: mount's own load answers it", async () => {
    const unhandled: unknown[] = [], heard = (why: unknown) => { unhandled.push(why); };
    process.on("unhandledRejection", heard);
    try {
      const meta = startBoot({ fetch: () => Promise.resolve({ json: async () => ({}) }), art: () => Promise.reject(new Error("404")) });
      await expect(meta).resolves.toEqual({});
      // (node names an unhandled rejection once the microtasks have run out: a turn of the event loop, twice over)
      await new Promise((ok) => setImmediate(ok));
      await new Promise((ok) => setTimeout(ok, 10));
      expect(unhandled.map(String)).toEqual([]);
    } finally { process.off("unhandledRejection", heard); }
  });
  it("the rooms are the four mount draws first", () => {
    expect(BOOT_ROOMS).toEqual(["machines", "workshop", "cafe", "sleep"]);
    expect(read("src/web/colony.ts")).toMatch(/BOOT_ROOMS\.map\(/);
  });
});

describe("the wiring", () => {
  const main = read("src/web/main.ts");
  // APP.JS FIRST (the phone measure): four room preloads in the head shared the 1.6 Mbit/s link
  // with app.js, which landed at 2.9 s instead of 1.24 s; the boot asks for the rooms the moment app.js runs, so nothing in
  // the page asks for anything before it
  it("index.html starts no fetch before app.js: no preload or prefetch of art, and app.js is its first request", () => {
    const html = read("web/index.html");
    expect(html).not.toMatch(/<link[^>]+rel="(preload|prefetch|modulepreload)"[^>]*\.(webp|json)/);
    for (const r of BOOT_ROOMS) expect(html).not.toContain(roomUrl(r));
    expect(html).toContain('<script type="module" src="./app.js"></script>');
  });
  it("main.ts starts the boot before its first await, and hands it to mount", () => {
    const start = main.indexOf("startBoot("), firstAwait = main.search(/\bawait\b/);
    expect(start).toBeGreaterThan(-1);
    expect(start).toBeLessThan(firstAwait);
    // (own goes with the phone stills main.ts decided once, so the colony and the roster ask for the same files)
    expect(main).toContain(`mount(document.getElementById("colony")!, own && { ...own, phone_now: [...phone] }, boot)`);
  });
  it("mount doesn't wait for the first world: the first poll is awaited only after it", () => {
    const mountAt = main.search(/view = await mount\(/);
    expect(mountAt).toBeGreaterThan(-1);
    expect(main.slice(0, mountAt)).not.toMatch(/await poll\(\)/);
  });
  it("mount reads the colony.json the boot asked for, not a second one", () => {
    const colony = read("src/web/colony.ts");
    expect(colony).toMatch(/export async function mount\(container, own, boot\)/);
    expect(colony).toMatch(/const meta = await \(boot \?\? fetch\(/);
  });
});
