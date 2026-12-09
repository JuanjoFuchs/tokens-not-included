// A FOLLOW FROM THE ROSTER DRAWS ITS AGENT TALL ENOUGH TO READ BY (src/web/layout.ts followK): the page asks for the text
// an agent is writing only when the agent is drawn TEXT_MIN_PX tall, and says a follow is enough for that. Three times
// the fit was a share of the window, and on a phone held upright (390 px wide) it drew the agent under the mark: followed
// and at work, the page asked nothing.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FOLLOW_PX, TEXT_MIN_PX, followK, textAsk } from "../src/web/layout";

const CELL_H = 209, MAX = 14;                         // (an agent's cell in the art, and the page's most zoom)
const tall = (k: number) => CELL_H * k;

describe("the zoom a follow brings", () => {
  it("draws the agent FOLLOW_PX tall on a window where three times the fit would draw it smaller", () => {
    const fit = 0.1;                                  // (three times it draws the agent 63 px tall)
    expect(tall(fit * 3)).toBeLessThan(TEXT_MIN_PX);
    expect(tall(followK(fit, fit, CELL_H, MAX))).toBeCloseTo(FOLLOW_PX, 6);
  });
  it("so the page asks for a followed agent's text after a follow alone, whatever the window", () => {
    // (down to a fit whose most zoom still reaches the mark; under that the page's most zoom is the limit, held below)
    for (const fit of [0.05, 0.1, 0.15, 0.3, 1]) {
      const agentPx = tall(followK(fit, fit, CELL_H, MAX));
      expect(textAsk({ followed: "vega", at: "shop|o|a.ts", agentPx, staged: false, automated: false, search: "" }), `fit ${fit}`).toBe("vega");
    }
  });
  it("is three times the fit where that already draws the agent taller, as before", () => {
    expect(followK(0.3, 0.3, CELL_H, MAX)).toBeCloseTo(0.9, 6);
  });
  it("never zooms out from where the view is, and never past the page's most unless it is there already", () => {
    expect(followK(5, 0.3, CELL_H, MAX)).toBe(5);
    expect(followK(0.001, 0.001, CELL_H, MAX)).toBeCloseTo(0.014, 6);
  });
  it("FOLLOW_PX is over the mark the text is asked at", () => {
    expect(FOLLOW_PX).toBeGreaterThanOrEqual(TEXT_MIN_PX);
  });
  // (both follows are this one rule: the roster's, and a shot's cue, which follows as the roster does)
  it("the page uses it for the roster's follow and for a shot's", () => {
    const page = readFileSync(join(import.meta.dirname, "..", "src", "web", "colony.ts"), "utf8");
    expect(page.split("view.k = followK(view.k, fitK(), CH, MAX_ZOOM);").length - 1).toBe(2);
    expect(page).not.toContain("fitK() * 3");
  });
});
