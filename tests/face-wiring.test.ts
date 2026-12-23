// THE PAGE ASKS FOR AN AGENT'S ART BY THE CHARACTER IT IS DRAWN AS, NEVER BY ITS NAME (src/server/faces.ts gives an agent
// with no character of its own a cast character as its `face`; src/web/world.ts `characterOf` reads it). The rules of who is
// drawn as whom are the server's and the helpers' (tests/faces.test.ts, looks.test.ts, generic-think.test.ts,
// page-world.test.ts); what is left in colony.ts and roster.ts is wiring: every sheet, HD strip, action list and portrait
// they ask for. One of them asked for by `.lane` draws a faced agent as a generic worker, or with another's rows, and no
// helper's test sees it. So their source is parsed, and each place art is asked for is held to a value that comes from
// `characterOf`. What a text check can't hold, the body made again when a face changes, is the browser checks'.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseAst } from "rolldown/parseAst";
import { describe, expect, it } from "vitest";

type Node = { type: string; start: number; end: number; [k: string]: any };
const read = (file: string) => readFileSync(join(__dirname, "..", "src", "web", file), "utf8");

/** Every node of a source's syntax tree, parents before children. */
function nodes(src: string): Node[] {
  const out: Node[] = [];
  const walk = (n: any): void => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (typeof n.type === "string") out.push(n);
    for (const [k, v] of Object.entries(n)) if (k !== "type" && k !== "start" && k !== "end") walk(v);
  };
  walk(parseAst(src, { lang: "ts" }));
  return out;
}

/** A value art may be asked for by: `characterOf(…)`, something's `.art`, or a helper's own `art` or `lane` argument (the
 *  helpers take the character's name; the calls into them are held here too). */
const isCharacter = (e: Node | undefined): boolean => !!e && (
  (e.type === "CallExpression" && e.callee.type === "Identifier" && e.callee.name === "characterOf")
  || (e.type === "MemberExpression" && !e.computed && e.property.name === "art")
  || (e.type === "Identifier" && (e.name === "art" || e.name === "lane")));

interface Site { what: string; text: string; ok: boolean }
/** Each place `src` asks for art by a name: the calls named in `calls` (by the text of their callee), the sheet keys
 *  (`c-`, `cm-`, `ca-` templates) and the tables read by a character's name (`tables`, by the text of the object). */
function sites(src: string, calls: readonly string[], tables: readonly string[]): Site[] {
  const text = (n: Node) => src.slice(n.start, n.end);
  const out: Site[] = [];
  for (const n of nodes(src)) {
    if (n.type === "CallExpression" && calls.includes(text(n.callee))) out.push({ what: text(n.callee), text: text(n).slice(0, 80), ok: isCharacter(n.arguments[0]) });
    if (n.type === "TemplateLiteral" && /^c[ma]?-$/.test(n.quasis[0].value.raw)) out.push({ what: "sheet key", text: text(n), ok: isCharacter(n.expressions[0]) });
    const table = n.type === "MemberExpression" && n.computed ? text(n.object.type === "ParenthesizedExpression" ? n.object.expression : n.object) : null;
    if (table !== null && tables.includes(table)) out.push({ what: table, text: text(n), ok: isCharacter(n.property) });
  }
  return out;
}
/** What each `const art = …` inside the function `fn` of a source is made from: its init's own text. */
function artsFrom(src: string, fn: string): string[] {
  const all = nodes(src);
  const body = all.find((n) => (n.type === "FunctionDeclaration" && n.id?.name === fn) || (n.type === "VariableDeclarator" && n.id.type === "Identifier" && n.id.name === fn));
  if (!body) return [`no function ${fn}`];
  return all.filter((n) => n.type === "VariableDeclarator" && n.id.type === "Identifier" && n.id.name === "art" && n.init && n.start > body.start && n.end < body.end)
    .map((n) => src.slice(n.init.start, n.init.end));
}

