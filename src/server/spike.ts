// WHAT SENT AN AGENT'S TOKENS UP (the owner's card: "Click a token spike in the heat map to see the turns right before
// it, so you see what sent usage up (an agent rereading the same build log, rerunning one failing test)"; the idea is
// u/Practical_Tie_334's, on r/ClaudeCode). A spike is one 5-minute bucket of an agent's heat card (heat.ts heatSeriesOf).
// For it, from what the server already holds and nothing more:
// - where that bucket's tokens went, by station, each with HOW MANY TIMES it was worked and with which tool: a reread is
//   seen as "Read, 9 times" on one file, a rerun as one command 6 times;
// - the turns that were running in it, newest first: when each began, whether it still runs, its tokens, and what it
//   did most;
// - the bucket against the agent's usual one of the hour, so a spike is a number.
// NEVER A WORD OF ANY PROMPT, REPLY OR COMMAND: a tool's name, a station's key (a file's name, a command's name, as the
// colony already draws them) and counts. The stream carries no text of a prompt at all (its length only), and what a
// command was given is not in a station's key.
// The tokens are the one attribution's (attribution.ts); the counts are the calls themselves, kept here.
import type { Attribution } from "./attribution.js";
import { KEEP_S } from "./attribution.js";
import type { ContractEvent } from "./builder.js";
import { drawnKey, drawnStations, SERIES_N, SERIES_STEP_S } from "./power.js";
import type { World } from "./world.js";

/** The most turns an answer lists, and the most things done it lists for each. */
export const SPIKE_TURNS = 5, TURN_TOP = 3;
/** A bucket is marked a spike at this many times the agent's usual bucket, and only over the heat's own floor, tokens a
 *  minute (the page's HEAT_MIN_PER_MIN: three times next to nothing is no spike). The page marks its sparkline by the
 *  same two numbers (src/web/heat.ts spikeMarks); tests/spike-page.test.ts holds the two to one answer. */
export const SPIKE_TIMES = 3, SPIKE_MIN_PER_MIN = 40;
/** How far back a drawn series' `now` may be (the kept two hours less the hour the series spans), and how far ahead of
 *  the server's clock (two clocks on one machine: none, but a little for a request in flight). */
export const SPIKE_BACK_S = KEEP_S - SERIES_N * SERIES_STEP_S, SPIKE_AHEAD_S = 5;
const PRUNE_S = 60;
/** THE TRAIL IS BOUNDED BY COUNT AS WELL AS BY TIME: the most calls and the most turns it keeps, the oldest let go
 *  first. Two hours of a busy fleet is what it is for; a fleet busier than any seen must not grow the server without
 *  end. On the owner's own machine a full working day's stream peaked far under both (scripts/trail_size.ts measures it). */
export const TRAIL_MAX_CALLS = 50_000, TRAIL_MAX_TURNS = 5_000;

interface Did { t: number; agent: string; tool: string; stations: string[]; call?: string }
/** What began a turn: a person's prompt; a background job's end handed back to the agent (`key`: the station that job
 *  was launched at, when its launch is still kept: a watch returning reads "command-bridge watch"); a message that
 *  reached it (`channel`: a brief or a note from another agent, speech passed on). */
export type Woke = { by: "prompt" } | { by: "job"; key: string | null } | { by: "message"; channel: string };
interface Turn { agent: string; t0: number; t1: number | null; woke: Woke }
/** The channels on which a message to an agent wakes it (contract.ts Channel): what another agent or a person sends it.
 *  Not `spawn` or `return`, which are a sub-agent's start and end inside its parent's own turn, nor `reply`, which ends one. */
const WAKES = new Set(["note", "mail", "speech"]);

/** THE CALLS AND THE TURNS OF THE LAST TWO HOURS, fed the gatherer's stream in order beside the attribution. A call is
 *  kept with its tool and the stations it worked (`stationsOf`: the attribution's own placing, so a count and its tokens
 *  are at one station).
 *  A TURN IS A MAIN SESSION'S, FROM WHATEVER WOKE IT to its reply, its end, or its next waking. An agent a person types
 *  to is woken by the prompt. An agent led through another program is hardly ever prompted: it is woken by a brief
 *  arriving or by the watch it left running handing back, and with turns counted from prompts alone a real spike of
 *  such an agent listed one turn of 39 seconds for five minutes of work. So a turn begins at a prompt, at a
 *  background job's end handed back (the stream's `handed` result: the hand-over hands the turn back), or at a message
 *  that reaches it. Two wakings in the same instant (a watch handing back the brief it carried) are one turn, begun by
 *  the first. A sub-agent has no turn of its own: its calls are its parent's lane's. */
export class Trail {
  private did: Did[] = [];
  private turns: Turn[] = [];
  private open = new Map<string, Turn>();
  private pruned = -Infinity;

  constructor(private stationsOf: (e: ContractEvent) => string[]) {}

