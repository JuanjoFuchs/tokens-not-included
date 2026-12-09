// OVERLAY 7, TOKEN HEAT, IN THE WORLD'S STATIONS AND AGENTS (heat.ts; JJ, "Yes, let's build it
// as is": the mock overlay-7-token-heat, heat pooling on each station and each agent, tokens a minute). The same one
// attribution as overlay 8's power (the overlay design, JJ: "the math should be one"), read as tokens: each drawn
// station's over the window, and each agent's own (agents glow by their own tokens, as the mock), over 900 s.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Attribution, SETTLE_S } from "../src/server/attribution";
import type { ContractEvent } from "../src/server/builder";
import { heated, heatOf, heatSeriesOf, HEAT_WINDOW_S } from "../src/server/heat";
import { lastHour, POWER_WINDOW_S, seriesOf } from "../src/server/power";
import type { World } from "../src/server/world";

const T = 1793740000;
const files = (p: string) => (p.startsWith("D:/w/shop/") ? { repo: "shop", note: null, rel: p.slice("D:/w/shop/".length) } : { repo: null, note: null });
let seq = 0;
const tok = (input: number) => ({ input, output: 0, cache_read: 0, cache_write_5m: 0, cache_write_1h: 0 });
const name = (agent: string) => (agent === "S1" ? "vega" : "rigel");
const spend = (t: number, msg: string, agent = "S1", tokens = 1_000_000): ContractEvent =>
  ({ seq: ++seq, t, agent, name: name(agent), parent: null, kind: "spend", msg, model: "claude-opus-5-5", tokens: tok(tokens) });
const git = (t: number, msg: string, sub: string, agent = "S1"): ContractEvent =>
  ({ seq: ++seq, t, agent, name: name(agent), parent: null, kind: "call", tool: "Bash", op: "run", path: null, cmd: "git", sub, runs: [["git", sub]], call: `g${seq + 1}`, msg });
const read = (t: number, msg: string, file: string): ContractEvent =>
  ({ seq: ++seq, t, agent: "S1", name: "vega", parent: null, kind: "call", tool: "Read", op: "read", path: `D:/w/shop/${file}`, runs: [], call: `r${seq + 1}`, msg });
const station = (key: string) => ({ key, art: "", label: "", lit: true, touching: [], shares: {} });
// (shop's a.ts drawn, git on `$ commands`; vega and rigel in the world, kepler not)
const WORLD = {
  floors: [{ key: "shop", label: "shop", stations: [station("shop|o|src/a.ts")] }, { key: "$ commands", label: "commands", stations: [station("$ commands|m|git")] }],
  agents: [{ lane: "vega" }, { lane: "rigel" }],
} as unknown as Pick<World, "floors" | "agents">;

function fed(): Attribution {
  const a = new Attribution(files);
  a.fed(spend(T, "m1")); a.fed(git(T, "m1", "log")); a.fed(git(T, "m1", "status"));
  a.fed(spend(T + 1, "m2", "S2")); a.fed(git(T + 1, "m2", "log", "S2"));
  a.fed(spend(T + 2, "m3")); a.fed(read(T + 2, "m3", "src/a.ts")); a.fed(read(T + 2, "m3", "src/b.ts"));
  a.settle(T + 2 + SETTLE_S + 1);
  return a;
}

