// AGENTS TALKING: ONE CLAUDE CODE SESSION'S MESSAGE TO ANOTHER (SendMessage across sessions). The receiver's log is the
// proof it arrived: the harness writes the message into it as a turn of its own, with an `origin` of kind `peer` that
// says who sent it. The sender's own call only says it was handed over (delivered, or queued for a session that may never
// read it), so a conversation is drawn from the receiving side alone.
//
// What leaves here is who sent it and when: the sender's address, its desktop session id and its name. Never the message
// (`origin.body`), never its summary or hop chain. An idle notice, a voice call's record or a task notification has another
// origin kind, so it is no peer message.
//
// WHO THE SENDER IS: a session of the Claude desktop app is addressed by the app's own id (`local_<uuid>`), which no log is
// named by. The app keeps one record per session saying which log it writes (`cliSessionId`, and
// `lastAssistantCliSessionId` after a resume), so that id joins soundly. A sender with no desktop id (a terminal session)
// is known by its name only while exactly one live session goes by it: two sessions can share a name, and no pair is
// better than a wrong one.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { herdrAsked } from "./herdr";

export interface Peer { t: number; from: string; session: string | null; name: string | null }

const LOCAL_ID = /^local_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const str = (v: unknown) => (typeof v === "string" && v ? v : null);

/** A record of a session's log, if it is a message another session sent it: who and when, nothing of what it said. */
export function peerOf(o: any): Peer | null {
  const g = o?.origin;
  if (o?.type !== "user" || !g || typeof g !== "object" || g.kind !== "peer") return null;
  const t = Date.parse(o.timestamp) / 1000, from = str(g.from);
  if (!Number.isFinite(t) || !from) return null;
  const desk = [str(g.fromSession), from].find((v) => v && LOCAL_ID.test(v)) ?? null;
  return { t, from, session: desk, name: str(g.name) };
}

/** A session as the sender's resolution sees it: a main session, its name, its newest record and whether it ended. */
export interface Main { id: string; name: string | null; last: number; ended?: boolean }
/** How long before a message a session of the same name must have last written to count as live, for a name alone. */
export const NAME_LIVE_S = 3600;

/**
 * The session that sent a peer message, or null when it can't be told for sure. By its desktop id first: the log that id
 * writes, the one of its logs a main session here when the app names two (a resumed session), or its only one, read yet or
 * not (a catch-up can reach the receiver's log first). No name stands in for an id the app knows. With no desktop id, or
 * none the app's records know, by the name alone, only while exactly one live main session other than the receiver goes
 * by it.
 */
export function senderOf(p: Peer, logsOf: (local: string) => string[], mains: Main[], receiver: string): string | null {
  if (p.session) {
    const logs = logsOf(p.session).filter((id) => id !== receiver);
    if (logs.length) {
      const hit = mains.filter((m) => logs.includes(m.id));
      return hit.length === 1 ? hit[0].id : hit.length === 0 && logs.length === 1 ? logs[0] : null;
    }
  }
  if (!p.name) return null;
  const live = mains.filter((m) => m.id !== receiver && m.name === p.name && !m.ended && m.last >= p.t - NAME_LIVE_S);
  return live.length === 1 ? live[0].id : null;
}

/** `TNI_DESKTOP`: `off` never reads the desktop app's session records, a folder reads that one only (a test, a rig),
 *  unset or `auto` reads the app's own folders under the user's real home, by herdr's rule (`herdrAsked`: no TNI_CLAUDE_DIRS,
 *  and the home this process was given is the user's own), so a made-up home never reads the real app's sessions. */
export function desktopRoots(env: Record<string, string | undefined>, realHome: string | null, platform: string = process.platform): string[] {
  const v = (env.TNI_DESKTOP ?? "").trim();
  if (v.toLowerCase() === "off") return [];
  if (v !== "" && v.toLowerCase() !== "auto") return [v];
  if (realHome === null || !herdrAsked({ ...env, TNI_HERDR: "auto" }, realHome, platform)) return [];
  return [join(realHome, "AppData", "Local", "Claude-Data"), join(realHome, "AppData", "Roaming", "Claude"),
          join(realHome, "Library", "Application Support", "Claude"), join(realHome, ".config", "Claude")];
}

/** Whether a file or folder that couldn't be read isn't there any more, which is an answer. */
const gone = (e: unknown): boolean => ["ENOENT", "ENOTDIR"].includes((e as { code?: string } | null)?.code ?? "");
const RELIST_S = 30;
/** The desktop app's session records, read one at a time by the id asked for, and only two fields of each. */
export class DesktopIds {
  private leaves: string[] = [];
  private listedAt = -Infinity;
  private known = new Map<string, string[]>();
  private missed = new Map<string, number>();
  constructor(private roots: string[], private clock: () => number = () => Date.now() / 1000) {}

