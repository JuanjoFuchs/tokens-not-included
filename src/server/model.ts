// THE ENGINE'S RULES OF PLACE AND ACTIVITY (spec 002 stage 4: only the server decides): facts in the reader's terms -> the
// colony's model: what art stands for what, who is where, when an agent rests, who holds the radio. The transform
// (world.ts) runs this; the page never imports it, and tests/page-rules.test.ts fails if it does.
import { hash, type At, type Model, type ModelFloor, type ModelThing, type ModelWorker } from "../web/model.js";
import type { Floor, State, Thing, Voice, Worker } from "./reader.js";
import { floorName } from "./kinds.js";

const LOOKS = ["a", "b", "c", "d"];
const COLORS = ["#5fae4e", "#4f8fe0", "#e0a13c", "#c75fd0", "#40c0b0", "#e05f5f", "#b0b84a", "#8f7fe6"];

// a file kind's stand-in from the art we have, until the library's own objects exist
const OBJECT_ART: Record<string, string> = {
  source: "machine:script", tests: "machine:herdr", docs: "vstation:guide", config: "station:doctor",
  secrets: "station:power", assets: "vstation:article", data: "vstation:reference", scripts: "station:reload",
};
// (a command of no family we know is the steam engine, `machine:other`, a machine with a working loop, where it was the
// plain `station:other`: a ruling, made with the loops)
const MACHINE_ART: Record<string, string> = {
  git: "machine:git", search: "machine:search", script: "machine:script", web: "machine:web", deploy: "machine:deploy",
  herdr: "machine:herdr", delegate: "station:delegate", telegraph: "station:telegraph", files: "station:files", other: "machine:other",
};
/** Command Bridge's voice calls, listening and speaking to the user: drawn as the mixing desk (`machine:bridge`, a machine
 *  with a working loop; a ruling, made with the loops), where each had a station of its own. */
const VOICE_CALLS = new Set(["watch", "say"]);
/** WHICH ART A COMMAND'S STATION IS: Command Bridge's subcommands their own stations, its voice calls the mixing desk; every
 *  other family its machine; one with no art the steam engine. */
export function machineArt(kind: string, id: string): string {
  if (kind === "bridge") return VOICE_CALLS.has(id) ? "machine:bridge" : `station:${stationOf(id)}`;
  return MACHINE_ART[kind] ?? "machine:other";
}
const POSE_AT: Record<string, string> = { git: "lever", search: "rummage", script: "hammer", web: "fix", deploy: "lever", herdr: "rummage", delegate: "fix", telegraph: "fix", files: "rummage", reload: "crank", other: "hammer" };
// a station per Command Bridge subcommand, built from what it does, and the action at it
const STATION: Record<string, string> = {
  watch: "watch", say: "say", brief: "brief", status: "status", point: "point", canvas: "canvas", reload: "reload", shot: "shot", doctor: "doctor",
  serve: "power", stop: "power", start: "power", held: "mail", retract: "mail", describe: "describe", frames: "shot", timing: "status", lane: "power",
  session: "power", liaison: "mail", mute: "power", unmute: "power", verbose: "status", chart: "canvas", cue: "point",
};
const STATION_POSE: Record<string, string> = {
  watch: "listen", say: "speak", brief: "post", status: "read", point: "aim", canvas: "draw", reload: "crank", shot: "photograph", doctor: "fix", power: "lever", mail: "rummage", describe: "read",
};

export type { At, Model, ModelFloor, ModelThing, ModelWorker };
const laneOf = (w: Worker) => w.name ?? w.id.slice(0, 6);
// every repo's file the same way, a notes vault's too (JJ): its art by file type, its name the file's
const objectArt = (o: Thing) => OBJECT_ART[o.kind] ?? "machine:other";
const objectLabel = (o: Thing) => o.id.split("/").pop() as string;
const stationOf = (sub: string) => STATION[sub] ?? "doctor";
export const keyOf = (w: Pick<Worker, "at">) => (w.at ? `${w.at.floor}|${w.at.object ? "o" : "m"}|${w.at.object ?? w.at.machine}` : "");

function poseOf(w: Worker): string {
  const a = w.at!;
  if (a.op === "read") return "vread";
  if (a.op === "write") return "vwrite";
  return a.family === "bridge" ? STATION_POSE[stationOf(a.machine!)] : POSE_AT[a.family ?? "other"] ?? "hammer";
}

