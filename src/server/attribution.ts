// THE ONE ATTRIBUTION EVERY OVERLAY DRAWS FROM (tests/attribution.test.ts; the overlay Decision, JJ:
// "the math should be one, right? ... it's just how do we represent it is what changes between overlays" · "those functions
// to ensure that the math is the same, those functions to be just one and the representation is applied on top of that").
// Ported from the mock that JJ ruled on:
// - every assistant message's cost lands on the station call it ends in, split evenly over its calls (a call with several
//   stages, a chain, splits its part evenly over them);
// - a message with no call, or only calls nothing can place, is carried to that agent's next placed call ("all the agents
//   spend on tokens ... land under tool uses"), so agents own no spend and the stations sum to the bill;
// - a turn that ends with no later call (its answer to a person, or the session's end) lands what it carried on the last
//   station its calls were placed at, where the world draws an agent with no call of its own (JJ: "if the session ends and
//   there's no next tool call, it right now goes to an unplaced bucket that is not represented on the colony");
// - what is still carried (an agent that never placed a call) is reported as unplaced, never dropped;
// - each share keeps its message's time, so a window counts spend when it was spent.
// Fed the gatherer's stream in order, as the station counter is (counts.ts), from its `spend` events and each call's `msg`.
// A station is a touch's own identity (`<floor>|o|<file>`, `<floor>|m|<sub>`): which floor the world draws a command on is
// the world's to say (world.ts drawnAt's rule).
import { doingOf, type ContractEvent } from "./builder.js";
import type { FileFacts } from "./agents.js";
import { stagesOf, touchOf } from "./world.js";
import PRICE_TABLE from "./prices.json";

/** A MESSAGE SETTLES WHEN ITS OWN AGENT MOVES PAST IT: its next message, or a result for one of
 * its calls (the harness runs a message's tools only once all of them are written). A message's records are no burst: on the
 * recorded logs they spread a median 2.2 s, p95 13.3 s, up to 34 s (a long tool input streams after the usage), so a 5 s timer
 * settled about one in five before its call came, and its cost landed on the wrong station. This is the fallback only, for
 * an agent that goes quiet. */
export const SETTLE_S = 60;
/** Spend kept, seconds: the overlay's longest look back (the socket card's last hour), and a margin. */
export const KEEP_S = 2 * 3600;
const PRUNE_S = 60;
/** The lane a session with no name of its own counts for, as the station counter's. */
export const OTHER = "other";
/** The floor, for power alone, of calls nothing places. */
export const TOOLS_FLOOR = "$ tools";
const BRIEF = ["command-bridge", "brief"] as const;

/** List price, dollars a million tokens, by token kind. */
export interface Rates { input: number; output: number; cache_read: number; cache_write_5m: number; cache_write_1h: number }
type Tokens = Rates;
/** EACH MODEL AT ITS OWN LIST PRICE, AS DATA (prices.json: real per-model prices; an unknown
 * model is reported as unpriced, not guessed). */
export const PRICES: Record<string, Rates & { long?: Rates & { over: number } }> =
  Object.fromEntries(Object.entries(PRICE_TABLE).filter(([k]) => k !== "_")) as Record<string, Rates & { long?: Rates & { over: number } }>;

/** A message's cost, dollars, at its model's list price (a long prompt's, where the model prices one apart); null for a
 * model the table doesn't price. */
export function priceOf(model: string | null | undefined, t: Tokens): number | null {
  const m = model ? PRICES[model] : undefined;
  if (!m) return null;
  const r = m.long && t.input + t.cache_read + t.cache_write_5m + t.cache_write_1h > m.long.over ? m.long : m;
  return (t.input * r.input + t.output * r.output + t.cache_read * r.cache_read + t.cache_write_5m * r.cache_write_5m + t.cache_write_1h * r.cache_write_1h) / 1e6;
}
/** New tokens (input, cache writes, output): cache reads re-read the same context, as the mock counts them. */
const newTokens = (t: Tokens) => t.input + t.cache_write_5m + t.cache_write_1h + t.output;

