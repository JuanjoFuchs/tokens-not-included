// A GATHERER A SERVER STARTED LEAVES WITH ITS LAST SERVER. `npm start` starts the gatherer detached, so it used to outlive
// the server for good: a background process and a held port nobody had asked to keep. A server is whoever holds an open
// `/events` stream (TNI's follower holds one for the server's whole life), so a server killed with no cleanup needs
// nothing from anyone: the system closes its socket, on every platform. No pid file or lease that could go stale.
// ONLY ONE A SERVER STARTED: `tni-agents` run by hand, or by another program that reads agents.json from the file, has
// readers this process can't see, and runs until stopped, as before. The server says so with FLAG when it starts one.

/** What a server passes the gatherer it starts: leave once no server is left. */
export const FLAG = "--with-servers";

/** How long with no server before it goes. A server's restart (the old one stopped, the new one building its first
 *  document before it follows) is well inside it, so a restart never costs the gatherer's replay of the kept stream. */
export const GRACE_S = 60;

/** Whether this gatherer leaves with its last server: only when started with FLAG. */
export const leavesWithServers = (argv: readonly string[]) => argv.includes(FLAG);

/** The arguments a server starts its gatherer with: FLAG, unless `TNI_GATHERER_STAYS=1` (a setup where something else
 *  reads the gatherer's file while no server runs, so the gatherer must outlive every server). */
export const gathererArgs = (env: Record<string, string | undefined>): string[] => (env.TNI_GATHERER_STAYS === "1" ? [] : [FLAG]);

// A SERVER STARTS ITS GATHERER AGAIN WHEN NONE HOLDS THE PORT, not only at its own start. A gatherer leaves with its last
// server, so a server starting near the end of another's grace finds one running (the one it starts exits at once), and
// that one is gone before the new server has followed it: no gatherer, and a follower asking a closed port for good.
// Refused is the sign, exactly: a gatherer still rebuilding answers 503, and that one is left to finish.

/** How often at most a server starts its gatherer: a start takes a moment to hold the port, and until then it is refused. */
export const START_EVERY_S = 10;

/** Whether a server starts its gatherer again now: its follower's connect is being refused (`refused`), and its last
 *  start was `sinceStartS` ago, START_EVERY_S or more. */
export const startsAgain = (refused: boolean, sinceStartS: number) => refused && sinceStartS >= START_EVERY_S;

/** Whether the gatherer a server follows is the one it starts: not when `TNI_GATHERER` names another, which starting one
 *  here would never bring back. */
export const startsItsOwn = (env: Record<string, string | undefined>) => !env.TNI_GATHERER;

/** The grace in seconds: `TNI_SERVERS_GRACE_S` when it is a positive number (the tests' short one), else GRACE_S. */
export function graceOf(env: Record<string, string | undefined>): number {
  const n = Number(env.TNI_SERVERS_GRACE_S);
  return Number.isFinite(n) && n > 0 ? n : GRACE_S;
}

/** The servers on one gatherer, counted by their open streams. Made when the stream can first be followed, at `now`
 *  (seconds): the grace runs from then, never from the process's start, so a long first rebuild, during which a server
 *  can only be refused, is not read as no server. */
export class Servers {
  private open = 0;
  /** When the count last fell to none; the start, while no server has come. */
  private since: number;
  constructor(now: number, private readonly graceS = GRACE_S) { this.since = now; }

  /** A stream opened. */
  opened(): void { this.open++; }

  /** A stream closed, however it ended. */
  closed(now: number): void {
    if (this.open === 0) return;
    if (--this.open === 0) this.since = now;
  }

  /** How long there has been no server, once that is the whole grace or more: time to go. null while it stays. */
  goneFor(now: number): number | null {
    const s = now - this.since;
    return this.open === 0 && s >= this.graceS ? s : null;
  }
}