// THE TRUTH, WITH LITTLE LAG (JJ's audit: "a full audit of the agent representations in the colony tab with
// the real [state]"). A lane working 20-40 s turns and waiting between them: a 45 s idle grace held it at its watch in 12 of
// 27 samples, and a 30 s minimum coffee plus 10 s of work to come back drew it in the cafe while working in 3. The audited
// coffee dash was false flips of /state, since fixed where they came from. But a real gap between two turns is no break
// either (JJ: "going idle, just to immediately go to something else. I thought we were going to add a timeout there"):
// of 121 gaps between the cast's turns over six hours of work, 41 were 8 s or less, 50 20 s, 60 30 s, and they thin
// out past it (7 more by 45 s). Waiting 30 s keeps half of them where they are; past that, it's a break. Work still
// calls an agent to its station at once, so this lag is only ever an idle one held where it really was
export const IDLE_GRACE_S = 30;     // idle this long, unbroken, before leaving a floor
const RETURN_S = 2;          // work this long calls an agent back from the cafe, however briefly it was there
const LINGER_S = 120;        // a floor or station stays this long after /state last had it

/** What has to outlive one /state: a meeting's shape, where each agent last stood, how long it's been idle or working, since when it's had coffee, and what floors have been seen. */
export interface Memory {
  meets: Map<string, { from: string; to: string; t0: number; speaker?: string; at: Record<string, At> }>; last: Map<string, At>;
  runs: Map<string, { idle: boolean; t: number }>; coffee: Map<string, number>;
  floors: Map<string, { floor: Floor; t: number; objects: Map<string, { th: Thing; t: number }>; machines: Map<string, { th: Thing; t: number }> }>;
  shown: Set<string>;
}
export const newMemory = (): Memory => ({ meets: new Map(), last: new Map(), runs: new Map(), coffee: new Map(), floors: new Map(), shown: new Set() });

/** This /state's floors, plus what it dropped within LINGER_S: a floor's appearing is a new layout, so it can't flicker. */
function steadyFloors(s: State, mem: Memory): Floor[] {
  const note = (seen: Map<string, { th: Thing; t: number }>, things: Thing[]) => { for (const th of things) seen.set(th.id, { th, t: s.now }); };
  // (a dropped station lingers only into room under its floor's cap: past it, a busy floor's churn kept every station it
  // dropped beside the ones that replaced it, and the floor ran several stations over its cap)
  const merged = (seen: Map<string, { th: Thing; t: number }>, things: Thing[], cap = Infinity) => {
    for (const [id, x] of seen) if (s.now - x.t > LINGER_S) seen.delete(id);
    const ids = new Set(things.map((t) => t.id));
    return [...things, ...[...seen.values()].filter((x) => !ids.has(x.th.id)).map((x) => x.th).slice(0, Math.max(0, cap - things.length))];
  };
  for (const f of s.floors) {
    const rec = mem.floors.get(f.repo) ?? { floor: f, t: s.now, objects: new Map(), machines: new Map() };
    mem.floors.set(f.repo, rec);
    rec.floor = f; rec.t = s.now;
    note(rec.objects, f.objects); note(rec.machines, f.machines);
  }
  for (const [repo, rec] of mem.floors) if (s.now - rec.t > LINGER_S) mem.floors.delete(repo);
  return [...mem.floors.values()].map((r) => ({ ...r.floor, objects: merged(r.objects, r.floor.objects, r.floor.cap), machines: merged(r.machines, r.floor.machines, r.floor.cap) }));
}

/** THE RADIO RULE, one copy: the transform runs it on each document's voice, and the server again on Command Bridge's voice
 * of this moment as it answers `/world` (stage 4: the page keeps none). Its clip plays: talk; the user speaks to the live lane:
 * listen; a lead that's up: hold; else none. */
export function radioOf(lane: string, up: boolean, v: Voice | null | undefined): "talk" | "listen" | "hold" | undefined {
  return v?.speakers?.includes(lane) ? "talk" : v?.live === lane && v.heSpeaks ? "listen" : up && v?.leads?.includes(lane) ? "hold" : undefined;
}
/** An agent's hue from its name alone (the page's private roster may override it). */
export const colorOf = (lane: string) => COLORS[(hash(lane) >>> 8) % COLORS.length];

/** Thinking shows unless it talks or listens; holding the radio quietly, it may. */
export const thinksUnder = (thinking: boolean, radio: string | null | undefined) => thinking && (!radio || radio === "hold");