/** One message's cost, once: every share and carried part of it points here, so a repeat of its spend (a gatherer restart, or
 * usage that grows) raises this alone and all that came from it follows. */
interface Cost { t: number; usd: number; tokens: number }
interface Msg { id: string; cost: Cost; calls: string[][]; ids: Set<string> }
/** A part of a message's cost, `frac` of it, at one station. */
interface Share { t: number; lane: string; station: string; cost: Cost; frac: number; calls: number }
/** A station's spend in a window: its dollars, its new tokens and its own calls; `by` its dollars by lane, `tokensBy` its
 *  tokens by lane (overlay 7's agents glow by their own tokens, the same shares overlay 8 reads as dollars). */
export interface StationSpend { usd: number; tokens: number; calls: number; by: Map<string, number>; tokensBy: Map<string, number> }

/** The stations a call works: each of its stages' touch, as the station counter places it (a file outside every repo on
 * the scratch floor, by its id: its box, or the pile, is the world's to say, power.ts drawnKey). Two that the world draws
 * nowhere, for power alone: a brief (a meeting, not a place) at Command Bridge's `brief`, and a call
 * nothing places (a tool with no target) at its tool on the `$ tools` floor. One rule for every
 * overlay that places a call (the spend here, the runs in runs.ts). */
export function callStations(e: ContractEvent, files: FileFacts): string[] {
  const d = doingOf({ tool: e.tool ?? "", op: e.op ?? null, path: e.path ?? null, runs: e.runs ?? [], tails: e.tails ?? [], ...(e.ran ? { ran: e.ran } : {}), ...(e.rans ? { rans: e.rans } : {}), output: !!e.output_of, t: e.t }, files);
  const out: string[] = [];
  for (const stage of stagesOf(d)) {
    const touch = touchOf(stage);
    if (touch) out.push(touch.at.object ? `${touch.at.floor}|o|${touch.at.object}` : `${touch.at.floor}|m|${touch.at.machine}`);
    else if (stage.command === BRIEF[0] && stage.sub === BRIEF[1]) out.push(`$ ${BRIEF[0]}|m|${BRIEF[1]}`);
  }
  return out.length ? out : [`${TOOLS_FLOOR}|m|${e.cmd ?? e.tool ?? "other"}`];
}

export class Attribution {
  private who = new Map<string, { name: string | null; parent: string | null }>();
  private open = new Map<string, Msg[]>();
  private carried = new Map<string, Cost[]>();
  private shares: Share[] = [];
  private seen = new Map<string, Cost>();
  private unpriced = new Map<string, { t: number; model: string; tokens: number }>();
  private pruned = -Infinity;
  /** Each call's stations, by its id, for a later read of its output. */
  private placed = new Map<string, { t: number; keys: string[] }>();
  /** Each agent's last placed call's stations: where a turn ending with no later call lands what it carried. */
  private lastAt = new Map<string, string[]>();

  constructor(private files: FileFacts) {}

  /** The gatherer's snapshot: who exists, by name (a session's spend before its name record counts for its name). */
  snapshot(snap: { agents: readonly { id: string; name: string | null; parent: string | null }[] }): void {
    for (const a of snap.agents) this.learn(a.id, a.name, a.parent);
  }

  /** As the stream feeds it (main.ts, counts.ts `liveFeeds`): each event, then what it settles at the event's own time, so a
   * catch-up's replay settles as it went, never at the wall clock. */
  fed(e: ContractEvent): void {
    this.event(e);
    if (Number.isFinite(e.t)) this.settle(e.t);
  }

  private learn(id: string, name: string | null | undefined, parent: string | null | undefined): void {
    const w = this.who.get(id) ?? { name: null, parent: null };
    if (name) w.name = name;
    if (parent) w.parent = parent;
    this.who.set(id, w);
  }

