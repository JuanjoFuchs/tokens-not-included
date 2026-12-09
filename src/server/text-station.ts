// THE TEXT SHOWN IS THE CALL'S AT THE STATION THE AGENT STANDS AT (tests/text-station.test.ts; JJ: "If I zoom in to an agent
// working at a station. I would like to see what is being written. or read."). The world plays an agent's calls one at a
// time, each its seconds at its station, so in a run of them (a read, a read, an edit) it stands at the first while its
// log's newest call is already the third. Shown wherever it stood, the newest call's text read "writing a.ts" beside
// an agent running git; shown only at that call's own station, it left the plate blank through most of a busy stretch. So the page's server, which has the world, is given the lane's last file calls BY NAME (text.ts
// namesOf: a tool and a path, as every document already carries), picks the newest whose station is the one the agent
// stands at, by the one rule every overlay places a call with (attribution.ts callStations, power.ts drawnKey), and
// only then asks for that one call's text. No text of any other call leaves the gatherer; at a command's station, in
// the cafe or in bed none is asked for at all.
import type { FileFacts } from "./agents.js";
import { callStations } from "./attribution.js";
import type { ContractEvent } from "./builder.js";
import { drawnKey, drawnStations } from "./power.js";
import type { CallName, CallText } from "./text.js";
import type { World } from "./world.js";

/** The station `lane` works at in `world`; null in the cafe, in bed, in no world, for a lane the world has not, and for
 *  one only standing at its last station, its work there over (JJ asked for "an agent working at a station": what it
 *  wrote before it stopped is not what is being written). */
export function worksAt(world: Pick<World, "agents"> | null, lane: string): string | null {
  const at = world?.agents.find((a) => a.lane === lane)?.at;
  return at && typeof at === "object" && "station" in at && at.pose !== "stand" ? at.station : null;
}

/** The names in the gatherer's answer to `/text?lane=`, newest first; none for a body that is no such answer. Each is
 *  checked, so nothing but a call's four names goes on from here. */
export function answerCalls(body: string): CallName[] {
  try {
    const calls = JSON.parse(body)?.calls;
    return Array.isArray(calls) ? calls.filter((c) => c && typeof c.call === "string" && typeof c.tool === "string" && typeof c.path === "string" && (c.op === "write" || c.op === "read"))
      .map((c) => ({ call: c.call, tool: c.tool, op: c.op, path: c.path })) : [];
  } catch { return []; }
}

/** The text in the gatherer's answer to `/text?lane=&call=`, as it sent it; null for none, or a body that is no such answer. */
export function answerText(body: string): CallText | null {
  try { const t = JSON.parse(body)?.text; return t && typeof t === "object" && typeof t.path === "string" && typeof t.tool === "string" ? t as CallText : null; } catch { return null; }
}

/** THE STATION WHOSE CALL IS SHOWN: the one the page says it draws `lane` at (`at`, sent with its ask), so the text and the
 *  picture are of one moment: the world here runs about half a second ahead of what a page draws, and its own station
 *  put the next station's text beside an agent still drawn at the last one. Whether it works there or only stands is
 *  the page's to say too, by what it draws: it asks with no station for one drawn standing (src/web/layout.ts
 *  textStation), so the world's pose is not read here. Still none for a lane the world has not. With no `at`, the
 *  world's own station, and none where it only stands (worksAt). */
export function shownAt(world: Pick<World, "agents"> | null, lane: string, at: string | null): string | null {
  if (at === null) return worksAt(world, lane);
  return world?.agents.some((x) => x.lane === lane) ? at : null;
}

/** WHICH CALL'S TEXT TO ASK FOR: of `calls` (a lane's last file calls, newest first), the newest whose file's station, as
 *  `world` draws it, is the one `lane` is shown at (shownAt); null when that is none of theirs, or no station. */
export function callShown(calls: readonly CallName[], lane: string, world: Pick<World, "floors" | "agents"> | null, files: FileFacts, at: string | null = null): CallName | null {
  const here = shownAt(world, lane, at);
  if (!world || here === null) return null;
  const drawn = drawnStations(world);
  return calls.find((c) => drawnKey(callStations({ kind: "call", tool: c.tool, op: c.op, path: c.path, t: 0 } as ContractEvent, files)[0], drawn) === here) ?? null;
}

/** The text to send on: the gatherer's, when it is the text of the call that was picked; none otherwise (it answers by
 *  the call's id, and anything else is not what was asked for). With the station the page asked for (`at`), the text says
 *  which station it is the text of, so the page shows it at that one and nowhere else. */
export function textShown(text: CallText | null, picked: CallName, at: string | null = null): (CallText & { at?: string }) | null {
  if (!text || text.call !== picked.call) return null;
  return at === null ? text : { ...text, at };
}
