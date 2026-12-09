// `TNI_DOC_LOG=<file>`'s lines (main.ts): every document each side builds and every world stepped, one JSON line each, so a
// both-ways difference is traced from what each side saw, not reasoned (AC11 chunk 2). On disk each line carries only what
// changed since its side's last line (DocLogCompactor); READ IT THROUGH `npx tsx scripts/doclog_expand.ts <file>`, which
// gives every line back whole.
import { appendFileSync, renameSync, statSync } from "node:fs";
import type { AgentState } from "./agents.js";
import type { World } from "./world.js";

/** One document's line. ITS CALLS WHOLE (a trace shouldn't need the agent's log read by hand): the call's
 * file, repository, path in it and chain, the calls since the last document (`recent`) and the background jobs, as the
 * document has them (tool names and paths only, as every document). ITS CONTEXT (AC11's context misses): the
 * used tokens and window the document gave, so a miss is read off the line, not rebuilt. */
export function docLine(side: string, doc: AgentState, warm: boolean, wall: number) {
  const agents = doc.agents.map((a) => ({ lane: a.lane, up: a.up, activity: a.activity, since: a.since, doing: a.doing ?? null, recent: a.recent ?? [], jobs: a.jobs, context: a.context ?? null }));
  return { side, warm, t: doc.t, wall, agents };
}

/** THE LOG'S CAP, `TNI_DOC_LOG_MAX` bytes, 100 MB when unset or not a positive number (lines are several times
 * longer since they keep calls whole, so a long replay chunk sets it higher rather than meet the cap). */
export const DOC_LOG_MAX_DEFAULT = 100 * 2 ** 20;
export function docLogMax(env: string | undefined): number {
  const n = Number(env);
  return env && Number.isFinite(n) && n > 0 ? n : DOC_LOG_MAX_DEFAULT;
}

/** One world's line: each agent's place, and EACH STATION IN USE, ITS CLOCK AND WHO WORKS THERE (a station with a clock
 * or anyone at work), so a picture with a clock running beside an agent not at work can be read off the line: a line with
 * places alone showed the pose and never the clock. */
export const worldLine = (side: string, t: number, w: World, wall: number) =>
  ({ side: `world-${side}`, t, wall, agents: w.agents.map((a) => ({ lane: a.lane, at: a.at, since: a.since, action: a.action })),
    stations: w.floors.flatMap((f) => f.stations.filter((s) => s.clock || s.working || (s.workedBy?.length ?? 0) > 0)
      .map((s) => ({ key: s.key, clock: s.clock ?? null, working: !!s.working, workedBy: s.workedBy ?? [] }))) });

/** WHERE THE NEXT LINE GOES: on into the file, or the file is ROLLED first (renamed to `<file>.1`, replacing the one there)
 * when this line would take it past the cap, and the line starts a new file. So the log holds at most twice the cap, and
 * it is always the latest lines: a log that stopped at its cap kept the first hours and lost the sighting it was on for. */
export function docLogNext(bytes: number, line: number, max: number): { roll: boolean; bytes: number } {
  return bytes > 0 && bytes + line > max ? { roll: true, bytes: line } : { roll: false, bytes: bytes + line };
}

const sizeOf = (path: string): number => { try { return statSync(path).size; } catch { return 0; } };

/** A line's lists and what names each entry in it: a document's `agents` by `lane`; a world's agents by `lane` and its
 *  stations by `key`. */
export type Lists = Record<string, string>;
export const DOC_LISTS: Lists = { agents: "lane" };
export const WORLD_LISTS: Lists = { agents: "lane", stations: "key" };
/** A KEYFRAME AT LEAST THIS OFTEN, per side (s of wall clock), so a reader can start from any point a roll left. */
export const KEYFRAME_S = 600;

type Line = { side: string; wall: number } & Record<string, unknown>;

/** EACH LINE CARRIES ONLY WHAT CHANGED SINCE ITS SIDE'S LAST LINE (the log grew about 93 MB an hour with agents working,
 * so 400 MB held under five hours, while one document differs from the last in one or two agents): per side, a list's
 * entries whose JSON changed or that are new, and the ids gone (`<list>Gone`), with `key: false`. Its first line, a line
 * KEYFRAME_S after its last keyframe, and the first after `reset` (a roll) are whole, `key: true`. `expandDocLog` gives the
 * whole lines back. */
