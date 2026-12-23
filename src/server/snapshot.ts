// The world's memory on disk, so a server restart keeps its floors and their order (world.ts `snapshotOf`, `restored`).
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { newWorldMemory, restored, snapshotOf, type WorldMemory } from "./world.js";

// EACH SERVER ITS OWN SNAPSHOT, BY ITS PORT. Every server wrote the one file, `tni-world.json`, and read it at its start.
// With two running on a machine (one of another build beside it, say), each restart took whatever the other had saved
// last, the character each agent is drawn as with it: an agent came back from a restart wearing the other server's
// choice. So a server saves to `tni-world-<port>.json` and reads that. The first time, with none of its own yet, it reads
// the file all of them used to share, so an upgrade keeps its floors and its cast; it never writes that one again.
export const SHARED_SNAPSHOT = "tni-world.json";
/** Where the server on `port` saves its world, in the folder `dir`. */
export const snapshotPath = (dir: string, port: number): string => join(dir, `tni-world-${port}.json`);
/** The file it reads at its start: its own, or, with none yet, the one every server used to share. */
export function snapshotToRead(dir: string, port: number, exists: (path: string) => boolean = existsSync): string {
  const own = snapshotPath(dir, port);
  return exists(own) ? own : join(dir, SHARED_SNAPSHOT);
}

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
