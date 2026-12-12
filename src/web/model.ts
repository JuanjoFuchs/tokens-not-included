// The renderer's model: what colony.ts and the roster draw. Shapes only, and the lane hash a worker's look comes from. Who is
// where and what anyone is doing is never decided here: the world (world.ts) says it, and the engine that decides it
// (src/server/model.ts, the transform's) stays out of the page (spec 002 stage 4, tests/page-rules.test.ts).

import type { PageGit } from "./gitchart";
import type { PageHeat } from "./heat";
import type { PagePower } from "./power";
import type { PageRuns } from "./runs";

/** `working`: someone works at it now (the world's `Station.working`), so its machine plays its loop, where it has one. */
/** `workedBy`: the lanes at work at it now (the world's `Station.workedBy`; empty from a fixture or an older server). */
/** `clock`: calls run at it, from `at` on the page's clock, a dot for each background job's lane (./runclock.ts). */
/** `stack`: the scratch floor's things alone, the boxes each is drawn as (./layout.ts `boxPile`). */
export interface ModelThing { key: string; art: string; label: string; lit: boolean; touching: string | null; working: boolean; workedBy: string[]; clock?: { at: number; jobs: string[]; held?: number }; stack?: number }
export interface ModelFloor { key: string; name: string; things: ModelThing[] }
export type At = { room: "floor"; floor: string; thing: string; pose: string } | { room: "cafe" } | { room: "sleep"; bed: number };
/** `arriveAt`: when it is there, on the page's clock (seconds): a move walked or climbed to meet it; absent, its own run. */
/** `copy`: a sub-agent's copy of `of`'s character, drawn at `scale`, its `tool` in a plate over it and no name, the plate
 * shown without a hover when `pinned`, a click on it following `follow`. */
export interface ModelWorker { lane: string; color: string; look: string; at: At; waiting: boolean; thinking: boolean; context?: number | null; working?: boolean; arriveAt?: number; radio?: "talk" | "listen" | "hold"; meet?: { with: string; side: number; t0: number; talks: boolean }; beside?: string; face?: string;
  copy?: { of: string; scale: number; tool: string | null; pinned: boolean; follow: string } }
/** `power`: overlay 8's spend per drawn station; `git`: overlay 9's chart per repo floor (world.ts), each passed through
 * as the world gave it. */
export interface Model { floors: ModelFloor[]; workers: ModelWorker[]; beds: number; shares: Record<string, Record<string, number>>; colors: Record<string, string>; power?: PagePower; heat?: PageHeat; git?: PageGit; runs?: PageRuns }

export const hash = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