  /** The logs a desktop session id writes; none when the id is malformed or no record says. */
  logsOf(local: string): string[] {
    if (!this.roots.length || !LOCAL_ID.test(local)) return [];
    const had = this.known.get(local);
    if (had) return had;
    const now = this.clock();
    if (now - (this.missed.get(local) ?? -Infinity) < RELIST_S) return [];
    if (now - this.listedAt >= RELIST_S) { this.leaves = this.list(); this.listedAt = now; }
    for (const dir of this.leaves) {
      const logs = this.read(join(dir, `${local}.json`), local);
      if (logs) { this.known.set(local, logs); this.missed.delete(local); return logs; }
    }
    if (this.missed.size > 500) this.missed.clear();
    this.missed.set(local, now);
    return [];
  }

  private heldAt = -Infinity;
  private heldLogs: Set<string> | null = null;
  // (each record's own last answer, by its file, and whether there has been any answer at all)
  private records = new Map<string, string[]>();
  private answered = false;
  /** THE LOGS OF THE SESSIONS THE APP STILL HOLDS OPEN: every record that is not archived, by the log it writes. A session
   *  of the app has no terminal to ask whether it is still there, and its log alone can't tell one left open from one put
   *  away; the app's record can. Two fields are read here beyond the ids `logsOf` reads, and no others: `isArchived`, and
   *  the log's id (`cliSessionId`, `lastAssistantCliSessionId`). Nothing of a record leaves this process but those ids.
   *  A RECORD THAT CAN'T BE READ, half written or refused, or in a folder that can't be listed, keeps its last answer: taken as
   *  put away, it sent an open session to bed until a later listing. One that is gone is gone.
   *  Listed again every RELIST_S. null when nothing could be read yet, and when the app's records are
   *  not read at all (`desktopRoots`), which is not "none". */
  held(): Set<string> | null {
    if (!this.roots.length) return null;
    const now = this.clock();
    if (now - this.heldAt < RELIST_S) return this.heldLogs;
    const failed: string[] = [], got = new Map<string, string[]>();
    for (const dir of this.list(failed)) {
      let names: string[];
      try { names = readdirSync(dir); } catch (e) { if (!gone(e)) failed.push(dir); continue; }
      for (const n of names) {
        if (!n.endsWith(".json") || !LOCAL_ID.test(n.slice(0, -5))) continue;
        const file = join(dir, n);
        try {
          const r = JSON.parse(readFileSync(file, "utf8"));
          const open = r?.sessionId === n.slice(0, -5) && r.isArchived !== true;
          got.set(file, open ? [str(r.cliSessionId), str(r.lastAssistantCliSessionId)].filter((id): id is string => id !== null) : []);
        } catch (e) { if (gone(e)) continue; const was = this.records.get(file); if (was) got.set(file, was); else failed.push(file); }
      }
    }
    for (const [file, was] of this.records) if (!got.has(file) && failed.some((d) => file.startsWith(d + sep))) got.set(file, was);
    this.heldAt = now;
    this.answered ||= got.size > 0 || !failed.length;
    this.records = got;
    return (this.heldLogs = this.answered ? new Set([...got.values()].flat()) : null);
  }

  /** Every folder holding records: `claude-code-sessions` in a root or one level in, then its two levels of folders. */
  private list(failed: string[] = []): string[] {
    const dirs = (d: string) => { try { return readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => join(d, e.name)); } catch (e) { if (!gone(e)) failed.push(d); return []; } };
    const out: string[] = [];
    for (const root of this.roots) {
      if (!existsSync(root)) continue;
      const sessions = [join(root, "claude-code-sessions"), ...dirs(root).map((d) => join(d, "claude-code-sessions"))].filter((d) => existsSync(d));
      for (const s of sessions) for (const a of dirs(s)) out.push(a, ...dirs(a));
    }
    return out;
  }

  private read(path: string, local: string): string[] | null {
    try {
      if (!statSync(path).isFile()) return null;
      const r = JSON.parse(readFileSync(path, "utf8"));
      if (r?.sessionId !== local) return null;
      const logs = [str(r.cliSessionId), str(r.lastAssistantCliSessionId)].filter((v): v is string => v !== null);
      return [...new Set(logs)];
    } catch { return null; }
  }
}

let shared: DesktopIds | undefined;
/** This process's reader of the desktop app's records, on its own environment and the system's home, made once. */
export function desktopIds(realHome: () => string | null): DesktopIds {
  return (shared ??= new DesktopIds(desktopRoots(process.env, realHome())));
}