describe("token heat in the world's stations and agents", () => {
  it("each drawn station's tokens over the window, a command's summed on $ commands; what nothing draws is elsewhere", () => {
    const h = heatOf(WORLD, fed(), T + 60);
    expect(h.window_s).toBe(900);
    expect(h.stations["$ commands|m|git"]).toBeCloseTo(2_000_000);     // (m1 whole, at log and status, and m2)
    expect(h.stations["shop|o|src/a.ts"]).toBeCloseTo(500_000);       // (half of m3: it read a.ts and b.ts)
    expect(h.elsewhere).toBeCloseTo(500_000);                          // (b.ts, drawn nowhere)
  });
  it("each agent its own tokens, by lane, the lanes in the world only", () => {
    const h = heatOf(WORLD, fed(), T + 60);
    expect(h.agents).toEqual({ vega: 2_000_000, rigel: 1_000_000 });
  });
  it("adds up: the stations and elsewhere are every agent's tokens", () => {
    const h = heatOf(WORLD, fed(), T + 60);
    const st = Object.values(h.stations).reduce((s, x) => s + x, 0) + h.elsewhere;
    expect(st).toBeCloseTo(Object.values(h.agents).reduce((s, x) => s + x, 0));
  });
  // (a read of the overlay's first build: stations counted every lane and agents only the world's, so a lane gone from the
  // world heated a station and no agent, and the sum above was false)
  it("a sub-agent's tokens are its parent's: its lane's station heat and its agent's both", () => {
    const a = fed();
    a.fed({ seq: ++seq, t: T + 3, agent: "S3", name: null, parent: "S1", kind: "spend", msg: "m4", model: "claude-opus-5-5", tokens: tok(300_000) } as ContractEvent);
    a.fed({ seq: ++seq, t: T + 3, agent: "S3", name: null, parent: "S1", kind: "call", tool: "Read", op: "read", path: "D:/w/shop/src/a.ts", runs: [], call: `r${seq + 1}`, msg: "m4" } as ContractEvent);
    a.settle(T + 3 + SETTLE_S + 1);
    const h = heatOf(WORLD, a, T + 60);
    expect(h.agents.vega).toBeCloseTo(2_300_000);
    expect(h.stations["shop|o|src/a.ts"]).toBeCloseTo(800_000);
    const st = Object.values(h.stations).reduce((s, x) => s + x, 0) + h.elsewhere;
    expect(st).toBeCloseTo(Object.values(h.agents).reduce((s, x) => s + x, 0));
  });
  it("a lane gone from the world heats no station: its tokens are unseen, and the sum still holds", () => {
    const a = fed();
    a.fed({ seq: ++seq, t: T + 3, agent: "S4", name: "kepler", parent: null, kind: "spend", msg: "m5", model: "claude-opus-5-5", tokens: tok(400_000) } as ContractEvent);
    a.fed({ seq: ++seq, t: T + 3, agent: "S4", name: "kepler", parent: null, kind: "call", tool: "Read", op: "read", path: "D:/w/shop/src/a.ts", runs: [], call: `r${seq + 1}`, msg: "m5" } as ContractEvent);
    a.settle(T + 3 + SETTLE_S + 1);
    const h = heatOf(WORLD, a, T + 60);
    expect(h.stations["shop|o|src/a.ts"]).toBeCloseTo(500_000);       // (as before: kepler's 400k not on it)
    expect(h.unseen).toBeCloseTo(400_000);
    expect(h.agents.kepler).toBeUndefined();
    const st = Object.values(h.stations).reduce((s, x) => s + x, 0) + h.elsewhere;
    expect(st).toBeCloseTo(Object.values(h.agents).reduce((s, x) => s + x, 0));
  });
  it("the attribution keeps each station's tokens by lane, beside its dollars by lane", () => {
    const w = fed().window(T + 60, 900).stations.get("$ git|m|log")!;
    expect(Object.fromEntries(w.tokensBy)).toEqual({ vega: 500_000, rigel: 1_000_000 });
  });
  it("over overlay 8's window, 900 s, the mock's 15 minutes", () => {
    expect(HEAT_WINDOW_S).toBe(POWER_WINDOW_S);
    expect(heatOf(WORLD, fed(), T + 2 + HEAT_WINDOW_S + 1).stations).toEqual({});
  });
  it("main.ts serves /world with it, after powered, as of the world's own moment (AC7)", () => {
    const src = readFileSync(join(__dirname, "..", "src", "server", "main.ts"), "utf8");
    expect(src).toMatch(/heated\(powered\(world, spend, world\.t, .*?\), spend, world\.t\)/);
  });
  it("/world carries it beside power, and settles nothing again (powered settled it)", () => {
    const a = fed();
    let settled = 0;
    const spy = { window: a.window.bind(a), settle: () => { settled++; } };
    const w = heated({ ...WORLD, power: {} }, spy, T + 60);
    expect(w.heat.agents.vega).toBe(2_000_000);
    expect((w as { power?: unknown }).power).toEqual({});
    expect(settled).toBe(0);
  });
});

