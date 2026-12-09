// THE PAGE'S FILES GO OUT SMALL (the app.js change): on a phone-like link (150 ms, 1.6 Mbit/s, CPU 4x),
// cold_boot.py --phone, median of 3: app.js as shipped, unminified and uncompressed, 1230 KB, in at 6.71 s, the view at
// 17.27 s, the first agent at 23.01 s; minified 597 KB, 3.44 s; minified and gzip'd 164 KB, in at 1.21 s, the view at
// 11.25 s, the first agent at 17.00 s. The build minifies, and the server gzips a text file for a client that takes it.
// (`fileAnswer`, the server's decision, called with no network: tests/no-network.ts; the real server's wiring is
// the serve-gzip slow test's)
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable, Writable } from "node:stream";
import { castWithHd, fileAnswer, sendFile, streamFile, takesGzip, type Zip } from "../src/server/static";

const root = mkdtempSync(join(tmpdir(), "tni-static-"));
const js = "export const x = " + JSON.stringify("tokens ".repeat(2000)) + ";\n";
writeFileSync(join(root, "app.js"), js);
writeFileSync(join(root, "a.webp"), Buffer.from([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4]));
const GZIP = "gzip, deflate, br";
/** the body a client gets: the bytes as sent */
const sent = (a: Awaited<ReturnType<typeof fileAnswer>>) => a.bytes ?? (a.file ? readFileSync(a.file) : Buffer.alloc(0));
/** a zip that counts, and can be held until released */
function counting(): { zip: Zip; n: () => number; release: () => void } {
  let n = 0, release = () => {};
  const held = new Promise<void>((ok) => { release = ok; });
  return { zip: async (d) => { n++; await held; return gzipSync(d); }, n: () => n, release: () => release() };
}

describe("the page's files", () => {
  it("a text file goes gzip'd to a client that takes it, and unzips to the file", async () => {
    const a = await fileAnswer(root, "/app.js", GZIP);
    expect(a.status).toBe(200);
    expect(a.headers["Content-Encoding"]).toBe("gzip");
    expect(a.headers.Vary).toMatch(/Accept-Encoding/);
    expect(sent(a).length).toBeLessThan(js.length / 4);
    expect(gunzipSync(sent(a)).toString()).toBe(js);
  });
  it("plain to a client that doesn't", async () => {
    const a = await fileAnswer(root, "/app.js", undefined);
    expect(a.headers["Content-Encoding"]).toBeUndefined();
    expect(sent(a).toString()).toBe(js);
  });
  it("plain to a client that names gzip only to refuse it (gzip;q=0)", async () => {
    const a = await fileAnswer(root, "/app.js", "gzip;q=0");
    expect(a.headers["Content-Encoding"]).toBeUndefined();
    expect(sent(a).toString()).toBe(js);
  });
  it("an image never: webp is compressed already", async () => {
    const a = await fileAnswer(root, "/a.webp", GZIP);
    expect(a.headers["Content-Encoding"]).toBeUndefined();
    expect(sent(a)).toEqual(readFileSync(join(root, "a.webp")));
  });
  it("outside its root, 403; missing, 404", async () => {
    expect((await fileAnswer(root, "/../../windows/win.ini", GZIP)).status).toBe(403);
    expect((await fileAnswer(root, "/nope.js", GZIP)).status).toBe(404);
  });
});

