// OVERLAY 7, TOKEN HEAT, ON THE PAGE: every decision of the picture, the page only applies them (tests/heat-page.test.ts).
// JJ: "Yes, let's build it as is" (the mock overlay-7-token-heat, overlays.py token_heat):
// heat glow only, no flow lines; names and numbers only on hover over a station or an agent (JJ); hover belongs
// to the overlay shown; the same phone floor as overlay 8. The engine's numbers: /world's `heat` (server heat.ts).
import SCALE from "./heat-scale.json";
import { sparkOf } from "./power";

// THE REVISION (JJ): "I love it ... The overlay must always render on top of everything" ·
// "Right now the overlay or heatmap is not rendering on top of the agents. It is like behind them. I do not like that." ·
// "if it can trace the shape of the station or the agent instead of just being a circle, that would be great" · "what
// determines intensity is the colour. how bright or how red is it?" · on the hover: "the name of the agent is already shown
// on top on its live bar ... we should show the token consumption and maybe a spark line as well". So: each hot station and
// agent is its own silhouette, at its own size, tinted over the sprite; how hot is the colour alone, dim to bright red.

/** THE RAMP, how hot as colour alone (JJ, "how bright or how red is it?"): from a dim red at the first heat to a
 *  bright red at HEAT_CORE_AT, then on toward the approved mock's pale-yellow core (its `hot`, #ffe08a), so the hottest reads
 *  white-hot (the ov7-scale frame: on red alone 30k to 106k a minute was one bright red, 67.4k and
 *  106k three steps apart). */
export const HEAT_RAMP = { dim: "#4a0d1c", bright: "#ff2a3c", core: "#ffe08a" } as const;
/** Where the ramp reaches its bright red and turns toward the core. */
export const HEAT_CORE_AT = 0.85;
/** ITS DRAWING ORDER, ON TOP OF EVERYTHING (JJ "The overlay must always render on top of everything", and, asked whether
 *  the names stay over the heat: "No, every overlay is truly an overlay."): the tints over every order the colony draws
 *  with, the names, a raised hand (11), the tip (11.5) and a name tag and its bar fill (to 12.05) included, as overlays 6, 8
 *  and 9 are. The colony is darkened under them by the one dim every overlay lays (./dim.ts), as the approved mock's base
 *  is: the heat reads as light in a dark room. The hover card is the page's own HTML, over the canvas. */
export const HEAT_ORDER = { tint: 12.2 } as const;
/** The names' order while an overlay's dim shows (./dim.ts), over the dim and under every overlay's pieces (10 otherwise,
 *  under the agents: JJ). */
export const HEAT_LABEL_ORDER = 10.9;
/** A name's drawing order with an overlay's dim shown or not. */
export const labelOrder = (dimmed: boolean) => (dimmed ? HEAT_LABEL_ORDER : 10);
/** A plate's bar fill draws just over its plate, wherever the plate is (JJ, the story's heat
 *  zoom: "The station live bars are not colored": the names were raised over the heat's dim, their fills left at 10.05,
 *  under it). `plate` is the plate's own order. */
export const FILL_LIFT = 0.05;
export const fillOrder = (plate: number) => plate + FILL_LIFT;
/** A station under this many tokens a minute isn't drawn (the mock's floor); an agent at any heat is. */
export const HEAT_MIN_PER_MIN = 40;

/** Tokens a minute, from tokens over the window. */
export const perMin = (tokens: number, windowS: number) => (windowS > 0 ? (tokens * 60) / windowS : 0);

// THE SCALE, LOG FROM THE FLOOR TO A SOFT TOP (every station and agent read the same bright red;
// a spread fixture: 100 to 80,000 a minute read as one pink-red, the top clamping at 14,300 while live
// agents ran 670 to 106,000 and stations 120 to 67,400). Each tenfold the same step of the ramp, from the floor under which
// no station is tinted to the scale's top, the hottest agent of last week; past the knee the level eases toward 1 rather
// than stopping there, so an agent hotter than last week's hottest still reads a shade redder.
/** Where the level stops rising in step with the log and starts easing toward 1. */
export const HEAT_KNEE = 0.8;
/** An agent under the floor: tinted, at the least level (an agent at any heat is, its strength all but none). */
export const HEAT_LEAST = 1e-3;

