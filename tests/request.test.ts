// A REQUEST THAT CAN'T BE READ IS A 400, NEVER A THROW (src/server/request.ts): a path with a broken escape, or one that
// reads as a URL with no host, threw at the top of each server's request handler, and an error thrown there ends the
// process. Any page in a browser can send either. The reading here; the two servers answering 400 and living on, as real
// processes, is tests/slow/bad-path.test.ts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { guarded, target } from "../src/server/request";

describe("a request's target", () => {
  it("a plain path: its decoded path and its query", () => {
    const t = target("/world?agents=two-floors&peek=1")!;
    expect(t.path).toBe("/world");
    expect([t.url.searchParams.get("agents"), t.url.searchParams.has("peek")]).toEqual(["two-floors", true]);
  });
  it("an escaped path is decoded, as a file name with a space or an accent arrives", () => {
    expect(target("/cast/char%20one.webp")!.path).toBe("/cast/char one.webp");
    expect(target("/art/caf%C3%A9.webp")!.path).toBe("/art/café.webp");
  });
  it("no target at all is the root", () => {
    expect(target(undefined)!.path).toBe("/");
  });
  it("a broken escape can't be read: null, not a throw", () => {
    for (const bad of ["/%zz", "/%", "/art/%E0%A4%A", "/world%C3"]) expect(target(bad), bad).toBeNull();
  });
  it("a path that starts with two slashes stays a path: it names no host, and doesn't throw for having none", () => {
    expect(target("//")!.path).toBe("//");
    expect(target("//evil.example/world")!.path).toBe("//evil.example/world");
    expect(target("//evil.example/world")!.url.host).toBe("x");
  });
  it("anything that isn't a path (a whole URL, a bare star, nothing) can't be read", () => {
    for (const bad of ["http://evil.example/world", "*", "", "world"]) expect(target(bad), bad).toBeNull();
  });
  it("dot segments are resolved before any route or file sees them", () => {
    expect(target("/art/../../secret")!.path).toBe("/secret");
  });
});

// BOTH SERVERS READ THEIR TARGET HERE AND NOWHERE ELSE: a `new URL(req.url` or a decodeURIComponent left in an entry file is
// the throw back again, with every test above still green.
describe("the servers only apply it", () => {
  const src = (f: string) => readFileSync(join(__dirname, "..", "src", "server", f), "utf8");
  for (const f of ["main.ts", "agents-main.ts"]) {
    it(`${f}: the target read by target(), a 400 when it can't be, before anything else of the request`, () => {
      const text = src(f);
      expect(text).toMatch(/createServer\(guarded\("tni(-agents)?", (async )?\(req, res\) => \{\r?\n(?:\s*\/\/[^\n]*\r?\n)*\s*const asked = target\(req\.url\);\r?\n\s*if \(!asked\) \{ res\.writeHead\(400, [^\n]*return; \}\r?\n\s*const \{ url, path \} = asked;/);
      expect(text).not.toMatch(/new URL\(req\.url/);
      expect(text).not.toMatch(/decodeURIComponent\(/);
    });
    it(`${f}: its one request handler runs through guarded, logging to stderr, and no other createServer is in the file`, () => {
      const text = src(f);
      expect([...text.matchAll(/createServer\(/g)]).toHaveLength(1);
      expect(text).toMatch(/createServer\(guarded\("tni(-agents)?", [\s\S]*?\r?\n\s*\}, console\.error\)\);/);
    });
  }
});

// A ROUTE THAT THROWS IS THAT REQUEST'S 500, NEVER THE SERVER'S END (`guarded`): on stand-ins for the request and the answer,
// no socket. A handler's throw and its rejection are both caught; what went wrong is logged once with who and what was asked.
describe("a guarded handler", () => {
  const req = (method = "GET", url = "/world") => ({ method, url }) as never;
  function res(sent = false) {
    const r = { headersSent: sent, status: 0, body: "", destroyed: false,
      writeHead(s: number) { r.status = s; r.headersSent = true; return r; }, end(b = "") { r.body = b; return r; }, destroy() { r.destroyed = true; } };
    return r;
  }
  const settled = () => new Promise((ok) => setImmediate(ok));

  it("a handler that answers is left alone: nothing logged, nothing added", async () => {
    const lines: string[] = [], r = res();
    guarded("tni", (_q, s) => { s.writeHead(200).end("ok"); }, (l) => lines.push(l))(req(), r as never);
    await settled();
    expect([r.status, r.body, lines]).toEqual([200, "ok", []]);
  });
  it("a throw before any answer: a 500, and one line naming the server, the request and the error", async () => {
    const lines: string[] = [], r = res();
    guarded("tni", () => { throw new Error("the floor gave way"); }, (l) => lines.push(l))(req("GET", "/world?peek=1"), r as never);
    expect(r.status).toBe(500);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^tni: request failed: GET \/world\?peek=1: Error: the floor gave way/);
  });
  it("an async handler's rejection is caught the same way, not left for the process", async () => {
    const lines: string[] = [], r = res();
    guarded("tni-agents", async () => { await settled(); throw new TypeError("no such station"); }, (l) => lines.push(l))(req("POST", "/frames"), r as never);
    expect(r.status).toBe(0);                    // (not yet: it fails after its first await)
    await settled(); await settled();
    expect(r.status).toBe(500);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^tni-agents: request failed: POST \/frames: TypeError: no such station/);
  });
  it("a failure after the answer has begun cuts it: no second head, the connection closed", async () => {
    const lines: string[] = [], r = res();
    guarded("tni", (_q, s) => { s.writeHead(200); throw new Error("mid-answer"); }, (l) => lines.push(l))(req(), r as never);
    expect([r.status, r.destroyed, lines.length]).toEqual([200, true, 1]);
  });
  it("something thrown that isn't an Error is still logged and answered", () => {
    const lines: string[] = [], r = res();
    guarded("tni", () => { throw "plain words"; }, (l) => lines.push(l))(req(), r as never);
    expect(r.status).toBe(500);
    expect(lines[0]).toBe("tni: request failed: GET /world: plain words");
  });
  it("an answer that can't be written (the connection gone) doesn't throw out of the guard", () => {
    const lines: string[] = [], r = res();
    r.writeHead = () => { throw new Error("socket closed"); };
    expect(() => guarded("tni", () => { throw new Error("first"); }, (l) => lines.push(l))(req(), r as never)).not.toThrow();
    expect(lines).toHaveLength(1);
  });
});
