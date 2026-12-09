// THE PAGE'S FILES: index.html, app.js, the art and the cast, from one root, never outside it. The answer is decided here,
// by a pure-ish `fileAnswer` the tests call with no network (tests/no-network.ts), and `sendFile` only writes it.
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { gzip } from "node:zlib";

// (a font by its own type: a browser takes one for a page's own text only when it is answered as a font)
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".webp": "image/webp", ".map": "application/json", ".woff2": "font/woff2" };

/** What to answer for `path` under `root`: a status, its headers, and the body as a file to stream or bytes. */
export interface FileAnswer { status: number; headers: Record<string, string>; file?: string; bytes?: Buffer }

// TEXT GOES GZIP'D (the app.js card, cold_boot.py --phone: app.js 1230 KB in at 6.71 s as shipped, 164 KB in at
// 1.21 s minified and gzip'd; the first agent 23.0 -> 17.0 s). The image formats are compressed already, so only these.
const ZIPPED = new Set([".html", ".js", ".json", ".map"]);
/** each file's gzip, made once per version of it (its mtime and size): a rebuild is zipped again, a repeat ask isn't, and
 *  asks that come while it's being made wait for that one (no second zip of the same version). Off the event
 *  loop's thread (zlib's own pool): a level-9 zip of the 3 MB sourcemap held every other answer while it ran. */
const zips = new Map<string, { version: string; bytes: Promise<Buffer> }>();
const gzipAsync = promisify(gzip);
export type Zip = (data: Buffer) => Promise<Buffer>;

function gzipOf(file: string, version: string, zip: Zip): Promise<Buffer> {
  const kept = zips.get(file);
  if (kept && kept.version === version) return kept.bytes;
  const bytes = zip(readFileSync(file));
  zips.set(file, { version, bytes });
  bytes.catch(() => { if (zips.get(file)?.bytes === bytes) zips.delete(file); });   // (a failed zip is tried again next ask)
  return bytes;
}

/** Whether a client's Accept-Encoding takes gzip: listed with a q above 0, or `*` above 0 with gzip not listed (RFC 9110
 *  12.5.3: "gzip;q=0" means never). */
export function takesGzip(acceptEncoding: string | undefined): boolean {
  const q = new Map<string, number>();
  for (const part of (acceptEncoding ?? "").split(",")) {
    const [name, ...params] = part.trim().toLowerCase().split(";").map((s) => s.trim());
    if (!name) continue;
    const qp = params.find((p) => p.startsWith("q="));
    q.set(name, qp ? Number(qp.slice(2)) || 0 : 1);
  }
  return (q.get("gzip") ?? q.get("*") ?? 0) > 0;
}

/** Whether an If-None-Match names `tag`: in its list, weak (`W/`) or strong, or `*` (RFC 9110 13.1.2, weak comparison). */
export function holds(ifNoneMatch: string | undefined, tag: string): boolean {
  if (!ifNoneMatch) return false;
  return ifNoneMatch.split(",").map((t) => t.trim().replace(/^W\//, "")).some((t) => t === "*" || t === tag);
}

// A SECOND BOOT COSTS ROUND TRIPS, NOT BYTES (the app.js card): `no-cache` with no validator had a browser ask again
// and take the whole file again. Each answer's ETag is its file's version (mtime and size, the gzip's own key) and its
// encoding, so the gzip and the plain file never share one; a client holding that version gets a 304 and no body.
export async function fileAnswer(root: string, path: string, acceptEncoding: string | undefined, zip: Zip = (d) => gzipAsync(d, { level: 9 }),
                                 ifNoneMatch?: string): Promise<FileAnswer> {
  const file = resolve(root, "." + path);
  if (file !== root && !file.startsWith(root + sep)) return { status: 403, headers: {} };
  if (!existsSync(file)) return { status: 404, headers: {} };
  const st = statSync(file);
  if (!st.isFile()) return { status: 404, headers: {} };
  const version = `${st.mtimeMs}-${st.size}`, zipped = ZIPPED.has(extname(file)) && takesGzip(acceptEncoding);
  const headers: Record<string, string> = { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": "no-cache",
                                            ETag: `"${st.mtimeMs.toString(36)}-${st.size.toString(36)}${zipped ? "-gz" : ""}"` };
  if (ZIPPED.has(extname(file))) headers.Vary = "Accept-Encoding";
  if (holds(ifNoneMatch, headers.ETag)) return { status: 304, headers };
  if (!zipped) return { status: 200, headers, file };
  return { status: 200, headers: { ...headers, "Content-Encoding": "gzip" }, bytes: await gzipOf(file, version, zip) };
}

// THE PAGE ASKS FOR THE HD SPRITES THIS COPY HAS, NO OTHERS: web/cast/hd is an upgrade the page draws on zoom, and a copy
// may carry it for some characters only (its size: the package ships a starter cast of four in HD, JJ "I would start with
// four", and every other character at its base sheets, which draw it whole). The cast's colony.json lists which characters
// have HD strips, so the server answers it with that list cut to the ones whose folder is here (`have`): all of them in a
// clone, four in the package, none in a copy without the folder.
export function castWithHd(text: string, have: (name: string) => boolean): string {
  const cast = JSON.parse(text);
  return JSON.stringify({ ...cast, hd: (Array.isArray(cast.hd) ? cast.hd : []).filter((n: unknown) => typeof n === "string" && have(n)) });
}

export async function sendFile(req: IncomingMessage, res: ServerResponse, root: string, path: string, zip?: Zip): Promise<void> {
  let a: FileAnswer;
  // (a file gone between its stat and its read, or a zip that failed: a 500 for this ask, never a rejection the server dies of)
  try { a = await fileAnswer(root, path, req.headers["accept-encoding"] as string | undefined, zip, req.headers["if-none-match"] as string | undefined); }
  catch { if (!res.headersSent) res.writeHead(500).end(); return; }
  res.writeHead(a.status, a.headers);
  if (a.bytes) res.end(a.bytes);
  else if (a.file) streamFile(a.file, res);
  else res.end();
}

/** `file` streamed into the answer. A read that fails after the answer's head has gone (the file removed or replaced
 *  between its stat and its read, a rebuild under a request) cuts the answer: a stream's error nobody listens for is
 *  thrown, and that ends the process. CUT, never ended: an answer ended there would reach the browser as a whole one,
 *  short but valid, and be kept under its ETag; a connection dropped before its length is one the browser asks for again.
 *  (`open`: how the file is opened, a stand-in in the tests.) */
export function streamFile(file: string, res: ServerResponse, open: (file: string) => NodeJS.ReadableStream = createReadStream): void {
  open(file).on("error", () => res.destroy()).pipe(res);
}
