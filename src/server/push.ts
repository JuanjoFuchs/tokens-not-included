// THE WORLD, PUSHED (GET /world/stream): one pump makes the live answer every PUSH_MS while any page follows, and sends it
// only when it changed, to every page at once. Polled, each page asked four times a second and every ask was answered in
// full; the cost was the asking. A world changes when a new one is stepped, when the voice moves a radio, or when the clock
// moves a walk or a radio (withVoice), and the key below holds all three, so nothing a poll would show is missed.
import type { World } from "./world.js";

export const PUSH_MS = 250;
/** A comment line at least this often keeps a quiet stream open through a proxy that ends one idle too long (Command
 * Bridge's /tni/ ends a stream 300 s idle). */
export const KEEPALIVE_MS = 15_000;

/** The parts of a voiced world the voice and the clock move: each agent as voiced, and each station's working and clock.
 *  Everything else in it is the stepped world's, which the key takes by identity. */
export function voicedKey(w: World): string {
  return JSON.stringify([w.agents, w.floors.map((f) => f.stations.map((s) => [s.working, s.clock]))]);
}

/** The key one pushed world is good for: the stepped world (identity; its overlays are made once for it), what the voice
 *  and the clock moved in it, and the fallback note. */
export function pushKey(stepped: World, voiced: World, fallback: unknown): readonly unknown[] {
  return [stepped, voicedKey(voiced), JSON.stringify(fallback ?? null)];
}

/** What to send to the stream now: the world, when its key changed (or nothing was sent yet); a keepalive, when nothing
 *  went out for KEEPALIVE_MS; else nothing. */
export class Pushes {
  private key: readonly unknown[] | null = null;
  private sentAt = -Infinity;
  decide(key: readonly unknown[], now: number): "world" | "keepalive" | null {
    if (!this.key || this.key.length !== key.length || this.key.some((k, i) => !Object.is(k, key[i]))) {
      this.key = key; this.sentAt = now;
      return "world";
    }
    if (now - this.sentAt >= KEEPALIVE_MS) { this.sentAt = now; return "keepalive"; }
    return null;
  }
}

/** One event: the world as /world answers it, and what time it is where it was made (/world's X-TNI-Now). */
export const worldEvent = (now: number, body: string): string => `data: {"now":${now},"world":${body}}\n\n`;
export const KEEPALIVE = ": keepalive\n\n";