  /** One event of the stream, in its order. */
  event(e: ContractEvent): void {
    if (!e.agent) return;
    this.learn(e.agent, e.name, e.parent);
    if (e.kind === "spend" && e.msg && e.tokens) {
      const usd = priceOf(e.model, e.tokens), tokens = newTokens(e.tokens);
      // (a model with no price: its tokens reported, by model, and its own calls carry nothing; its earlier messages are
      // complete all the same)
      if (usd === null) {
        const was = this.unpriced.get(e.msg);
        this.unpriced.set(e.msg, { t: was?.t ?? e.t, model: String(e.model), tokens: Math.max(was?.tokens ?? 0, tokens) });
        for (const m of (this.open.get(e.agent) ?? []).splice(0)) this.settleOne(e.agent, m);
        return;
      }
      const was = this.seen.get(e.msg);
      // (a message seen before: its largest usage, and nothing settled by it)
      if (was) { if (usd > was.usd) { was.usd = usd; was.tokens = Math.max(was.tokens, tokens); } return; }
      const cost = { t: e.t, usd, tokens };
      this.seen.set(e.msg, cost);
      const mine = this.open.get(e.agent) ?? [];
      // (its earlier messages are complete: it has spoken again)
      for (const m of mine.splice(0)) this.settleOne(e.agent, m);
      mine.push({ id: e.msg, cost, calls: [], ids: new Set() });
      this.open.set(e.agent, mine);
      return;
    }
    if (e.kind === "call") {
      const keys = this.stationsOf(e);
      if (e.call) this.placed.set(e.call, { t: e.t, keys });
      this.lastAt.set(e.agent, keys);
      const m = e.msg ? this.open.get(e.agent)?.find((x) => x.id === e.msg) : undefined;
      if (m && !(e.call && m.ids.has(e.call))) { m.calls.push(keys); if (e.call) m.ids.add(e.call); }
      return;
    }
    // (a result for one of its calls: the message is written whole, so it settles, and every message of its agent's before it)
    if (e.kind === "result" && e.call) {
      const mine = this.open.get(e.agent) ?? [], i = mine.findIndex((m) => m.ids.has(e.call!));
      if (i >= 0) for (const m of mine.splice(0, i + 1)) this.settleOne(e.agent, m);
      return;
    }
    // A TURN THAT ENDS WITH NO LATER CALL: its answer to a person (the adapter writes the closing message's spend before it),
    // or the session's end. Its messages are complete, and what it carried has no next call to wait for
    if ((e.kind === "message" && e.channel === "reply") || e.kind === "agent_end") this.close(e.agent);
  }

  /** An agent's turn is over: its open messages settle, and what it carried lands on the last station its calls were
   *  placed at, as its share of that call's stations (no call of its own: it adds to no call count). An agent that never
   *  placed a call keeps it carried, reported as unplaced. */
  private close(agent: string): void {
    for (const m of (this.open.get(agent) ?? []).splice(0)) this.settleOne(agent, m);
    const carried = this.carried.get(agent), keys = this.lastAt.get(agent);
    if (!carried?.length || !keys?.length) return;
    const lane = this.laneOf(agent);
    for (const cost of carried) for (const station of keys) this.shares.push({ t: cost.t, lane, station, cost, frac: 1 / keys.length, calls: 0 });
    this.carried.set(agent, []);
  }

  /** Settles every message older than SETTLE_S at `now` (its calls are in), and lets go of spend older than KEEP_S. */
  settle(now: number): void {
    for (const [agent, mine] of this.open) {
      const keep = mine.filter((m) => now - m.cost.t < SETTLE_S);
      for (const m of mine) if (now - m.cost.t >= SETTLE_S) this.settleOne(agent, m);
      this.open.set(agent, keep);
    }
    // (let go once a minute at most: a first start replays a week, hundreds of thousands of events, each settling)
    if (now - this.pruned < PRUNE_S) return;
    this.pruned = now;
    const cut = now - KEEP_S;
    if (this.shares.length && this.shares[0].t < cut) this.shares = this.shares.filter((s) => s.t >= cut);
    for (const [id, c] of this.seen) if (c.t < cut) this.seen.delete(id);
    for (const [id, u] of this.unpriced) if (u.t < cut) this.unpriced.delete(id);
    for (const [id, p] of this.placed) if (p.t < cut) this.placed.delete(id);
  }

