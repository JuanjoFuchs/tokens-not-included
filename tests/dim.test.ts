// ONE DIM FOR EVERY OVERLAY (./src/web/dim.ts; JJ, on overlay 6: "It is not readable because it does not black out like the
// rest, and I think all the overlays should behave like that, like overlay seven, because it darkens everything else"):
// overlays 6, 7, 8 and 9 lay the same black layer, overlay 7's, drawn once by colony.ts whichever is on. Before it, 6 and 8 laid
// 0.35 under the agents, so every agent, name and clock stayed fully lit, and 9 dimmed the walls alone.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dimShown, OVERLAY_DIM, OVERLAY_DIM_ORDER } from "../src/web/dim";
import { COLONY_ORDER } from "../src/web/orders";
import { WORM_VEIL } from "../src/web/worm";

const COLONY = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");

describe("when the dim shows", () => {
  it.each(["runs", "heat", "power", "git"])("while overlay %s shows", (layer) => {
    expect(dimShown({ [layer]: true })).toBe(true);
  });
  it("not while none does: overlays off, or the worms, which keep their own veil", () => {
    expect(dimShown({})).toBe(false);
    expect(dimShown({ runs: false, heat: false, power: false, git: false })).toBe(false);
  });
});

describe("how dark, and where", () => {
  it("overlay 7's darkness, for all; the worms' veil darker still, their own", () => {
    expect(OVERLAY_DIM).toBe(0.6);
    expect(WORM_VEIL).toBeGreaterThan(OVERLAY_DIM);
  });
  it("over the agents and what they hold, under a raised hand, the tip and the tags (tests/orders.test.ts holds it against every order)", () => {
    expect(OVERLAY_DIM_ORDER).toBeGreaterThan(Math.max(COLONY_ORDER.agent, COLONY_ORDER.blanket, COLONY_ORDER.prop));
    expect(OVERLAY_DIM_ORDER).toBeLessThan(Math.min(COLONY_ORDER.hand, COLONY_ORDER.tip, COLONY_ORDER.tag));
  });
});

describe("colony.ts lays it once, for every overlay", () => {
  const body = /function drawDim\(\) \{[\s\S]*?\n  \}/.exec(COLONY)![0];
  it("from every overlay's own view, one black layer over the building at its order and darkness, the names raised over it", () => {
    expect(body).toContain("const on = dimShown({ ...overlayView(overlay, model.power, model.git, model.runs), heat: heatView(overlay, model.heat).glow });");
    expect(body).toMatch(/solid\("#000000", [^\n]*, OVERLAY_DIM_ORDER, dimG\);\r?\n    dim\.material\.transparent = true; dim\.material\.opacity = OVERLAY_DIM;/);
    expect(body).toContain("l.m.renderOrder = labelOrder(on);");
  });
  it("drawn after the layers, on every build and every overlay change", () => {
    expect(COLONY.match(/\r?\n    drawRuns\(\);\r?\n    drawDim\(\);/g)).toHaveLength(2);
  });
  it("no overlay draws a dim of its own: the black layers are drawDim's and the worms' veil, nothing else", () => {
    const black = [...COLONY.matchAll(/solid\("#000000",[^\n]*/g)].map((m) => m[0]);
    expect(black).toHaveLength(2);
    expect(black.filter((l) => l.includes("OVERLAY_DIM_ORDER, dimG)"))).toHaveLength(1);
    expect(black.filter((l) => l.includes("WORM_ORDER.veil, wormG)"))).toHaveLength(1);
    expect(COLONY).not.toMatch(/gitSolid\("#000000"/);
  });
});
