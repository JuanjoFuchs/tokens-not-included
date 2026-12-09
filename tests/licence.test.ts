// EVERY FOLDER OF ART IS UNDER THE ART LICENCE: the code is MIT (LICENSE) and the art CC BY-NC 4.0 (ASSETS-LICENSE), so
// a folder of images either licence leaves unnamed would ship under neither. Each top folder of web/ that holds an image
// is named in both files.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");
const IMAGE = /\.(webp|png|jpe?g|gif|svg)$/i;

function holdsImage(dir: string): boolean {
  return readdirSync(dir, { withFileTypes: true }).some((e) => (e.isDirectory() ? holdsImage(join(dir, e.name)) : IMAGE.test(e.name)));
}

describe("the licences", () => {
  const art = readdirSync(join(ROOT, "web"), { withFileTypes: true })
    .filter((e) => e.isDirectory() && holdsImage(join(ROOT, "web", e.name))).map((e) => `web/${e.name}/`);
  it("finds the art folders", () => expect(art).toEqual(expect.arrayContaining(["web/art/", "web/cast/"])));
  it.each(["LICENSE", "ASSETS-LICENSE"])("%s names every one", (file) => {
    const text = readFileSync(join(ROOT, file), "utf8").replace(/\s+/g, " ");
    for (const dir of art) expect(text, dir).toContain(dir);
  });
});