describe("a file's gzip is made once per version of it", () => {
  it("a rebuild that changes only its time is zipped again", async () => {
    const f = join(mkdtempSync(join(root, "t-")), "a.js");
    writeFileSync(f, "const a = 'one';\n");
    const dir = f.slice(root.length).replace(/\\/g, "/").replace(/\/a\.js$/, "");
    await fileAnswer(root, `${dir}/a.js`, GZIP);
    writeFileSync(f, "const a = 'two';\n");                         // (the same size)
    const t = statSync(f).mtime; utimesSync(f, t, new Date(t.getTime() + 5000));
    expect(gunzipSync(sent(await fileAnswer(root, `${dir}/a.js`, GZIP))).toString()).toBe("const a = 'two';\n");
  });
  it("a rebuild that changes only its size is zipped again", async () => {
    const f = join(mkdtempSync(join(root, "s-")), "a.js");
    writeFileSync(f, "const a = 'one';\n");
    const dir = f.slice(root.length).replace(/\\/g, "/").replace(/\/a\.js$/, "");
    // (a whole second, set before the first ask and put back after: NTFS keeps sub-ms and utimes only ms, so a time
    // read back and put back still moves, and the test passed with the size ignored; a plant)
    const t = new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000);
    utimesSync(f, t, t);
    await fileAnswer(root, `${dir}/a.js`, GZIP);
    writeFileSync(f, "const a = 'three';\n");                       // (a different size, its time put back)
    utimesSync(f, t, t);
    expect(statSync(f).mtimeMs).toBe(t.getTime());
    expect(gunzipSync(sent(await fileAnswer(root, `${dir}/a.js`, GZIP))).toString()).toBe("const a = 'three';\n");
  });
  it("asks that come together while it's zipped wait for the one zip", async () => {
    const f = join(mkdtempSync(join(root, "c-")), "a.js");
    writeFileSync(f, js);
    const dir = f.slice(root.length).replace(/\\/g, "/").replace(/\/a\.js$/, "");
    const z = counting();
    const asks = [1, 2, 3].map(() => fileAnswer(root, `${dir}/a.js`, GZIP, z.zip));
    await new Promise((ok) => setTimeout(ok, 20));
    z.release();
    const answers = await Promise.all(asks);
    expect(z.n()).toBe(1);
    for (const a of answers) expect(gunzipSync(sent(a)).toString()).toBe(js);
  });
  it("a zip that rejects isn't kept: the next ask zips again and gets the bytes", async () => {
    const f = join(mkdtempSync(join(root, "r-")), "a.js");
    writeFileSync(f, js);
    const dir = f.slice(root.length).replace(/\\/g, "/").replace(/\/a\.js$/, "");
    let n = 0;
    const once: Zip = async (d) => { if (n++ === 0) throw new Error("zlib failed"); return gzipSync(d); };
    await expect(fileAnswer(root, `${dir}/a.js`, GZIP, once)).rejects.toThrow("zlib failed");
    const a = await fileAnswer(root, `${dir}/a.js`, GZIP, once);
    expect(n).toBe(2);
    expect(gunzipSync(sent(a)).toString()).toBe(js);
  });
});

describe("an answer that can't be made (the sendFile 500 path)", () => {
  /** a response that records what was written, and an ask that takes gzip */
  function exchange() {
    const out: { status?: number; body?: Buffer | string; ended: number } = { ended: 0 };
    const res = { headersSent: false,
      writeHead(s: number) { out.status = s; this.headersSent = true; return this; },
      end(b?: Buffer | string) { out.body = b; out.ended++; return this; } };
    const req = { headers: { "accept-encoding": GZIP } };
    return { out, req: req as unknown as IncomingMessage, res: res as unknown as ServerResponse };
  }
  it("a zip that fails is a 500 for that ask, ended, and never a rejection", async () => {
    const f = join(mkdtempSync(join(root, "f-")), "a.js");
    writeFileSync(f, js);
    const dir = f.slice(root.length).replace(/\\/g, "/").replace(/\/a\.js$/, "");
    const x = exchange();
    await expect(sendFile(x.req, x.res, root, `${dir}/a.js`, async () => { throw new Error("zlib failed"); })).resolves.toBeUndefined();
    expect(x.out).toEqual({ status: 500, body: undefined, ended: 1 });
    // (and the failed zip isn't kept: the next ask zips again and gets the file)
    const y = exchange();
    await sendFile(y.req, y.res, root, `${dir}/a.js`, async (d) => gzipSync(d));
    expect(y.out.status).toBe(200);
    expect(gunzipSync(y.out.body as Buffer).toString()).toBe(js);
  });
});

