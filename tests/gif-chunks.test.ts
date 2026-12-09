// A GIF'S METADATA IS FOUND BY WALKING ITS BLOCKS, NEVER BY SEARCHING ITS BYTES (scripts/public_scan.py gif_chunks): an
// image's compressed data holds any byte pair by chance, and both README clips held 21 FE (a comment's introducer) and
// 21 FF 0B (an application extension's) with no comment in them. Real comment and XMP blocks are still found, the
// looping block passes, and a GIF the walk can't finish is a hit rather than a pass.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

const SCRIPTS = join(__dirname, "..", "scripts");

function chunks(gifs: Buffer[]): string[][] {
  const code = `import json, sys; sys.path.insert(0, ${JSON.stringify(SCRIPTS)}); from public_scan import gif_chunks
print(json.dumps([gif_chunks(bytes.fromhex(h)) for h in json.loads(sys.stdin.read())]))`;
  const r = spawnSync(PYTHON, ["-c", code], { input: JSON.stringify(gifs.map((g) => g.toString("hex"))), encoding: "utf8", timeout: 30_000 });
  if (r.status !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout);
}

const b = (...parts: (number[] | string)[]) => Buffer.concat(parts.map((p) => typeof p === "string" ? Buffer.from(p, "latin1") : Buffer.from(p)));
/** A 1x1 GIF89a with a two-colour global table, the given blocks, then the trailer (unless `trailer` is false). */
const gif = (blocks: Buffer[], trailer = true) =>
  Buffer.concat([b("GIF89a", [1, 0, 1, 0, 0x80, 0, 0], [0, 0, 0, 255, 255, 255]), ...blocks, ...(trailer ? [b([0x3b])] : [])]);
/** An image whose compressed data holds both introducers the old byte search took for metadata. */
const image = b([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0], [2], [8, 0x21, 0xfe, 0x21, 0xff, 0x0b, 0x44, 0x01, 0x00], [0]);
/** An image with a local colour table of its own, whose colours hold the same introducers and a trailer byte. */
const tabled = b([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0x80], [0x21, 0xfe, 0x21, 0xff, 0x0b, 0x3b], [2], [1, 0x44], [0]);
const comment = b([0x21, 0xfe], [7], "planted", [0]);
const xmp = b([0x21, 0xff], [11], "XMP DataXMP", [3], "abc", [0]);
/** A plain-text extension: its 12-byte grid block, then its words. */
const plainText = b([0x21, 0x01], [12], [0, 0, 0, 0, 1, 0, 1, 0, 1, 1, 0, 1], [5], "hello", [0]);
const looping = b([0x21, 0xff], [11], "NETSCAPE2.0", [3, 1, 0, 0], [0]);

describe("a GIF's metadata, by its blocks", () => {
  it("finds nothing in an image whose data holds 21 FE and 21 FF 0B, with the looping block", () => {
    expect(chunks([gif([looping, image]), gif([image]), gif([tabled, image])])).toEqual([[], [], []]);
  });
  it("finds a real comment block and a real XMP block, after an image or before it", () => {
    expect(chunks([gif([image, comment]), gif([xmp, image]), gif([comment, looping, image, xmp])]))
      .toEqual([["comment"], ["application"], ["comment", "application"]]);
  });
  it("finds a plain-text extension's words, and bytes carried after the trailer", () => {
    expect(chunks([gif([image, plainText]), Buffer.concat([gif([image]), b("carried after")])]))
      .toEqual([["text"], ["trailing"]]);
  });
  it("calls a GIF it can't walk to its trailer unreadable, and a file that isn't a GIF too", () => {
    // (the last is a whole GIF in every byte but its signature)
    expect(chunks([gif([image], false), b("GIF89a", [1, 0]), gif([image, b([0x99])]), b("PNG89a", [1, 0, 1, 0, 0, 0, 0], [0x3b])]))
      .toEqual([["unreadable"], ["unreadable"], ["unreadable"], ["unreadable"]]);
  });
  // (the README's own list, never names written here: its GIFs are replaced as the story is re-cut, and a fixed name
  // fails on a file the README no longer shows, or misses one it now does)
  it("passes every GIF the README shows, which the byte search flagged", () => {
    const readme = readFileSync(join(__dirname, "..", "README.md"), "utf8");
    const shown = [...readme.matchAll(/!\[[^\]]*\]\(([^)\s]+\.gif)\)/gi)].map((m) => m[1]);
    expect(shown.length, "the README shows no GIF").toBeGreaterThan(0);
    const clips = shown.map((f) => readFileSync(join(__dirname, "..", f)));
    expect(chunks(clips)).toEqual(clips.map(() => []));
  });
});