  fed(e: ContractEvent): void {
    if (!e.agent || !Number.isFinite(e.t)) return;
    if (e.kind === "call") this.did.push({ t: e.t, agent: e.agent, tool: e.tool ?? "other", stations: this.stationsOf(e), ...(e.call ? { call: e.call } : {}) });
    else if ((e.kind === "message" && e.channel === "reply") || e.kind === "agent_end") this.close(e.agent, e.t);
    else if (!e.parent) {
      const woke: Woke | null = e.kind === "message" && e.channel === "prompt" ? { by: "prompt" }
        // (the stream's own word, contract.ts `job`: the reader's type here names only the two that end or start a job)
        : e.kind === "result" && (e.job as string | undefined) === "handed" ? { by: "job", key: this.launchedAt(e.call) }
        // (ONE THAT REACHES IT, never one it sends: the stream writes both on the agent's own log, the one it sends with
        // itself as `from`. Counted too, every brief an agent sent cut its own turn in two. A receiver is always the
        // agent's own id, a plain string: only what an agent SENDS is addressed by an address written out, claude-code.ts)
        : e.kind === "message" && e.channel && WAKES.has(e.channel) && e.from !== e.agent && (e.to ?? []).includes(e.agent) ? { by: "message", channel: e.channel } : null;
      // (woken again in the same instant: the turn it is already in, begun by the first)
      if (woke && this.open.get(e.agent)?.t0 !== e.t) {
        this.close(e.agent, e.t);
        const turn: Turn = { agent: e.agent, t0: e.t, t1: null, woke };
        this.open.set(e.agent, turn);
        this.turns.push(turn);
      }
    }
    // (by count, at once: the oldest go; a turn let go while it runs is simply no longer listed)
    if (this.did.length > TRAIL_MAX_CALLS) this.did.splice(0, this.did.length - TRAIL_MAX_CALLS);
    if (this.turns.length > TRAIL_MAX_TURNS) this.turns.splice(0, this.turns.length - TRAIL_MAX_TURNS);
    if (e.t - this.pruned < PRUNE_S) return;
    this.pruned = e.t;
    const cut = e.t - KEEP_S;
    if (this.did.length && this.did[0].t < cut) this.did = this.did.filter((d) => d.t >= cut);
    // (a turn still running is kept however long it has run)
    if (this.turns.length && (this.turns[0].t1 ?? Infinity) < cut) this.turns = this.turns.filter((t) => (t.t1 ?? Infinity) >= cut);
  }

  /** The first station of the call `id`, the newest kept by that id, or null (no id, or launched before what is kept). */
  private launchedAt(id: string | null | undefined): string | null {
    if (!id) return null;
    for (let i = this.did.length - 1; i >= 0; i--) if (this.did[i].call === id) return this.did[i].stations[0] ?? null;
    return null;
  }

  private close(agent: string, t: number): void {
    const turn = this.open.get(agent);
    if (turn) { turn.t1 = t; this.open.delete(agent); }
  }

  /** How much it holds now. */
  size(): { calls: number; turns: number } { return { calls: this.did.length, turns: this.turns.length }; }
  /** The calls from after `from` to `to`, oldest first. */
  callsIn(from: number, to: number): readonly Did[] { return this.did.filter((d) => d.t > from && d.t <= to); }
  /** The turns that ran at any moment from after `from` to `to` (one still running runs to now), oldest first. */
  turnsIn(from: number, to: number): readonly Turn[] { return this.turns.filter((t) => t.t0 <= to && (t.t1 ?? Infinity) > from); }
}

/** What was done at one station: with which tool, how many times. */
export interface Done { tool: string; times: number }
export interface SpikeStation { key: string; drawn: string | null; tokens: number; share: number; times: number; tools: Done[] }
export interface SpikeTurn { t0: number; t1: number | null; running: boolean; woke: Woke & { drawn?: string | null }; tokens: number; did: { tool: string; key: string; drawn: string | null; times: number }[] }
export interface Spike {
  agent: string; bucket: number; from: number; to: number; step_s: number;
  /** The bucket's new tokens; the agent's usual bucket (the median of the hour's others that had any; null: none had);
   *  how many times its usual this one is; and whether that marks it a spike. */
  tokens: number; usual: number | null; times_usual: number | null; spike: boolean;
  stations: SpikeStation[];
  turns: SpikeTurn[];
}

/** WHAT /heat WAS ASKED, of its `bucket` word: none (null: the series, as ever); a whole number from 0 to the last
 *  bucket, for an agent; or a mistake, said, never read as the series: a bucket that is no such number, or one asked of a
 *  station (an agent's question first: a station's "who came here" is not built). */