/** `perfNow`: the page's clock in seconds, which the renderer's meeting turns run on. */
/** `roster`: every agent's name and colour, from private config, so each has its own bed and hue before it's up. */
export function toModel(s: State, maxRepos = 6, perfNow = 0, roster: Record<string, string> = {}, mem: Memory = newMemory()): Model {
  // a floor someone stands on, or a working agent may have to fall back to, is never the one cut; nor one already shown,
  // while another could take its place only for as long as an agent's flip lasts
  const all = steadyFloors(s, mem);
  const heldOn = (w: Worker) => { const h = mem.last.get(laneOf(w)); return h?.room === "floor" ? [h.floor] : []; };
  const used = new Set(s.workers.flatMap((w) => [w.at?.floor, ...heldOn(w), ...(w.up && w.status !== "idle" ? [w.was?.floor] : [])]));
  const repos = all.filter((f) => !f.command), stoodOn = repos.filter((f) => used.has(f.repo)), rest = repos.filter((f) => !used.has(f.repo));
  const keep = [...stoodOn, ...rest.filter((f) => mem.shown.has(f.repo)), ...rest.filter((f) => !mem.shown.has(f.repo))].slice(0, Math.max(maxRepos, stoodOn.length));
  mem.shown = new Set(keep.map((f) => f.repo));
  const floors = [...repos.filter((f) => keep.includes(f)), ...all.filter((f) => f.command)];
  const on = new Map<string, Worker>();
  for (const w of s.workers) if (w.at) on.set(keyOf(w), w);
  const shares: Model["shares"] = {};
  const thing = (f: Floor, t: Thing, kind: "o" | "m", art: string, label: string): ModelThing => {
    const key = `${f.repo}|${kind}|${t.id}`, w = on.get(key);
    shares[key] = t.shares;
    // (`working` and `workedBy` are the world's to say, `workingAt` in world.ts: whether the agent has arrived, thinks, holds
    // or is in an action is not known here; the world's station overwrites these)
    return { key, art, label, lit: t.lit || !!w, touching: w?.at?.file ?? null, working: false, workedBy: [] };
  };
  const model: ModelFloor[] = floors.map((f) => ({
    key: f.repo, name: floorName(f.repo),
    things: [...f.objects.map((o) => thing(f, o, "o", objectArt(o), objectLabel(o))),
             ...f.machines.map((m) => thing(f, m, "m", machineArt(m.kind, m.id), m.id))],
  }));
  const known = new Set(model.flatMap((f) => f.things.map((t) => t.key)));
  const colors: Model["colors"] = {};
  // a bed for every agent, its own; with a roster, an old session that isn't on it has no place unless it's up
  const hasRoster = Object.keys(roster).length > 0;
  s = { ...s, workers: s.workers.filter((w) => !hasRoster || w.up || laneOf(w) in roster) };
  // (a sub-agent's copy has no bed: it exists only while it works, world.ts)
  const names = [...new Set([...Object.keys(roster), ...s.workers.filter((w) => !w.copy).map(laneOf)])].sort();
  const workers = s.workers.map((w): ModelWorker => {
    // (a copy is its parent's character: its look and hue are its parent's)
    const lane = laneOf(w), self = w.copy ?? lane, seed = hash(self), key = keyOf(w);
    const color = (colors[lane] = roster[self] ?? colorOf(self));
    const held = mem.last.get(lane);
    const heldHere = held?.room === "floor" && known.has(held.thing) ? held : null;
    const idle = w.status === "idle" && !w.delegating, run = mem.runs.get(lane);   // its sub-agents are work, whatever a card says
    // AN IDLE RUN IS DATED BY ITS RECORD'S SINCE, whenever it's first seen (a page just opened, or a reader that read its
    // reply late): idle since its log went quiet, so a long break isn't a fresh grace, and two worlds that saw idle at
    // different documents agree once their records do (AC11 chunk 1: the file reads a reply idle 20 s after
    // the contract, FR9, and its world went for coffee 20 s later on the same since)
    if (run?.idle !== idle) mem.runs.set(lane, { idle, t: idle && w.last ? Math.min(s.now, w.last) : s.now });
    const runS = s.now - mem.runs.get(lane)!.t, coffeeFrom = mem.coffee.get(lane);
    // NEVER AT A STATION IT DIDN'T TOUCH (the same audit: a lane working by Command Bridge with nothing of its own stood
    // reading at its home floor's first station for 27 samples). Working with nothing current, it stands where it last
    // really was, or stays where it was drawn, doing no action there
    const wasKey = w.was ? keyOf({ ...w, at: w.was }) : "";
    const was: At | null = known.has(wasKey) ? { room: "floor", floor: w.was!.floor, thing: wasKey, pose: "stand" } : null;
    const at: At = !w.up ? { room: "sleep", bed: names.indexOf(lane) }
      // a lead listening in its watch loop stays where it is, idle or not, doing no action there (world.ts)
      : w.listening ? (coffeeFrom !== undefined ? { room: "cafe" } : heldHere ? { ...heldHere, pose: "stand" } : was ?? { room: "cafe" })
      : coffeeFrom !== undefined && !w.inHand && (idle || runS < RETURN_S) ? { room: "cafe" }
      : known.has(key) ? { room: "floor", floor: w.at!.floor, thing: key, pose: poseOf(w) }
      // (idle in its grace it stands where it was, no work pose: its station's loop and clock stop with it, world.ts atWorkHere)
      : idle ? (runS < IDLE_GRACE_S && ((heldHere ? { ...heldHere, pose: "stand" } : null) ?? was)) || { room: "cafe" }
      : was ?? heldHere ?? { room: "cafe" };
    if (at.room === "floor") mem.last.set(lane, at); else mem.last.delete(lane);
    if (at.room !== "cafe") mem.coffee.delete(lane); else if (coffeeFrom === undefined) mem.coffee.set(lane, s.now);
    // THE RADIO MOVES ONLY FOR A REAL VOICE EVENT: talking while Command Bridge says its clip plays (any lane: a lead's held
    // clip flushed while another is live too), to its ear while the user speaks to the live lane. EVERY LEAD HOLDS IT (JJ:
    // "They should hold the radio, same as Magnus"), quiet, as a still frame: held with the listen row moving, the user read
    // it as speaking ("I see Vega speaking. But their turn played already a while ago")
    const radio = radioOf(lane, w.up, s.voice);
    return { lane, color, look: LOOKS[seed % LOOKS.length], at, waiting: w.status === "blocked", thinking: thinksUnder(w.thinking, radio), ...(radio ? { radio } : {}) };
  });
  // an agent on the roster that isn't in the logs at all sleeps in its own bed
  const present = new Set(workers.map((w) => w.lane));
  for (const lane of names) {
    if (present.has(lane)) continue;
    colors[lane] = roster[lane] ?? "#888888";
    workers.push({ lane, color: colors[lane], look: LOOKS[hash(lane) % LOOKS.length], at: { room: "sleep", bed: names.indexOf(lane) }, waiting: false, thinking: false });
  }
  // A BRIEF IS A MEETING: one at a time per agent, the newest first; a sleeper isn't woken for one
  // ONE MEETING PER PAIR, HELD STILL (JJ: "I still see agents chasing each other"): whoever briefed first walks,
  // a reply doesn't swap them, and both stay put for it however their work moves on
  const pair = (x: string, y: string) => [x, y].sort().join("|");
  const live = new Set((s.meets ?? []).map((m) => pair(m.from, m.to)));
  for (const k of mem.meets.keys()) if (!live.has(k)) mem.meets.delete(k);
  for (const m of [...(s.meets ?? [])].reverse()) {
    const k = pair(m.from, m.to);
    if (!mem.meets.has(k)) {
      const a = workers.find((w) => w.lane === m.from), b = workers.find((w) => w.lane === m.to);
      if (!a || !b || a.at.room === "sleep" || b.at.room === "sleep") continue;
      if ([...mem.meets.values()].some((x) => [x.from, x.to].some((l) => l === a.lane || l === b.lane))) continue;   // one at a time
      mem.meets.set(k, { from: m.from, to: m.to, t0: m.t0, speaker: m.speaker, at: { [a.lane]: a.at, [b.lane]: b.at } });
    }
    // (who walks and where both stand are held; who is talking is each document's)
    else mem.meets.get(k)!.speaker = m.speaker;
  }
  for (const m of mem.meets.values()) {
    const a = workers.find((w) => w.lane === m.from), b = workers.find((w) => w.lane === m.to);
    if (!a || !b) continue;
    const t0 = perfNow - (s.now - m.t0);
    const speaker = m.speaker ?? m.from;
    a.meet = { with: b.lane, side: 0, t0, talks: speaker === a.lane }; b.meet = { with: a.lane, side: 1, t0, talks: speaker === b.lane };
    if (known.has((m.at[a.lane] as { thing?: string }).thing ?? "") || m.at[a.lane].room === "cafe") a.at = m.at[a.lane];
    if (known.has((m.at[b.lane] as { thing?: string }).thing ?? "") || m.at[b.lane].room === "cafe") b.at = m.at[b.lane];
  }
  return { floors: model, workers, beds: Math.max(2, workers.length - s.workers.filter((w) => w.copy).length), shares, colors };
}
