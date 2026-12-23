// AGENTS TALKING (../src/server/peer.ts): one session's message to another is drawn from the receiver's log, as it
// arrived, its sender told by its desktop session id or by a name only one live session goes by; who and when only, never
// what it said. The records are shaped as the harness writes them, every value made up.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adaptLine, newLogState } from "../src/server/claude-code";
import { DesktopIds, desktopRoots, peerOf, senderOf, type Main, type Peer } from "../src/server/peer";

const SECRET = "the words of the message, never to leave";
const SENDER_DESK = "local_11111111-2222-4333-8444-555555555555";
const SENDER_LOG = "aaaaaaaa-0000-4000-8000-000000000001", RECEIVER_LOG = "bbbbbbbb-0000-4000-8000-000000000002";
const PIPE = "uds:\\\\.\\pipe\\LOCAL\\cc-msg-00000000000000000000000000000000";
const iso = "2020-03-01T10:00:00.000Z", T = Date.parse(iso) / 1000;

/** A message another session sent, as the receiver's log records it: one of the two forms the harness writes. */
const arrived = (origin: object) => ({ type: "user", isMeta: true, timestamp: iso, sessionId: RECEIVER_LOG,
  message: { role: "user", content: `<cross-session-message from="x">${SECRET}</cross-session-message>` },
  origin: { kind: "peer", body: SECRET, hopChain: ["0123"], verifiedLocal: true, ...origin } });
const viaPipe = arrived({ from: PIPE, msg_id: "m1", name: "worker-a", fromSession: SENDER_DESK, fromMode: "bypass" });
const viaDesk = arrived({ from: SENDER_DESK, name: "worker-a", hostInjected: true });
const viaPipeOnly = arrived({ from: PIPE, msg_id: "m2", name: "worker-a" });

