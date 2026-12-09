// A START'S TWO MOMENTS, FOR THE LOG (tests/startlog.test.ts; the listen-first card): when the server module began,
// with the node process's own age then, and when it bound its port, so a late bind on a restart reads as a number in
// tni-<port>.log rather than as a refused port in someone else's log.

/** The first line a server prints: the wall time `t0` (ms), its pid and port, `uptimeS` (process.uptime()) at that moment,
 *  and last the package's `version`, which a bug report asks for (CONTRIBUTING.md). Last, so a reader of what comes
 *  before it is unchanged. */
export const startLine = (t0: number, pid: number, port: number, uptimeS: number, version: string) =>
  `tni: start ${new Date(t0).toISOString()} pid ${pid} port ${port}, node up ${Math.round(uptimeS * 1000)} ms, version ${version}`;

/** The line on bind: the wall time `now` (ms), and how long after `t0` the port was listening. */
export const listenLine = (t0: number, now: number, port: number) =>
  `tni: listening on ${port} at ${new Date(now).toISOString()}, ${Math.round(now - t0)} ms after start`;
