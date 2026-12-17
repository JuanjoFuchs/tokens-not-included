// THE INSTALLED APP'S ONE ROAD TO THE SERVER (../../artifact/helper.cjs): the page sends JSON lines to one long-lived
// process and reads JSON lines back. Started exactly as the page starts it (`node -e <source> <url>`), against a stub
// server, so the slow tier (it spawns a real program and opens a connection).
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const SOURCE = readFileSync(join(__dirname, "..", "..", "artifact", "helper.cjs"), "utf8");
const BYTES = Buffer.from(Array.from({ length: 256 }, (_, i) => i));

let server: Server, url = "";
beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === "/world") { res.setHeader("content-type", "application/json"); res.end('{"t":1,"agents":[]}'); return; }
    if (req.url === "/bytes") { res.end(BYTES); return; }
    if (req.url === "/world/stream") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      // (CRLF line ends, and an event split across two writes: both as a server may send them)
      res.write('data: {"now":1,"world":{"t":1}}\r\n\r\n');
      res.write('data: {"now":2,');
      setTimeout(() => res.write('"world":{"t":2}}\r\n\r\nevent: ping\ndata:\n\n'), 50);
      return;   // (held open: only a close from the page ends it)
    }
    res.statusCode = 404; res.end();
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => { server.closeAllConnections(); server.close(); });

/** The helper, started as the page starts it, with every line it writes kept in order. */
function helper(): { child: ChildProcessWithoutNullStreams; seen: any[]; until: (f: (seen: any[]) => boolean) => Promise<void>; ask: (o: object) => void } {
  const child = spawn(process.execPath, ["-e", SOURCE, url]);
  const seen: any[] = [];
  let buf = "";
  child.stdout.on("data", (c) => { buf += c; let at; while ((at = buf.indexOf("\n")) >= 0) { seen.push(JSON.parse(buf.slice(0, at))); buf = buf.slice(at + 1); } });
  const until = (f: (s: any[]) => boolean) => new Promise<void>((ok, no) => {
    const t0 = Date.now();
    const look = () => (f(seen) ? ok() : Date.now() - t0 > 8000 ? no(new Error(`never: ${JSON.stringify(seen)}`)) : setTimeout(look, 20));
    look();
  });
  return { child, seen, until, ask: (o) => child.stdin.write(JSON.stringify(o) + "\n") };
}

describe("the installed app's helper process", () => {
  it("says it is ready first, then answers a read as text and a binary read as base64, each by its id", async () => {
    const h = helper();
    try {
      await h.until((s) => s.length >= 1);
      expect(h.seen[0].ready).toBe(true);
      expect("web" in h.seen[0]).toBe(true);
      h.ask({ id: 1, op: "get", path: "/world" });
      h.ask({ id: 2, op: "get", path: "/bytes", binary: true });
      h.ask({ id: 3, op: "get", path: "/none" });
      await h.until((s) => [1, 2, 3].every((id) => s.some((m) => m.id === id)));
      const by = (id: number) => h.seen.find((m) => m.id === id);
      expect(by(1)).toEqual({ id: 1, status: 200, body: '{"t":1,"agents":[]}' });
      expect(Buffer.from(by(2).body, "base64").equals(BYTES)).toBe(true);
      expect(by(3).status).toBe(404);
    } finally { h.child.kill(); }
  });

  it("streams each server-sent event as one line, CRLF and split writes included, and a close ends it", async () => {
    const h = helper();
    try {
      h.ask({ id: 7, op: "stream", path: "/world/stream" });
      await h.until((s) => s.filter((m) => m.id === 7 && m.event).length >= 3);
      const events = h.seen.filter((m) => m.id === 7 && m.event);
      expect(events.map((m) => m.event)).toEqual(["message", "message", "ping"]);
      expect(JSON.parse(events[0].data)).toEqual({ now: 1, world: { t: 1 } });
      expect(JSON.parse(events[1].data)).toEqual({ now: 2, world: { t: 2 } });
      h.ask({ id: 7, op: "close" });
      await h.until((s) => s.some((m) => m.id === 7 && m.end));
      expect(h.seen.some((m) => m.id === 7 && m.error)).toBe(false);
    } finally { h.child.kill(); }
  });

  it("a server that isn't there is an error on that ask, not a dead helper", async () => {
    const h = helper();
    try {
      h.ask({ id: 9, op: "get", path: "/world" });
      await h.until((s) => s.some((m) => m.id === 9));
      expect(h.seen.find((m) => m.id === 9).status).toBe(200);
      // (an absolute port nobody listens on, through a second helper pointed there)
      const dead = spawn(process.execPath, ["-e", SOURCE, "http://127.0.0.1:9"]);
      const lines: any[] = [];
      dead.stdout.on("data", (c) => String(c).split("\n").filter(Boolean).forEach((l) => lines.push(JSON.parse(l))));
      dead.stdin.write(JSON.stringify({ id: 1, op: "get", path: "/world" }) + "\n");
      await new Promise<void>((ok, no) => { const t0 = Date.now(); const look = () => (lines.some((m) => m.id === 1) ? ok() : Date.now() - t0 > 8000 ? no(new Error("no answer")) : setTimeout(look, 20)); look(); });
      expect(lines.find((m) => m.id === 1).error).toBeTruthy();
      dead.kill();
    } finally { h.child.kill(); }
  });

  it("ends by itself when stdin closes (the window gone), a stream still open included", async () => {
    const h = helper();
    h.ask({ id: 5, op: "stream", path: "/world/stream" });
    await h.until((s) => s.some((m) => m.id === 5 && m.event));
    const code = await new Promise<number | null>((ok) => { h.child.on("exit", ok); h.child.stdin.end(); });
    expect(code).toBe(0);
  });
});