describe("a peer message, as the receiver's log records it", () => {
  it("gives who and when only: the sender's address, its desktop id and name, never its words", () => {
    expect(peerOf(viaPipe)).toEqual({ t: T, from: PIPE, session: SENDER_DESK, name: "worker-a" });
    expect(peerOf(viaDesk)).toEqual({ t: T, from: SENDER_DESK, session: SENDER_DESK, name: "worker-a" });
    expect(peerOf(viaPipeOnly)).toEqual({ t: T, from: PIPE, session: null, name: "worker-a" });
    for (const r of [viaPipe, viaDesk, viaPipeOnly]) expect(JSON.stringify(peerOf(r))).not.toContain(SECRET);
  });
  it("is no other origin: a task notification, a voice call's record, a person's prompt, an idle notice's kind", () => {
    for (const kind of ["task-notification", "voice-call", "human", "coordinator", "auto-continuation"]) expect(peerOf({ ...viaPipe, origin: { ...viaPipe.origin, kind } })).toBeNull();
    expect(peerOf({ ...viaPipe, type: "assistant" })).toBeNull();
    expect(peerOf({ ...viaPipe, timestamp: "never" })).toBeNull();
    // (a desktop id is taken only in its own shape: a path or anything else is no id to look up)
    expect(peerOf(arrived({ from: PIPE, fromSession: "local_../../x", name: "worker-a" }))!.session).toBeNull();
  });
  it("through the adapter: one note to the receiver from the sender's address, no text, no length; the sender's own call makes none", () => {
    const st = newLogState(RECEIVER_LOG);
    st.started = true; st.name = "worker-b";
    const out = adaptLine(st, JSON.stringify(viaPipe)).filter((e) => e.kind === "message");
    expect(out).toEqual([{ t: T, agent: RECEIVER_LOG, name: "worker-b", parent: null, kind: "message",
      from: { kind: "address", value: PIPE, name: "worker-a", session: SENDER_DESK }, to: [RECEIVER_LOG], channel: "note", chars: null }]);
    expect(JSON.stringify(adaptLine(st, JSON.stringify(viaDesk)))).not.toContain(SECRET);
    // (and no prompt: it's another agent's words, not a person's)
    expect(out.some((e) => e.channel === "prompt")).toBe(false);
    const sender = newLogState(SENDER_LOG);
    sender.started = true;
    const send = { type: "assistant", timestamp: iso, message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_1", name: "SendMessage", input: { to: "worker-b", message: SECRET } }] } };
    const sent = adaptLine(sender, JSON.stringify(send));
    expect(sent.map((e) => e.kind)).toEqual(["call"]);
    expect(JSON.stringify(sent)).not.toContain(SECRET);
  });
});

describe("who sent it (`senderOf`): no pair is better than a wrong one", () => {
  const peer = (over: Partial<Peer> = {}): Peer => ({ t: T, from: PIPE, session: SENDER_DESK, name: "worker-a", ...over });
  const mains: Main[] = [{ id: SENDER_LOG, name: "worker-a", last: T - 5 }, { id: RECEIVER_LOG, name: "worker-b", last: T }];
  const desk = (logs: string[]) => (l: string) => (l === SENDER_DESK ? logs : []);
  it("by its desktop id: the log it writes", () => {
    expect(senderOf(peer(), desk([SENDER_LOG]), mains, RECEIVER_LOG)).toBe(SENDER_LOG);
    // (one log not read yet, a catch-up's order: still that log)
    expect(senderOf(peer(), desk(["cccccccc-0000-4000-8000-000000000003"]), mains, RECEIVER_LOG)).toBe("cccccccc-0000-4000-8000-000000000003");
    // (two logs, a resumed session: the one read here)
    expect(senderOf(peer(), desk(["cccccccc-0000-4000-8000-000000000003", SENDER_LOG]), mains, RECEIVER_LOG)).toBe(SENDER_LOG);
    // (two logs, neither read: can't be told)
    expect(senderOf(peer(), desk(["cccccccc-0000-4000-8000-000000000003", "dddddddd-0000-4000-8000-000000000004"]), mains, RECEIVER_LOG)).toBeNull();
  });
  it("an id the app knows is never overridden by the name, even when the name would match", () => {
    const twin: Main = { id: "eeeeeeee-0000-4000-8000-000000000005", name: "worker-a", last: T };
    expect(senderOf(peer(), desk([SENDER_LOG]), [...mains, twin], RECEIVER_LOG)).toBe(SENDER_LOG);
  });
  it("with no desktop record, by the name only while exactly one live session goes by it", () => {
    expect(senderOf(peer({ session: null }), desk([]), mains, RECEIVER_LOG)).toBe(SENDER_LOG);
    expect(senderOf(peer(), desk([]), mains, RECEIVER_LOG)).toBe(SENDER_LOG);
    const twin: Main = { id: "eeeeeeee-0000-4000-8000-000000000005", name: "worker-a", last: T - 60 };
    expect(senderOf(peer({ session: null }), desk([]), [...mains, twin], RECEIVER_LOG)).toBeNull();
    // (a session of that name long quiet, or ended, is no rival)
    expect(senderOf(peer({ session: null }), desk([]), [...mains, { ...twin, last: T - 7200 }], RECEIVER_LOG)).toBe(SENDER_LOG);
    expect(senderOf(peer({ session: null }), desk([]), [...mains, { ...twin, ended: true }], RECEIVER_LOG)).toBe(SENDER_LOG);
    expect(senderOf(peer({ session: null, name: "nobody" }), desk([]), mains, RECEIVER_LOG)).toBeNull();
    expect(senderOf(peer({ session: null, name: null }), desk([]), mains, RECEIVER_LOG)).toBeNull();
  });
  it("never the receiver itself", () => {
    expect(senderOf(peer({ session: null, name: "worker-b" }), desk([]), mains, RECEIVER_LOG)).toBeNull();
    expect(senderOf(peer(), desk([RECEIVER_LOG]), mains, RECEIVER_LOG)).toBe(SENDER_LOG);
  });
});

describe("the desktop app's session records", () => {
  it("are read only on the user's own home, from TNI_DESKTOP's folder, or never with off", () => {
    expect(desktopRoots({ TNI_DESKTOP: "off" }, "/home/u", "linux")).toEqual([]);
    expect(desktopRoots({ TNI_DESKTOP: "/rig/desk" }, "/home/u", "linux")).toEqual(["/rig/desk"]);
    expect(desktopRoots({ TNI_CLAUDE_DIRS: "/rig/logs" }, "/home/u", "linux")).toEqual([]);
    expect(desktopRoots({ HOME: "/made/up" }, "/home/u", "linux")).toEqual([]);
    expect(desktopRoots({}, null, "linux")).toEqual([]);
    expect(desktopRoots({ HOME: "/home/u" }, "/home/u", "linux").length).toBeGreaterThan(0);
  });
  it("give the logs an id writes, from its own record only, and nothing else of it", () => {
    const root = mkdtempSync(join(tmpdir(), "tni-desk-"));
    try {
      const leaf = join(root, "acct", "claude-code-sessions", "org", "proj");
      mkdirSync(leaf, { recursive: true });
      writeFileSync(join(leaf, `${SENDER_DESK}.json`), JSON.stringify({ sessionId: SENDER_DESK, cliSessionId: SENDER_LOG, lastAssistantCliSessionId: SENDER_LOG, lastTurnReport: SECRET }));
      // (a record that names another id is no answer for this one)
      const other = "local_99999999-2222-4333-8444-555555555555";
      writeFileSync(join(leaf, `${other}.json`), JSON.stringify({ sessionId: SENDER_DESK, cliSessionId: RECEIVER_LOG }));
      let now = 0;
      const ids = new DesktopIds([root], () => now);
      expect(ids.logsOf(SENDER_DESK)).toEqual([SENDER_LOG]);
      expect(ids.logsOf(other)).toEqual([]);
      // (an id not in its own shape is never looked up, even one whose path would reach a record that names it)
      const crooked = "local_/../x";
      writeFileSync(join(leaf, "x.json"), JSON.stringify({ sessionId: crooked, cliSessionId: RECEIVER_LOG }));
      expect(ids.logsOf(crooked)).toEqual([]);
      // (a record written after a miss is found once the miss has aged)
      const late = "local_77777777-2222-4333-8444-555555555555";
      expect(ids.logsOf(late)).toEqual([]);
      writeFileSync(join(leaf, `${late}.json`), JSON.stringify({ sessionId: late, cliSessionId: RECEIVER_LOG }));
      expect(ids.logsOf(late)).toEqual([]);
      now = 31;
      expect(ids.logsOf(late)).toEqual([RECEIVER_LOG]);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
