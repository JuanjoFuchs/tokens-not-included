// LIFE BARS (spec 004): each agent's context window, gathered from its own log (AC1, the gatherer's seam), and the fraction
// the world carries (AC2, the transform's seam). Expected numbers are worked by hand from the records below, which have the
// shape this machine's logs have: an assistant record's `message.model` and `message.usage`, and the harness's
// `system` / `compact_boundary` with its `compactMetadata`.
import { describe, expect, it, vi } from "vitest";
import { gather, MODEL_WINDOWS, windowOf, type AgentRecord } from "../src/server/agents";
import { PRICES, priceOf } from "../src/server/attribution";
import { newSession, readLine } from "../src/server/reader";
import { transform } from "../src/server/world";
import { layoutRow, plateH } from "../src/web/layout";
import { parseWorld, worldModel, type World } from "../src/web/world";

const NOW = 1584774000;
const iso = (t: number) => new Date(t * 1000).toISOString();
const said = (t: number, model: string, input: number, read: number, created: number) => JSON.stringify({
  type: "assistant", timestamp: iso(t),
  message: { model, role: "assistant", content: [{ type: "text", text: "ok" }],
             usage: { input_tokens: input, cache_creation_input_tokens: created, cache_read_input_tokens: read, output_tokens: 700, service_tier: "standard" } },
});
const compacted = (t: number, trigger: "auto" | "manual", pre: number, post: number) => JSON.stringify({
  type: "system", subtype: "compact_boundary", content: "Conversation compacted", timestamp: iso(t),
  compactMetadata: { trigger, preTokens: pre, postTokens: post, cumulativeDroppedTokens: pre - post, durationMs: 60000 },
});
function context(lines: string[], subLines: string[] = []) {
  const s = newSession("/logs/vega.jsonl");
  readLine(s, JSON.stringify({ type: "agent-name", agentName: "vega" }), NOW);
  for (const l of lines) readLine(s, l, NOW);
  for (const l of subLines) readLine(s, l, NOW, true);
  return gather({ now: NOW, sessions: [s], herdr: { vega: "working" }, bridge: null }).agents[0].context;
}

describe("the gatherer's context per agent (spec 004 AC1)", () => {
  it("is the newest assistant message's input plus cache-read plus cache-creation tokens, with the table's window", () => {
    expect(context([said(NOW - 30, "claude-opus-5-5", 3, 120000, 2000), said(NOW - 10, "claude-opus-5-5", 1, 130000, 450)]))
      .toEqual({ used: 130451, window: 1000000 });
  });
  it("is lowered by a compaction to what it kept, until the next message says what the model saw", () => {
    const before = [said(NOW - 30, "claude-opus-5-5", 2, 900000, 1000)];
    expect(context([...before, compacted(NOW - 5, "manual", 901002, 15399)])).toEqual({ used: 15399, window: 1000000 });
    expect(context([...before, compacted(NOW - 5, "manual", 901002, 15399), said(NOW - 2, "claude-opus-5-5", 2, 0, 18000)])).toEqual({ used: 18002, window: 1000000 });
  });
  it("takes its window from the table, a [1m] id, or the 200k default", () => {
    expect(context([said(NOW - 3, "claude-opus-5-5[1m]", 1, 1000, 0)])!.window).toBe(1000000);
    expect(context([said(NOW - 3, "claude-haiku-4-5-20251001", 1, 1000, 0)])!.window).toBe(200000);
  });
  // (the published table's current models: one missing here read as 200k, so an agent at 117,000 of a million showed 58% full)
  it.each(["claude-fable-5-2", "claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5"])("holds the current model %s at its published million", (model) => {
    expect(context([said(NOW - 3, model, 1, 116999, 0)])).toEqual({ used: 117000, window: 1000000 });
  });
  // (two tables, one list of models: the prices lacked the models the windows lacked, so their spend read as unpriced)
  it("and the prices hold the same models, a dated id priced as its model", () => {
    expect(Object.keys(PRICES).sort()).toEqual(Object.keys(MODEL_WINDOWS).sort());
    const each = { input: 1e6, output: 1e6, cache_read: 1e6, cache_write_5m: 1e6, cache_write_1h: 1e6 };
    expect(priceOf("claude-opus-5-6", each)).toBeCloseTo(4 + 20 + 0.2 + 5 + 8, 6);
    expect(priceOf("claude-haiku-4-5-20251001", each)).toBeCloseTo(1 + 5 + 0.1 + 1.25 + 2, 6);
    expect(priceOf("claude-new-9", each)).toBeNull();
  });
  it("says a model the table lacks once in the log, by name, and never one it holds", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      for (const m of [...Object.keys(MODEL_WINDOWS), "claude-haiku-4-5-20251001", "claude-opus-5-5[1m]", "claude-new-9[1m]", null]) windowOf(m, 1000, null);
      expect(log).not.toHaveBeenCalled();
      expect(windowOf("claude-new-9", 1000, null)).toBe(200000);
      windowOf("claude-new-9", 2000, null);
      windowOf("claude-new-10", 1000, 150000);
      expect(log.mock.calls.map(([l]) => String(l))).toEqual([expect.stringContaining("claude-new-9 "), expect.stringContaining("claude-new-10 ")]);
    } finally { log.mockRestore(); }
  });
  it("trusts what its own log shows over the table: past 200k is the 1M window, an automatic compaction under 200k the 200k one", () => {
    expect(context([said(NOW - 3, "claude-haiku-4-5-20251001", 1, 250000, 0)])).toEqual({ used: 250001, window: 1000000 });
    expect(context([said(NOW - 30, "claude-opus-5-5", 1, 154000, 0), compacted(NOW - 20, "auto", 155163, 15399), said(NOW - 10, "claude-opus-5-5", 1, 16000, 300)]))
      .toEqual({ used: 16301, window: 200000 });
    expect(context([said(NOW - 30, "claude-opus-5-5", 1, 966000, 0), compacted(NOW - 20, "auto", 968270, 15399)])).toEqual({ used: 15399, window: 1000000 });
  });
  it("ignores a <synthetic> notice, a sub-agent's messages, and has none before any usage", () => {
    expect(context([said(NOW - 10, "claude-opus-5-5", 5, 50000, 0), said(NOW - 5, "<synthetic>", 0, 0, 0)])).toEqual({ used: 50005, window: 1000000 });
    expect(context([said(NOW - 10, "claude-opus-5-5", 5, 50000, 0)], [said(NOW - 2, "claude-opus-5-5", 1, 400000, 0)])).toEqual({ used: 50005, window: 1000000 });
    expect(context([JSON.stringify({ type: "user", timestamp: iso(NOW - 5), message: { content: "hi" } })])).toBeNull();
  });
});

