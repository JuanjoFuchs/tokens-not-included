// The world's memory on disk, so a server restart keeps its floors and their order (world.ts `snapshotOf`, `restored`).
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { newWorldMemory, restored, snapshotOf, type WorldMemory } from "./world.js";

/** Written whole to a temp file, then renamed over the old one: a crash mid-write leaves the old file, never a torn one. */
export function saveSnapshot(path: string, mem: WorldMemory, t: number): void {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(snapshotOf(mem, t)));
  renameSync(tmp, path);
}

/** The memory the snapshot holds; no file, an unreadable or corrupt one, or one too old: today's empty start, and a corrupt
 * or old one says so in `log`. Never throws. */
export function loadSnapshot(path: string, now: number, log: (s: string) => void = () => {}): WorldMemory {
  let text: string;
  try { text = readFileSync(path, "utf8"); } catch { return newWorldMemory(); }
  try {
    const mem = restored(JSON.parse(text), now);
    if (mem) return mem;
    log(`tni: ${path} isn't a snapshot of the last week; starting with empty floors`);
  } catch (e) {
    log(`tni: ${path} unreadable (${(e as Error).message}); starting with empty floors`);
  }
  return newWorldMemory();
}
