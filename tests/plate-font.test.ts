// THE TEXT PLATE'S FONT SHIPS WITH THE PAGE, UNDER ITS OWN LICENCE (the owner: "a font that is monospaced, one of the
// modern terminal fonts"). A font the page names but does not carry reads differently on every machine, and one carried
// without its licence may not be shipped at all. Held here: the plate asks for the shipped font by the name the page
// declares it under, the declaration points at a file that is there, the file is the font it says it is, its licence
// stands beside it and is named where the other licences are, the package carries the folder, and the server answers
// the file as a font.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fileAnswer } from "../src/server/static";
import { TEXT_FONT, TEXT_FONT_NAME } from "../src/web/layout";

const ROOT = join(__dirname, ".."), WEB = join(ROOT, "web"), FONTS = join(WEB, "fonts");
const PAGE = readFileSync(join(WEB, "index.html"), "utf8");
const faces = [...PAGE.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1]);

describe("the text plate's font", () => {
  it("is the shipped one first, then the machine's own monospace", () => {
    expect(TEXT_FONT_NAME).toBe("JetBrains Mono");
    expect(TEXT_FONT).toBe('"JetBrains Mono", ui-monospace, Consolas, monospace');
  });
  it("the page declares it once, under that name, shown in a stand-in until it is in", () => {
    expect(faces).toHaveLength(1);
    expect(faces[0]).toMatch(new RegExp(`font-family:\\s*"${TEXT_FONT_NAME}";`));
    expect(faces[0]).toMatch(/font-display:\s*swap;/);
  });
  it("from a file of the page's own, by a path that holds behind any front, and the file is there", () => {
    const url = /src:\s*url\("([^"]+)"\)\s*format\("woff2"\);/.exec(faces[0])?.[1];
    expect(url).toBe("./fonts/JetBrainsMono-Regular.woff2");
    expect(existsSync(join(WEB, url!))).toBe(true);
  });
  it("the file is a WOFF2 font, the bytes its project publishes", () => {
    const bytes = readFileSync(join(FONTS, "JetBrainsMono-Regular.woff2"));
    expect(bytes.subarray(0, 4).toString("latin1")).toBe("wOF2");
    expect(createHash("sha256").update(bytes).digest("hex")).toBe("f1a7a03672cdd494ce0d5543fac6e4360fe22403c6de297fdc2e55a815f7baff");
  });
  it("every font shipped has its licence beside it: the SIL Open Font License 1.1, with the font's own copyright line", () => {
    const fonts = readdirSync(FONTS).filter((n) => /\.(woff2?|ttf|otf)$/i.test(n));
    expect(fonts).toEqual(["JetBrainsMono-Regular.woff2"]);
    const licence = readFileSync(join(FONTS, "OFL.txt"), "utf8");
    expect(licence).toMatch(/^Copyright 2020 The JetBrains Mono Project Authors/);
    expect(licence).toContain("SIL OPEN FONT LICENSE Version 1.1");
    // (a name its authors reserved could not be kept by a file anyone changed: none is reserved)
    expect(licence).not.toMatch(/with Reserved Font Name/i);
  });
  it("the README names the font and its licence where it names the others, by a link that leads to the file", () => {
    const licences = readFileSync(join(ROOT, "README.md"), "utf8").split(/^## Licence$/m)[1];
    expect(licences).toMatch(/\*\*Font:\*\*[^\n]*JetBrains Mono[^\n]*SIL Open Font License 1\.1[^\n]*\(web\/fonts\/OFL\.txt\)/);
    expect(existsSync(join(ROOT, "web/fonts/OFL.txt"))).toBe(true);
  });
  it("the package carries the folder: all of web but the HD cast it names", () => {
    const files: string[] = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).files;
    expect(files).toContain("web");
    expect(files.filter((f) => f.startsWith("!"))).toEqual(["!web/cast/hd"]);
  });
  it("the server answers it as a font, whole, never zipped: WOFF2 is compressed already", async () => {
    const a = await fileAnswer(WEB, "/fonts/JetBrainsMono-Regular.woff2", "gzip, deflate, br");
    expect([a.status, a.headers["Content-Type"], a.headers["Content-Encoding"]]).toEqual([200, "font/woff2", undefined]);
    expect(a.file).toBe(join(FONTS, "JetBrainsMono-Regular.woff2"));
  });
});