describe("the transform's context fraction (spec 004 AC2)", () => {
  const rec = (lane: string, context?: AgentRecord["context"]): AgentRecord => ({ lane, up: true, lead: null, leads: false, activity: "idle", since: NOW - 100,
    doing: null, recent: [], voice: null, briefing: null, jobs: [], ...(context === undefined ? {} : { context }) });
  it("is used over window, and null when the record has none or says none", () => {
    const [w] = transform([{ t: NOW, agents: [rec("a", { used: 100000, window: 200000 }), rec("b", { used: 950000, window: 1000000 }), rec("c", { used: 0, window: 200000 }), rec("d"), rec("e", null)] }]);
    expect(w.agents.map((a) => [a.lane, a.context])).toEqual([["a", 0.5], ["b", 0.95], ["c", 0], ["d", null], ["e", null]]);
  });
  it("never leaves 0..1", () => {
    const [w] = transform([{ t: NOW, agents: [rec("a", { used: 250000, window: 200000 }), rec("b", { used: 5, window: 0 })] }]);
    expect(w.agents.map((a) => a.context)).toEqual([1, null]);
  });
});

describe("the page takes the fraction as given (spec 004 FR2, TC1)", () => {
  const world = (context: unknown): World => ({ t: NOW, floors: [], beds: 1,
    agents: [{ lane: "a", color: "#e05f5f", at: "cafe", since: NOW, arrive: NOW, action: null, hold: false, waiting: false, thinking: false, context } as World["agents"][number]] });
  it("refuses a world with no context, or one outside 0..1", () => {
    for (const bad of [undefined, -0.1, 1.2, "0.5"]) expect(() => parseWorld(world(bad)), String(bad)).toThrow(/context|malformed/);
    for (const ok of [null, 0, 0.5, 1]) expect(() => parseWorld(world(ok))).not.toThrow();
  });
  it("hands each worker its fraction unchanged", () => expect(worldModel(world(0.95)).workers[0].context).toBe(0.95));
});

describe("a station's bar sits under its name (spec 004 FR4; JJ: 'below the titles ... not next to them')", () => {
  // 280 units of row at a 34-unit line hold 21 characters; a bar under the name takes no width, so it costs none
  const item = (bar: boolean) => ({ id: "s", x: 0, text: "abcdefghijklmnopqrstu", rank: 0, maxLines: 1, bar });
  it("leaves the name its whole width", () => {
    expect(layoutRow([item(true)], { x0: -140, x1: 140, line: 34, gap: 16 }).get("s")).toEqual(["abcdefghijklmnopqrstu"]);
  });
  it("makes the plate a bar row taller: (76 + 40) / 96 of a line, against 76 / 96 without", () => {
    expect(plateH(1, 96, true)).toBeCloseTo(116);
    expect(plateH(1, 96, false)).toBeCloseTo(76);
  });
});
