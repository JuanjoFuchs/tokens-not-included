// THE WORLD PUSHED (src/server/push.ts, the server's /world/stream; src/web/latest.ts, the page's side): the server sends a
// world only when what it shows changed, a keepalive through a quiet stream, and the page takes the newest pushed world, one
// at a time, letting a waiting read go when it rests.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { KEEPALIVE, KEEPALIVE_MS, Pushes, pushKey, worldEvent } from "../src/server/push";
import type { World } from "../src/server/world";
import { Latest, Stopped } from "../src/web/latest";

const world = (arrive = 10, working = false, clock: number | null = null): World => ({
  t: 1, beds: 0,
  agents: [{ lane: "a", at: "cafe", arrive } as unknown as World["agents"][number]],
  floors: [{ key: "repo", stations: [{ key: "repo|x", working, clock }] } as unknown as World["floors"][number]],
});

describe("Pushes: a world only when it changed, a keepalive through a quiet stream", () => {
  it("the first world goes; the same world again sends nothing; a quiet KEEPALIVE_MS sends a keepalive", () => {
    const p = new Pushes(), s = world();
    expect(p.decide(pushKey(s, world(), null), 0)).toBe("world");
    expect(p.decide(pushKey(s, world(), null), 100)).toBeNull();
    expect(p.decide(pushKey(s, world(), null), KEEPALIVE_MS - 1)).toBeNull();
    expect(p.decide(pushKey(s, world(), null), KEEPALIVE_MS)).toBe("keepalive");
    expect(p.decide(pushKey(s, world(), null), KEEPALIVE_MS + 1)).toBeNull();
  });
  const changes: [string, (s: World) => readonly unknown[]][] = [
    ["a newly stepped world, the same in content", () => pushKey(world(), world(), null)],
    ["an arrival the voice or the clock moved", (s) => pushKey(s, world(12), null)],
    ["a station taken up or put down", (s) => pushKey(s, world(10, true), null)],
    ["a station's clock", (s) => pushKey(s, world(10, false, 3), null)],
    ["a fallback note", (s) => pushKey(s, world(), { from: "file" })],
  ];
  for (const [what, key] of changes)
    it(`a new world goes for ${what}`, () => {
      const p = new Pushes(), s = world();
      p.decide(pushKey(s, world(), null), 0);
      expect(p.decide(key(s), 1)).toBe("world");
    });
  it("an event carries the world as /world answers it and what time it is where it was made", () => {
    const e = worldEvent(1234.5, JSON.stringify({ t: 1 }));
    expect(e.endsWith("\n\n")).toBe(true);
    expect(JSON.parse(e.slice("data: ".length))).toEqual({ now: 1234.5, world: { t: 1 } });
    expect(KEEPALIVE.startsWith(":")).toBe(true);
  });
});

describe("Latest: the page takes the newest pushed world, one at a time", () => {
  it("a world pushed with nobody waiting is kept, and a newer one replaces it", async () => {
    const l = new Latest<number>();
    l.push(1); l.push(2);
    expect(await l.next()).toBe(2);
  });
  it("a read waiting gets the next world pushed", async () => {
    const l = new Latest<number>();
    const r = l.next();
    l.push(3);
    expect(await r).toBe(3);
  });
  it("stopped (resting): what is kept is dropped and a waiting read is let go with Stopped", async () => {
    const l = new Latest<number>();
    l.push(1); l.stop();
    const r = l.next();
    l.stop();
    await expect(r).rejects.toBeInstanceOf(Stopped);
    l.push(4);
    expect(await l.next()).toBe(4);
  });
});

describe("the wiring: the server's /world/stream and the page's live source", () => {
  const server = readFileSync(join(__dirname, "..", "src", "server", "main.ts"), "utf8");
  const page = readFileSync(join(__dirname, "..", "src", "web", "main.ts"), "utf8");
  it("the server pushes through Pushes, keyed by pushKey, and answers /world from the same liveWorld", () => {
    expect(server).toMatch(/const what = g\.pushes\.decide\(pushKey\(a\.stepped, a\.world, a\.fallback\), Date\.now\(\)\);/);
    expect(server).toMatch(/\} else if \(path === "\/world\/stream"\) \{\r?\n\s*follow\(url, req, res\);/);
    expect(server).toMatch(/\} else if \(path === "\/world"\) \{\r?\n\s*const a = await liveWorld\(url\);/);
  });
  // (a newcomer once reset its group's Pushes, which sent every page already following the world it already had)
  it("a page that joins gets the world at once, and only it: the pages already following get a world only when it changed", () => {
    expect(server).toMatch(/if \(g\.joined\.delete\(page\) \|\| what === "world"\) page\.write\(event\);/);
    expect(server).toMatch(/g\.joined\.add\(res\);/);
    expect(server).not.toMatch(/g\.pushes = new Pushes\(\);/);
  });
  it("the page reads the live world from the stream, and closes it when it rests", () => {
    expect(page).toMatch(/const m = await pushed\.next\(\), w = parseWorld\(m\.world\)/);
    expect(page).toMatch(/if \(paused\) \{ pausedAt\+\+; clearTimeout\(pollTimer\); closeStream\(\);/);
    expect(page).not.toMatch(/fetch\("\.\/world"/);
  });
  // (a staged scene's read answers at once: re-armed at 0 for every source, it looped every few ms until the view mounted)
  it("only the live stream is read again with no timer between; a staged scene, every STAGED_POLL_MS (250 ms) until its frames pick", () => {
    expect(page).toMatch(/const STAGED_POLL_MS = 250;/);
    expect(page).toMatch(/else pollTimer = setTimeout\(poll, framePick \? STAGED_POLL_MS : 0\);/);
    // (framePick is set for every staged source, and only for them)
    expect(page).toMatch(/if \(fixture\) \{ scene = \(await fixture\)\.map\(parseWorld\); const p = pick\(scene\); scenePick = p; framePick = p;/);
    expect(page.match(/framePick = /g)).toHaveLength(1);
  });
});
