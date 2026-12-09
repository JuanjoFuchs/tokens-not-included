// THE REAL SERVER GZIPS THE PAGE FOR A CLIENT THAT TAKES IT (found reading serve-small: main.ts's wiring was untested;
// a server that handed sendFile no request headers would serve everything plain and every fast test would stay green). The
// built server, started with --demo (nothing live read, no gatherer), its web/ a throwaway one holding a known app.js.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { get, request } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
mkdirSync(join(REPO, ".vitest", "tmp"), { recursive: true });
const root = mkdtempSync(join(REPO, ".vitest", "tmp", "gzip-")), dist = join(root, "dist"), tniDir = join(root, "tni");
const js = "export const page = " + JSON.stringify("colony ".repeat(4000)) + ";\n";
const procs: ChildProcess[] = [];
let url = "", err = "";
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const fetch = (path: string, enc?: string): Promise<{ headers: Record<string, unknown>; body: Buffer }> => new Promise((ok, no) =>
  get(`${url}${path}`, { headers: enc ? { "Accept-Encoding": enc } : {} }, (r) => {
    const parts: Buffer[] = [];
    r.on("data", (c) => parts.push(c)).on("end", () => ok({ headers: r.headers, body: Buffer.concat(parts) }));
  }).on("error", no));

beforeAll(async () => {
  const built = spawnSync(process.execPath, [join("scripts", "build.mjs"), "--outdir", dist], { encoding: "utf8", cwd: REPO });
  if (built.status !== 0) throw new Error(built.stderr);
  // (main.js alone, so no gatherer beside it; its web/ is <its folder>/../web)
  mkdirSync(tniDir); copyFileSync(join(dist, "main.js"), join(tniDir, "main.js"));
  mkdirSync(join(root, "web")); writeFileSync(join(root, "web", "app.js"), js);
  // (a cast that lists two characters as HD and has the folder of one, as the package ships its starter cast)
  mkdirSync(join(root, "web", "cast", "hd", "vega"), { recursive: true });
  writeFileSync(join(root, "web", "cast", "colony.json"), JSON.stringify({ characters: ["vega", "deneb"], hd: ["vega", "deneb"] }));
  const sysroot = process.env.SystemRoot ?? "C:\\Windows";
  const p = spawn(process.execPath, [join(tniDir, "main.js"), "--port", "0", "--demo"], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    env: { TNI_AGENT_STATE: join(root, "state", "agents.json"), TNI_AGENTS_PORT: "1", TNI_CLAUDE_DIRS: join(root, "claude"),
      PATH: `${sysroot}\\System32`, SystemRoot: sysroot, USERPROFILE: root, HOME: root } });
  procs.push(p);
  p.stderr!.on("data", (b) => { err += String(b); });
  // (a server that ends before its URL line fails here with what it said, not on a wait that runs out)
  const first = await Promise.race([new Promise<string>((ok) => p.stdout!.once("data", (b) => ok(String(b)))), new Promise<null>((ok) => p.once("exit", () => ok(null)))]);
  if (first === null) throw new Error(`the built server ended before its URL line: ${err}`);
  url = /http:\/\/127\.0\.0\.1:\d+/.exec(first)![0];
}, 60_000);

afterAll(async () => {
  for (const p of procs) if (p.exitCode === null && p.signalCode === null) { p.kill(); await Promise.race([new Promise((ok) => p.once("exit", ok)), sleep(5000)]); }
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}, 60_000);

// WHO MAY ASK, AS THE BUILT SERVER WIRES IT (src/server/guard.ts): a Host other than its own name, as a DNS-rebinding page
// sends, is refused before any answer, the demo's included; another site's Origin too; its own name passes
const status = (path: string, headers: Record<string, string>, method = "GET"): Promise<number> => new Promise((ok, no) => {
  const u = new URL(`${url}${path}`);
  const r = request({ host: u.hostname, port: u.port, path: u.pathname, method, headers }, (res) => { res.resume(); ok(res.statusCode ?? 0); });
  r.on("error", no);
  r.end(method === "POST" ? "[]" : undefined);
});

// THE BUNDLE STARTS WHEREVER IT STANDS: here main.js alone in a folder, with no package.json beside it or above its web/.
// Its version, which a bug report asks for, is the one its build wrote into it (scripts/build.mjs); a server that read
// package.json at its start never reached its URL line from a folder like this one
describe("the built server, its bundle alone in a folder with no package.json near it", () => {
  it("starts, and its start line names the version of the package it was built from", () => {
    const version = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")).version as string;
    expect(existsSync(join(root, "package.json")) || existsSync(join(tniDir, "package.json"))).toBe(false);
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(err).toMatch(new RegExp(`tni: start \\S+Z pid \\d+ port 0, node up \\d+ ms, version ${version.replace(/\./g, "\\.")}\\n`));
  });
});

describe("the built server answers only to its own name", () => {
  it("a foreign Host gets 403 on the page and on /world; its own, 127.0.0.1 or localhost, gets through", async () => {
    const port = new URL(url).port;
    expect(await status("/index.html", { Host: `rebind.example.com:${port}` })).toBe(403);
    expect(await status("/world", { Host: `rebind.example.com:${port}` })).toBe(403);
    expect(await status("/app.js", { Host: `127.0.0.1:${port}` })).toBe(200);
    expect(await status("/app.js", { Host: `localhost:${port}` })).toBe(200);
  });
  it("a POST to /frames from another site's page gets 403; from its own page, through", async () => {
    const port = new URL(url).port;
    expect(await status("/frames", { Host: `127.0.0.1:${port}`, Origin: "https://some-site.example", "Content-Type": "text/plain" }, "POST")).toBe(403);
    expect(await status("/frames", { Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}`, "Content-Type": "text/plain" }, "POST")).toBe(204);
  });
});

describe("the built server, its cast with HD sprites for one character of two", () => {
  it("answers cast/colony.json with that one in the HD list, so the page asks for no other", async () => {
    const r = await fetch("/cast/colony.json");
    expect(JSON.parse(r.body.toString())).toEqual({ characters: ["vega", "deneb"], hd: ["vega"] });
  });
});

describe("the built server's page files", () => {
  it("app.js goes gzip'd to a client that takes it, and unzips to the file", async () => {
    const r = await fetch("/app.js", "gzip, deflate, br");
    expect(r.headers["content-encoding"]).toBe("gzip");
    expect(gunzipSync(r.body).toString()).toBe(js);
  });
  it("plain to one that doesn't, and to one that refuses it (gzip;q=0)", async () => {
    for (const enc of [undefined, "gzip;q=0, identity"]) {
      const r = await fetch("/app.js", enc);
      expect(r.headers["content-encoding"], String(enc)).toBeUndefined();
      expect(r.body.toString()).toBe(js);
    }
  });
});

// A TARGET THAT CAN'T BE READ (src/server/request.ts): thrown on at the top of the request handler, it ended the process, and
// any page in a browser can send one. The second ask of each case is the point: the server is still there to answer it.
describe("the built server, a path it can't read", () => {
  const status = (path: string): Promise<number> => new Promise((ok, no) => get(`${url}${path}`, (r) => { r.resume(); ok(r.statusCode ?? 0); }).on("error", no));
  it.each(["/%zz", "/art/%E0%A4%A"])("a broken escape (%s) answers 400, and the next request is still answered", async (bad) => {
    expect(await status(bad)).toBe(400);
    expect(await status("/app.js")).toBe(200);
  });
  it("a path of two slashes, a URL with no host to a careless reader, answers without ending it either", async () => {
    expect(await status("//")).not.toBe(0);
    expect(await status("/app.js")).toBe(200);
  });
});
