// THE BOOT'S FIRST ASKS, ALL AT ONCE (tests/boot.test.ts): the art's colony.json and the four rooms
// are asked for the moment the script runs, beside the cast files and the first world, instead of after them. On a phone's
// 150 ms, 1.6 Mbit/s link those were four serial waits before the view existed. The rooms go through `artBlob`, so mount's
// own load of each takes the download already on its way. NOT BEFORE THE SCRIPT (a phone measure):
// index.html preloading them shared the link with app.js, which landed 1.7 s later; app.js comes first, then these.
import { artBlob } from "./art";

/** The rooms mount draws first, before the view exists (colony.ts's `artTex`). */
export const BOOT_ROOMS = ["machines", "workshop", "cafe", "sleep"] as const;
export const roomUrl = (room: string) => `./art/room-${room}.webp`;

interface Asks { fetch: (url: string) => Promise<{ json(): Promise<unknown> }>; art: (url: string) => Promise<Blob> }
const real: Asks = { fetch: (url) => fetch(url, { cache: "no-cache" }), art: (url) => artBlob(url, "high") };

/** Start the boot's asks now; the art's colony.json, for mount. A room that fails is mount's to answer (its load gives null). */
export function startBoot(asks: Asks = real): Promise<any> {
  for (const r of BOOT_ROOMS) asks.art(roomUrl(r)).catch(() => {});
  return asks.fetch("./art/colony.json").then((r) => r.json());
}