  /** Spend in the `s` seconds to `now`, by station (each with its dollars, new tokens, own calls and who spent it), what is
   * unplaced (still carried) in that time, and the new tokens of models with no price, by model. */
  window(now: number, s: number): { stations: Map<string, StationSpend>; unplacedUsd: number; unpriced: Map<string, number> } {
    const unpriced = new Map<string, number>();
    for (const u of this.unpriced.values()) if (u.t > now - s && u.t <= now) unpriced.set(u.model, (unpriced.get(u.model) ?? 0) + u.tokens);
    const stations = new Map<string, StationSpend>();
    for (const sh of this.shares) {
      if (sh.t <= now - s || sh.t > now) continue;
      const st = stations.get(sh.station) ?? { usd: 0, tokens: 0, calls: 0, by: new Map<string, number>(), tokensBy: new Map<string, number>() };
      const usd = sh.cost.usd * sh.frac, tokens = sh.cost.tokens * sh.frac;
      st.usd += usd; st.tokens += tokens; st.calls += sh.calls;
      st.by.set(sh.lane, (st.by.get(sh.lane) ?? 0) + usd);
      st.tokensBy.set(sh.lane, (st.tokensBy.get(sh.lane) ?? 0) + tokens);
      stations.set(sh.station, st);
    }
    let unplacedUsd = 0;
    for (const list of this.carried.values()) for (const c of list) if (c.t > now - s && c.t <= now) unplacedUsd += c.usd;
    return { stations, unplacedUsd, unpriced };
  }

  /** The stations a call works, as its spend is placed: callStations', but a read of a background job's output is placed
   *  where the call that launched it was. The one rule, for whatever else counts calls beside the spend (spike.ts). */
  stationsOf(e: ContractEvent): string[] {
    return (e.output_of ? this.placed.get(e.output_of)?.keys : undefined) ?? callStations(e, this.files);
  }

  /** The kept shares from after `from` to `to`, each as its own tokens: when its message was, whose lane, at which
   *  station (the attribution's own key, as `window`'s), and its part of a call. A copy: nothing of the attribution's own. */
  sharesIn(from: number, to: number): { t: number; lane: string; station: string; tokens: number; calls: number }[] {
    return this.shares.filter((s) => s.t > from && s.t <= to).map((s) => ({ t: s.t, lane: s.lane, station: s.station, tokens: s.cost.tokens * s.frac, calls: s.calls }));
  }

  /** The lane a session spends for: its main session's name (a sub-agent's, at any depth, is its parent's). */
  laneOf(agent: string): string {
    const seen = new Set<string>();
    let at = agent;
    for (let p = this.who.get(at)?.parent; p && !seen.has(p); p = this.who.get(at)?.parent) { seen.add(at); at = p; }
    return this.who.get(at)?.name ?? OTHER;
  }

  private settleOne(agent: string, m: Msg): void {
    const placed = m.calls.filter((keys) => keys.length);
    const carried = this.carried.get(agent) ?? [];
    if (!placed.length) { carried.push(m.cost); this.carried.set(agent, carried); return; }
    const lane = this.laneOf(agent);
    const payers = [{ cost: m.cost, own: true }, ...carried.map((cost) => ({ cost, own: false }))];
    for (const p of payers) for (const keys of placed) for (const station of keys) {
      this.shares.push({ t: p.cost.t, lane, station, cost: p.cost, frac: 1 / placed.length / keys.length, calls: p.own ? 1 / keys.length : 0 });
    }
    this.carried.set(agent, []);
  }
}