/** How hot, 0 to 1: log of tokens a minute from HEAT_MIN_PER_MIN to the scale's `top`, eased past HEAT_KNEE; 0 at none. */
export function heatLevel(perMinute: number, top: number): number {
  if (perMinute <= 0 || top <= HEAT_MIN_PER_MIN) return 0;
  const s = Math.log(perMinute / HEAT_MIN_PER_MIN) / Math.log(top / HEAT_MIN_PER_MIN);
  if (s <= 0) return HEAT_LEAST;
  if (s <= HEAT_KNEE) return s;
  return HEAT_KNEE + (1 - HEAT_KNEE) * (1 - Math.exp(-(s - HEAT_KNEE) / (1 - HEAT_KNEE)));
}

/** HOW STRONGLY A TINT SHOWS, 0 to 1, rising with its level (a measure: the dim end, added over the
 *  bright sprite, still read as a full red silhouette, mean red 82 at 100 a minute against 157 at the top): a cool machine
 *  barely shows, a hot one is its full colour. The tint's alpha is the sprite's own times this. */
export const HEAT_STRENGTH_POW = 1.25;
export const heatStrength = (level: number) => Math.pow(Math.min(1, Math.max(0, level)), HEAT_STRENGTH_POW);

/** A heat's colour on the ramp at `level` (0 to 1), in step with the level (the log already lifts the low end): dim to
 *  bright red up to HEAT_CORE_AT, bright red to the pale-yellow core past it; none at no heat. Never size: the shape is the
 *  sprite's own. */
export function heatColor(level: number): string | null {
  if (level <= 0) return null;
  const l = Math.min(1, level), rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const [from, to, q] = l <= HEAT_CORE_AT ? [HEAT_RAMP.dim, HEAT_RAMP.bright, l / HEAT_CORE_AT]
    : [HEAT_RAMP.bright, HEAT_RAMP.core, (l - HEAT_CORE_AT) / (1 - HEAT_CORE_AT)];
  const a = rgb(from), b = rgb(to);
  return "#" + a.map((v, i) => Math.round(v + (b[i] - v) * q).toString(16).padStart(2, "0")).join("");
}

/** Tokens a minute as the hover says them: under a thousand whole tokens, from a thousand in thousands, one decimal (a
 *  read of the overlay's first build: 0.1k/min told 38 from 120 nothing). No name: the bar above already says whose (JJ). */
export function heatRate(perMinute: number): string {
  const n = Math.round(perMinute);
  return n < 1000 ? `${n} tokens/min` : `${(perMinute / 1000).toFixed(1)}k tokens/min`;
}

/** `/heat?station=` or `?agent=` (src/server/heat.ts heatSeriesOf): the last hour's new tokens by 5 minutes, oldest first;
 *  `now`: the moment its last bucket ends at. */
export interface HeatSeries { step_s: number; tokens: number[]; tokens_total: number; now?: number }

// A BUCKET OF AN AGENT'S CARD, OPENED (the owner: "Click a token spike in the heat map to see the turns right before it,
// so you see what sent usage up"; server: src/server/spike.ts). The page's decisions, which it only applies: which
// buckets are marked spikes, which bucket a click on the sparkline means, what it asks the server, and how a row reads.

/** A bucket is a spike at this many times the card's usual bucket, the server's own number (spike.ts SPIKE_TIMES). */
export const SPIKE_TIMES = 3;

/** WHICH BUCKETS OF A SERIES ARE MARKED: one at SPIKE_TIMES its usual (the median of the series' other buckets that
 *  had any tokens: the server's rule, so the mark and the opened answer agree), AND over the heat's own floor
 *  (HEAT_MIN_PER_MIN tokens a minute: three times next to nothing is no spike). Every bucket can be opened; the mark only
 *  says where to look. */
export function spikeMarks(tokens: readonly number[], stepS: number): boolean[] {
  return tokens.map((t, i) => {
    const others = tokens.filter((x, j) => j !== i && x > 0).sort((a, b) => a - b), m = others.length >> 1;
    const usual = !others.length ? null : others.length % 2 ? others[m] : (others[m - 1] + others[m]) / 2;
    return usual !== null && t / usual >= SPIKE_TIMES && perMin(t, stepS) >= HEAT_MIN_PER_MIN;
  });
}

