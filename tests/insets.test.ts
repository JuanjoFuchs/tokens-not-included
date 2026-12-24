// THE COLONY UNDER GLASS (JJ, approving the full-bleed mock; "lets ship it"):
// Command Bridge posts where its glass lies over the frame, and the page fits the floors in what's left, its avatar bar
// standing just above the bottom glass. The cases are the shared fixture, web/fixtures/insets/cb-insets.json, a copy of
// Command Bridge's TNI insets fixture, whose own test reads this file off TNI main and
// fails if it differs: the messages Command Bridge sends are the ones fitted here.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BADGE_OUT, BAR_GAP, barPlace, CARD_GAP, CARD_MARGIN, cardPlace, clearArea, fitRect, followPlace, followY, MOVED_PX, MOVED_ZOOM, nextFit, NO_INSETS, PANEL_GAP, panelPlace, parseInsets, restoredCamera, viewCentre, viewMoved, type Insets } from "../src/web/insets";

type Case = { name: string; width: number; height: number; message: Record<string, unknown> };
const CASES: Case[] = JSON.parse(readFileSync(join(__dirname, "..", "web", "fixtures", "insets", "cb-insets.json"), "utf8"));
const BAR = 64;   // the avatar bar's height: 52 px faces and 6 px padding above and below (web/index.html)

describe("the glass Command Bridge posts", () => {
  // (the copy can drift from Command Bridge's own; read beside it when the checkout is there,
  // parsed, since git may store either file with CRLF; skipped where Command Bridge isn't, as in the public repo)
  const CB = join(__dirname, "..", "..", "command-bridge", "tests", "fixtures", "tni_insets.json");
  it.skipIf(!existsSync(CB))("the copy is Command Bridge's own fixture, as it stands in the sibling checkout", () => {
    expect(CASES).toEqual(JSON.parse(readFileSync(CB, "utf8")));
  });
  it("the shared fixture: the four cases measured, each a message the page takes", () => {
    expect(CASES.map((c) => c.name)).toEqual(["desktop-folded", "desktop-transcript", "phone", "phone-transcript"]);
    for (const c of CASES) expect(parseInsets(c.message), c.name).not.toBeNull();
  });
  it("any other message, a side missing, negative or not a number: none taken", () => {
    expect(parseInsets({ tni: "pause" })).toBeNull();
    expect(parseInsets({ tni: "insets", top: 40, left: 226, right: 0 })).toBeNull();
    expect(parseInsets({ tni: "insets", top: -1, left: 0, right: 0, bottom: 0 })).toBeNull();
    expect(parseInsets({ tni: "insets", top: "40", left: 0, right: 0, bottom: 0 })).toBeNull();
    expect(parseInsets({ tni: "insets", top: Infinity, left: 0, right: 0, bottom: 0 })).toBeNull();
    expect(parseInsets(null)).toBeNull();
    expect(parseInsets({ tni: "insets", top: 40.4, left: 225.6, right: 0, bottom: 0 })).toEqual({ top: 40, left: 226, right: 0, bottom: 0 });
  });
});

describe("the clear rectangle the floors fit in", () => {
  it("inside every glass, and above the avatar bar and its two gaps", () => {
    const c = clearArea(1849, 1103, { top: 40, left: 226, right: 277, bottom: 0 }, BAR);
    expect(c).toEqual({ x: 226, y: 40, w: 1849 - 226 - 277, h: 1103 - 40 - (BAR + 2 * BAR_GAP) });
  });
  it("with no glass and no bar, the whole frame", () => {
    expect(clearArea(800, 600, NO_INSETS, 0)).toEqual({ x: 0, y: 0, w: 800, h: 600 });
  });
  it("never under a pixel, however much glass", () => {
    expect(clearArea(100, 100, { top: 90, left: 90, right: 90, bottom: 90 }, BAR)).toMatchObject({ w: 1, h: 1 });
  });
});

