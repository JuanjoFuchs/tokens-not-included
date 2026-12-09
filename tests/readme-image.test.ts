// THE README'S PICTURES ARE IN THE REPO, AND CARRY NOTHING BUT THEIR PIXELS; AND ITS FIRST COMMAND IS THE ONE THAT NEEDS NO
// CLONE (spec 006 FR2, FR13). The README tells the page in pictures: a colony, a still of the demo, agents up close, then the
// overlays. A picture it links but the repo lacks is a broken image on the project's front page, and a name whose case
// differs draws on Windows and 404s everywhere else. A screenshot or a clip can also carry text of its own (a PNG's text,
// EXIF and time chunks, a GIF's comment or a tool's own extension: the program that made it, a time, a path); the release
// scan refuses those, and this holds the same for the README's pictures on every commit, without starting Python.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { BUILT } from "../src/web/power";

const ROOT = join(__dirname, "..");
const README = readFileSync(join(ROOT, "README.md"), "utf8");
/** The files a README's pictures name, those in the repo (a full URL is somebody else's). */
export const localImages = (md: string): string[] => [...md.matchAll(/!\[[^\]]*\]\(([^)\s]+)[^)]*\)/g)].map((m) => m[1]).filter((p) => !/^[a-z]+:/i.test(p));
/** A PNG's chunk types, in order; null for bytes that aren't a PNG. */
export function pngChunks(b: Buffer): string[] | null {
  if (b.length < 8 || b.readUInt32BE(0) !== 0x89504e47 || b.readUInt32BE(4) !== 0x0d0a1a0a) return null;
  const out: string[] = [];
  for (let i = 8; i + 8 <= b.length; i += 12 + b.readUInt32BE(i)) out.push(b.toString("latin1", i + 4, i + 8));
  return out;
}
/** A GIF's blocks, walked one by one from its header to its trailer: "image", "control" (a frame's timing), "comment",
 *  "text", and "app:<name>" for an application extension; null for bytes that aren't a GIF or a walk that runs off the end.
 *  WALKED, NEVER SEARCHED: the bytes that open a comment (21 FE) turn up by chance inside a frame's compressed pixels, dozens
 *  of times in a clip of a few megabytes. */
export function gifBlocks(b: Buffer): string[] | null {
  if (b.length < 13 || !/^GIF8[79]a$/.test(b.toString("latin1", 0, 6))) return null;
  const table = (flags: number) => (flags & 0x80 ? 3 * (2 << (flags & 7)) : 0);
  const out: string[] = [];
  let i = 13 + table(b[10]);
  const subBlocks = () => { while (i < b.length && b[i] !== 0) i += 1 + b[i]; i += 1; };
  while (i < b.length) {
    if (b[i] === 0x3b) return out;
    if (b[i] === 0x21) {
      const label = b[i + 1];
      out.push(label === 0xfe ? "comment" : label === 0xf9 ? "control" : label === 0x01 ? "text" : label === 0xff ? `app:${b.toString("latin1", i + 3, i + 14)}` : `extension:${label}`);
      i += 2; subBlocks();
    } else if (b[i] === 0x2c) {
      out.push("image");
      i += 10 + table(b[i + 9]) + 1; subBlocks();
    } else return null;
  }
  return null;
}
/** What a picture carries besides its pixels (empty when clean), or null for a file that isn't a whole PNG or GIF. */
export function carried(file: string, b: Buffer): string[] | null {
  if (/\.png$/i.test(file)) return pngChunks(b)?.filter((c) => ["tEXt", "iTXt", "zTXt", "eXIf", "tIME"].includes(c)) ?? null;
  if (/\.gif$/i.test(file)) return gifBlocks(b)?.filter((k) => !["image", "control", "app:NETSCAPE2.0"].includes(k)) ?? null;
  return null;
}

