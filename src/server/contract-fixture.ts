// A CONTRACT FIXTURE (spec 005 stage 4, AC13): the same case as an agent-state fixture, one layer down. `web/fixtures/contract/
// <name>/` holds what TNI's server would have read: `events.jsonl` (the gatherer's stream, its `terminals`, `usage` and
// `spend` included) and `fixture.json`, the moments the documents are built at, each with Command Bridge's `/status` as it
// answered then, which folder is which repository (the file facts the server reads from disk), and each repo floor's
// commits (what git's log would have said). The builder makes one agent-state document per moment; `/world?contract=<name>`
// runs them through the unchanged transform, then its overlays as the live world gets them (`withOverlays`).
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseBridge, type AgentState, type FileFacts } from "./agents.js";
import { Attribution } from "./attribution.js";
import { apply, build, known, newMemory, type ContractEvent, type Entities } from "./builder.js";
import { chartOf, repoFloors, type Commit, type GitChart } from "./gitchart.js";
import { heated, type WorldHeat } from "./heat.js";
import { powered, type WorldPower } from "./power.js";
import { ran, Runs, type WorldRuns } from "./runs.js";
import type { World } from "./world.js";

/** `hidden`: a document the live builder made between two of the agent-state fixture's (it builds one a second), kept only
 * as the next one's `prev`: a `since` holds while the activity holds, so a change between two sampled documents dates it. */
export interface Moment { t: number; status?: unknown; hidden?: boolean }
/** `commits`: by repo floor (its name, as `repos` names it), what `git log --numstat` would have read: overlay 9's facts. */
/** `work_share`: what a walk to work takes of the walk's time in this scene (world.ts WORK_SHARE when absent). A scene JJ has approved
 * keeps the pace it was settled at (1), its clocks and cuts with it, when the world's own changes. */
export interface ContractFixture { work_share?: number; repos?: Record<string, string>; moments: Moment[]; commits?: Record<string, Commit[]> }

/** A contract fixture read whole: its documents, and the stream, file facts and commits its overlays are made from. */
export interface ReadFixture { docs: AgentState[]; events: ContractEvent[]; entities: Entities | null; files: FileFacts; commits: Map<string, Commit[]>; workShare?: number }