export class DocLogCompactor {
  private sides = new Map<string, { at: number; lists: Record<string, Map<string, string>> }>();
  constructor(private readonly everyS = KEYFRAME_S) {}
  reset(): void { this.sides.clear(); }
  line(o: Line, lists: Lists): object {
    const now: Record<string, Map<string, string>> = {};
    let dup = false;
    for (const [field, id] of Object.entries(lists)) {
      const list = (o[field] as Record<string, unknown>[] | undefined) ?? [];
      now[field] = new Map(list.map((e) => [String(e[id]), JSON.stringify(e)]));
      dup ||= now[field].size !== list.length;
    }
    // (TWO ENTRIES WITH ONE ID can't be told apart by a delta: that line is whole, and so is the side's next one)
    if (dup) { this.sides.delete(o.side); return { ...o, key: true }; }
    const was = this.sides.get(o.side);
    if (!was || o.wall - was.at >= this.everyS) {
      this.sides.set(o.side, { at: o.wall, lists: now });
      return { ...o, key: true };
    }
    const out: Record<string, unknown> = { ...o, key: false };
    for (const field of Object.keys(lists)) {
      const before = was.lists[field] ?? new Map<string, string>(), after = now[field];
      out[field] = [...after].filter(([k, j]) => before.get(k) !== j).map(([, j]) => JSON.parse(j));
      out[`${field}Gone`] = [...before.keys()].filter((k) => !after.has(k));
      // (and the ids' order, only when applying the rest wouldn't give it: a world's stations change order now and then)
      const applied = [...[...before.keys()].filter((k) => after.has(k)), ...[...after.keys()].filter((k) => !before.has(k))];
      const order = [...after.keys()];
      if (applied.some((k, i) => k !== order[i])) out[`${field}Order`] = order;
    }
    was.lists = now;
    return out;
  }
}

/** THE LOG'S LINES WHOLE AGAIN: each side's keyframe as written, each delta applied to that side's last whole line (an
 *  entry replaced by its id, or added at the end; a gone id dropped). A side's deltas before its first keyframe (a file
 *  that starts mid-roll) are skipped. */
export function expandDocLog(lines: Record<string, unknown>[], lists: (side: string) => Lists): Record<string, unknown>[] {
  const whole = new Map<string, Record<string, unknown>>(), out: Record<string, unknown>[] = [];
  for (const l of lines) {
    const side = String(l.side), ls = lists(side);
    const { key, ...rest } = l;
    for (const f of Object.keys(ls)) { delete rest[`${f}Gone`]; delete rest[`${f}Order`]; }
    if (key !== false) { whole.set(side, rest); out.push(rest); continue; }
    const last = whole.get(side);
    if (!last) continue;
    const next: Record<string, unknown> = { ...rest };
    for (const [f, id] of Object.entries(ls)) {
      const by = new Map(((last[f] as Record<string, unknown>[]) ?? []).map((e) => [String(e[id]), e]));
      for (const g of (l[`${f}Gone`] as string[]) ?? []) by.delete(g);
      for (const e of (l[f] as Record<string, unknown>[]) ?? []) by.set(String(e[id]), e);
      const order = l[`${f}Order`] as string[] | undefined;
      next[f] = order ? order.map((k) => by.get(k)) : [...by.values()];
    }
    whole.set(side, next);
    out.push(next);
  }
  return out;
}

/** Which lists a side's lines carry: a world's (`world-<side>`) or a document's. */
export const listsOf = (side: string): Lists => (side.startsWith("world-") ? WORLD_LISTS : DOC_LISTS);

/** THE LOG ITSELF, A FILE AND ITS ROLL (docLogNext). IT NEVER THROWS: the server writes a line before it steps its world, so a
 * log that threw (its file deleted, or held by another program, at a roll) stopped the world stepping, a debug aid taking the
 * page down. A write that fails counts the file again as it is now (its size, or nothing when it is gone) and the next line
 * goes on from there. While another program holds the file open without letting it be renamed, each roll is refused and the
 * line is appended anyway, so the file grows past the cap until that program lets go. */
export class DocLog {
  private bytes: number;
  private readonly compact = new DocLogCompactor();
  constructor(private readonly path: string, private readonly max: number) { this.bytes = sizeOf(path); }
  /** `o`, a docLine or a worldLine, written as only what changed since its side's last line (DocLogCompactor); a new file
   *  after a roll starts each side with a whole line, so either file reads on its own. */
  write(o: Line): void {
    try {
      let line = JSON.stringify(this.compact.line(o, listsOf(o.side))) + "\n";
      if (docLogNext(this.bytes, Buffer.byteLength(line), this.max).roll) {
        try { renameSync(this.path, `${this.path}.1`); this.bytes = 0; } catch { this.bytes = sizeOf(this.path); }
        this.compact.reset();
        line = JSON.stringify(this.compact.line(o, listsOf(o.side))) + "\n";
      }
      appendFileSync(this.path, line);
      this.bytes += Buffer.byteLength(line);
    } catch {
      // (A LINE THAT NEVER REACHED THE FILE: the compactor has already counted it, so the next delta would be read against
      // it and come out wrong; every side writes whole next)
      this.compact.reset();
      this.bytes = sizeOf(this.path);
    }
  }
}
