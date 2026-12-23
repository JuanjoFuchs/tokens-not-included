// THE COLONY ON ANOTHER DEVICE OF YOUR OWN NETWORK, TO LOOK AT ONLY (src/server/lan.ts). The server binds 127.0.0.1;
// `TNI_LAN` adds one listener on one address, which answers only with the token, only to read, only the page and what it
// draws from, and only to its own name. Each refusal is held here, and that the routes are reached through it alone.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LAN_COOKIE, lanAddress, lanAnswer, lanToken, MAY_READ } from "../src/server/lan";

const TOKEN = "t".repeat(32), OWN = "192.0.2.20:8790";
const ask = (path: string, o: { method?: string; t?: string | null; cookie?: string; host?: string } = {}) => {
  const [p, q = ""] = path.split("?"), query = new URLSearchParams(q);
  if (o.t !== null && o.t !== undefined) query.set("t", o.t);
  return lanAnswer({ method: o.method ?? "GET", path: p, query, host: o.host ?? OWN, cookie: o.cookie }, TOKEN, OWN);
};
const held = { cookie: `other=1; ${LAN_COOKIE}=${TOKEN}` };

describe("TNI_LAN: which address", () => {
  it("unset, none; one IPv4 address of this machine", () => {
    expect(lanAddress({})).toBeNull();
    expect(lanAddress({ TNI_LAN: "  " })).toBeNull();
    expect(lanAddress({ TNI_LAN: " 192.0.2.20 " })).toBe("192.0.2.20");
  });
  it("never every address, loopback, a name or anything else", () => {
    for (const bad of ["0.0.0.0", "127.0.0.1", "127.9.9.9", "localhost", "on", "::", "192.0.2", "192.0.2.20:80"]) expect(() => lanAddress({ TNI_LAN: bad }), bad).toThrow(/TNI_LAN/);
  });
});

describe("the token", () => {
  it("is made the first time, long and random, and read back the same after", () => {
    const file = join(mkdtempSync(join(tmpdir(), "tni-lan-")), "state", "tni-lan-token");
    const a = lanToken(file);
    expect(a).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(lanToken(file)).toBe(a);
    expect(readFileSync(file, "utf8").trim()).toBe(a);
    expect(lanToken(join(mkdtempSync(join(tmpdir(), "tni-lan-")), "tni-lan-token"))).not.toBe(a);
  });
  it("a file that holds too little is refused, never used", () => {
    const file = join(mkdtempSync(join(tmpdir(), "tni-lan-")), "tni-lan-token");
    for (const bad of ["", "short", "has spaces in it, and is long enough otherwise"]) { writeFileSync(file, bad); expect(() => lanToken(file), bad).toThrow(/token/); }
  });
});

describe("what the second listener answers", () => {
  it("with the token in the link: the page, and the cookie that carries it from then on", () => {
    const a = ask("/", { t: TOKEN });
    expect(a).toMatchObject({ go: true });
    expect(a.go && a.setCookie).toBe(`${LAN_COOKIE}=${TOKEN}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000`);
  });
  it("with the cookie: what the page draws from, and no new cookie", () => {
    for (const p of [...MAY_READ.exact, "/art/room-sleep.webp", "/cast/char-vega.webp", "/cast/hd/vega/acts-0.webp", "/fonts/a.woff2", "/heat?agent=x", "/world/stream?since=3"]) {
      expect(ask(p, held), p).toEqual({ go: true, setCookie: null });
    }
    expect(ask("/world", { ...held, method: "HEAD" })).toMatchObject({ go: true });
  });
  it("without the token, or with a wrong one, or one a character short: 403, whatever is asked", () => {
    for (const p of ["/", "/world", "/art/room-sleep.webp", "/text?lane=x"]) {
      expect(ask(p), p).toMatchObject({ go: false, status: 403 });
      expect(ask(p, { t: "x".repeat(32) }), p).toMatchObject({ go: false, status: 403 });
      expect(ask(p, { t: TOKEN.slice(1) }), p).toMatchObject({ go: false, status: 403 });
      expect(ask(p, { t: "" }), p).toMatchObject({ go: false, status: 403 });
      expect(ask(p, { cookie: `${LAN_COOKIE}=nope` }), p).toMatchObject({ go: false, status: 403 });
    }
  });
  it("never the text of a file an agent works on, the kept pictures, or the documents that are for checks", () => {
    for (const p of ["/text?lane=x", "/frames", "/frames?image=1&t=1", "/state", "/agents", "/both", "/follow", "/voice", "/fixtures/agents/a.json", "/package.json", "/art/../../secrets", "/cast/..%2f..", "/world?agents=a", "/world?contract=a"]) {
      expect(ask(p, held), p).toMatchObject({ go: false, status: 403 });
    }
  });
  it("only reads: any other method is refused, and a page's own POST of its frames is answered and dropped", () => {
    for (const method of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS"]) expect(ask("/world", { ...held, method }), method).toMatchObject({ go: false, status: 405 });
    expect(ask("/frames", { ...held, method: "POST" })).toEqual({ go: false, status: 204, body: "" });
    expect(ask("/frames", { method: "POST" })).toMatchObject({ go: false, status: 403 });
  });
  it("only to its own name: another Host is refused before the token is looked at", () => {
    for (const host of ["127.0.0.1:8790", "evil.example:8790", "192.0.2.20", "192.0.2.21:8790"]) expect(ask("/", { t: TOKEN, host }), host).toEqual({ go: false, status: 403, body: "refused: this listener answers only to its own address\n" });
    expect(lanAnswer({ method: "GET", path: "/", query: new URLSearchParams({ t: TOKEN }), host: undefined, cookie: undefined }, TOKEN, OWN)).toMatchObject({ go: false, status: 403 });
  });
});

describe("main.ts: the first listener stays on 127.0.0.1, and the routes are reached from the network through the gate alone", () => {
  const main = readFileSync(join(__dirname, "..", "src", "server", "main.ts"), "utf8");
  const lan = readFileSync(join(__dirname, "..", "src", "server", "lan.ts"), "utf8");
  it("main.ts: its one listener on 127.0.0.1, and the second asked for only with TNI_LAN, never on a demo", () => {
    expect([...main.matchAll(/\.listen\(/g)]).toHaveLength(1);
    expect(main).toContain('server.listen(port, "127.0.0.1", () => {');
    expect(main).toContain("const LAN = DEMO ? null : ");
    expect(main).toContain('if (LAN) lanListener(server, LAN, bound, join(dirname(agentStatePath()), "tni-lan-token"), console.error, (own) => hosts.add(own));');
    expect([...main.matchAll(/lanListener\(/g)]).toHaveLength(1);
  });
  it("lan.ts: on that address alone, a request reaches the routes only once lanAnswer says go, and the token is never said", () => {
    expect(lan).toContain("lan.listen(port, address, () => {");
    expect([...lan.matchAll(/\.listen\(/g)]).toHaveLength(1);
    expect(lan).toMatch(/const a = lanAnswer\(\{ method: req\.method, path: asked\.path, query: asked\.url\.searchParams, host: req\.headers\.host, cookie: req\.headers\.cookie \}, token, own\);\r?\n    if \(!a\.go\) \{[^\n]*return; \}\r?\n    if \(a\.setCookie\) res\.setHeader\("Set-Cookie", a\.setCookie\);\r?\n    inner\.emit\("request", req, res\);/);
    expect([...lan.matchAll(/inner\.emit\(/g)]).toHaveLength(1);
    expect(lan).not.toMatch(/log\([^\n]*\$\{token\}/);
  });
});