/** WHICH BUCKET A CLICK ON THE SPARKLINE MEANS: the card draws a series of `n` buckets as a line `w` px wide, bucket i at
 *  i * w / (n - 1) (colony.ts paintCard), so a click `x` px from the line's left edge means the bucket whose point is
 *  nearest; half a step past either end still means the end one, and further out means none. */
export function sparkBucket(x: number, w: number, n: number): number | null {
  if (n < 1 || w <= 0 || !Number.isFinite(x)) return null;
  if (n === 1) return x >= -w / 2 && x <= w * 1.5 ? 0 : null;
  const step = w / (n - 1);
  if (x < -step / 2 || x > w + step / 2) return null;
  return Math.min(n - 1, Math.max(0, Math.round(x / step)));
}

/** WHAT THE PAGE ASKS FOR AN OPENED BUCKET: the agent's bucket of THE SERIES IT DREW, by that series' own `now`. A card
 *  stays up while minutes pass; asked by the clock at the click, bucket 9 would be other minutes than the bar clicked.
 *  Null for a series with no `now` (an older server's): nothing is asked, rather than the wrong five minutes. */
export function spikeUrl(agent: string, bucket: number, series: Pick<HeatSeries, "now" | "tokens">): string | null {
  if (typeof series.now !== "number" || !Number.isFinite(series.now) || bucket < 0 || bucket >= series.tokens.length) return null;
  return `./heat?agent=${encodeURIComponent(agent)}&bucket=${bucket}&now=${series.now}`;
}

/** A station's key as a reader says it: a file by its name (the last part of its path), a command by its name and its
 *  first word ("git status"), as the colony's own labels do. */
export function spikeName(key: string): string {
  const [floor, kind, name = ""] = key.split("|");
  if (kind === "m") {
    const cmd = floor.startsWith("$ ") && floor !== "$ commands" && floor !== "$ tools" ? floor.slice(2) : "";
    // (a script run by its own name is keyed by that name twice: said once, never "smoke.py smoke.py")
    return cmd && cmd !== name ? `${cmd} ${name}`.trim() : name;
  }
  return name.replaceAll("\\", "/").split("/").pop() || name;
}

/** A count of tokens in a row: whole under a thousand, then thousands and millions with one decimal. */
export function spikeTokens(n: number): string {
  const v = Math.round(n);
  return v < 1000 ? `${v}` : v < 1_000_000 ? `${(n / 1000).toFixed(1)}k` : `${(n / 1_000_000).toFixed(1)}M`;
}

/** The server's answer for a bucket (src/server/spike.ts Spike), as the page reads it. */
export interface PageSpike {
  tokens: number; usual: number | null; times_usual: number | null; spike: boolean; to: number;
  stations: { key: string; tokens: number; share: number; times: number; tools: { tool: string; times: number }[] }[];
  turns: { t0: number; t1: number | null; running: boolean; tokens: number; did: { tool: string; key: string; times: number }[];
    woke?: { by: "prompt" } | { by: "job"; key: string | null } | { by: "message"; channel: string } }[];
}

const timesWord = (n: number) => (n === 1 ? "once" : `${n} times`);
/** How many stations an opened bucket lists before it counts the rest: a real bucket held sixteen. */
export const SPIKE_LIST = { laptop: 5, phone: 3 } as const;
/** How many turns it lists: every one the server answers on a laptop, the newest three on a phone, the rest counted. */
export const SPIKE_TURNS_SHOWN = { laptop: 5, phone: 3 } as const;
/** A NARROW PAGE, a phone held upright: under the width where the page's own labels take their phone size (colony.ts
 *  minPx). The opened bucket is one column there, with fewer rows and shorter words. */
export const SPIKE_PHONE_W = 600;
export const spikePhone = (pageW: number) => pageW < SPIKE_PHONE_W;
/** A thing done, as words: the tool, where, how many times; a tool with no target (its station is the tool itself) is
 *  said once, never "Bash Bash once". */
