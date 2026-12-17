// AGENTS TALKING, THE FILE'S WAY (../src/server/reader.ts `heard`, peer.ts): two sessions' logs on disk, one sending the
// other a message. The meeting (`meets`, and `gather`'s briefing) comes only once the receiver's log shows the message
// arrived, the sender told by its desktop id; a hand-over nobody read is none. Every value made up.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { gather } from "../src/server/agents";
import { Gatherer } from "../src/server/gatherer";
import { Reader } from "../src/server/reader";

const SECRET = "the words of the message, never to leave";
const A = "aaaaaaaa-0000-4000-8000-000000000001", B = "bbbbbbbb-0000-4000-8000-000000000002";
const DESK_A = "local_11111111-2222-4333-8444-555555555555";
const T = Math.floor(Date.now() / 1000) - 10;
const iso = (s: number) => new Date((T + s) * 1000).toISOString();
const line = (o: object) => JSON.stringify(o) + "\n";
const named = (name: string) => line({ type: "agent-name", agentName: name });
const work = (s: number, id: string) => line({ type: "assistant", timestamp: iso(s), cwd: "/w", message: { role: "assistant", content: [{ type: "tool_use", id, name: "Bash", input: { command: "git status" } }] } });
const send = (s: number) => line({ type: "assistant", timestamp: iso(s), cwd: "/w", message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_send", name: "SendMessage", input: { to: "worker-b", message: SECRET } }] } });
const arrived = (s: number) => line({ type: "user", isMeta: true, timestamp: iso(s), message: { role: "user", content: SECRET },
  origin: { kind: "peer", from: DESK_A, name: "worker-a", body: SECRET, hostInjected: true } });

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
async function look(receiverHeard: boolean) {
  const cfg = mkdtempSync(join(tmpdir(), "tni-peer-")), proj = join(cfg, "projects", "p");
  dirs.push(cfg);
  mkdirSync(proj, { recursive: true });
  writeFileSync(join(proj, `${A}.jsonl`), named("worker-a") + work(0, "t1") + send(2));
  writeFileSync(join(proj, `${B}.jsonl`), named("worker-b") + work(0, "t2") + (receiverHeard ? arrived(4) : ""));
  const reader = new Reader([cfg], async () => ({}), [], { logsOf: (l) => (l === DESK_A ? [A] : []) });
  const now = T + 6;
  reader.scan(now);
  const state = await reader.state(now);
  const doc = gather({ now, sessions: reader.sessions.values(), herdr: null, bridge: null, prev: null });
  return { state, doc, sessions: [...reader.sessions.values()] };
}

describe("the contract's way: the gatherer's stream", () => {
  async function stream(desk: (l: string) => string[]) {
    const cfg = mkdtempSync(join(tmpdir(), "tni-peer-")), proj = join(cfg, "projects", "p"), state = mkdtempSync(join(tmpdir(), "tni-peer-state-"));
    dirs.push(cfg, state);
    mkdirSync(proj, { recursive: true });
    writeFileSync(join(proj, `${A}.jsonl`), named("worker-a") + work(0, "t1") + send(2));
    writeFileSync(join(proj, `${B}.jsonl`), named("worker-b") + work(0, "t2") + arrived(4));
    const g = new Gatherer({ configDirs: [cfg], stateDir: state, since: 0, desktop: { logsOf: desk } });
    return (await g.step(T + 6)).filter((e) => e.kind === "message" && e.channel === "note");
  }
  it("one note, the receiver's, from the sender's session told by its desktop id; who and when only", async () => {
    const notes = await stream((l) => (l === DESK_A ? [A] : []));
    expect(notes.map((e) => [e.agent, e.from, e.to, e.t, e.chars])).toEqual([[B, A, [B], T + 4, null]]);
    expect(JSON.stringify(notes)).not.toContain(SECRET);
    expect(Object.keys(notes[0]).sort().join()).toBe("agent,channel,chars,from,harness,kind,name,parent,rules,schema,seq,t,to");
  });
  it("a sender it can't tell stays the neutral address it came from, never a name's guess", async () => {
    // (no desktop record, and a name: worker-a is one live session, so the name tells it)
    expect((await stream(() => []))[0].from).toBe(A);
    // (the desktop record names a log the app has and none here reads: that log, not the name)
    const elsewhere = "cccccccc-0000-4000-8000-000000000003";
    expect((await stream((l) => (l === DESK_A ? [elsewhere] : [])))[0].from).toBe(elsewhere);
    // (two logs, neither read here: the address, with nothing of the name or the desktop id on it)
    expect((await stream((l) => (l === DESK_A ? [elsewhere, "dddddddd-0000-4000-8000-000000000004"] : [])))[0].from).toEqual({ kind: "address", value: DESK_A });
  });
});

describe("a message between two sessions, from their logs", () => {
  it("arrived: the sender meets the receiver from when it arrived, and no word of it is kept", async () => {
    const { state, doc, sessions } = await look(true);
    expect(state.meets).toEqual([{ from: "worker-a", to: "worker-b", t0: T + 4 }]);
    expect(doc.agents.find((a) => a.lane === "worker-a")?.briefing).toMatchObject({ with: "worker-b", dir: "to", t: T + 4 });
    expect(doc.agents.find((a) => a.lane === "worker-b")?.briefing).toMatchObject({ with: "worker-a", dir: "from" });
    expect(JSON.stringify(state)).not.toContain(SECRET);
    expect(JSON.stringify(doc)).not.toContain(SECRET);
    expect(JSON.stringify(sessions)).not.toContain(SECRET);
  });
  it("handed over but not arrived (queued): no meeting", async () => {
    const { state, doc } = await look(false);
    expect(state.meets).toEqual([]);
    expect(doc.agents.every((a) => a.briefing === null)).toBe(true);
  });
});