describe("the fit, centred on the clear rectangle, keeps the building out from under the glass", () => {
  // (a building of the fixtures' proportions, world units, y up: its box at scale k, put by viewCentre, lands inside)
  const B = { x0: -1900, x1: 1900, y0: -2600, y1: 300 };
  for (const c of CASES) it(c.name, () => {
    const ins = parseInsets(c.message)!, cl = clearArea(c.width, c.height, ins, BAR);
    const k = Math.min(cl.w / (B.x1 - B.x0), cl.h / (B.y1 - B.y0));
    const v = viewCentre((B.x0 + B.x1) / 2, (B.y0 + B.y1) / 2, k, c.width, c.height, cl);
    const sx = (x: number) => c.width / 2 + (x - v.cx) * k, sy = (y: number) => c.height / 2 + (v.cy - y) * k;
    const box = { l: sx(B.x0), r: sx(B.x1), t: sy(B.y1), b: sy(B.y0) };
    expect(box.l).toBeGreaterThanOrEqual(cl.x - 0.5);
    expect(box.r).toBeLessThanOrEqual(cl.x + cl.w + 0.5);
    expect(box.t).toBeGreaterThanOrEqual(cl.y - 0.5);
    expect(box.b, "the bottom floor, its bunks, above the bar").toBeLessThanOrEqual(cl.y + cl.h + 0.5);
    // (and the bar itself above the bottom glass, clear of it by its gap)
    expect(c.height - barPlace(c.width, ins).bottom).toBeLessThanOrEqual(c.height - ins.bottom - BAR_GAP);
  });
  it("with no glass and no bar, the point itself is the centre", () => {
    expect(viewCentre(10, -20, 0.5, 800, 600, clearArea(800, 600, NO_INSETS, 0))).toEqual({ cx: 10, cy: -20 });
  });
});

describe("the avatar bar", () => {
  const at = (w: number, ins: Insets) => barPlace(w, ins);
  it("centred in the clear width, BAR_GAP above the bottom glass, never reaching under the side glass", () => {
    expect(at(1849, { top: 40, left: 226, right: 277, bottom: 0 })).toEqual({ left: 226 + (1849 - 226 - 277) / 2, bottom: BAR_GAP, maxWidth: 1849 - 226 - 277 - 24 });
    expect(at(400, { top: 100, left: 0, right: 0, bottom: 200 })).toEqual({ left: 400 / 2, bottom: 200 + BAR_GAP, maxWidth: 400 - 24 });
  });
  it("with no glass, where it always stood: centred, 10 px up, the width less 24", () => {
    expect(at(1200, NO_INSETS)).toEqual({ left: 600, bottom: 10, maxWidth: 1176 });
  });
});

// THE OVERLAY ICONS, TOP RIGHT (JJ: "I thought we were going to change the Toggles ... for the overlays
// to the mock up that you gave me"; the mock layout-full-height-glass-bar): a glass panel in the top right corner,
// inside the glass, the floors fitted under it as they are over the bar
describe("the overlay icon panel: top right, inside the glass, the floors under it", () => {
  const PANEL = 62;   // (44 px icons, 8 px padding above and below, a 1 px border: web/index.html)
  it("PANEL_GAP inside the top and right glass; with none, the mock's 12, 12", () => {
    expect(panelPlace(NO_INSETS)).toEqual({ top: 12, right: 12 });
    // (the follow-who-is-working button, its mirror at the top left: the same gap inside the top and left glass)
    expect(followPlace(NO_INSETS)).toEqual({ top: 12, left: 12 });
    expect(followPlace({ top: 40, left: 226, right: 277, bottom: 0 })).toEqual({ top: 40 + PANEL_GAP, left: 226 + PANEL_GAP });
    expect(panelPlace({ top: 40, left: 226, right: 277, bottom: 0 })).toEqual({ top: 40 + PANEL_GAP, right: 277 + PANEL_GAP });
  });
  for (const c of CASES) it(`${c.name}: the floors start below the panel and its badges, and clear of the bar`, () => {
    const ins = parseInsets(c.message)!, cl = clearArea(c.width, c.height, ins, BAR, PANEL);
    const panelBottom = panelPlace(ins).top + PANEL + BADGE_OUT;
    expect(cl.y, "the floors' top, BAR_GAP under the badges").toBe(panelBottom + BAR_GAP);
    expect(cl.y + cl.h, "the floors' bottom, as with no panel").toBe(clearArea(c.width, c.height, ins, BAR).y + clearArea(c.width, c.height, ins, BAR).h);
    expect(cl.x).toBe(ins.left);
  });
  it("with no panel measured (hidden), the clear rectangle is as it was", () => {
    expect(clearArea(1849, 1103, { top: 40, left: 226, right: 277, bottom: 0 }, BAR, 0)).toEqual(clearArea(1849, 1103, { top: 40, left: 226, right: 277, bottom: 0 }, BAR));
  });
});

