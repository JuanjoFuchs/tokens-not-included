// THE COLONY ON ANOTHER DEVICE OF YOUR OWN NETWORK, TO LOOK AT ONLY (the project owner: "Give me the link to open TNI on
// my phone. I'm on the Wi-Fi network."). The server binds 127.0.0.1 and that stays its rule. `TNI_LAN=<address>` adds a
// second listener on that one address of this machine, the same port, with three limits the first has no need of:
//   - A TOKEN. Every request carries it: in the link once (`?t=`), then as a cookie the first answer sets, since the
//     page's own requests are plain paths. Without it, 403 and nothing else. It is a long random value kept in a file
//     beside the agent state, made at the first start that needs it; it is in no document and is never logged.
//   - READ ONLY, AND THE PAGE ALONE: GET of the page, its art, and the documents it draws from (`MAY_READ`). Never the
//     text of a file an agent is working on (/text), never the kept pictures (/frames), never the documents that are for
//     checks. A page's own POST of its frames is answered and dropped.
//   - ITS OWN NAME: the request's Host is that address and port, as the first listener answers only to its own.
// The network still sees everything in the clear: this is http, so anyone listening on that network can read what the page
// reads, the token with it. It is for a network that is yours.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { isIPv4 } from "node:net";
import { dirname } from "node:path";
import { guarded, target } from "./request.js";

/** `TNI_LAN`: unset, no second listener; else the one IPv4 address of this machine to listen on. Never every address
 *  (0.0.0.0), never loopback (the first listener's), never a name: anything else is refused at start. */
export function lanAddress(env: Record<string, string | undefined> = process.env): string | null {
  const v = (env.TNI_LAN ?? "").trim();
  if (v === "") return null;
  if (!isIPv4(v) || v === "0.0.0.0" || v.startsWith("127.")) throw new Error(`TNI_LAN is "${env.TNI_LAN}": it takes one IPv4 address of this machine on your own network, not every address and not loopback`);
  return v;
}

/** The token in `file`, made (192 random bits, url-safe) the first time. A file there that holds too little is refused,
 *  never topped up: a short token is no token. */
export function lanToken(file: string): string {
  if (existsSync(file)) {
    const t = readFileSync(file, "utf8").trim();
    if (!/^[A-Za-z0-9_-]{32,}$/.test(t)) throw new Error(`${file} doesn't hold a token of at least 32 url-safe characters; delete it to have one made`);
    return t;
  }
  const t = randomBytes(24).toString("base64url");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${t}\n`, { mode: 0o600 });
  return t;
}

/** What the second listener may read: the page, its art, and the documents it draws from; a path under a folder by its
 *  prefix. Nothing with a `..` in it, whatever it starts with. */
export const MAY_READ = { exact: ["/", "/index.html", "/app.js", "/app.js.map", "/build", "/world", "/world/stream", "/power", "/heat"], under: ["/art/", "/cast/", "/fonts/"] } as const;
const mayRead = (path: string) => !path.includes("..") && ((MAY_READ.exact as readonly string[]).includes(path) || MAY_READ.under.some((p) => path.startsWith(p)));

const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
export const LAN_COOKIE = "tni_lan";
const cookieOf = (header: string | undefined) => {
  for (const part of (header ?? "").split(";")) { const [k, ...v] = part.trim().split("="); if (k === LAN_COOKIE) return v.join("="); }
  return null;
};

/** THE SECOND LISTENER: on `address`, the port `inner` is bound to, in front of `inner`'s own routes. A request it lets
 *  through (`lanAnswer`) is handed to `inner` as one of its own; any other is answered here and never reaches a route.
 *  `allow`: told this listener's name, so `inner`'s own check of who may ask knows it. What it says at its start names
 *  the token's file, never the token: the link with it is the file's to give, not a log's. */
export function lanListener(inner: Server, address: string, port: number, tokenFile: string, log: (line: string) => void, allow: (own: string) => void): Server {
  const token = lanToken(tokenFile), own = `${address}:${port}`;
  const lan = createServer(guarded("tni lan", (req, res) => {
    const asked = target(req.url);
    if (!asked) { res.writeHead(400, { "Content-Type": "text/plain" }).end("bad request: the path can't be read\n"); return; }
    const a = lanAnswer({ method: req.method, path: asked.path, query: asked.url.searchParams, host: req.headers.host, cookie: req.headers.cookie }, token, own);
    if (!a.go) { res.writeHead(a.status, { "Content-Type": "text/plain", "Cache-Control": "no-store", Connection: "close" }).end(a.body); return; }
    if (a.setCookie) res.setHeader("Set-Cookie", a.setCookie);
    inner.emit("request", req, res);
  }, log));
  lan.on("error", (e) => log(`tni: no listener on ${own}: ${(e as Error).message}`));
  lan.listen(port, address, () => { allow(own); log(`tni: also listening on ${own}, read only, for a link with the token in ${tokenFile}`); });
  return lan;
}

export type LanAnswer =
  | { go: true; setCookie: string | null }      // answer it as the first listener would
  | { go: false; status: number; body: string };
/** WHETHER THE SECOND LISTENER ANSWERS A REQUEST, in this order: its Host is this listener's own; it carries the token (the
 *  link's `t`, or the cookie); it is a GET or HEAD of something in `MAY_READ`. A page's POST of its frames is answered 204
 *  and dropped. The token in the link sets the cookie. A fixture's world (`?agents=`, `?contract=`) is not the live one
 *  and is not served here. */
export function lanAnswer(r: { method: string | undefined; path: string; query: URLSearchParams; host: string | undefined; cookie: string | undefined }, token: string, own: string): LanAnswer {
  if ((r.host ?? "").toLowerCase() !== own) return { go: false, status: 403, body: "refused: this listener answers only to its own address\n" };
  const linked = r.query.get("t"), held = cookieOf(r.cookie);
  if (!((linked !== null && same(linked, token)) || (held !== null && same(held, token)))) return { go: false, status: 403, body: "refused: this link needs its token\n" };
  if (r.method === "POST" && r.path === "/frames") return { go: false, status: 204, body: "" };
  if (r.method !== "GET" && r.method !== "HEAD") return { go: false, status: 405, body: "refused: this listener only reads\n" };
  if (!mayRead(r.path) || r.query.has("agents") || r.query.has("contract")) return { go: false, status: 403, body: "refused: not served on this listener\n" };
  return { go: true, setCookie: linked !== null ? `${LAN_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000` : null };
}