describe("colony.ts asks for an agent's art by its character", () => {
  const src = read("colony.ts");
  // (its action list through layout's actsHave, the character its first argument)
  const found = sites(src, ["wantArt", "hdStrip", "hdNames.has", "actsHave"], ["moveCells"]);
  const count = (what: string) => found.filter((s) => s.what === what).length;

  it("finds the places it asks: its sheets, its run's cell, its action list and its HD strips", () => {
    expect([count("wantArt") >= 5, count("sheet key") >= 3, count("hdStrip"), count("hdNames.has"), count("moveCells"), count("actsHave")])
      .toEqual([true, true, 1, 1, 1, 1]);
  });
  it("each by the character, never by the agent's name", () => {
    expect(found.filter((s) => !s.ok)).toEqual([]);
  });
  it("a worker's character is the one `characterOf` gives", () => {
    expect(artsFrom(src, "ensureWorker")).toEqual(["characterOf(w)"]);
  });
  it("a sheet that lands late goes to whoever is drawn as that character, and a changed face is a body made again", () => {
    // (whoever is drawn as that character, its own art: load-order.ts drawnAs, its filter tested in phone-stills.test.ts)
    expect(src).toMatch(/for \(const o of drawnAs\(workers\.values\(\), lane\)\)/);
    expect(src).toMatch(/if \(o && o\.art !== art\) \{ dropWorker\(w\.lane, o\); o = undefined; \}/);
  });
});

// WHICH ATLAS A FIGURE WAS DRAWN FROM IS READABLE (JJ: "climbing the stairs while hammering"): the page's debug state
// names, per figure, the pose it meant and the sheet its cell came from, so a wrong pose is read from the page, not inferred
describe("colony.ts says which atlas and pose each figure was drawn from", () => {
  it("drawnDebug carries the meant pose, whether it is on a path, and the atlas: move, acts, still, talk or hd", () => {
    const src = read("colony.ts");
    expect(src).toContain("pose: o.drawn ?? null, onPath: !!(o.path && o.path.length),");
    expect(src).toMatch(/atlas: u\.map\.value === o\.move \? "move" : u\.map\.value === o\.acts \? "acts" : u\.map\.value === o\.still \? "still"\s*: u\.map\.value === talks\[o\.look\] \? "talk" : "hd"/);
  });
});

describe("roster.ts draws an agent's portrait from its character", () => {
  const src = read("roster.ts");
  it("the portrait and whether the cast has it are asked by the character, and a changed face is a new portrait", () => {
    const found = sites(src, ["face", "own.has"], []);
    expect(found.map((s) => s.what).sort()).toEqual(["face", "face", "own.has", "own.has"]);
    expect(found.filter((s) => !s.ok)).toEqual([]);
    expect(artsFrom(src, "sync")).toEqual(["characterOf(w)"]);
    expect(src).toMatch(/if \(b && b\.dataset\.art !== art\)/);
  });
});

// THE SERVER'S SIDE OF THE WIRING (src/server/main.ts): the live world is stepped in four places, and one that left the
// cast out would make a world with no faces, or with faces that come and go between the file's world and the contract's.
describe("main.ts gives every live world this copy's cast", () => {
  const src = readFileSync(join(__dirname, "..", "src", "server", "main.ts"), "utf8");
  const all = nodes(src), text = (n: Node) => src.slice(n.start, n.end);
  const calls = (name: string) => all.filter((n) => n.type === "CallExpression" && n.callee.type === "Identifier" && n.callee.name === name);
  it("each step of the live world carries the roster and the cast", () => {
    const steps = calls("step").map((n) => n.arguments.slice(2).map(text));
    expect(steps.length).toBeGreaterThanOrEqual(4);
    expect(steps.filter((a) => a.join() !== "ROSTER,CAST")).toEqual([]);
  });
  it("the cast is read from the copy's colony.json by what HD it has, the same test the page's HD list is cut by", () => {
    const cast = all.find((n) => n.type === "VariableDeclarator" && n.id.type === "Identifier" && n.id.name === "CAST")!;
    const made = calls("castFrom").filter((n) => n.start > cast.start && n.end < cast.end);
    expect(made.map((n) => text(n.arguments[1]))).toEqual(["hasHd"]);
    expect(calls("castWithHd").map((n) => text(n.arguments[1]))).toEqual(["hasHd"]);
  });
});

describe("the check itself", () => {
  it("refuses art asked for by an agent's name, however it is reached", () => {
    const bad = sites("wantArt(w.lane, true); wantArt(name); hdStrip(o.lane, 1, 2); const k = `c-${w.lane}`; moveCells[o.lane]; T[`cm-${o.look}`];", ["wantArt", "hdStrip"], ["moveCells"]);
    expect(bad.map((s) => s.ok)).toEqual([false, false, false, false, false, false]);
    const good = sites("wantArt(characterOf(w), true); hdStrip(o.art, 1, 2); const k = `ca-${art}`; moveCells[o.art];", ["wantArt", "hdStrip"], ["moveCells"]);
    expect(good.map((s) => s.ok)).toEqual([true, true, true, true]);
  });
});