// THE DOUBLE CLICK FILLS THE PAGE (JJ: "I would like that the double click ... zooms the colony ... to the
// full screen, like I don't mind that ... some part of the colony is behind the agent avatars bar")
describe("the fit's rectangle: the clear one, or after a double click the whole frame", () => {
  for (const c of CASES) it(c.name, () => {
    const ins = parseInsets(c.message)!;
    expect(fitRect(false, c.width, c.height, ins, BAR, 62)).toEqual(clearArea(c.width, c.height, ins, BAR, 62));
    expect(fitRect(true, c.width, c.height, ins, BAR, 62)).toEqual({ x: 0, y: 0, w: c.width, h: c.height });
  });
  it("the whole frame fits the building at least as big as the glass's fit, and bigger wherever the glass bounds it", () => {
    const B = { x0: -1900, x1: 1900, y0: -2600, y1: 300 };
    const k = (r: { w: number; h: number }) => Math.min(r.w / (B.x1 - B.x0), r.h / (B.y1 - B.y0));
    for (const c of CASES) {
      const ins = parseInsets(c.message)!, full = k(fitRect(true, c.width, c.height, ins, BAR, 62)), glass = k(fitRect(false, c.width, c.height, ins, BAR, 62));
      expect(full, c.name).toBeGreaterThanOrEqual(glass);
      // (a phone with no side glass is bound by its width either way: the same scale, the building moved up under the panel)
      if (c.name.startsWith("desktop")) expect(full, c.name).toBeGreaterThan(glass);
    }
  });
});

// THE HOVER CARD INSIDE THE CANVAS AT EVERY EDGE ("hover clamp for BOTH the 7 card and 8 socket
// card, inside the canvas at every edge"; a hover shot: an agent at the right edge had its card cut off)
describe("the hover card, by the pointer and inside the canvas", () => {
  const C = { w: 390, h: 844 }, K = { w: 200, h: 90 };   // (a phone's canvas; a heat card with its sparkline)
  const inside = (p: { left: number; top: number }, k = K) =>
    p.left >= CARD_MARGIN && p.top >= CARD_MARGIN && p.left + k.w <= C.w - CARD_MARGIN && p.top + k.h <= C.h - CARD_MARGIN;
  it("with room, CARD_GAP right of and below the pointer, as before", () => {
    expect(cardPlace({ x: 50, y: 100 }, K, C)).toEqual({ left: 50 + CARD_GAP, top: 100 + CARD_GAP });
  });
  it("by the right edge it stands to the pointer's left; by the bottom, above it", () => {
    expect(cardPlace({ x: 370, y: 100 }, K, C)).toEqual({ left: 370 - CARD_GAP - K.w, top: 100 + CARD_GAP });
    expect(cardPlace({ x: 50, y: 830 }, K, C)).toEqual({ left: 50 + CARD_GAP, top: 830 - CARD_GAP - K.h });
    expect(cardPlace({ x: 370, y: 830 }, K, C)).toEqual({ left: 370 - CARD_GAP - K.w, top: 830 - CARD_GAP - K.h });
  });
  it("anywhere on the canvas, the whole card inside it", () => {
    for (let x = 0; x <= C.w; x += 13) for (let y = 0; y <= C.h; y += 29) {
      const p = cardPlace({ x, y }, K, C);
      expect(inside(p), `${x},${y}`).toBe(true);
    }
  });
  it("in a corner too small for either side, held in at the margin; a card bigger than the canvas keeps its top left in", () => {
    expect(inside(cardPlace({ x: 195, y: 422 }, { w: 300, h: 90 }, C), { w: 300, h: 90 })).toBe(true);
    expect(cardPlace({ x: 10, y: 10 }, { w: 500, h: 900 }, C)).toEqual({ left: CARD_MARGIN, top: CARD_MARGIN });
  });
});

