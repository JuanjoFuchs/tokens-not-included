// TNI WITHOUT COMMAND BRIDGE OR HERDR: a stranger cloning the public repo has neither. "No Command Bridge" has to be an
// answer at once, so the first document isn't held for it, and every agent is still placed from its own log alone.
import { describe, expect, it } from "vitest";
import { bridgeFrom, gather, heldSource, type Bridge } from "../src/server/agents";
import { apply, build, newMemory, type ContractEvent } from "../src/server/builder";
import { ACTIVE_S } from "../src/server/kinds";
import { newSession, readLine } from "../src/server/reader";
import { bridgeFinder, bridgeSetting, finder, onPath, PATH_RECHECK_MS, RETRY_MS, statusReader, type Found } from "../src/server/voice";

const T = 1793740000;
const iso = (t: number) => new Date(t * 1000).toISOString(), j = (o: object) => JSON.stringify(o);

describe("no Command Bridge on the machine: the search's none is an answer", () => {
  function rig() {
    let t = 0;
    const calls = { finds: 0 };
    const { read } = statusReader({
      find: async () => { calls.finds++; return null; },
      fetchStatus: async () => { throw new Error("never asked: no address"); },
      probe: async () => null,
      now: () => t,
    });
    return { read, calls, at: (ms: number) => { t = ms; } };
  }

  it("the first read is none, not still looking", async () => {
    const r = rig();
    expect(await r.read()).toBeNull();
  });

  it("a second read inside the retry costs no search", async () => {
    const r = rig();
    await r.read();
    r.at(RETRY_MS - 1);
    expect(await r.read()).toBeNull();
    expect(r.calls.finds).toBe(1);
  });

  it("the bridge source over it is settled after its first ask, with no facts", async () => {
    const r = rig();
    const src = heldSource<Bridge>(async () => bridgeFrom(await r.read()), 1, 30);
    await src.ask(T);
    expect(src.settled()).toBe(true);
    expect(src.read(T)).toBeNull();
  });
});

describe("TNI_BRIDGE: where Command Bridge is, as this machine says", () => {
  it("unset or auto searches; off never asks; a URL is that server", () => {
    expect(bridgeSetting(undefined)).toEqual({ kind: "auto" });
    expect(bridgeSetting("auto")).toEqual({ kind: "auto" });
    expect(bridgeSetting(" OFF ")).toEqual({ kind: "off" });
    expect(bridgeSetting("http://127.0.0.1:8765/?token=a")).toEqual({ kind: "url", url: "http://127.0.0.1:8765/?token=a" });
  });
  it("anything else is refused, never guessed", () => {
    expect(() => bridgeSetting("yes")).toThrow(/TNI_BRIDGE/);
    expect(() => bridgeSetting("ftp://x")).toThrow(/TNI_BRIDGE/);
  });
});

describe("onPath: is the command there, with no process", () => {
  const win = { PATH: "C:\\a;C:\\b", PATHEXT: ".EXE;.CMD" };
  it("Windows: a .cmd in a PATH folder", () =>
    expect(onPath("command-bridge", win, "win32", (p) => p.toLowerCase() === "c:\\b\\command-bridge.cmd")).toBe(true));
  it("Windows: in no folder, with any extension", () => expect(onPath("command-bridge", win, "win32", () => false)).toBe(false));
  it("elsewhere: the bare name in a PATH folder", () =>
    expect(onPath("command-bridge", { PATH: "/usr/bin:/home/u/.local/bin" }, "linux", (p) => p === "/home/u/.local/bin/command-bridge")).toBe(true));
  it("no PATH at all is not there", () => expect(onPath("command-bridge", {}, "linux", () => true)).toBe(false));
});

describe("finder: the search runs only where Command Bridge can be", () => {
  function rig(setting: ReturnType<typeof bridgeSetting>, there: () => boolean, found: Found = "http://127.0.0.1:8765/?token=a") {
    let t = 0;
    const calls = { looks: 0, searches: 0 };
    const find = finder(setting, { onPath: () => { calls.looks++; return there(); }, search: async () => { calls.searches++; return found; }, now: () => t });
    return { find, calls, at: (ms: number) => { t = ms; } };
  }

  it("not installed: none, with no search, and the PATH looked at again only after PATH_RECHECK_MS", async () => {
    const r = rig({ kind: "auto" }, () => false);
    expect(await r.find()).toBeNull();
    r.at(PATH_RECHECK_MS - 1);
    expect(await r.find()).toBeNull();
    expect(r.calls).toEqual({ looks: 1, searches: 0 });
    r.at(PATH_RECHECK_MS);
    await r.find();
    expect(r.calls.looks).toBe(2);
  });

  it("installed later: found on the next look", async () => {
    let there = false;
    const r = rig({ kind: "auto" }, () => there);
    expect(await r.find()).toBeNull();
    there = true;
    r.at(PATH_RECHECK_MS);
    expect(await r.find()).toBe("http://127.0.0.1:8765/?token=a");
    expect(r.calls.searches).toBe(1);
  });

  it("installed: every find searches", async () => {
    const r = rig({ kind: "auto" }, () => true);
    await r.find(); await r.find();
    expect(r.calls.searches).toBe(2);
  });

  it("off: none, with neither a look nor a search", async () => {
    const r = rig({ kind: "off" }, () => true);
    expect(await r.find()).toBeNull();
    expect(r.calls).toEqual({ looks: 0, searches: 0 });
  });

  it("a URL: that URL, with neither a look nor a search", async () => {
    const r = rig({ kind: "url", url: "http://127.0.0.1:9000/?token=z" }, () => false);
    expect(await r.find()).toBe("http://127.0.0.1:9000/?token=z");
    expect(r.calls).toEqual({ looks: 0, searches: 0 });
  });
});

