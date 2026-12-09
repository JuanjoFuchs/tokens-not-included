// A TEST'S GATHERER IS ITS OWN, OR THE TEST STOPS: a gatherer started on a port another process holds prints "already
// running" and exits 0, which is right for a second gatherer on one machine (one writer), and a test that went on would
// follow whatever holds that port. Every test-started gatherer's first line goes through `boundPort`: the port it bound,
// or a throw that names the line. A test lets the gatherer pick its own port (`TNI_AGENTS_PORT=0`) and reads it here, so
// no port is freed and handed over later for something else to take in between.

/** The gatherer's start line: the port it bound. */
const BOUND = /tni-agents: http:\/\/127\.0\.0\.1:(\d+)\/agents/;

/** The port a test-started gatherer bound, from its first line; anything else (its "already running" above all) throws. */
export function boundPort(firstLine: string): number {
  const m = BOUND.exec(firstLine);
  if (!m) throw new Error(`the test's gatherer has no port of its own (another process holds it?): ${firstLine.trim()}`);
  return Number(m[1]);
}
