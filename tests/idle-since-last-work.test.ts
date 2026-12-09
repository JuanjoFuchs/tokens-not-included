// AN IDLE SINCE NEVER PREDATES ITS LAST WORK (AC11 chunk 3: a lane idle since a time in the contract, the file
// since its last call, minutes later). Two of its short turns fell between two of the builder's builds
// (a chunk's warm-up is written at once; live, a catch-up after a stall or a restart), so neither build saw it working
// and the second kept the first's idle `since`. The file dates idle from the last work, as the builder does on first sight.
import { describe, expect, it } from "vitest";
import { apply, build, newMemory, type ContractEvent } from "../src/server/builder";
import { gather } from "../src/server/agents";
import { newSession, readLine } from "../src/server/reader";

const T = 1793740000;
type E = Omit<ContractEvent, "seq" | "harness" | "schema">;
const ev = (e: Record<string, unknown> & { t: number; kind: string }): E => ({ agent: "s1", name: "magnus", parent: null, ...e }) as E;

describe("an idle since never predates its last work", () => {
  it("a turn between two builds, unseen: idle since that turn's work", () => {
    const mem = newMemory();
    let seq = 0;
    const feed = (es: E[]) => es.forEach((e) => apply(mem, { seq: ++seq, harness: "claude-code", schema: 1, ...e } as ContractEvent));
    feed([ev({ t: T, kind: "agent_start" }), ev({ t: T, kind: "name" }),
      ev({ t: T + 1, kind: "call", call: "toolu_1", tool: "Read", op: "read", path: "D:/x/a.md" }), ev({ t: T + 1.2, kind: "result", call: "toolu_1", chars: 10 }),
      ev({ t: T + 2, kind: "message", from: "s1", to: [{ kind: "address", value: "person" }], channel: "reply", chars: 20 } as Partial<E> & { t: number; kind: string }),
      ev({ t: T + 2, kind: "state", state: "working" } as Partial<E> & { t: number; kind: string }),
      ev({ t: T + 22, kind: "state", state: "idle" } as Partial<E> & { t: number; kind: string })]);
    const first = build(mem, { now: T + 60, bridge: null });
    const a1 = first.agents.find((a) => a.lane === "magnus")!;
    expect(a1.activity).toBe("idle");
    // another short turn, all of it between this build and the next
    feed([ev({ t: T + 100, kind: "state", state: "working" } as Partial<E> & { t: number; kind: string }),
      ev({ t: T + 103, kind: "call", call: "toolu_2", tool: "Read", op: "read", path: "D:/x/b.md" }), ev({ t: T + 103.2, kind: "result", call: "toolu_2", chars: 10 }),
      ev({ t: T + 106, kind: "message", from: "s1", to: [{ kind: "address", value: "person" }], channel: "reply", chars: 20 } as Partial<E> & { t: number; kind: string }),
      ev({ t: T + 126, kind: "state", state: "idle" } as Partial<E> & { t: number; kind: string })]);
    const a2 = build(mem, { now: T + 200, bridge: null, prev: first }).agents.find((a) => a.lane === "magnus")!;
    expect(a2.activity).toBe("idle");
    expect(a2.since).toBeGreaterThanOrEqual(T + 103);
  });

  // THE FILE'S READER HAD THE SAME RULE (AC11 chunk 3's rerun: with the contract fixed, the lane's file side read
  // idle since before its last turn): one rule, both sides
  it("the file: a turn between two of its documents, unseen: idle since that turn's work", () => {
    const iso = (t: number) => new Date(t * 1000).toISOString(), j = (o: object) => JSON.stringify(o);
    const turn = (t: number, id: string) => [
      j({ type: "user", timestamp: iso(t), message: { content: "go" } }),
      j({ type: "assistant", timestamp: iso(t + 1), message: { content: [{ type: "tool_use", id, name: "Read", input: { file_path: "D:/x/a.md" } }] } }),
      j({ type: "user", timestamp: iso(t + 1.2), message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } }),
      j({ type: "assistant", timestamp: iso(t + 2), message: { content: [{ type: "text", text: "done" }] } }),
      j({ type: "system", subtype: "turn_duration", timestamp: iso(t + 2), durationMs: 2000 })];
    const s = newSession("/logs/magnus.jsonl");
    readLine(s, j({ type: "agent-name", agentName: "magnus" }), T);
    for (const l of turn(T, "toolu_1")) readLine(s, l, T + 3);
    const first = gather({ now: T + 60, sessions: [s], herdr: null, bridge: null });
    expect(first.agents.find((a) => a.lane === "magnus")!.activity).toBe("idle");
    for (const l of turn(T + 100, "toolu_2")) readLine(s, l, T + 103);
    const a = gather({ now: T + 200, sessions: [s], herdr: null, bridge: null, prev: first }).agents.find((x) => x.lane === "magnus")!;
    expect(a.activity).toBe("idle");
    expect(a.since).toBeGreaterThanOrEqual(T + 101);
  });

  // (the case above stays green with `since = lastWork`, which can go backwards, and with a long idle)
  function idleOnce() {
    const mem = newMemory();
    let seq = 0;
    const feed = (es: E[]) => es.forEach((e) => apply(mem, { seq: ++seq, harness: "claude-code", schema: 1, ...e } as ContractEvent));
    feed([ev({ t: T, kind: "agent_start" }), ev({ t: T, kind: "name" }),
      ev({ t: T + 1, kind: "call", call: "toolu_1", tool: "Read", op: "read", path: "D:/x/a.md" }), ev({ t: T + 1.2, kind: "result", call: "toolu_1", chars: 10 }),
      ev({ t: T + 2, kind: "message", from: "s1", to: [{ kind: "address", value: "person" }], channel: "reply", chars: 20 }),
      ev({ t: T + 2, kind: "state", state: "working" }), ev({ t: T + 22, kind: "state", state: "idle" })]);
    return { mem, first: build(mem, { now: T + 60, bridge: null }) };
  }
  it("an idle dated after its last work (a snapshot's): a later build keeps it, never back to the older work", () => {
    const { mem, first } = idleOnce();
    const prev = { ...first, agents: first.agents.map((a) => (a.lane === "magnus" ? { ...a, since: T + 50 } : a)) };
    const a = build(mem, { now: T + 120, bridge: null, prev }).agents.find((x) => x.lane === "magnus")!;
    expect(a.activity).toBe("idle");
    expect(a.since).toBe(T + 50);
  });
  it("no work between two builds, a long idle: its since unchanged", () => {
    const { mem, first } = idleOnce();
    const s1 = first.agents.find((x) => x.lane === "magnus")!.since;
    const a = build(mem, { now: T + 3 * 3600, bridge: null, prev: first }).agents.find((x) => x.lane === "magnus")!;
    expect(a.activity).toBe("idle");
    expect(a.since).toBe(s1);
  });
});