const doneWord = (tool: string, key: string, times: number) => {
  const name = spikeName(key);
  return name === tool ? `${tool} ${timesWord(times)}` : `${tool} ${name} ${timesWord(times)}`;
};
/** What began a turn, as words (src/server/spike.ts Woke): an agent led through another program is woken by a watch
 *  returning or a brief far more often than by a prompt, and which it was is what led to the spike. */
function wokeWord(w: PageSpike["turns"][number]["woke"]): string {
  if (!w) return "";
  if (w.by === "prompt") return "at a prompt";
  if (w.by === "job") return w.key ? `when ${spikeName(w.key)} returned` : "when a background job returned";
  return w.channel === "speech" ? "when a person spoke to it" : "at a message from another agent";
}

/** The same on a phone, in fewer words: what returned by its own last name ("watch returned"). */
function wokeShort(w: PageSpike["turns"][number]["woke"]): string {
  if (!w) return "";
  if (w.by === "prompt") return "a prompt";
  if (w.by === "job") return w.key ? `${spikeName(w.key).split(" ").pop()} returned` : "a job returned";
  return w.channel === "speech" ? "a person spoke" : "a message";
}

/** An opened bucket, worded: each part a piece of text the page sets as it is.
 *  A station: its name, what was done at it, its tokens (and its share where there is room), and its bar, 0 to 1 against
 *  the first station's tokens. A turn: `lead` then `woke` (what began it, the part that stands out) then `tail`, what it
 *  did most, and its tokens. A head is null where its list is empty; `stack`: each row's second part on a line of its own. */
export interface SpikeRows {
  stack: boolean; head: string;
  stationsHead: string | null; stations: { name: string; did: string; tokens: string; bar: number }[]; more: string | null;
  turnsHead: string | null; turns: { lead: string; woke: string; tail: string; did: string; tokens: string }[]; moreTurns: string | null;
}

/** THE OPENED BUCKET AS ROWS OF WORDS, for whatever draws them: its head (its tokens, and how many times its usual when it
 *  has one); a row a station, with the thing done at it since that is what a reread shows as ("Read 9 times" on one
 *  file), its tokens and its share; a row a turn, by how long before the bucket's end it began, what woke it, whether it
 *  still runs, what it did most and its tokens. On a phone (`phone`): fewer rows, the rest counted, and each in fewer
 *  words. */
export function spikeRows(s: PageSpike, phone = false): SpikeRows {
  const done = (d: { tool: string; key: string; times: number }) => doneWord(d.tool, d.key, d.times);
  // (the first stations, as the server ranked them; the rest counted, never silently dropped)
  const most = phone ? SPIKE_LIST.phone : SPIKE_LIST.laptop, shown = s.stations.slice(0, most), rest = s.stations.slice(most);
  const mostTurns = phone ? SPIKE_TURNS_SHOWN.phone : SPIKE_TURNS_SHOWN.laptop, turns = s.turns.slice(0, mostTurns), restTurns = s.turns.length - turns.length;
  const top = Math.max(0, ...shown.map((st) => st.tokens));
  const usual = s.times_usual !== null ? `, ${s.times_usual >= 10 ? Math.round(s.times_usual) : s.times_usual.toFixed(1)}x its usual` : "";
  return {
    stack: phone,
    head: `${spikeTokens(s.tokens)} tokens${phone ? "" : " in these 5 minutes"}${usual}`,
    stationsHead: shown.length ? "Where they went" : null,
    stations: shown.map((st) => {
      const name = spikeName(st.key);
      const did = st.tools.length ? st.tools.map((t) => `${t.tool} ${timesWord(t.times)}`).join(", ") : "no call of its own";
      // (a tool with no target is its own station: "Bash · once", never "Bash · Bash once")
      const said = st.tools.length === 1 && st.tools[0].tool === name ? timesWord(st.tools[0].times) : did;
      return { name, did: said, tokens: spikeTokens(st.tokens) + (phone ? "" : ` · ${Math.round(st.share * 100)}%`), bar: top > 0 ? st.tokens / top : 0 };
    }),
    more: rest.length ? `and ${rest.length} more station${rest.length === 1 ? "" : "s"}` + (phone ? "" : `, ${spikeTokens(rest.reduce((n, st) => n + st.tokens, 0))} tokens`) : null,
    turnsHead: turns.length ? (phone ? "Turns" : "Turns that ran in it, newest first") : null,
    turns: turns.map((t) => {
      const ago = Math.max(0, Math.round((s.to - t.t0) / 60)), woke = phone ? wokeShort(t.woke) : wokeWord(t.woke);
      return {
        lead: phone ? `${ago} min before${woke ? ", " : ""}` : `began ${ago} min before${woke ? " " : ""}`, woke, tail: t.running ? ", still running" : "",
        // (on a phone the first thing it did, and a mark that there was more)
        did: phone ? (t.did.length ? done(t.did[0]) + (t.did.length > 1 ? ", …" : "") : "") : t.did.map(done).join(", "),
        tokens: spikeTokens(t.tokens),
      };
    }),
    moreTurns: restTurns > 0 ? `and ${restTurns} more turn${restTurns === 1 ? "" : "s"}` : null,
  };
}