/** A contract fixture, its documents built one per moment, in order; null when there is no such fixture. */
export function readContract(root: string, name: string): ReadFixture | null {
  if (!/^[\w-]+$/.test(name)) return null;
  const dir = join(root, name);
  if (!existsSync(join(dir, "fixture.json")) || !existsSync(join(dir, "events.jsonl"))) return null;
  const fx: ContractFixture = JSON.parse(readFileSync(join(dir, "fixture.json"), "utf8"));
  const events: ContractEvent[] = readFileSync(join(dir, "events.jsonl"), "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)).sort((a, b) => a.seq - b.seq);
  const mem = newMemory();
  const entities = existsSync(join(dir, "entities.json")) ? JSON.parse(readFileSync(join(dir, "entities.json"), "utf8")) as Entities : null;
  if (entities) known(mem, entities);
  // which repository a file is in: its longest listed folder (forward slashes, as the document spells a target)
  const repos = Object.entries(fx.repos ?? {}).sort((a, b) => b[0].length - a[0].length);
  const files: FileFacts = (p: string) => ({ repo: repos.find(([dir]) => p.startsWith(`${dir}/`))?.[1] ?? null, note: null });
  const docs: AgentState[] = [];
  let next = 0, prev: AgentState | null = null;
  for (const m of fx.moments) {
    // the stream as it stood at the moment: every event logged by then, in the stream's order
    while (next < events.length && events[next].t <= m.t) apply(mem, events[next++]);
    prev = build(mem, { now: m.t, bridge: m.status ? parseBridge(m.status) : null, files, prev });
    if (!m.hidden) docs.push(prev);
  }
  return { docs, events, entities, files, commits: new Map(Object.entries(fx.commits ?? {})), ...(fx.work_share === undefined ? {} : { workShare: fx.work_share }) };
}

/** The agent-state documents a contract fixture builds, one per moment, in order; null when there is no such fixture. */
export const contractDocs = (root: string, name: string): AgentState[] | null => readContract(root, name)?.docs ?? null;

/** THE OVERLAYS ON A FIXTURE'S WORLDS, AS THE LIVE WORLD GETS THEM (main.ts /world): one Attribution fed the fixture's stream
 * in order, each event then what it settles at its own time (live's `liveFeeds`), up to each world's `t`; that world's power
 * and heat from it, settled to its `t`, and its git chart from the fixture's commits at its `t`. A scene then shows the
 * pipeline that ships, never a picture drawn for it. THE STREAM IN ARRIVAL ORDER: each world gets the
 * prefix of the stream up to the first event dated after it, the very rule readContract builds its documents by, so an
 * event dated early that arrives late (a catch-up reads a sub-agent's log after its parent's) counts from the world that
 * has it, in the agents and the overlays alike, as live counts it when it comes. */
export function withOverlays(worlds: readonly World[], fx: Pick<ReadFixture, "events" | "entities" | "files" | "commits">): SceneWorld[] {
  const spend = new Attribution(fx.files), runs = new Runs(fx.files);
  if (fx.entities) spend.snapshot(fx.entities);
  let next = 0;
  return worlds.map((w) => {
    while (next < fx.events.length && fx.events[next].t <= w.t) { spend.fed(fx.events[next]); runs.event(fx.events[next]); next++; }
    return ran({ ...heated(powered(w, spend, w.t, true), spend, w.t), git: chartOf(fx.commits, repoFloors(w), w.t) }, runs, w.t);
  });
}

/** THE ATTRIBUTION AS IT STOOD AT `t`, for a scene's cards (`/power`, `/heat` with `?contract=`; JJ: "the
 * stations where we zoom in show the hover screen of that overlay"): the stream's prefix up to `t`, the rule `withOverlays`
 * feeds each world by, settled to `t`, so a card's last hour is the one live would have shown at that world. */
export function spendAt(fx: Pick<ReadFixture, "events" | "entities" | "files">, t: number): Attribution {
  const spend = new Attribution(fx.files);
  if (fx.entities) spend.snapshot(fx.entities);
  for (const e of fx.events) { if (e.t > t) break; spend.fed(e); }
  spend.settle(t);
  return spend;
}

export type SceneWorld = World & { power: WorldPower; heat: WorldHeat; git: GitChart; runs: WorldRuns };
export interface Scene { fx: ReadFixture; worlds: SceneWorld[]; body: string }
type Transform = (docs: AgentState[], roster: string[], cast?: undefined, workShare?: number) => World[];

/** A SCENE, BUILT ONCE (JJ: "the URL takes a long time to load. And it's hitting the CPU like crazy"):
 * a contract fixture's worlds with their overlays and their JSON, kept until one of its files changes, so a page loading
 * it again, or asking for its cards, never rebuilds it. A test case in `<web>/fixtures/contract` (its roster in
 * fixtures/roster), else a film, scripts/overlay_world.py's, in `<web>/fixtures/demo/<name>/` with its roster beside it. */
export function sceneCache(web: string, transform: Transform) {
  const kept = new Map<string, { sig: string; scene: Scene }>();
  return (name: string): Scene | null => {
    if (!/^[\w-]+$/.test(name)) return null;
    const cases = join(web, "fixtures", "contract"), films = join(web, "fixtures", "demo");
    const caseDir = join(cases, name), root = existsSync(join(caseDir, "fixture.json")) ? cases : films, dir = join(root, name);
    const rosterFile = root === cases ? join(web, "fixtures", "roster", `${name}.json`) : join(dir, "roster.json");
    const files = [join(dir, "fixture.json"), join(dir, "events.jsonl"), join(dir, "entities.json"), rosterFile];
    const sig = files.map((f) => (existsSync(f) ? `${statSync(f).mtimeMs}:${statSync(f).size}` : "-")).join("|");
    const hit = kept.get(name);
    if (hit && hit.sig === sig) return hit.scene;
    const fx = readContract(root, name);
    if (!fx) { kept.delete(name); return null; }
    const worlds = withOverlays(transform(fx.docs, existsSync(rosterFile) ? JSON.parse(readFileSync(rosterFile, "utf8")) : [], undefined, fx.workShare), fx);
    const scene = { fx, worlds, body: JSON.stringify(worlds) };
    kept.set(name, { sig, scene });
    return scene;
  };
}

/** The scene's world at `t`: the newest dated by then (the first before any). */
export const sceneWorldAt = (s: Scene, t: number): SceneWorld => {
  let at = s.worlds[0];
  for (const w of s.worlds) if (w.t <= t) at = w;
  return at;
};