describe("the README's pictures", () => {
  const pictures = localImages(README);
  it("tell the page in order: a colony, the demo's still, agents up close, then the overlays and two of them up close", () => {
    expect(pictures).toEqual(["docs/colony.gif", "docs/demo.png", "docs/agents.gif", "docs/overlays.gif", "docs/overlay-heat.gif", "docs/overlay-power.gif"]);
  });
  it("each is a file of the repo, named in its exact case, and docs/ holds no picture the README doesn't show", () => {
    for (const p of pictures) expect(readdirSync(join(ROOT, dirname(p))), p).toContain(basename(p));
    expect(readdirSync(join(ROOT, "docs")).sort()).toEqual(pictures.map((p) => basename(p)).sort());
  });
  it("each holds its pixels alone: no text, EXIF or time chunk in a PNG, no comment or tool's own block in a GIF", () => {
    for (const p of pictures) expect(carried(p, readFileSync(join(ROOT, p))), p).toEqual([]);
  });
  it("each has words for someone who can't see it", () => {
    for (const m of README.matchAll(/!\[([^\]]*)\]\(/g)) expect(m[1].length, m[0]).toBeGreaterThan(20);
  });
});

describe("the README's first command", () => {
  it("is the one that needs no clone: npx tokens-not-included, with the package's own name", () => {
    const first = /```\r?\n([^\r\n]+)\r?\n/.exec(README)?.[1];
    expect(first).toBe("npx tokens-not-included");
    expect(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).name).toBe("tokens-not-included");
  });
  it("the clone and the build come later, under Develop", () => {
    expect(README.indexOf("git clone ")).toBeGreaterThan(README.indexOf("## Develop"));
    expect(README.indexOf("## Develop")).toBeGreaterThan(0);
  });
});

// (the page builds five overlays and the README named four: the still under it showed a fifth icon nothing explained)
describe("the README's overlays", () => {
  it("names every overlay the page builds, by the key on its badge", () => {
    const section = /## Overlays\r?\n([\s\S]*?)\r?\n## /.exec(README)?.[1] ?? "";
    expect(BUILT.filter((k) => !section.includes(`(${k})`))).toEqual([]);
    expect(BUILT.length).toBeGreaterThanOrEqual(5);
  });
});

describe("the check itself", () => {
  const png = (...types: string[]) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    ...types.map((t) => Buffer.concat([Buffer.from([0, 0, 0, 2]), Buffer.from(t, "latin1"), Buffer.from("hi"), Buffer.alloc(4)]))]);
  // a GIF of one 1x1 frame whose pixel data holds the bytes 21 FE, with `extra` blocks before the frame
  const gif = (...extra: Buffer[]) => Buffer.concat([Buffer.from("GIF89a", "latin1"), Buffer.from([1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255]),
    ...extra, Buffer.from([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x21, 0xfe, 0]), Buffer.from([0x3b])]);
  const ext = (label: number, ...subs: string[]) => Buffer.concat([Buffer.from([0x21, label]), ...subs.map((s) => Buffer.concat([Buffer.from([s.length]), Buffer.from(s, "latin1")])), Buffer.from([0])]);
  it("reads a PNG's chunks in order, and knows what isn't one", () => {
    expect(pngChunks(png("IHDR", "tEXt", "IDAT", "IEND"))).toEqual(["IHDR", "tEXt", "IDAT", "IEND"]);
    expect(pngChunks(Buffer.from("GIF89a..."))).toBeNull();
    expect(carried("a.png", png("IHDR", "tEXt", "IDAT", "tIME", "IEND"))).toEqual(["tEXt", "tIME"]);
  });
  it("walks a GIF's blocks: pixel bytes that look like a comment are not one, and a real comment is", () => {
    expect(gifBlocks(gif())).toEqual(["image"]);
    expect(carried("a.gif", gif(ext(0xff, "NETSCAPE2.0", "\x01\x00\x00"), ext(0xf9, "\x00\x00\x00\x00")))).toEqual([]);
    expect(carried("a.gif", gif(ext(0xfe, "made on my machine")))).toEqual(["comment"]);
    expect(carried("a.gif", gif(ext(0xff, "XMP DataXMP", "x")))).toEqual(["app:XMP DataXMP"]);
  });
  it("a file cut short, or not a picture it knows, is not called clean", () => {
    expect(gifBlocks(gif().subarray(0, 20))).toBeNull();
    expect(carried("a.gif", Buffer.from("not a gif"))).toBeNull();
    expect(carried("a.webp", Buffer.alloc(8))).toBeNull();
  });
  it("finds a README's own pictures, and leaves a full URL's alone", () => {
    expect(localImages('![a](docs/demo.png) text ![b](https://example.com/x.png) ![c](web/art/x.webp "title")')).toEqual(["docs/demo.png", "web/art/x.webp"]);
  });
});
