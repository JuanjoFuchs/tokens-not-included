// THE INSTALLED APP'S ONE ROAD TO THE SERVER: a Claude desktop artifact is served from another origin and can't reach
// 127.0.0.1, but it may run a program. So one long-lived process carries every ask, never one process per ask (a spawn
// costs far more than a read): a JSON line in on stdin, JSON lines out on stdout, each tagged with the ask's id.
//   {id, op: "get", path, binary?}  ->  {id, status, body} (body as text, or base64 when binary)
//   {id, op: "stream", path}        ->  {id, status}, then {id, event, data} per server-sent event, then {id, end: true}
//   {id, op: "close"}               ->  the stream with that id stops, and ends
// Its first line says where the installed package's art is, so the page reads the art from disk: {ready: true, web}.
// Started as `node -e <this file> <server url>`; stdin closing (the window gone) ends it.
"use strict";
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const readline = require("node:readline");

const base = (process.argv[1] || "http://127.0.0.1:8795").replace(/\/+$/, "");
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const failed = (e) => String((e && e.message) || e);

// (the global npm folder from the environment first: asking npm itself starts a shell and npm, so only when that misses)
function webRoot() {
  const has = (dir) => dir && existsSync(join(dir, "art", "colony.json"));
  const fromEnv = process.env.APPDATA ? join(process.env.APPDATA, "npm", "node_modules", "tokens-not-included", "web") : null;
  if (has(fromEnv)) return fromEnv;
  try {
    const root = require("node:child_process").execSync("npm root -g", { encoding: "utf8", windowsHide: true, timeout: 15000 }).trim();
    const dir = join(root, "tokens-not-included", "web");
    if (has(dir)) return dir;
  } catch { /* no npm on PATH: the page says the art wasn't found */ }
  return null;
}

async function get(id, path, binary) {
  try {
    const r = await fetch(base + path, { cache: "no-store" });
    const body = binary ? Buffer.from(await r.arrayBuffer()).toString("base64") : await r.text();
    out({ id, status: r.status, body });
  } catch (e) { out({ id, error: failed(e) }); }
}

const streams = new Map();
async function stream(id, path) {
  const ac = new AbortController();
  streams.set(id, ac);
  try {
    const r = await fetch(base + path, { signal: ac.signal, headers: { accept: "text/event-stream" } });
    out({ id, status: r.status });
    const dec = new TextDecoder();
    let buf = "";
    for await (const chunk of r.body) {
      // (a \r\n split across two chunks joins here before the split, since the whole buffer is normalized each time)
      buf = (buf + dec.decode(chunk, { stream: true })).replace(/\r\n/g, "\n");
      let at;
      while ((at = buf.indexOf("\n\n")) >= 0) {
        const lines = buf.slice(0, at).split("\n");
        buf = buf.slice(at + 2);
        const data = lines.filter((l) => l.startsWith("data:")).map((l) => l.slice(5).replace(/^ /, "")).join("\n");
        const named = lines.find((l) => l.startsWith("event:"));
        if (data || named) out({ id, event: named ? named.slice(6).trim() : "message", data });
      }
    }
    out({ id, end: true });
  } catch (e) { out(ac.signal.aborted ? { id, end: true } : { id, error: failed(e) }); }
  finally { streams.delete(id); }
}

out({ ready: true, web: webRoot() });
const lines = readline.createInterface({ input: process.stdin });
lines.on("line", (line) => {
  let ask;
  try { ask = JSON.parse(line); } catch { return; }
  if (ask.op === "get") void get(ask.id, ask.path, !!ask.binary);
  else if (ask.op === "stream") void stream(ask.id, ask.path);
  else if (ask.op === "close") streams.get(ask.id)?.abort();
});
lines.on("close", () => process.exit(0));