// A FILE GONE BETWEEN ITS STAT AND ITS READ (a rebuild replacing app.js under a request): the read stream's error, with
// nobody listening, is thrown and ends the process. The answer's head has gone by then, so the answer is cut.
describe("a file that can't be read once its answer has begun", () => {
  /** an answer to stream into, which records being cut */
  function answer() {
    const got: Buffer[] = [];
    const res = new Writable({ write(c, _e, cb) { got.push(c); cb(); } });
    return { res, got, cut: new Promise<void>((ok) => res.once("close", ok)) };
  }
  it("a file that isn't there any more cuts the answer, and throws nothing", async () => {
    const a = answer();
    streamFile(join(mkdtempSync(join(root, "gone-")), "app.js"), a.res as unknown as ServerResponse);
    await a.cut;
    expect(a.res.destroyed).toBe(true);
    expect(a.got).toEqual([]);
    // (cut, not ended: an ended answer is a whole one to the browser, kept under its ETag)
    expect(a.res.writableEnded).toBe(false);
  });
  it("a read that fails part-way cuts the answer where it stands: what was sent stays short of the file, and it is never ended as whole", async () => {
    const a = answer();
    // (a file that gives its first bytes, then fails: the disk's error, or the file replaced under the read)
    const failing = () => { const r = new Readable({ read() {} }); r.push("the first half"); setImmediate(() => r.destroy(new Error("EIO: read failed"))); return r; };
    streamFile("app.js", a.res as unknown as ServerResponse, failing);
    await a.cut;
    expect(Buffer.concat(a.got).toString()).toBe("the first half");
    expect([a.res.destroyed, a.res.writableEnded, a.res.writableFinished]).toEqual([true, false, false]);
  });
  it("a file that is there is streamed whole", async () => {
    const f = join(mkdtempSync(join(root, "there-")), "sheet.webp"), a = answer();
    writeFileSync(f, "the sheet's bytes");
    streamFile(f, a.res as unknown as ServerResponse);
    await new Promise((ok) => a.res.once("finish", ok));
    expect(Buffer.concat(a.got).toString()).toBe("the sheet's bytes");
  });
  it("sendFile streams through it, never by a pipe of its own", () => {
    const text = readFileSync(join(__dirname, "..", "src", "server", "static.ts"), "utf8");
    expect(text).toMatch(/else if \(a\.file\) streamFile\(a\.file, res\);/);
    // (the one way a file is opened for an answer is streamFile's own default; nothing in the file calls it directly)
    expect(text).toMatch(/open: \(file: string\) => NodeJS\.ReadableStream = createReadStream\): void \{\r?\n\s*open\(file\)\.on\("error", \(\) => res\.destroy\(\)\)\.pipe\(res\);/);
    expect([...text.matchAll(/createReadStream\(/g)]).toHaveLength(0);
  });
});

// A SECOND BOOT COSTS ROUND TRIPS, NOT BYTES (the app.js change): every file went `no-cache` with no validator, so a
// browser asked again and got the whole file again, app.js and every sheet. Each answer carries an ETag of its file's
// version (mtime and size, as the gzip is keyed) and its encoding; a client that already holds that version gets a 304.
describe("a file the client already holds", () => {
  /** a fresh file under the root, and its path as asked for */
  function fresh(name: string, body: string) {
    const f = join(mkdtempSync(join(root, "e-")), name);
    writeFileSync(f, body);
    return { f, path: f.slice(root.length).replace(/\\/g, "/") };
  }
  it("every answer carries an ETag: the same for the same version, apart for gzip and plain", async () => {
    const { path } = fresh("a.js", js);
    const [gz, gz2, plain] = [await fileAnswer(root, path, GZIP), await fileAnswer(root, path, GZIP), await fileAnswer(root, path, undefined)];
    expect(gz.headers.ETag).toMatch(/^"[^"]+"$/);
    expect(gz2.headers.ETag).toBe(gz.headers.ETag);
    expect(plain.headers.ETag).toMatch(/^"[^"]+"$/);
    expect(plain.headers.ETag).not.toBe(gz.headers.ETag);
    expect((await fileAnswer(root, "/a.webp", GZIP)).headers.ETag).toMatch(/^"[^"]+"$/);
  });
  it("asked again with that ETag: 304, its ETag, and no body", async () => {
    const { path } = fresh("a.js", js);
    const tag = (await fileAnswer(root, path, GZIP)).headers.ETag;
    const again = await fileAnswer(root, path, GZIP, undefined, tag);
    expect([again.status, again.headers.ETag, again.bytes, again.file]).toEqual([304, tag, undefined, undefined]);
    const img = (await fileAnswer(root, "/a.webp", GZIP)).headers.ETag;
    expect((await fileAnswer(root, "/a.webp", GZIP, undefined, img)).status).toBe(304);
  });
  it("in a list, weak or not, or *: still the one held", async () => {
    const { path } = fresh("a.js", js);
    const tag = (await fileAnswer(root, path, GZIP)).headers.ETag;
    for (const inm of [`"x", ${tag}`, `W/${tag}`, "*"]) expect((await fileAnswer(root, path, GZIP, undefined, inm)).status, inm).toBe(304);
  });
  it("a rebuild, or the other encoding's tag: the whole file again", async () => {
    const { f, path } = fresh("a.js", "const a = 'one';\n");
    const tag = (await fileAnswer(root, path, GZIP)).headers.ETag;
    expect((await fileAnswer(root, path, undefined, undefined, tag)).status).toBe(200);     // (plain asked, gzip held)
    writeFileSync(f, "const a = 'two, longer';\n");
    const after = await fileAnswer(root, path, GZIP, undefined, tag);
    expect(after.status).toBe(200);
    expect(gunzipSync(sent(after)).toString()).toBe("const a = 'two, longer';\n");
  });
  it("the server passes the ask's If-None-Match on (sendFile)", async () => {
    const { path } = fresh("a.js", js);
    const tag = (await fileAnswer(root, path, GZIP)).headers.ETag;
    const out: { status?: number; body?: Buffer | string } = {};
    const res = { headersSent: false, writeHead(s: number) { out.status = s; return this; }, end(b?: Buffer | string) { out.body = b; return this; } };
    await sendFile({ headers: { "accept-encoding": GZIP, "if-none-match": tag } } as unknown as IncomingMessage, res as unknown as ServerResponse, root, path);
    expect([out.status, out.body]).toEqual([304, undefined]);
  });
});

describe("which clients take gzip (Accept-Encoding, with its q values)", () => {
  it.each([
    ["gzip, deflate, br", true],
    ["br;q=1.0, gzip;q=0.8, *;q=0.1", true],
    ["gzip;q=0", false],
    ["gzip;q=0, identity", false],
    ["identity", false],
    ["*", true],
    ["*;q=0", false],
    ["gzip;q=0, *", false],
    ["", false],
  ])("%s -> %s", (header, yes) => expect(takesGzip(header)).toBe(yes));
  it("none at all: plain", () => expect(takesGzip(undefined)).toBe(false));
});

describe("the cast's HD list, as a copy answers it", () => {
  const text = JSON.stringify({ characters: ["vega", "rigel", "deneb"], hd: ["vega", "rigel", "deneb"], keep_magenta: ["vega"] });
  it("is the listed characters whose HD sprites the copy has, in the list's order, everything else as it is", () => {
    expect(JSON.parse(castWithHd(text, (n) => n !== "rigel"))).toEqual({ characters: ["vega", "rigel", "deneb"], hd: ["vega", "deneb"], keep_magenta: ["vega"] });
  });
  it("is all of them in a copy that has them all, and none in a copy with none", () => {
    expect(JSON.parse(castWithHd(text, () => true)).hd).toEqual(["vega", "rigel", "deneb"]);
    expect(JSON.parse(castWithHd(text, () => false)).hd).toEqual([]);
  });
  it("never names a character the cast doesn't list as HD, whatever folders the copy has", () => {
    expect(JSON.parse(castWithHd(JSON.stringify({ characters: ["vega", "lyra"], hd: ["vega"] }), () => true)).hd).toEqual(["vega"]);
    expect(JSON.parse(castWithHd(JSON.stringify({ characters: ["vega"] }), () => true)).hd).toEqual([]);
  });
});

// THE STARTER CAST (JJ: "I would start with four"): the package leaves web/cast/hd out and lets four characters' folders
// back in, named in package.json's `files` and nowhere else. Each is a character of the cast with HD sprites in the repo;
// what npm then packs is held by tests/slow/starter-cast.test.ts
describe("the package's starter cast", () => {
  const root = join(__dirname, "..");
  const files = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).files as string[];
  const starters = files.filter((f) => f.startsWith("web/cast/hd/")).map((f) => f.slice("web/cast/hd/".length));
  it("is four characters, let in after the HD folder is left out", () => {
    expect(starters).toHaveLength(4);
    expect(new Set(starters).size).toBe(4);
    expect(files.indexOf("!web/cast/hd")).toBeGreaterThan(files.indexOf("web"));
    for (const s of starters) expect(files.indexOf(`web/cast/hd/${s}`), s).toBeGreaterThan(files.indexOf("!web/cast/hd"));
  });
  it("each a character the cast lists as HD, its folder in the repo", () => {
    const cast = JSON.parse(readFileSync(join(root, "web", "cast", "colony.json"), "utf8"));
    for (const s of starters) {
      expect(cast.characters, s).toContain(s);
      expect(cast.hd, s).toContain(s);
      expect(existsSync(join(root, "web", "cast", "hd", s)), s).toBe(true);
    }
  });
});