export function spikeAsk(bucket: string | null, ofAgent: boolean, drawn: string | null, now: number): { bucket: number | null; now: number; error?: string } {
  if (bucket === null) return { bucket: null, now };
  if (!/^\d+$/.test(bucket) || Number(bucket) >= SERIES_N) return { bucket: null, now, error: `bucket is a whole number from 0 to ${SERIES_N - 1}, the oldest first` };
  if (!ofAgent) return { bucket: null, now, error: "a bucket is opened for an agent, not a station" };
  // THE BUCKET IS ONE OF THE SERIES THE PAGE DREW (`now=`, the series' own `now`): a card stays up while time passes, and
  // by the server's clock at the click its bucket 9 would be other minutes than the bar clicked. No `now`: the server's.
  // One from the future, or older than the hour the kept shares still cover whole (they are kept two), is a mistake said.
  if (drawn === null) return { bucket: Number(bucket), now };
  const at = Number(drawn);
  if (drawn.trim() === "" || !Number.isFinite(at) || at > now + SPIKE_AHEAD_S || at < now - SPIKE_BACK_S) {
    return { bucket: null, now, error: `now is the series' own now, a time in seconds from ${SPIKE_BACK_S} s back to this moment` };
  }
  return { bucket: Number(bucket), now: at };
}

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** The calls of `lane` among `calls`, counted by station and tool. */
function counted(calls: readonly Did[], lane: string, laneOf: (agent: string) => string): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  for (const d of calls) {
    if (laneOf(d.agent) !== lane) continue;
    for (const key of d.stations) {
      const tools = out.get(key) ?? new Map<string, number>();
      tools.set(d.tool, (tools.get(d.tool) ?? 0) + 1);
      out.set(key, tools);
    }
  }
  return out;
}

/** BUCKET `bucket` OF AN AGENT'S LAST HOUR (0 the oldest, as its heat card's series runs; the same 5 minutes, the same
 *  moment `now`), as the three things above. A station's `drawn` is its key in the world now, null where nothing draws it. */
export function spikeOf(world: Pick<World, "floors">, a: Pick<Attribution, "sharesIn" | "laneOf">, trail: Pick<Trail, "callsIn" | "turnsIn">,
                        of: { agent: string }, bucket: number, now: number): Spike {
  const lane = of.agent, from = now - (SERIES_N - bucket) * SERIES_STEP_S, to = from + SERIES_STEP_S;
  const drawn = drawnStations(world), laneOf = (agent: string) => a.laneOf(agent);
  const mine = a.sharesIn(now - SERIES_N * SERIES_STEP_S, now).filter((s) => s.lane === lane);
  const sum = (lo: number, hi: number) => mine.reduce((n, s) => (s.t > lo && s.t <= hi ? n + s.tokens : n), 0);
  const hour = Array.from({ length: SERIES_N }, (_, i) => sum(now - (SERIES_N - i) * SERIES_STEP_S, now - (SERIES_N - 1 - i) * SERIES_STEP_S));
  const tokens = hour[bucket], usual = median(hour.filter((t, i) => i !== bucket && t > 0));
  const timesUsual = usual ? tokens / usual : null;

  const byStation = new Map<string, number>();
  for (const s of mine) if (s.t > from && s.t <= to) byStation.set(s.station, (byStation.get(s.station) ?? 0) + s.tokens);
  const done = counted(trail.callsIn(from, to), lane, laneOf);
  const stations: SpikeStation[] = [...new Set([...byStation.keys(), ...done.keys()])].map((key) => {
    const tools = [...(done.get(key) ?? [])].map(([tool, times]) => ({ tool, times })).sort((x, y) => y.times - x.times || x.tool.localeCompare(y.tool));
    const t = byStation.get(key) ?? 0;
    return { key, drawn: drawnKey(key, drawn), tokens: t, share: tokens ? t / tokens : 0, times: tools.reduce((n, d) => n + d.times, 0), tools };
  }).sort((x, y) => y.tokens - x.tokens || y.times - x.times || x.key.localeCompare(y.key));

  const turns: SpikeTurn[] = trail.turnsIn(from, to).filter((t) => laneOf(t.agent) === lane).map((t) => {
    const end = t.t1 ?? now;
    const did = [...counted(trail.callsIn(t.t0, end), lane, laneOf)].flatMap(([key, tools]) => [...tools].map(([tool, times]) => ({ tool, key, drawn: drawnKey(key, drawn), times })))
      .sort((x, y) => y.times - x.times || x.key.localeCompare(y.key) || x.tool.localeCompare(y.tool)).slice(0, TURN_TOP);
    const woke = t.woke.by === "job" ? { ...t.woke, drawn: t.woke.key ? drawnKey(t.woke.key, drawn) : null } : t.woke;
    return { t0: t.t0, t1: t.t1, running: t.t1 === null, woke, tokens: a.sharesIn(t.t0, end).reduce((n, s) => (s.lane === lane ? n + s.tokens : n), 0), did };
  }).sort((x, y) => y.t0 - x.t0).slice(0, SPIKE_TURNS);

  return { agent: lane, bucket, from, to, step_s: SERIES_STEP_S, tokens, usual, times_usual: timesUsual, spike: timesUsual !== null && timesUsual >= SPIKE_TIMES && (tokens * 60) / SERIES_STEP_S >= SPIKE_MIN_PER_MIN, stations, turns };
}