describe("bridgeFinder: the live reader's find, from the environment", () => {
  const search = () => { calls++; return Promise.resolve<Found>("http://127.0.0.1:8765/?token=a"); };
  let calls = 0;
  it("a PATH without command-bridge: none, and no search", async () => {
    calls = 0;
    expect(await bridgeFinder({ PATH: "/usr/bin" }, search, "linux", () => false)()).toBeNull();
    expect(calls).toBe(0);
  });
  it("a PATH with it: the search", async () => {
    calls = 0;
    expect(await bridgeFinder({ PATH: "/usr/bin" }, search, "linux", (p) => p === "/usr/bin/command-bridge")()).toBe("http://127.0.0.1:8765/?token=a");
    expect(calls).toBe(1);
  });
  it("TNI_BRIDGE=off: none, even with it on PATH", async () => {
    calls = 0;
    expect(await bridgeFinder({ PATH: "/usr/bin", TNI_BRIDGE: "off" }, search, "linux", () => true)()).toBeNull();
    expect(calls).toBe(0);
  });
});

describe("the file side (gather) with no Command Bridge and no herdr", () => {
  const turn = (s: ReturnType<typeof newSession>, t: number, id: string) => {
    for (const l of [
      j({ type: "user", timestamp: iso(t), message: { content: "go" } }),
      j({ type: "assistant", timestamp: iso(t + 1), message: { content: [{ type: "tool_use", id, name: "Read", input: { file_path: "D:/x/a.md" } }] } }),
      j({ type: "user", timestamp: iso(t + 1.2), message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } }),
      j({ type: "assistant", timestamp: iso(t + 2), message: { content: [{ type: "text", text: "done" }] } }),
      j({ type: "system", subtype: "turn_duration", timestamp: iso(t + 2), durationMs: 2000 })]) readLine(s, l, t + 3);
  };
  const named = (name: string) => { const s = newSession(`/logs/${name}.jsonl`); readLine(s, j({ type: "agent-name", agentName: name }), T); return s; };
  const doc = (now: number, ...sessions: ReturnType<typeof newSession>[]) => gather({ now, sessions, herdr: null, bridge: null });

  it("an agent at work is up and working, with no lead, lead mark or voice", () => {
    const s = named("vega");
    readLine(s, j({ type: "user", timestamp: iso(T), message: { content: "go" } }), T);
    readLine(s, j({ type: "assistant", timestamp: iso(T + 1), message: { content: [{ type: "tool_use", id: "toolu_1", name: "Edit", input: { file_path: "D:/x/a.ts", old_string: "a", new_string: "b" } }] } }), T + 1);
    expect(doc(T + 5, s).agents[0]).toMatchObject({ lane: "vega", up: true, activity: "working", lead: null, leads: false, voice: null });
  });

  it("an agent whose turn is over is up and idle, an hour on", () => {
    const s = named("vega");
    turn(s, T, "toolu_1");
    expect(doc(T + 3600, s).agents[0]).toMatchObject({ lane: "vega", up: true, activity: "idle" });
  });

  it("a session quiet past ACTIVE_S is not in the building", () => {
    const s = named("vega");
    turn(s, T, "toolu_1");
    expect(doc(T + ACTIVE_S + 60, s).agents.map((a) => a.lane)).toEqual([]);
  });

  it("a session whose harness exited is down", () => {
    const s = named("vega");
    turn(s, T, "toolu_1");
    readLine(s, j({ type: "cost-state", timestamp: iso(T + 10) }), T + 10);
    expect(doc(T + 20, s).agents[0]).toMatchObject({ lane: "vega", up: false });
  });
});

describe("the contract side (build) with no Command Bridge", () => {
  type E = Omit<ContractEvent, "seq" | "harness" | "schema">;
  const ev = (e: Record<string, unknown> & { t: number; kind: string }): E => ({ agent: "s1", name: "vega", parent: null, ...e }) as E;
  function fed(es: E[]) {
    const mem = newMemory();
    let seq = 0;
    es.forEach((e) => apply(mem, { seq: ++seq, harness: "claude-code", schema: 1, ...e } as ContractEvent));
    return mem;
  }

  it("an agent at work is up and working, with no lead, lead mark or voice", () => {
    const mem = fed([ev({ t: T, kind: "agent_start" }), ev({ t: T, kind: "name" }), ev({ t: T, kind: "state", state: "working" }),
      ev({ t: T + 1, kind: "call", call: "toolu_1", tool: "Edit", op: "write", path: "D:/x/a.ts" })]);
    expect(build(mem, { now: T + 5, bridge: null }).agents.find((a) => a.lane === "vega")).toMatchObject({ up: true, activity: "working", lead: null, leads: false, voice: null });
  });

  it("an agent idle an hour is up and idle", () => {
    const mem = fed([ev({ t: T, kind: "agent_start" }), ev({ t: T, kind: "name" }), ev({ t: T, kind: "state", state: "working" }),
      ev({ t: T + 1, kind: "call", call: "toolu_1", tool: "Read", op: "read", path: "D:/x/a.md" }), ev({ t: T + 1.2, kind: "result", call: "toolu_1", chars: 10 }),
      ev({ t: T + 22, kind: "state", state: "idle" })]);
    expect(build(mem, { now: T + 3600, bridge: null }).agents.find((a) => a.lane === "vega")).toMatchObject({ up: true, activity: "idle" });
  });
});