/** THE HEAT CARD (JJ: "the name of the agent is already shown on top on its live bar. And same with the
 *  stations. So we should show the token consumption and maybe a spark line as well. Similar to what we do with the spend
 *  power on eight"): no name, its tokens a minute in its own heat colour, and its last hour as a sparkline, laid out by the
 *  socket card's own code (colony.ts paintCard), its heights by the same sparkOf. */
export function heatCard(perMinute: number, series: HeatSeries | null, top = HEAT_TOP_PER_MIN): { title: null; rate: string; spark: number[]; sparkColor: string } {
  return { title: null, rate: heatRate(perMinute), spark: sparkOf(series?.tokens ?? []), sparkColor: heatColor(heatLevel(perMinute, top)) ?? HEAT_RAMP.dim };
}

// AN AGENT'S CARD, HELD (the hover card follows the pointer, so no point of its line can be clicked, and a touch has no
// hover at all): a click or a tap on a hot agent holds its card where it is, wider, its line's spikes ringed; a click on a
// point of the line opens that bucket under it; Escape, a click off every hot agent, or another overlay lets it go. The
// card held is a still of the hour as it was drawn: its series is never asked again, since a newer one would put other
// minutes under the point being clicked.

/** The held card's sizes, px: its line's width on a laptop and on a phone, the margin and padding a page keeps free
 *  beside it, its line's height, and how far above or below the line a click still means the line (a finger's reach). */
export const SPIKE_CARD = { laptop: 480, phone: 300, beside: 40, lineH: 44, reach: 12 } as const;

/** A held card, as paintCard lays it out: the hover card's own parts, its line `sparkW` by `sparkH` px, a ring on each
 *  bucket in `marks`, the opened bucket, a line of help under the line, and the opened bucket's rows, or `wait`, a line
 *  said while they are asked for or when they could not be read. */
export interface HeldCard {
  title: null; rate: string; spark: number[]; sparkColor: string; sparkW: number; sparkH: number;
  marks: boolean[]; open: number | null; hint: string | null; list: SpikeRows | null; wait: string | null;
}

export class HeatHold {
  private at: { id: string; lane: string; perMinute: number } | null = null;
  private series: HeatSeries | null = null;
  private open: number | null = null;
  private asked: string | null = null;
  private got: PageSpike | null = null;
  private failed = false;

  /** The tint whose card is held (`agent|<lane>`), or null. */
  get id(): string | null { return this.at?.id ?? null; }

  /** A CLICK OR A TAP ON OVERLAY 7, with what it hit (a tint's id and its heat, null off every one): on an agent, its card
   *  is held, with the series the page already has for it; on the agent already held, nothing changes, an opened bucket
   *  stays open; on a station or on nothing, the hold is let go. An agent's card alone: a bucket is opened for an agent. */
  tap(hit: { id: string; perMinute: number } | null, series: HeatSeries | null = null): void {
    const lane = hit && hit.id.startsWith("agent|") ? hit.id.slice("agent|".length) : null;
    if (hit && lane !== null && hit.id === this.at?.id) return;
    this.at = hit && lane !== null ? { id: hit.id, lane, perMinute: hit.perMinute } : null;
    this.series = this.at ? series : null;
    this.open = this.asked = this.got = null; this.failed = false;
  }

