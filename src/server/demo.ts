// A DEMO SERVER (`--demo` or `TNI_DEMO=1`) PLAYS FIXTURES ONLY (after a recording window lost ?agents= and showed
// real lanes at coffee): main.ts starts no gatherer, follows no stream, reads no logs and no snapshot, and its live
// answers are these. A recording can't catch real agents, whatever URL a window ends up on.
import { isLive } from "../web/hint.js";

// (`npm_config_demo`: the flag as npm hands it back when it kept it for itself, `npm start -- --demo` typed in a shell that
// drops the `--`. Without it that start was a live one with nothing said: ./port.ts has the same for the port)
export const isDemo = (env: Record<string, string | undefined>, argv: readonly string[]) =>
  env.TNI_DEMO === "1" || argv.includes("--demo") || env.npm_config_demo === "true";

/** THE WORLD SNAPSHOT'S SAVER (main.ts, every SNAPSHOT_MS): a lane stepped past what was last saved is saved, never on a demo
 * (the demo guard: beside the default agent state a demo shares the live tni-world.json, and a demo that ever stepped a
 * world would write over the real floors). */
export function snapshotSaver<M>(demo: boolean, save: (mem: M, t: number) => void, log: (s: string) => void = () => {}) {
  let saved = -Infinity;
  return (lane: { mem: M; t: number }) => {
    if (demo || lane.t <= saved) return;
    try { save(lane.mem, lane.t); saved = lane.t; } catch (e) { log(`tni: snapshot not written: ${(e as Error).message}`); }
  };
}

// (/power and /heat too: the socket card's and the heat card's last hour, answered from the live world's stations)
const LIVE = new Set(["/world", "/world/stream", "/agents", "/state", "/voice", "/both", "/follow", "/power", "/heat", "/text"]);

/** The scene a demo server's bare page plays (`--demo`, the flag of the command an empty building's line names:
 * src/web/hint.ts). */
export const DEMO_SCENE = "demo-work";

/** A live path's answer on a demo server: a bare /world is an empty building, the others are refused, and the bare page is
 * sent to DEMO_SCENE, so the URL a demo's start prints opens on the colony at work, not on an empty building. Never a real
 * lane either way: a window that lost its `?agents=` lands on the scene again, and a bare /world reads nothing live. Null
 * for what the server answers as before: a fixture (`/world?agents=`, `/world?contract=`), a contract scene's cards
 * (`/power?contract=`, `/heat?contract=`, from the scene's own stream: JJ), a page already on a scene, and every other file. */
export function demoAnswer(path: string, params: URLSearchParams, now: number): { status: number; body: string; location?: string } | null {
  // (relative, so a page served under a prefix by a front stays under it)
  // (a page already on a scene is served as it is: the page's own test of that, src/web/hint.ts isLive)
  if ((path === "/" || path === "/index.html") && isLive(params)) return { status: 302, body: "", location: `./?agents=${DEMO_SCENE}` };
  if (!LIVE.has(path) || (path === "/world" && (params.has("agents") || params.has("contract")))) return null;
  if ((path === "/power" || path === "/heat") && params.has("contract")) return null;
  // (a whole world, `beds` included: the page refuses one without it, src/web/world.ts parseWorld)
  if (path === "/world") return { status: 200, body: JSON.stringify({ t: now, floors: [], agents: [], beds: 0 }) };
  return { status: 404, body: JSON.stringify({ error: "a demo server: fixtures only (/world?agents=<name>)" }) };
}