// THE PAGE ONLY APPLIES THEM (decisions in pure helpers, plant the wiring): the fit takes the clear rectangle
// and its centre from ./insets.ts, the message is parsed there, and the bar is placed from it
// A FOLLOWED AGENT ON A PHONE HELD UPRIGHT SHOWS NO SKY OVER THE ROOF: at 390 x 844, following an agent on the top floor
// centred the camera on her and left a third of the screen as empty grey above the building. The numbers are that case's.
describe("the follow camera on a tall screen stops at the roof", () => {
  const ROOF = 20, K = 0.522;
  it("an agent near the top of a tall screen: the view's top edge sits on the roof, not above it", () => {
    const cy = followY(-289.5, ROOF, K, 390, 844);
    expect(cy).toBeCloseTo(ROOF - 844 / 2 / K, 9);
    // (the view's top edge, world units: exactly the roof)
    expect(cy + 844 / 2 / K).toBeCloseTo(ROOF, 9);
  });
  it("an agent far below the roof on a tall screen: centred on the agent, as before", () => {
    expect(followY(-3000, ROOF, K, 390, 844)).toBe(-3000);
  });
  it("a wide screen is left as it was, even with the agent at the roof", () => {
    expect(followY(-100, ROOF, K, 1280, 800)).toBe(-100);
  });
  it("a square frame counts as wide", () => {
    expect(followY(-100, ROOF, K, 800, 800)).toBe(-100);
  });
  // INSIDE COMMAND BRIDGE ON A PHONE its bar is glass over the frame's top 80 px: the roof stops at the glass's edge
  it("under glass over the frame's top, the roof sits at the glass's lower edge, not under the glass", () => {
    const cy = followY(-289.5, ROOF, K, 390, 844, 80);
    // (the world y at the glass's lower edge, 80 px down from the frame's top: exactly the roof)
    expect(cy + (844 / 2 - 80) / K).toBeCloseTo(ROOF, 9);
    // (and an agent far below still has the camera on it)
    expect(followY(-3000, ROOF, K, 390, 844, 80)).toBe(-3000);
  });
});