  /** The held card's last hour, come from the server: kept if it is the held one's and none is kept yet. */
  drew(id: string, series: HeatSeries | null): void {
    if (id === this.at?.id && !this.series && series) this.series = series;
  }

  /** A CLICK ON THE HELD CARD, `p` px from its line's left and top, the line `line` px: on a point (sparkBucket, and no
   *  further above or below the line than a finger's reach), that bucket is opened and the URL to ask for it returned; on
   *  the point already open, it closes; anywhere else, or on a series that cannot say which five minutes it drew,
   *  nothing. */
  point(p: { x: number; y: number }, line: { w: number; h: number }): string | null {
    if (!this.at || !this.series || p.y < -SPIKE_CARD.reach || p.y > line.h + SPIKE_CARD.reach) return null;
    const b = sparkBucket(p.x, line.w, this.series.tokens.length);
    if (b === null) return null;
    if (b === this.open) { this.open = this.asked = this.got = null; this.failed = false; return null; }
    const url = spikeUrl(this.at.lane, b, this.series);
    if (!url) return null;
    this.open = b; this.asked = url; this.got = null; this.failed = false;
    return url;
  }

  /** The server's answer to `url` (null: none came): taken only for the bucket open now, so a slow answer to a point
   *  clicked before never lands under another. */
  answered(url: string, s: PageSpike | null): void {
    if (url !== this.asked) return;
    this.got = s; this.failed = !s;
  }

  /** A key pressed: Escape lets a held card go. Whether it did. */
  key(key: string): boolean {
    if (key !== "Escape" || !this.at) return false;
    this.tap(null);
    return true;
  }

  /** THE HELD CARD ON A PAGE `pageW` px wide, or null with none held: the hover card's rate and line, the line as wide
   *  as the card (a phone's points a finger apart), each spike ringed, and under it the help, then the opened bucket. */
  card(pageW: number, top = HEAT_TOP_PER_MIN): HeldCard | null {
    if (!this.at) return null;
    const phone = spikePhone(pageW), c = heatCard(this.at.perMinute, this.series, top);
    const marks = this.series ? spikeMarks(this.series.tokens, this.series.step_s) : [];
    // (help only for a line a click can open: one drawn, that says which moment it was drawn at)
    const can = !!this.series && this.series.tokens.length > 0 && spikeUrl(this.at.lane, 0, this.series) !== null;
    const hint = !can ? null : phone ? "tap a point to open it"
      : `last hour, 5 minutes a point · ${marks.some(Boolean) ? "the ringed point is a spike · " : ""}click a point to open it`;
    return {
      ...c, sparkW: Math.max(0, Math.min(phone ? SPIKE_CARD.phone : SPIKE_CARD.laptop, pageW - SPIKE_CARD.beside)), sparkH: SPIKE_CARD.lineH,
      marks, open: this.open, hint, list: this.got ? spikeRows(this.got, phone) : null,
      wait: this.open === null || this.got ? null : this.failed ? "these 5 minutes could not be read" : "reading these 5 minutes…",
    };
  }
}

/** /world's `heat` (src/server/heat.ts WorldHeat), as the page reads it. */
export interface PageHeat { window_s: number; stations: Record<string, number>; agents: Record<string, number>; elsewhere: number; unseen: number }

/** The scale's top, tokens a minute at the knee's far end: about the hottest agent's tokens a minute in its hottest
 *  window, as config data (./heat-scale.json, a plain round number a fork sets for itself; the hottest window, in place
 *  of the 95th percentile, which live agents ran far past). */
export const HEAT_TOP_PER_MIN: number = SCALE.top_per_min;

/** What overlay 7 draws with `overlay` on: its glow and its hover, only with 7 on and heat to draw (hover belongs to the
 *  overlay shown, JJ). */
export const heatView = (overlay: string | null, heat: PageHeat | undefined | null) => {
  const on = overlay === "7" && !!heat;
  return { glow: on, tip: on };
};

export interface HeatTint { id: string; kind: "agent" | "station"; key: string; perMinute: number; color: string; strength: number }

/** EVERY SILHOUETTE OVERLAY 7 TINTS: each station from HEAT_MIN_PER_MIN tokens a minute, each agent at any heat, its colour
 *  on the ramp at its level against the scale's `top`. Stations first, so an agent's tint lies over its station's. */
