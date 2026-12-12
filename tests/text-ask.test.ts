// WHEN THE PAGE ASKS FOR AN AGENT'S TEXT, AND WHEN IT NEVER DOES (src/web/layout.ts textAsk; the owner: "If I zoom in to
// an agent working at a station. I would like to see what is being written. or read."). Asked for the one agent followed,
// arrived at a station and zoomed in on; and never on a page made to be shown to others: a fixture, a scene, a shot or a
// recording, whose pictures are published, must not carry a live agent's file contents. The page reads the rule and asks
// through it alone (colony.ts).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BAR_GAP, CARD_GAP, CARD_MARGIN, pinPlace, plateFoot, PLATE_LEAST_H, PLATE_MAX_W, PLATE_MIN_W, platePlace, plateSpot, plateWidth } from "../src/web/insets";
import { TEXT_CHROME_PX, TEXT_LEAST_LINES, TEXT_LINE_PX, TEXT_MIN_PX, TEXT_ROOM, textAsk, textFit, textHere, textStation } from "../src/web/layout";

const live = { followed: "vega", at: "shop|o|a.ts", agentPx: 140, staged: false, automated: false, search: "" };

describe("whose text the page asks for", () => {
  it("the followed agent's, at a station or on its way to one, drawn at the follow's size", () => {
    expect(textAsk(live)).toBe("vega");
    expect(textAsk({ ...live, agentPx: TEXT_MIN_PX })).toBe("vega");
  });
  it("nobody's with no one followed, away from a station, or drawn smaller", () => {
    expect(textAsk({ ...live, followed: null })).toBeNull();
    expect(textAsk({ ...live, at: null })).toBeNull();
    expect(textAsk({ ...live, agentPx: TEXT_MIN_PX - 1 })).toBeNull();
  });
});

// THE TEXT IS SHOWN ONLY AT THE STATION IT IS THE TEXT OF (layout.ts textHere): the server's world runs about half a second
// ahead of what the page draws, so the next station's text stood beside an agent still drawn at the last one, and on each
// arrival the plate was gone until a new answer came. The ask names the station the page draws the agent at or walks it
// to, the answer names it back, and the plate shows an answer only while the agent stands at that station
describe("where a text is shown", () => {
  const got = { at: "shop|o|a.ts", op: "read", path: "/work/shop/a.ts", lines: ["a"], more: 0 };
  it("standing at the station the answer names: shown", () => {
    expect(textHere(got, "shop|o|a.ts")).toBe(got);
  });
  it("an answer for another station, the last or the next: not shown", () => {
    expect(textHere(got, "shop|o|b.ts")).toBeNull();
  });
  it("on a walk, an answer that names no station, one with no lines, or none: not shown", () => {
    expect(textHere(got, null)).toBeNull();
    expect(textHere({ ...got, at: undefined }, "shop|o|a.ts")).toBeNull();
    expect(textHere({ ...got, lines: [] }, "shop|o|a.ts")).toBeNull();
    expect(textHere(null, "shop|o|a.ts")).toBeNull();
  });
  it("the station asked with: the one walked to on a walk, the one stood at when working there", () => {
    expect(textStation({ walking: true, to: "shop|o|b.ts", at: "shop|o|a.ts", pose: "vread" })).toBe("shop|o|b.ts");
    expect(textStation({ walking: false, to: "shop|o|b.ts", at: "shop|o|a.ts", pose: "vread" })).toBe("shop|o|a.ts");
    expect(textStation({ walking: false, to: null, at: null, pose: "vread" })).toBeNull();
  });
  it("none for an agent the page draws only standing there, its work over; a walk asks ahead whatever its pose", () => {
    expect(textStation({ walking: false, to: "shop|o|a.ts", at: "shop|o|a.ts", pose: "stand" })).toBeNull();
    expect(textStation({ walking: true, to: "shop|o|b.ts", at: "shop|o|a.ts", pose: "stand" })).toBe("shop|o|b.ts");
  });
  const colony = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8").replaceAll("\r\n", "\n");
  it("the page asks with the station it draws the agent at, or the one it walks to, and again as soon as that changes", () => {
    expect(colony).toContain("const walking = !!fo?.path.length, stn = fo ? textStation({ walking, to: fo.forPlace ?? null, at: fo.arrPlace ?? null, pose: fo.pose ?? null }) : null;");
    expect(colony).toContain("fetch(`./text?lane=${encodeURIComponent(lane)}&at=${encodeURIComponent(at)}`, { cache: \"no-store\" })");
    expect(colony).toContain("if (textFor !== lane || textAt !== at || now - textAsked >= 1000) {");
  });
  it("and shows what came back through textHere alone, never on a walk", () => {
    expect(colony).toContain(`if (!textHere(textGot, walking ? null : at)) { textPlate.style.display = "none"; return; }`);
    expect(colony.match(/textPlate\.style\.display = "block"/g)).toHaveLength(1);
  });
  it("an answer that comes back after a later ask's is not taken", () => {
    expect(colony).toContain("if (textFor === lane && sent > textTaken) { textTaken = sent; textGot = got?.text ?? null; wake(); }");
    expect(colony.match(/textGot = /g)).toHaveLength(3);
  });
});

