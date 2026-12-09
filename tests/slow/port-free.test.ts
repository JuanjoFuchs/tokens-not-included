// A PORT HELD ON ANY ADDRESS IS HELD (../ports.ts portFree; the release check's port_free trap, fixed there the same way):
// a listener on every address (0.0.0.0, ::) leaves 127.0.0.1 free to bind on Windows, so a bind alone called its port
// free and portsFrom would have handed it out. Real listeners, so the slow tier (a fast test opens no connection).
import { createServer, type Server } from "node:net";
import { networkInterfaces } from "node:os";
import { describe, expect, it } from "vitest";
import { portFree } from "../ports";

// (a host with no IPv6, a container among them, can't listen on :: at all: its cases are skipped there, as
// tests/clone-check.test.ts skips its own)
const HAS_IPV6 = Object.values(networkInterfaces()).some((list) => (list ?? []).some((a) => a.family === "IPv6" || (a.family as unknown) === 6));

/** A listener the system gives a port, on `host`, kept open while the check runs; `v6only`: IPv6 alone (a listener on ::
 *  is dual-stack otherwise, and an IPv4 connection reaches it). A listen that fails rejects, so the test fails at once
 *  with its error instead of waiting out its timeout. */
const listening = (host: string, v6only = false) =>
  new Promise<Server>((ok, no) => { const s = createServer(); s.once("error", no); s.listen({ port: 0, host, ipv6Only: v6only }, () => ok(s)); });
const portOf = (s: Server) => (s.address() as { port: number }).port;

describe("a port held by a listener on any address is not free (portFree)", () => {
  for (const [host, v6only, what] of [["0.0.0.0", false, "0.0.0.0"], ["::", false, "::"], ["::", true, ":: IPv6 only"], ["127.0.0.1", false, "127.0.0.1"]] as const) {
    it.skipIf(host === "::" && !HAS_IPV6)(`a listener on ${what}`, async () => {
      const s = await listening(host, v6only);
      try { expect(await portFree(portOf(s))).toBe(false); } finally { await new Promise((r) => s.close(r)); }
    });
  }
  // (and a port nothing holds is free: the system's pick, its listener closed before the check, read as free)
  it("a port nothing holds is free", async () => {
    const s = await listening("127.0.0.1"), port = portOf(s);
    await new Promise((r) => s.close(r));
    expect(await portFree(port)).toBe(true);
  });
});