export function heatTints(heat: PageHeat, top = HEAT_TOP_PER_MIN): HeatTint[] {
  const out: HeatTint[] = [];
  const add = (kind: "agent" | "station", key: string, tokens: number) => {
    const m = perMin(tokens, heat.window_s);
    if (kind === "station" && m < HEAT_MIN_PER_MIN) return;
    const level = heatLevel(m, top), color = heatColor(level);
    if (color) out.push({ id: `${kind}|${key}`, kind, key, perMinute: m, color, strength: heatStrength(level) });
  };
  for (const [key, t] of Object.entries(heat.stations)) add("station", key, t);
  for (const [lane, t] of Object.entries(heat.agents)) add("agent", lane, t);
  return out;
}

/** WHICH OF A STATION'S SPRITES THE TINT TRACES (after the station loops: the tint traces whatever is visible, the still
 *  or the playing loop with its current frame): its working loop while that is shown; otherwise every sprite it is drawn
 *  as (`boxes`: a scratch pile is several boxes, and a hot pile is hot all over, not in its first box alone), or its still
 *  where it has no list; none when it has neither. Asked again each frame, as a loop starts and stops with the work. */
export function tintMeshes<M extends { visible: boolean }>(spot: { art?: M; loop?: M; boxes?: readonly M[] } | undefined): M[] {
  if (spot?.loop?.visible) return [spot.loop];
  if (spot?.boxes?.length) return [...spot.boxes];
  return spot?.art ? [spot.art] : [];
}

/** The key of a tint's `n`th sprite: the first is the tint's own id (what a hover, a scene's pinned card and heat_check
 *  name), each further box of a pile `<n>|<id>`, which no tint's id can be, since every id starts with its kind. */
export const tintPartKey = (id: string, n: number) => (n === 0 ? id : `${n}|${id}`);
/** WHOSE EACH TINTED SPRITE IS, kept as the sprites are made: a key's tint is what the record says, never read back out of
 *  the key's text, so a station whose own name looks like a box's (`notes#2`) is its own tint, with its own card. */
export class TintParts {
  private of = new Map<string, string>();
  /** The key of tint `id`'s `n`th sprite, recorded as that tint's. */
  add(id: string, n: number): string {
    const key = tintPartKey(id, n);
    this.of.set(key, id);
    return key;
  }
  /** The tint a sprite's key belongs to: its card, its last hour, its key; null for a key never made. */
  tintOf(key: string): string | null {
    return this.of.get(key) ?? null;
  }
}

/** A tinted sprite as the pointer sees it, world units: its bounds. */
export interface HeatTarget { id: string; kind: "agent" | "station"; x0: number; x1: number; y0: number; y1: number }

/** Where world point `p` falls in a target's sprite, 0..1 from its left and its bottom, or null outside its bounds. */
export function spriteUv(p: { x: number; y: number }, t: Pick<HeatTarget, "x0" | "x1" | "y0" | "y1">): { u: number; v: number } | null {
  if (p.x < t.x0 || p.x > t.x1 || p.y < t.y0 || p.y > t.y1) return null;
  return { u: t.x1 > t.x0 ? (p.x - t.x0) / (t.x1 - t.x0) : 0.5, v: t.y1 > t.y0 ? (p.y - t.y0) / (t.y1 - t.y0) : 0.5 };
}

/** What the pointer is over on overlay 7: an agent before a station (the mock's: "agents last so an agent standing at a
 *  machine wins the pointer"), each where its sprite is drawn, the shape the tint traces: within its bounds and on a pixel
 *  `opaque` says is drawn there (the page reads the sprite's own alpha; the whole quad, a pointer just beside
 *  an agent hit it). Nothing outside every one. */
export function heatHit(p: { x: number; y: number }, targets: readonly HeatTarget[],
                        opaque: (t: HeatTarget, uv: { u: number; v: number }) => boolean = () => true): HeatTarget | null {
  const on = (t: HeatTarget) => { const uv = spriteUv(p, t); return !!uv && opaque(t, uv); };
  return targets.find((t) => t.kind === "agent" && on(t)) ?? targets.find((t) => t.kind === "station" && on(t)) ?? null;
}
