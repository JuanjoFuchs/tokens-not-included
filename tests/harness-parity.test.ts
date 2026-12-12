// The same task through both harnesses: read, write, run git, launch a child and await its answer.
// A capture made with scripts/harness_parity.py can be replayed in place of the portable sample.
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { expect, it } from "vitest";
import { apply, build, newMemory } from "../src/server/builder";
import { Gatherer } from "../src/server/gatherer";
import { Reader } from "../src/server/reader";
import { newestByName } from "../src/server/agents";
import { newWorldMemory, step } from "../src/server/world";

it("gives equivalent operations, child relationships and stations for the same task in both harnesses", async () => {
  const capture = process.env.TNI_HARNESS_CAPTURE ?? join(__dirname, "fixtures", "harness-parity");
  const dir = mkdtempSync(join(tmpdir(), "parity-"));
  async function replay(harness: "claude" | "codex") {
    const home = join(dir, "logs", harness);
    cpSync(join(capture, harness), home, { recursive: true });
    const g = new Gatherer({ configDirs: harness === "claude" ? [home] : [], codexDirs: harness === "codex" ? [home] : [],
      since: 0, windowS: Number.MAX_SAFE_INTEGER, stateDir: join(dir, harness) });
    const now = Date.now() / 1000;
    const events = await g.step(now, {pilot: "working"});
    const root = events.find(e => e.kind === "agent_start" && !e.parent)!.agent;
    const mem = newMemory(), world = newWorldMemory();
    const calls: string[][] = [], stations: unknown[] = [], ends: string[] = [], messages: string[] = [], children = new Set<string>();
    const ids = new Map<string, string>();
    const activity: string[] = [], operations: string[] = [];
    const reader = new Reader(harness === "claude" ? [home] : [], undefined, harness === "codex" ? [home] : []);
    reader.scan(Math.max(...events.filter(e => e.kind === "message").map(e => e.t)));
    const lanes = newestByName(reader.sessions.values());
    const parent = lanes.get("pilot")!;
    expect(parent.id).toBe(root);
    expect(Object.values(parent.subAgents).some(child => child.ended !== null)).toBe(true);
    const normalize = (p: string) => {
      const path = p.replaceAll("\\", "/");
      return process.platform === "win32" ? path.replace(/^\/mnt\/([a-z])\//i, (_, drive: string) => drive.toUpperCase() + ":/") : path;
    };
    const files = (p: string) => ({ repo: "sample", rel: posix.relative(normalize(process.env.TNI_HARNESS_CAPTURE ? parent.cwd! : "/sample"), normalize(p)), note: null });
    const role = (id: unknown) => id === "person" ? "person" : id === root ? "parent" : events.some(e =>
      e.kind === "agent_start" && e.agent === id && e.parent === root) ? "child" : id;
    // Match observation points by operation. The two models spend different amounts of wall time
    // between calls; the colony intentionally queues work for a minimum display duration.
    let clock = now - 180;
    for (const raw of events) {
      if (raw.kind === "call") clock += 15;
      const e = { ...raw, t: clock };
      if (e.job !== "handed") apply(mem, { ...e, job: e.job });
      if (e.kind === "agent_start" && e.parent === root) children.add(e.agent);
      if (e.kind === "message") messages.push(JSON.stringify([e.channel, role(e.from), e.to?.map(role)]));
      if (e.kind === "result") {
        expect(ids.has(e.call!)).toBe(true);
        ends.push(ids.get(e.call!) + ":" + e.outcome);
        operations.push("end " + ids.get(e.call!));
      }
      if (e.kind !== "call") continue;
      const target = e.path ? files(e.path).rel : e.cmd ?? "";
      calls.push([e.agent === root ? "parent" : "child", e.tool!, e.op ?? "", target, e.sub ?? ""]);
      ids.set(e.call!, e.tool!);
      operations.push(JSON.stringify(["start", e.tool, e.runs, e.bg, e.waits]));
      const doc = build(mem, { now: e.t, bridge: null, files });
      activity.push(doc.agents.find(a => a.lane === "pilot")!.activity);
      const a = step(world, doc).agents.find(a => a.lane === "pilot");
      stations.push(a?.at);
    }
    expect(events.some(e => e.kind === "spend" && (e.tokens?.output ?? 0) > 0)).toBe(true);
    expect(events.some(e => e.kind === "usage" && (e.used ?? 0) > 0)).toBe(true);
    expect(events.some(e => e.kind === "agent_end" && children.has(e.agent))).toBe(true);
    // Both CLI processes have exited when the runner hands their logs to the test.
    // The same pane observation is the independent source for a closed terminal.
    for (const e of await g.step(now + 1, { pilot: "off" })) {
      if (e.job !== "handed") apply(mem, { ...e, t: clock + 1, job: e.job });
    }
    const settled = build(mem, { now: clock + 180, bridge: null, files });
    const lane = settled.agents.find(a => a.lane === "pilot")!;
    expect(lane.activity).toBe("idle");
    return { calls, ends, operations, stations, activity, messages, children: children.size,
      settled: step(world, settled).agents.find(a => a.lane === "pilot")?.at };
  }
  try {
    const claude = await replay("claude"), codex = await replay("codex");
    expect(claude.calls.map(c => c[1])).toEqual(["Read", "Write", expect.stringMatching(/^(Bash|PowerShell)$/), "Agent"]);
    expect(claude.settled).toEqual({ bed: 0 });
    expect(claude.children).toBe(1);
    expect(claude.ends).toHaveLength(4);
    expect(claude.stations).toEqual(expect.arrayContaining([
      expect.objectContaining({ station: "sample|o|input.txt" }),
      expect.objectContaining({ station: "sample|o|output.txt" }),
      expect.objectContaining({ station: "$ commands|m|git" }),
    ]));
    expect(codex).toEqual(claude);
  } finally { rmSync(dir, {recursive: true, force: true}); }
});
