// AN EMPTY BUILDING SAYS WHY, IN ONE LINE (the public release: "an empty building shows a one-line hint naming the demo
// command, never fake agents by default"). The rule is src/web/hint.ts's, pure; main.ts and index.html only show it, held
// below as text; and the README quotes the line, so the two are held together.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EMPTY_HINT, hintFor, isLive } from "../src/web/hint";

const ROOT = join(__dirname, "..");
const nobody = { agents: [], floors: [] }, someone = { agents: [{ lane: "worker-a" }], floors: [{ key: "repo" }] };

describe("the empty building's line", () => {
  it("names the demo command, in plain words, on one line", () => {
    // (the command the README leads with: it works from anywhere, a clone or not)
    expect(EMPTY_HINT).toBe("No Claude Code sessions found yet. To see a demo, run npx tokens-not-included --demo.");
    expect(EMPTY_HINT).not.toMatch(/\n/);
  });
  it("is the line the README says the page shows, word for word", () => {
    expect(readFileSync(join(ROOT, "README.md"), "utf8")).toContain(`*${EMPTY_HINT}*`);
  });
  it("shows on the live world with nobody and nothing in it", () => {
    expect(hintFor(nobody, true)).toBe(EMPTY_HINT);
  });
  it("not with anyone in it, not before the first world, and never on a staged scene", () => {
    expect(hintFor(someone, true)).toBeNull();
    expect(hintFor(null, true)).toBeNull();
    expect(hintFor(nobody, false)).toBeNull();
  });
  it("not over a building with a floor and nobody up: its sessions were found", () => {
    expect(hintFor({ agents: [], floors: someone.floors }, true)).toBeNull();
    expect(hintFor({ agents: someone.agents, floors: [] }, true)).toBeNull();
  });
});

describe("which page shows the live world", () => {
  it("one whose address asks for no scene, whatever else it carries", () => {
    for (const q of ["", "lapse=4", "follow=vega"]) expect(isLive(new URLSearchParams(q)), q).toBe(true);
    for (const q of ["state=x", "agents=demo-work", "contract=x", "agents=demo-work&shot=4"]) expect(isLive(new URLSearchParams(q)), q).toBe(false);
  });
});

describe("the page shows it", () => {
  const main = readFileSync(join(ROOT, "src", "web", "main.ts"), "utf8");
  const html = readFileSync(join(ROOT, "web", "index.html"), "utf8");
  it("main.ts: live is the address's own answer, and every draw sets the line or hides it", () => {
    expect(main).toContain('const live = isLive(q), hintEl = document.getElementById("hint");');
    expect(main).toContain("const line = hintFor(world, live);");
    expect(main).toContain('if (hintEl) { hintEl.textContent = line ?? ""; hintEl.hidden = line === null; }');
    expect(main).toMatch(/placeBar\(\);   \/\/ \(faces come and go[^\n]*\r?\n\s*showHint\(\);/);
  });
  it("index.html: the line's place, hidden until a draw says otherwise", () => {
    expect(html).toContain('<p id="hint" hidden></p>');
    expect(html).toMatch(/#hint\[hidden\] \{ display: none; \}/);
  });
});