describe("never on a page made to be shown to others", () => {
  it("a staged page asks nothing, whoever is followed, however close, and whatever its address says", () => {
    expect(textAsk({ ...live, staged: true })).toBeNull();
    expect(textAsk({ ...live, staged: true, search: "?text=1" })).toBeNull();
  });
  it("a page a program drives asks nothing: every shot, check and recording tool's browser says it is one", () => {
    expect(textAsk({ ...live, automated: true })).toBeNull();
  });
  it("but for the one made to prove this, which says text=1 on a live page", () => {
    expect(textAsk({ ...live, automated: true, search: "?text=1" })).toBe("vega");
  });
  it("and any page told text=0 asks nothing, wherever in its address", () => {
    for (const search of ["?text=0", "?frames=0&text=0", "?text=0&frames=0"]) expect(textAsk({ ...live, search }), search).toBeNull();
    for (const search of ["?context=0", "?text=01", "?subtext=0"]) expect(textAsk({ ...live, search }), search).toBe("vega");
  });
});

// THE PLATE SHOWS THE LINES THAT FIT IT, THE LAST ONES (layout.ts textFit): 40 lines given in a canvas 800 px tall, the
// plate's own height limit showed the first 33 and cut the rest, the lines being written
describe("the lines the plate shows", () => {
  const given = Array.from({ length: 40 }, (_, i) => `line ${i + 16}`);
  it("the last ones that fit six tenths of the canvas, and the count above says how many were left out", () => {
    const n = Math.floor((800 * TEXT_ROOM - TEXT_CHROME_PX) / TEXT_LINE_PX);
    const fit = textFit(given, 15, 800);
    expect(n).toBeLessThan(40);
    expect(fit.lines).toHaveLength(n);
    expect([fit.lines.at(-1), fit.lines[0], fit.more]).toEqual(["line 55", `line ${56 - n}`, 15 + 40 - n]);
    // (and they do fit: the plate's height limit is never reached)
    expect(fit.lines.length * TEXT_LINE_PX + TEXT_CHROME_PX).toBeLessThanOrEqual(800 * TEXT_ROOM);
  });
  it("all of them in a canvas with room, the count as given", () => {
    expect(textFit(given, 15, 1400)).toEqual({ lines: given, more: 15 });
    expect(textFit(["one"], 0, 800)).toEqual({ lines: ["one"], more: 0 });
  });
  it("never under three lines, however short the canvas", () => {
    expect(textFit(given, 0, 60)).toEqual({ lines: given.slice(-TEXT_LEAST_LINES), more: 40 - TEXT_LEAST_LINES });
  });
});