describe("the page applies them", () => {
  const colony = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
  const main = readFileSync(join(__dirname, "..", "src", "web", "main.ts"), "utf8");
  const html = readFileSync(join(__dirname, "..", "web", "index.html"), "utf8");
  it("the follow camera's height comes from followY, against the building's top and the glass over the frame's top", () => {
    expect(colony).toContain("gy = followY(fo.y + CH * 0.45, bounds.y1, view.k, CWpx, CHpx, insets.top) - view.cy;");
    expect(colony).toContain("view.cx += gx * e; view.cy += gy * e;");
  });
  it("the fit: its scale from the clear rectangle, its centre from viewCentre", () => {
    expect(colony).toContain("const clear = () => fitRect(fullFit, CWpx, CHpx, insets, barH, panelH);");
    expect(colony).toMatch(/const viewK = \(\) => \{ const c = clear\(\); return narrow\(\) \? Math\.min\(c\.h \/[^\n]*c\.w \/ \(2 \* MIN_WING\)\)\r?\n\s*: Math\.min\(c\.w \/ \(bounds\.x1 - bounds\.x0\), c\.h \//);
    expect(colony).toMatch(/function fit\(\) \{[\s\S]{0,300}?const c = viewCentre\([\s\S]{0,200}?CWpx, CHpx, clear\(\)\);\r?\n\s*view = \{ cx: c\.cx, cy: c\.cy, k \};/);
    expect(colony).toMatch(/function openOn\(k\) \{\r?\n\s*const ch = clear\(\)\.h;/);
  });
  // (JJ: the story's buttons "over some weird green background"; the colony the frame's
  // ratio: ./layout.ts frameFit)
  it("a staged scene fills its frame: the wings, the bounds and the fit's pad all from frameFit, known before the first layout", () => {
    expect(colony).toMatch(/const framed = \(want\) => frameFit\(staged, Math\.max\(MIN_WING, [^\n]*\), order\.length,\r?\n\s*\{ w: CWpx, h: CHpx \}, \{ step: STEP, rh: RH, shaft: SHAFT_W \}\);/);
    expect(colony).toContain("const wingFor = (want) => framed(want).wing;");
    expect(colony).toMatch(/const e = framed\(want\)\.pad \/ 2;\r?\n\s*bounds = \{ x0: -e, x1: W \+ e, y0: -H - e, y1: e \};/);
    expect(colony).toMatch(/c\.h \/ \(\(shownFloors\(\) - 1\) \* STEP \+ RH \+ framed\(widths\)\.pad\)\); \};/);
    expect(colony).toContain("const shown = Math.min(order.length, 1 + Math.floor((ch / k - RH - framed(widths).pad) / STEP + 1e-6));");
    const staged = colony.indexOf("const staged = "), first = colony.search(/layoutRooms\(widths\);\r?\n\s*resize\(\);/);
    expect(staged).toBeGreaterThan(0);
    expect(staged).toBeLessThan(first);
  });
  it("the message: parsed by parseInsets, handed to the colony, the bar placed from barPlace, the floors told its height", () => {
    expect(main).toContain("const ins = parseInsets(e.data);");
    expect(main).toContain("if (ins) { glass = ins; view?.setInsets(ins); placeBar(); return; }");
    expect(main).toContain("const r = barPlace(innerWidth, glass);");
    expect(main).toContain("Object.assign(bar.style, { left: `${r.left}px`, bottom: `${r.bottom}px`, maxWidth: `${r.maxWidth}px` });");
    expect(main).toContain("view?.setBar(bar.getBoundingClientRect().height);");
    expect(main).toMatch(/roster\.update\(m\);\r?\n\s*placeBar\(\);/);
    // (and the follow-who-is-working button with it, at the top left from followPlace, whenever the glass moves)
    expect(main).toContain("const f = followPlace(glass);");
    expect(main).toContain("if (follow) Object.assign(follow.style, { top: `${f.top}px`, left: `${f.left}px` });");
  });
  it("the icon panel: placed from panelPlace and measured for the fit, whenever the glass or the frame moves", () => {
    expect(colony).toContain('strip.id = "overlays";');
    expect(colony).toMatch(/function placePanel\(\) \{\r?\n\s*const p = panelPlace\(insets\);\r?\n\s*strip\.style\.top = `\$\{p\.top\}px`; strip\.style\.right = `\$\{p\.right\}px`;\r?\n\s*panelH = strip\.getBoundingClientRect\(\)\.height;/);
    expect(colony).toContain("setInsets(i: Insets) { insets = i; placePanel(); glassChanged(); },");
    expect(colony).toMatch(/CWpx = r\.width; CHpx = r\.height;\r?\n\s*placePanel\(\);/);
    // (an icon per built overlay, its number a badge the page draws, the one on marked for the look)
    expect(colony).toContain("icon.src = `./art/overlay-${k}.webp`;");
    expect(colony).toContain('badge.className = "badge"; badge.textContent = k;');
    expect(colony).toContain('b.classList.toggle("on", lit);');
    expect(html).toMatch(/#overlays \{ position: absolute; top: 12px; right: 12px;[^}]*backdrop-filter: blur\(12px\)/);
    expect(html).toMatch(/#overlays button\.on \{ border-color: #7dd3fc;/);
    expect(html).toMatch(/#overlays \.badge \{ position: absolute; bottom: -8px; right: -8px;/);
    for (const k of ["7", "8", "9", "0"]) expect(existsSync(join(__dirname, "..", "web", "art", `overlay-${k}.webp`)), k).toBe(true);
  });
  // (the next double click goes back: a card, "once double-clicked there is no way back to the glass
  // fit but a reload")
  // (and the page opens on the whole frame: JJ, "I would like it to be the same zoom as the double click")
  it("a double click on empty space switches between the whole frame and the glass's fit; the page opens on the whole frame", () => {
    expect(colony).toMatch(/let insets = NO_INSETS, barH = 0, panelH = 0, fullFit = true;/);
    expect(colony).toContain('el.addEventListener("dblclick", (e) => { if (!agentAt(e.clientX, e.clientY)) { followLane = null; fullFit = nextFit(fullFit, viewMoved(fitted, view)); fit(); } });');
    expect(colony.match(/(?<!, )fullFit = /g), "the double click is its only switch (past the declaration and a kept camera)").toHaveLength(2);
    expect(colony).toContain("fitted = c.fitted; fullFit = c.full;");
    // (the view the fit left, as applyCam keeps it inside the building, so an untouched fit never reads as moved)
    expect(colony).toMatch(/view = \{ cx: c\.cx, cy: c\.cy, k \};\r?\n\s*userMoved = false;\r?\n(\s*\/\/[^\n]*\r?\n)*\s*fitted = \{ cx: Math\.max\(bounds\.x0, Math\.min\(bounds\.x1, c\.cx\)\), cy: Math\.max\(bounds\.y0, Math\.min\(bounds\.y1, c\.cy\)\), k \};/);
  });
  // WHAT A DOUBLE CLICK FITS (JJ: the page opens on the whole frame; a double click
  // goes back to it once the user has panned or zoomed, and switches to the glass's fit only from an untouched one)
  const fit = { cx: 100, cy: -200, k: 0.5 };
  it("a double click from an untouched fit: whole frame to glass, glass to whole frame", () => {
    expect(nextFit(true, false)).toBe(false);
    expect(nextFit(false, false)).toBe(true);
  });
  it("a double click after a pan or zoom: back to the whole frame, from either fit", () => {
    expect(nextFit(true, true)).toBe(true);
    expect(nextFit(false, true)).toBe(true);
  });
  // A NEW BUILD'S RELOAD KEEPS THE FIT (the restored view once came back without its fit,
  // so the first double click after every new build read an untouched fit as moved and went to the whole frame)
  describe("a camera kept across a new build's reload", () => {
    const glass = { cx: 40, cy: -90, k: 0.8 }, stale = { cx: 0, cy: 0, k: 1 };
    it("comes back with the fit it was judged against and which fit, so a double click reads it as before", () => {
      const c = restoredCamera({ view: glass, moved: false, follow: null, fitted: glass, full: false }, stale);
      expect(c).toEqual({ view: glass, moved: false, follow: null, fitted: glass, full: false });
      // (untouched on the glass's fit: the double click goes to the whole frame, as it would have before the reload)
      expect(nextFit(c.full, viewMoved(c.fitted, c.view))).toBe(true);
      const w = restoredCamera({ view: fit, moved: false, follow: null, fitted: fit, full: true }, stale);
      expect(nextFit(w.full, viewMoved(w.fitted, w.view))).toBe(false);   // (untouched on the whole frame: to the glass)
    });
    it("kept by a page from before (no fit kept): an unmoved view is its own fit, the whole frame's; a moved one keeps the page's", () => {
      expect(restoredCamera({ view: fit, moved: false, follow: "vela" }, stale)).toEqual({ view: fit, moved: false, follow: "vela", fitted: fit, full: true });
      expect(restoredCamera({ view: fit, moved: true, follow: null }, stale).fitted).toEqual(stale);
    });
    it("the page keeps the fit and takes it back through restoredCamera", () => {
      expect(colony).toContain("camera: () => ({ view: { ...view }, moved: userMoved, follow: followLane, fitted: { ...fitted }, full: fullFit }),");
      expect(colony).toMatch(/function applyPending\(\) \{\r?\n\s*const c = restoredCamera\(pendingCamera, fitted\);\r?\n\s*view = c\.view; userMoved = c\.moved; followLane = c\.follow; fitted = c\.fitted; fullFit = c\.full; pendingCamera = null;/);
    });
  });
  it("a double tap's own jitter is no move; a pan past MOVED_PX or a zoom past MOVED_ZOOM is", () => {
    expect(viewMoved(fit, fit)).toBe(false);
    expect(viewMoved(fit, { ...fit, cx: fit.cx + (MOVED_PX - 1) / fit.k })).toBe(false);
    expect(viewMoved(fit, { ...fit, cx: fit.cx + (MOVED_PX + 1) / fit.k })).toBe(true);
    expect(viewMoved(fit, { ...fit, cy: fit.cy - (MOVED_PX + 1) / fit.k })).toBe(true);
    expect(viewMoved(fit, { ...fit, k: fit.k * (1 + MOVED_ZOOM / 2) })).toBe(false);
    expect(viewMoved(fit, { ...fit, k: fit.k * (1 + 2 * MOVED_ZOOM) })).toBe(true);
  });
  it("every hover card (7's, 8's, 9's) is placed by cardPlace, measured as painted, and placed again when it repaints", () => {
    // (a scene's pinned card beside its station, by pinPlace; every other card by the pointer, by cardPlace)
    expect(colony).toContain("const size = { w: card.offsetWidth, h: card.offsetHeight }, room = { w: r.width, h: r.height };");
    expect(colony).toMatch(/const p = pinAt \? pinPlace\(\{ x0: pinAt\.x0 - r\.left, x1: pinAt\.x1 - r\.left, y: pinAt\.y - r\.top, y1: pinAt\.y1 - r\.top \}, size, room,\r?\n\s*pinAt\.avoid\.map\(/);
    expect(colony).toMatch(/: cardPlace\(\{ x: px - r\.left, y: py - r\.top \}, size, room\);/);
    // (clear of the floor's other stations and agents, by pinAvoid)
    expect(colony).toMatch(/pinAt\.avoid = pinAvoid\(things, o\.floor, \[o\.place, `agent\|\$\{o\.lane\}`\]\);/);
    expect(colony).toMatch(/function unpinCard\(\) \{ pinAt = null;/);
    // (a scene's pinned heat card is the live hover's, exactly: one showHeat, one heatCard, the pin naming the agent
    // instead of a pointer hitting it; JJ "the one available on Hover")
    expect(colony).toMatch(/if \(heat\) showHeat\(px, py, key\); else showCard\(key, px, py\);/);
    expect(colony.match(/paintCard\(heatCard\(/g)).toHaveLength(2);
    expect(colony).toMatch(/function showCard\(key, px, py\) \{\r?\n\s*if \(heatView\(overlay, model\.heat\)\.tip\) \{ showHeat\(px, py\); return; \}/);
    // (the pin is the station's edges and top while the agent is at one: C5)
    expect(colony).toMatch(/pinAt = st && st\.span \? \{ x0: sx\(st\.x - st\.span \/ 2\), x1: sx\(st\.x \+ st\.span \/ 2\), y: sy\(st\.top\), y1: sy\(st\.y\) \}/);
    expect(colony).toMatch(/card\.append\(s\); \}\r?\n\s*if \(cardAt\) placeCard\(cardAt\.px, cardAt\.py\);/);
    expect(colony).toMatch(/card\.textContent = floorText\([^\n]*\r?\n\s*placeCard\(px, py\);/);
    expect(colony.match(/cardAt = \{ px, py \};\r?\n\s*paint(Card\(heatCard|\(seriesOf)/g)).toHaveLength(2);
    expect(colony).not.toMatch(/\+ 14\}px/);
    expect(colony.match(/card\.style\.left = /g)).toHaveLength(1);
  });
  it("the colony fills the frame, and the bar is glass", () => {
    expect(html).toMatch(/#colony \{ width: 100%; height: 100%; \}/);
    expect(html).toMatch(/#roster \{[^}]*backdrop-filter: blur\(12px\)/);
  });
});
