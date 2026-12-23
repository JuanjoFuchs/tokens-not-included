// A FACE FOR AN AGENT WITH NO CHARACTER OF ITS OWN. A character was drawn only for an agent whose name is a cast name, so a
// stranger's own fleet, named for its project folders, was all generic workers and the cast showed in the demo alone. Now
// the world gives such an agent a character of the cast to be drawn as: its `face`. Art only; its name stays its own.
//
// THE RULE. An agent whose name is a cast name is that character, always, and has no `face`. Any other agent has an order
// of the whole cast that is its own, fixed by its name alone: the characters this copy has HD sprites for first, then the
// rest, each group in the order a hash of its name with theirs gives. It takes the first face in that order nobody holds,
// and keeps it for as long as the world remembers it (`faces`, one of the world's per-lane maps, saved with the floors). So
// the same agent has the same face from one document to the next and across a restart, and one that comes back after it
// was forgotten gets the same face again whenever it is free, since its order never changes.
// ITS NAME, NOT ITS TASK: a session titled "<agent>: <its task>" is that agent (`agentName`). Titled for a character, it is
// drawn as that character; titled for anyone else, its order of the cast is the agent's, the same for every task.
// NO FACE IS DRAWN TWICE: a face somebody holds is skipped, and the next in the agent's own order taken.
// ITS OWNER COMES FIRST: when an agent named for a character appears while another wears that face, the wearer moves to
// its next free face, the one case a face changes on an agent the world still knows.
// MORE AGENTS THAN CHARACTERS: the ones left over have no face and are drawn as generic workers, as every unnamed agent
// was; each takes a face when one comes free.

/** The cast this copy can draw: every character's name, and the ones it has HD sprites for. */
export interface Cast { names: readonly string[]; hd: readonly string[] }
export const NO_CAST: Cast = { names: [], hd: [] };

/** The cast a copy can draw, from its web/cast/colony.json (`text`): the characters it names, and of those the ones it
 *  lists as HD whose HD sprites the copy has (`have`), as the page is told too (./static.ts castWithHd). Text that isn't
 *  such a file is no cast. */
export function castFrom(text: string, have: (name: string) => boolean): Cast {
  let c: { characters?: unknown; hd?: unknown };
  try { c = JSON.parse(text); } catch { return NO_CAST; }
  if (!c || typeof c !== "object") return NO_CAST;
  const names = (Array.isArray(c.characters) ? c.characters : []).filter((n: unknown): n is string => typeof n === "string");
  const listed = new Set(Array.isArray(c.hd) ? c.hd : []);
  return { names, hd: names.filter((n) => listed.has(n) && have(n)) };
}

/** FNV-1a, 32 bits: the same number for the same text on every machine and in every run. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/** WHOSE SESSION A LANE IS, FOR ITS CHARACTER. A session started for an agent is often titled with the agent's name and
 *  its task, "vega: fix the bunks", and the next one "vega: the release". Taken whole, each title was a stranger: the agent
 *  was drawn as some other character, and as another one with every new task. So a title's one word before its first colon
 *  is the agent's name, in small letters; any other lane is its own name, as written. */
export function agentName(lane: string): string {
  const m = /^\s*([\p{L}\p{N}_-]+)\s*:/u.exec(lane);
  return m ? m[1].toLowerCase() : lane;
}

/** An agent's own order of the cast: the HD characters first, then the others, each group by the hash of its name with
 *  the character's (the character's name breaking a tie). It depends on the agent's name (`agentName`: never on the task
 *  in a session's title) and the cast alone, never on who else is about or on the order the cast is listed in. */
export function faceOrder(lane: string, cast: Cast): string[] {
  const hd = new Set(cast.hd), who = agentName(lane);
  const score = new Map(cast.names.map((n) => [n, hash(`${who}|${n}`)]));
  return [...new Set(cast.names)].sort((a, b) => +hd.has(b) - +hd.has(a) || score.get(a)! - score.get(b)! || (a < b ? -1 : a > b ? 1 : 0));
}

/** THE FACES AFTER ONE MORE DOCUMENT. `faces`: each agent's face so far, changed in place. `lanes`: the agents the
 *  document names. `named`: every lane that is to be drawn as its own character whether it is up or not (the document's
 *  and the roster's). Agents new to it are given theirs in the order of their names, so a document's own order never
 *  decides who gets a face two of them would take. */
export function assignFaces(faces: Map<string, string>, lanes: readonly string[], named: readonly string[], cast: Cast): void {
  const own = new Set(cast.names);
  if (!own.size) { faces.clear(); return; }
  const owners = new Set(named.filter((l) => own.has(l)));
  const sorted = [...new Set(lanes)].sort();
  // A SESSION TITLED FOR A CHARACTER IS THAT CHARACTER (`agentName`), unless the agent of that very name is here or on the
  // roster, which comes first as ever; of two sessions titled for one character, the first by name
  const titled = new Map<string, string>();
  for (const lane of sorted) {
    const who = agentName(lane);
    if (who !== lane && own.has(who) && !owners.has(who) && ![...titled.values()].includes(who)) titled.set(lane, who);
  }
  const wanted = new Set(titled.values());
  // (a face whose owner is here, a face the cast no longer has, a lane that turned out to be a character itself, and a
  // face a session titled for it now takes, or leaves for its own)
  for (const [lane, face] of [...faces]) {
    if (owners.has(face) || !own.has(face) || own.has(lane) || (titled.get(lane) ?? face) !== face || (wanted.has(face) && titled.get(lane) !== face)) faces.delete(lane);
  }
  for (const [lane, who] of titled) faces.set(lane, who);
  const taken = new Set([...owners, ...faces.values()]);
  for (const lane of sorted) {
    if (own.has(lane) || faces.has(lane)) continue;
    const face = faceOrder(lane, cast).find((f) => !taken.has(f));
    if (face === undefined) continue;
    faces.set(lane, face);
    taken.add(face);
  }
}
