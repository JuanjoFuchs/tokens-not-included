// A STAGED SCENE'S DOCUMENTS ARE PICKED AT EACH FRAME, NOT ON THE POLL (JJ, the story's git
// scene: "I see commits appear but I don't see the commit station being activated"): at `&lapse=600` a minute's document is
// due every 100 ms, and the 250 ms poll drew one in three, so a commit's own document was skipped more often than not
// (read off the real story page as it played: 35 commits landing, the commit station drawn working before 12).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const MAIN = readFileSync(join(__dirname, "..", "src", "web", "main.ts"), "utf8");

describe("a staged scene's documents, each frame", () => {
  it("every fixture's pick is the frame's pick, a shot or not", () => {
    expect(MAIN).toContain("scenePick = p; framePick = p; return async () => p(); }");
    expect(MAIN).not.toMatch(/clock\.shot !== null\) (shot|frame)Pick = p/);
  });
  it("each frame takes the document due at its time, and the poll stops once the colony can draw them", () => {
    expect(MAIN).toContain("if (framing) view.beforeFrame(() => take(framing()));");
    expect(MAIN).toContain("if (paused || (framePick && view)) return;");
    // (a frame with no new document leaves the model as it is: no redraw each frame)
    expect(MAIN).toContain("if (next === world && framePick) return;");
  });
});