// THE HEAT CARD'S LAST HOUR (JJ: "show the token consumption and maybe a spark line as
// well. Similar to what we do with the spend power on eight"): /heat?station= or ?agent=, from overlay 8's very bucketing
// (power.ts lastHour; the rule: "one helper for both, not a copy"), generated events only
describe("the heat card's last hour", () => {
  const card = () => {
    const a = new Attribution(files);
    a.fed(spend(T - 1000, "m1")); a.fed(git(T - 1000, "m1", "log"));                     // (vega, 1M tokens on git, 1000 s back)
    a.fed(spend(T - 10, "m2", "S2", 3_000_000)); a.fed(git(T - 10, "m2", "log", "S2"));  // (rigel, 3M on git, just now)
    a.fed(spend(T - 10, "m3")); a.fed(read(T - 10, "m3", "src/a.ts"));                   // (vega, 1M on a.ts, just now)
    a.settle(T + SETTLE_S);
    return a;
  };
  it("a station's: its new tokens in each 5 minutes of the hour, oldest first, every lane's", () => {
    const s = heatSeriesOf(WORLD, card(), { station: "$ commands|m|git" }, T);
    expect(s.step_s).toBe(300);
    expect(s.tokens).toHaveLength(12);
    expect(s.tokens[11]).toBe(3_000_000);
    expect(s.tokens[8]).toBe(1_000_000);   // (1000 s back: the fourth 5 minutes from the end)
    expect(s.tokens_total).toBe(4_000_000);
    expect(s).toMatchObject({ station: "$ commands|m|git" });
  });
  it("an agent's: its own tokens at every station, drawn or not, none of another's", () => {
    const s = heatSeriesOf(WORLD, card(), { agent: "vega" }, T);
    expect(s.tokens[11]).toBe(1_000_000);  // (a.ts just now, not rigel's 3M on git)
    expect(s.tokens[8]).toBe(1_000_000);   // (git, 1000 s back)
    expect(s.tokens_total).toBe(2_000_000);
    expect(heatSeriesOf(WORLD, card(), { agent: "kepler" }, T).tokens_total).toBe(0);
  });
  it("the same buckets as the socket card's: lastHour's, the one helper", () => {
    const a = card();
    const usd = lastHour(WORLD, a, T, (k, sp) => (k === "$ commands|m|git" ? sp.usd : 0));
    expect(usd).toEqual(seriesOf(WORLD, a, "$ commands|m|git", T).usd);
    const src = readFileSync(join(__dirname, "..", "src", "server", "power.ts"), "utf8") + readFileSync(join(__dirname, "..", "src", "server", "heat.ts"), "utf8");
    expect(src.match(/a\.window\(now - i \* SERIES_STEP_S, SERIES_STEP_S\)/g)).toHaveLength(1);
  });
  it("main.ts answers /heat with it, a station or an agent, one", () => {
    const src = readFileSync(join(__dirname, "..", "src", "server", "main.ts"), "utf8");
    expect(src).toMatch(/path === "\/heat"/);
    expect(src).toMatch(/heatSeriesOf\(lane\.last, spend, station \? \{ station \} : \{ agent: agent! \}, /);
    expect(src).toMatch(/if \(!lane\.last \|\| \(!station === !agent\)\)/);
  });
});