// THE PLATE STANDS BESIDE ITS AGENT AND COVERS NONE OF IT (insets.ts plateWidth, then pinPlace): at its full width beside an
// agent followed to the middle of a 1280 px canvas it had 497 px for 557 and was pushed 64 px over the agent
describe("how wide the plate may be", () => {
  const overlapX = (agent: { x0: number; x1: number }, canvasW: number) => {
    const w = plateWidth(agent, canvasW), p = pinPlace({ ...agent, y: 210, y1: 568 }, { w, h: 480 }, { w: canvasW, h: 800 });
    return { w, left: p.left, over: Math.max(0, Math.min(agent.x1, p.left + w) - Math.max(agent.x0, p.left)) };
  };
  it("the room on the agent's wider side, less the gap and the margin: beside an agent in the middle of 1280 px, clear of it and inside the canvas", () => {
    const got = overlapX({ x0: 497, x1: 783 }, 1280);
    expect(got.w).toBe(497 - CARD_GAP - CARD_MARGIN);
    expect(got.over).toBe(0);
    expect(got.left + got.w).toBeLessThanOrEqual(1280 - CARD_MARGIN);
  });
  it("its full width where there is room for it, on whichever side that is", () => {
    expect(overlapX({ x0: 200, x1: 486 }, 1920)).toMatchObject({ w: PLATE_MAX_W, over: 0 });
    expect(overlapX({ x0: 1400, x1: 1686 }, 1920)).toMatchObject({ w: PLATE_MAX_W, over: 0 });
  });
  it("clear of the agent wherever it stands in a canvas wide enough to give the least width beside it", () => {
    for (let x0 = 0; x0 + 286 <= 1280; x0 += 37) expect(overlapX({ x0, x1: x0 + 286 }, 1280).over, `agent at ${x0}`).toBe(0);
  });
  it("never under its least width, which is why a canvas too narrow for that has no plate beside the agent at all", () => {
    expect(plateWidth({ x0: 115, x1: 315 }, 430)).toBe(PLATE_MIN_W);
    expect(plateSpot({ x0: 115, x1: 315, y: 130, y1: 270 }, { w: 430, h: 800 }, 480).where).toBe("below");
  });
});

