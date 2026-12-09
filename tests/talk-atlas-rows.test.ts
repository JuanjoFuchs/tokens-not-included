// EACH GENERIC LOOK'S TALK ATLAS HOLDS EXACTLY THE ROWS colony.json NAMES: the page cuts talk-<look>.webp into
// `talk_rows.length` rows of four cells, and draws a row by its place in `talk_rows`. A sheet built with one row more or less
// than the list (a new row's art copied in without the list, or the list edited without a rebuild) still loads and draws,
// every cell sliced across two poses, and no other test sees it. So the shipped atlas is read as it ships: four cells
// across, one row per name, each cell the shape `talk_cell` gives it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ART = join(__dirname, "..", "web", "art");
const LOOKS = ["a", "b", "c", "d"];

/** A WebP's canvas size, from its header: the extended (VP8X), lossless (VP8L) and lossy (VP8) layouts. */
export function webpSize(buf: Buffer): [number, number] {
  if (buf.toString("latin1", 0, 4) !== "RIFF" || buf.toString("latin1", 8, 12) !== "WEBP") throw new Error("not a WebP");
  const kind = buf.toString("latin1", 12, 16);
  if (kind === "VP8X") return [1 + buf.readUIntLE(24, 3), 1 + buf.readUIntLE(27, 3)];
  if (kind === "VP8L") {
    const b = buf.readUInt32LE(21);
    return [1 + (b & 0x3fff), 1 + ((b >> 14) & 0x3fff)];
  }
  if (kind === "VP8 ") return [buf.readUInt16LE(26) & 0x3fff, buf.readUInt16LE(28) & 0x3fff];
  throw new Error(`unknown WebP chunk ${kind}`);
}

/** Where the atlas disagrees with the list: empty when it holds `rows` rows of four cells of `cell`'s shape. */
export function talkAtlasFaults(size: [number, number], rows: number, cell: [number, number]): string[] {
  const [w, h] = size;
  const out: string[] = [];
  if (w % 4) out.push(`width ${w} is not four cells`);
  if (h % rows) out.push(`height ${h} is not ${rows} rows`);
  const shape = w / 4 / (h / rows);
  if (Math.abs(shape - cell[0] / cell[1]) > 0.02) out.push(`a cell is ${shape.toFixed(3)} wide per tall, talk_cell says ${(cell[0] / cell[1]).toFixed(3)}`);
  return out;
}

describe("the talk atlases against colony.json's talk_rows", () => {
  const meta = JSON.parse(readFileSync(join(ART, "colony.json"), "utf8"));

  it("every look's talk atlas is four cells across and one row per name in talk_rows, each cell talk_cell's shape", () => {
    expect(meta.talk_rows.length).toBeGreaterThanOrEqual(3);
    for (const k of LOOKS) {
      const size = webpSize(readFileSync(join(ART, `talk-${k}.webp`)));
      expect({ look: k, faults: talkAtlasFaults(size, meta.talk_rows.length, meta.talk_cell) }).toEqual({ look: k, faults: [] });
    }
  });

  it("the four looks' talk atlases are one size, so one list cuts them all", () => {
    const sizes = LOOKS.map((k) => webpSize(readFileSync(join(ART, `talk-${k}.webp`))).join("x"));
    expect(new Set(sizes).size).toBe(1);
  });

  it("an atlas with a row more or less than the list is caught", () => {
    // six rows of 190 by 266 against lists of five, six and seven
    expect(talkAtlasFaults([760, 1596], 6, [120, 168])).toEqual([]);
    expect(talkAtlasFaults([760, 1596], 5, [120, 168])).not.toEqual([]);
    expect(talkAtlasFaults([760, 1596], 7, [120, 168])).not.toEqual([]);
  });

  it("reads a WebP's size from each header layout", () => {
    const riff = (chunk: string, body: Buffer) => Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.from(chunk, "latin1"), Buffer.alloc(4), body]);
    const x = Buffer.alloc(10); x.writeUIntLE(759, 4, 3); x.writeUIntLE(1595, 7, 3);
    expect(webpSize(riff("VP8X", x))).toEqual([760, 1596]);
    const l = Buffer.alloc(5); l[0] = 0x2f; l.writeUInt32LE(759 | (1595 << 14), 1);
    expect(webpSize(riff("VP8L", l))).toEqual([760, 1596]);
    const v = Buffer.alloc(10); v.writeUInt16LE(760, 6); v.writeUInt16LE(1596, 8);
    expect(webpSize(riff("VP8 ", v))).toEqual([760, 1596]);
  });
});