describe("the build", () => {
  it("minifies the page's script (web/app.js), its sourcemap kept", () => {
    const build = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8")).scripts.build as string;
    const app = build.split("&&").find((s) => s.includes("--outfile=web/app.js"))!;
    expect(app).toContain("--minify");
    expect(app).toContain("--sourcemap");
  });

  // (npx runs the bin named as the package when there are several, and fails with "could not determine executable to run"
  // when none is, so `npx tokens-not-included` needs a bin of that name, the server's)
  // (a hook git checks out without its exec bit never runs on macOS or Linux, silently; Windows doesn't need the bit, so a
  // commit made there can lose it, and only git's index says)
  // (only a git clone has an index to ask: a copy from a ZIP download has no git, and no hooks to run)
  const root = join(__dirname, "..");
  // (its own .git, a folder or a worktree's file: a copy unpacked inside some other repository is still no clone)
  const clone = existsSync(join(root, ".git"));
  // (every file in a hooks folder: commit-msg and pre-push run as the pre-commit does, and the helper they source is
  // read by sh, which needs no bit but gets the same, so one rule covers the folder)
  it.skipIf(!clone)("the hooks git tracks are executable (mode 100755)", () => {
    const r = spawnSync("git", ["ls-files", "-s", "--", ".githooks", "release/.githooks"], { cwd: root, encoding: "utf8" });
    const modes = Object.fromEntries(r.stdout.trim().split("\n").filter(Boolean).map((l) => [l.split("\t")[1], l.split(" ")[0]]));
    expect(modes[".githooks/pre-commit"]).toBe("100755");
    for (const [file, mode] of Object.entries(modes)) expect(mode, file).toBe("100755");
  });

  it("has a bin named as the package, the server, so npx starts it", () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8"));
    expect(pkg.bin[pkg.name]).toBe("dist/main.js");
  });
});