// THE PLATE NEVER STANDS OVER THE AGENT IT IS ABOUT (insets.ts plateSpot, platePlace): on a phone held upright there is no
// room beside an agent followed to the middle, and "beside, at its least width" put the plate over the agent whole
describe("where the plate goes about its agent", () => {
  const overlap = (a: { x0: number; x1: number; y: number; y1: number }, p: { left: number; top: number }, plate: { w: number; h: number }) =>
    Math.max(0, Math.min(a.x1, p.left + plate.w) - Math.max(a.x0, p.left)) * Math.max(0, Math.min(a.y1, p.top + plate.h) - Math.max(a.y, p.top));
  const phone = { w: 390, h: 844 }, tall = phone.h * TEXT_ROOM;
  it("at 390 px wide, an agent followed to the middle has the plate below it: its box and the plate share nothing", () => {
    const agent = { x0: 139, x1: 251, y: 130, y1: 270 };                         // (112 x 140 px, as a follow draws it there)
    const spot = plateSpot(agent, phone, tall);
    expect(spot.where).toBe("below");
    const plate = { w: Math.min(spot.maxW, 382), h: spot.maxH };
    const p = platePlace(spot, agent, plate, phone);
    expect(overlap(agent, p, plate)).toBe(0);
    expect(p.top).toBe(agent.y1 + CARD_GAP);
    expect(p.left).toBeGreaterThanOrEqual(CARD_MARGIN);
    expect(p.left + plate.w).toBeLessThanOrEqual(phone.w - CARD_MARGIN);
    expect(p.top + plate.h).toBeLessThanOrEqual(phone.h - CARD_MARGIN);
  });
  it("wherever the agent stands on that phone, the plate is clear of it and inside the window", () => {
    for (let y = 0; y + 140 <= phone.h; y += 44) for (let x0 = 0; x0 + 112 <= phone.w; x0 += 39) {
      const agent = { x0, x1: x0 + 112, y, y1: y + 140 }, spot = plateSpot(agent, phone, tall);
      const plate = { w: Math.min(spot.maxW, 300), h: Math.max(PLATE_LEAST_H, Math.min(spot.maxH, 300)) };
      if (spot.maxH < PLATE_LEAST_H) continue;                                   // (no room either way: held by the next case)
      const p = platePlace(spot, agent, plate, phone);
      expect(overlap(agent, p, plate), `agent at ${x0},${y}: ${spot.where}`).toBe(0);
      expect(p.left >= CARD_MARGIN && p.left + plate.w <= phone.w - CARD_MARGIN, `agent at ${x0},${y}`).toBe(true);
      expect(p.top >= 0 && p.top + plate.h <= phone.h, `agent at ${x0},${y}: ${spot.where}`).toBe(true);
    }
  });
  it("above it when the room under its feet is less than the least plate and above has more", () => {
    const low = { x0: 139, x1: 251, y: 640, y1: 780 };
    const spot = plateSpot(low, phone, tall);
    expect(spot.where).toBe("above");
    expect(spot.maxH).toBe(Math.min(tall, low.y - CARD_GAP - CARD_MARGIN));
    const p = platePlace(spot, low, { w: 300, h: 200 }, phone);
    expect(p.top + 200).toBe(low.y - CARD_GAP);
  });
  it("only as tall as the room it has there, and the lines shown are the ones that fit that room", () => {
    const agent = { x0: 139, x1: 251, y: 500, y1: 640 };
    const spot = plateSpot(agent, phone, tall);
    expect(spot).toMatchObject({ where: "below", maxH: phone.h - CARD_MARGIN - (640 + CARD_GAP) });
    const given = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`);
    const fit = textFit(given, 0, phone.h, spot.maxH);
    expect(fit.lines.length).toBe(Math.floor((spot.maxH - TEXT_CHROME_PX) / TEXT_LINE_PX));
    expect(fit.lines.at(-1)).toBe("line 40");
    expect(TEXT_CHROME_PX + fit.lines.length * TEXT_LINE_PX).toBeLessThanOrEqual(spot.maxH);
  });
  it("beside it, as before, wherever a side has the least width: its measures there are plateWidth's and the canvas's share", () => {
    const agent = { x0: 497, x1: 783, y: 210, y1: 568 };
    expect(plateSpot(agent, { w: 1280, h: 800 }, 480)).toEqual({ where: "beside", maxW: plateWidth(agent, 1280), maxH: 480 });
    expect(platePlace(plateSpot(agent, { w: 1280, h: 800 }, 480), agent, { w: 400, h: 300 }, { w: 1280, h: 800 }))
      .toEqual(pinPlace(agent, { w: 400, h: 300 }, { w: 1280, h: 800 }));
    expect(plateSpot({ x0: 292, x1: 552, y: 60, y1: 255 }, { w: 844, h: 390 }, 234).where).toBe("beside");   // (a phone on its side)
  });
  // THE ROSTER'S BAR IS THE PAGE'S OWN, FIXED OVER THE CANVAS: the plate's room ends at its top, never under its buttons
  it("at 390 px wide with the avatar bar up, the plate below the agent ends above the bar, and shows the lines that fit there", () => {
    const none = { top: 0, right: 0, bottom: 0, left: 0 } as Parameters<typeof plateFoot>[1];
    const barH = 72, foot = plateFoot(phone.h, none, barH);
    expect(foot).toBe(phone.h - BAR_GAP - barH);
    const agent = { x0: 139, x1: 251, y: 130, y1: 270 }, room = { w: phone.w, h: foot };
    const spot = plateSpot(agent, room, tall);
    expect(spot.where).toBe("below");
    const lines = textFit(Array.from({ length: 40 }, (_, i) => `line ${i + 1}`), 0, phone.h, spot.maxH).lines.length;
    const plate = { w: 382, h: TEXT_CHROME_PX + lines * TEXT_LINE_PX }, p = platePlace(spot, agent, plate, room);
    expect(p.top + plate.h).toBeLessThanOrEqual(foot - CARD_MARGIN);
    expect(overlap(agent, p, plate)).toBe(0);
    // (the glass under the canvas lifts the bar, and the room ends higher by as much)
    expect(plateFoot(phone.h, { ...none, bottom: 30 }, barH)).toBe(foot - 30);
    // (no bar, as on a page with no roster: the room is the canvas)
    expect(plateFoot(phone.h, none, 0)).toBe(phone.h);
  });
  it("the least plate is its head and three lines", () => {
    expect(PLATE_LEAST_H).toBe(TEXT_CHROME_PX + TEXT_LEAST_LINES * TEXT_LINE_PX);
  });
});

describe("the page asks through the rule alone", () => {
  it("the plate is as wide and as tall as its spot lets it be, set before it is measured and placed, and its width counts its padding", () => {
    const colony = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8").replaceAll("\r\n", "\n");
    expect(colony).toContain("const room = { w: r.width, h: plateFoot(r.height, insets, barH) };");
    expect(colony).toContain("const spot = plateSpot(agentBox, room, r.height * TEXT_ROOM);");
    // (the page is not type-checked: a name it uses and never imports is found only in a browser, as TEXT_ROOM was)
    for (const name of ["TEXT_ROOM", "TEXT_FONT", "plateSpot", "platePlace", "plateFoot", "followK", "textFit"]) {
      expect(colony, name).toMatch(new RegExp(`^import \\{[^}]*\\b${name}\\b[^}]*\\} from "\\./(layout|insets)";`, "m"));
    }
    const set = colony.indexOf("textPlate.style.maxWidth = `${spot.maxW}px`; textPlate.style.maxHeight = `${spot.maxH}px`;");
    expect(set).toBeGreaterThan(-1);
    expect(colony.indexOf("{ w: textPlate.offsetWidth, h: textPlate.offsetHeight }")).toBeGreaterThan(set);
    expect(colony).toMatch(/textPlate\.style\.cssText = "[^"]*box-sizing:border-box;[^"]*"/);
    expect(colony).not.toMatch(/textPlate\.style\.cssText = "[^"]*max-width/);
  });
  it("the plate's lines and its count above are textFit's for the room its spot has, a line as tall as the rule counts it, and it is placed by platePlace", () => {
    const colony = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8").replaceAll("\r\n", "\n");
    expect(colony).toContain("fit = textFit(textGot.lines, textGot.more || 0, r.height, spot.maxH);");
    expect(colony).toContain("const text = fit.lines.join(\"\\n\");");
    expect(colony).toContain("${fit.more ? `  (${fit.more} lines above)` : \"\"}");
    expect(colony).toContain("font:12px/${TEXT_LINE_PX}px ${TEXT_FONT};");
    expect(colony).toContain("const p = platePlace(spot, agentBox, { w: textPlate.offsetWidth, h: textPlate.offsetHeight }, room);");
    expect(colony).not.toMatch(/textGot\.lines\.join/);
  });
  const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8").replaceAll("\r\n", "\n");
  it("one request for text in the whole page, made only for the lane textAsk names", () => {
    const web = join(__dirname, "..", "src", "web");
    const asks = readdirSync(web).filter((n) => n.endsWith(".ts")).flatMap((n) => readFileSync(join(web, n), "utf8").match(/\/text\?lane=/g) ?? []);
    expect(asks).toHaveLength(1);
    expect(src).toContain("const lane = textAsk({ followed: followLane, at, agentPx: CH * view.k, staged, automated: navigator.webdriver === true, search: location.search });");
    expect(src).toContain(`if (!lane) { textFor = null; textPlate.style.display = "none"; return; }`);
  });
  it("staged is the page's own: a shot's clock, or a fixture, a state or a scene in its address", () => {
    expect(src).toContain(`const staged = typeof location !== "undefined" && (clock.shot !== null || /[?&](agents|state|contract)=/.test(location.search));`);
  });
  // (a line cut at the plate's edge with no mark read as a whole line)
  it("a line too long for the plate is cut with a mark, each line by itself", () => {
    expect(src).toMatch(/textBody\.style\.cssText = `[^`]*white-space:pre;overflow:hidden;text-overflow:ellipsis`/);
  });
  it("what comes back is set as text, never as markup", () => {
    expect(src).toContain("textBody.textContent = ");
    expect(src).not.toMatch(/text(Plate|Body|Head)\.innerHTML/);
  });
});

// THE PICTURE RECORD NEVER HOLDS IT (src/web/frames.ts): a picture is the colony's canvas read back, and the text is drawn
// over the canvas, not on it, so no picture the page keeps of itself carries a line of it
describe("the page's own picture record", () => {
  it("takes its pictures from the colony's canvas alone, and the text plate is no part of that canvas", () => {
    const frames = readFileSync(join(__dirname, "..", "src", "web", "frames.ts"), "utf8");
    const colony = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
    expect(frames).toContain("const c = view.capture();");
    expect(frames).toContain("g.drawImage(c, 0, 0, out.width, out.height);");
    expect(colony).toContain("container.append(textPlate);");
    expect(colony).toMatch(/capture\(\) \{[^}]*renderer\.domElement/);
  });
});
