// The agent bar's answers (src/web/agent-bar.ts): the ring as the context window, the mark that tells who is at work, and
// the follow-the-working view that moves only between agents at work.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { faceOpacity, markOf, PORTRAIT_ROW, portraitOf, ringOf, RING_TRACK, shelfOf, SLEEPERS_ROW, SLEEPERS_ROWS, sleepersRows, tourStep, TOUR_DWELL_S, type Tour } from "../src/web/agent-bar";

// EVERY PORTRAIT LOOKS THREE-QUARTER TO THE FRONT (the owner: "I'd like all the agents to look diagonally to the
// front"): a character's is cut from its idle stand; no generic look's row turns three-quarter (its walk is
// side on, its coffee full front), so a look's is its own portrait file, drawn for the bar
describe("the portrait", () => {
  const rows: string[] = JSON.parse(readFileSync(join(__dirname, "..", "web", "art", "colony.json"), "utf8")).rows;
  it("a character's is cut from its still's idle stand, the walk row; a generic look's is its own portrait, drawn whole", () => {
    expect(portraitOf(true, "rigel", "b", (f) => f)).toEqual({ file: "./cast/char-rigel.webp", cut: rows.indexOf("walk") });
    expect(portraitOf(false, "nobody", "b", (f) => f)).toEqual({ file: "./art/face-b.webp", cut: null });
    expect(PORTRAIT_ROW).toBe("walk");
  });
  it("every generic look has its portrait in the repo, square", () => {
    const looks: string[] = JSON.parse(readFileSync(join(__dirname, "..", "web", "art", "colony.json"), "utf8")).looks;
    for (const k of looks) {
      const b = readFileSync(join(__dirname, "..", "web", "art", `face-${k}.webp`));
      // (a lossless WebP: its width and height, minus one, are 14-bit fields after the VP8L signature byte)
      expect(b.toString("ascii", 12, 16), k).toBe("VP8L");
      const bits = b.readUInt32LE(21), w = (bits & 0x3fff) + 1, h = ((bits >> 14) & 0x3fff) + 1;
      expect([w, h], k).toEqual([192, 192]);
    }
  });
  it("roster.ts draws the portrait portraitOf gives: a character's cut from its row, a look's whole", () => {
    const src = readFileSync(join(__dirname, "..", "src", "web", "roster.ts"), "utf8");
    expect(src).toContain("const p = portraitOf(own, lane, look, (f) => stillFile(f, phone));");
    expect(src).toContain("if (p.cut === null) g.drawImage(img, 0, 0, FACE, FACE);");
    expect(src).toContain("g.drawImage(img, (cw - side) / 2, p.cut * ch + ch * 0.06, side, side, 0, 0, FACE, FACE);");
    expect(src).not.toContain("workers-${look}");
  });
});

// THE WIRING: roster.ts applies these answers and decides nothing of its own; each line below is the one place it does
describe("the bar applies the answers", () => {
  const src = readFileSync(join(__dirname, "..", "src", "web", "roster.ts"), "utf8");
  const html = readFileSync(join(__dirname, "..", "web", "index.html"), "utf8");
  it("sets each face's ring from its context window and its mark from markOf, on every world", () => {
    expect(src).toContain(`b.style.setProperty("--ring", ringOf(w.color, w.context));`);
    expect(src).toContain("const mark = markOf(w);");
    expect(src).toContain("b.dataset.mark = mark;");
    expect(src).toContain("b.style.opacity = faceOpacity(mark);");
    expect(html).toMatch(/#roster button \{[^}]*background: var\(--ring/);
    for (const mark of ["work", "rest", "hand", "none"]) expect(html).toContain(`#roster button[data-mark="${mark}"]::after`);
  });
  it("between tasks the dot is a hollow grey ring, at work a solid green, and nothing else on the face changes", () => {
    expect(html).toContain(`#roster button[data-mark="work"]::after { background: #5ee08a; }`);
    expect(html).toContain(`#roster button[data-mark="rest"]::after { background: #16261f; border: 2px solid #8a9a90; }`);
  });
  it("the follow-who-is-working button stands apart from the bar, top left, a glass panel like the overlay icons", () => {
    expect(src).not.toContain("bar.append(tourBtn)");
    expect(src).toContain('follow.id = "follow";');
    expect(src).toContain("follow.append(tourBtn);");
    expect(src).toContain("document.body.append(bar, name, follow, list);");
    expect(html).toMatch(/#follow \{ position: absolute; top: 12px; left: 12px;[^}]*backdrop-filter: blur\(12px\)/);
    expect(html).not.toContain("#roster #roster-tour");
  });
  it("follows only who the world says is at work, by tourStep, in the bar's order, and starts off", () => {
    expect(src).toContain("working = new Set(workers.filter((w) => w.working).map((w) => w.lane));");
    expect(src).toContain("barOrder = order.map((w) => w.lane);");
    expect(src).toContain("const next = tourStep(tour, barOrder, working, now());");
    expect(src).toContain("view.follow(next.lane);");
    expect(src).toMatch(/let tour: Tour \| null = null,/);
  });
});

// THE SLEEPERS LEAVE THE BAR (the owner's "Yes." to: sleeping agents leave the bar and sit behind one counter at its end,
// opening in up to three rows)
describe("the sleepers sit behind one counter at the bar's end", () => {
  const up = (lane: string) => ({ lane, at: { room: "floor" } }), asleep = (lane: string) => ({ lane, at: { room: "sleep" } });
  const lanes = (n: number, p: string) => Array.from({ length: n }, (_, i) => `${p}${String(i).padStart(2, "0")}`);
  it("the bar holds only the agents up and the list only the asleep, each in the bar's order, with 16 or 30 asleep", () => {
    for (const n of [16, 30]) {
      const order = [...lanes(4, "a").map(up), ...lanes(n, "z").map(asleep)];
      expect(shelfOf(order)).toEqual({ bar: lanes(4, "a"), asleep: lanes(n, "z") });
    }
  });
  it("a sleeper that wakes is back in the bar, and with nobody asleep the list is empty", () => {
    expect(shelfOf([up("a"), asleep("b"), up("c")])).toEqual({ bar: ["a", "c"], asleep: ["b"] });
    expect(shelfOf([up("a"), up("b"), up("c")])).toEqual({ bar: ["a", "b", "c"], asleep: [] });
  });
  it("the list shows rows of five, at most three of them, and scrolls past that", () => {
    expect([0, 1, 5, 6, 15, 16, 30].map((n) => sleepersRows(n))).toEqual([
      { rows: 0, scrolls: false }, { rows: 1, scrolls: false }, { rows: 1, scrolls: false }, { rows: 2, scrolls: false },
      { rows: 3, scrolls: false }, { rows: 3, scrolls: true }, { rows: 3, scrolls: true }]);
    expect([SLEEPERS_ROW, SLEEPERS_ROWS]).toEqual([5, 3]);
  });
  const src = readFileSync(join(__dirname, "..", "src", "web", "roster.ts"), "utf8");
  const html = readFileSync(join(__dirname, "..", "web", "index.html"), "utf8");
  it("the bar puts each face where shelfOf says, the counter last, hidden with nobody asleep, and the list closes empty", () => {
    expect(src).toContain("const shelf = shelfOf(order);");
    expect(src).toContain("bar.append(count);");
    expect(src).toContain("count.hidden = !shelf.asleep.length;");
    expect(src).toContain("if (!shelf.asleep.length) list.hidden = true;");
    expect(src).not.toContain("bar.append(b);");
  });
  it("the list is a grid of five columns, three rows tall at most, scrolling past them", () => {
    expect(html).toMatch(/#sleepers \{[^}]*grid-template-columns: repeat\(5, 52px\);[^}]*max-height: calc\(3 \* 52px \+ 2 \* 8px\);[^}]*overflow-y: auto;/);
    expect(html).toContain("#sleepers[hidden] { display: none; }");
  });
  it("past fifteen asleep the list shows the top of a fourth row, a cue that it scrolls; at fifteen or fewer, no peek", () => {
    expect(src).toContain("list.dataset.scrolls = String(sleepersRows(shelf.asleep.length).scrolls);");
    expect(html).toContain('#sleepers[data-scrolls="true"] { max-height: calc(3 * 52px + 3 * 8px + 18px); }');
    expect([15, 16].map((n) => sleepersRows(n).scrolls)).toEqual([false, true]);
  });
});

describe("the ring round a face is its context window", () => {
  it("fills the agent's hue clockwise to how full the window is, the rest the track", () => {
    expect(ringOf("#e05f5f", 0.25)).toBe(`conic-gradient(#e05f5f 0 25%, ${RING_TRACK} 25% 100%)`);
    expect(ringOf("#e05f5f", 0.333)).toBe(`conic-gradient(#e05f5f 0 33.3%, ${RING_TRACK} 33.3% 100%)`);
  });
  it("is the track alone when the window isn't known, and never over full or under empty", () => {
    for (const unknown of [null, undefined, Number.NaN]) expect(ringOf("#e05f5f", unknown)).toBe(`conic-gradient(${RING_TRACK} 0 100%)`);
    expect(ringOf("#e05f5f", 1.4)).toContain("#e05f5f 0 100%");
    expect(ringOf("#e05f5f", -0.2)).toContain("#e05f5f 0 0%");
  });
});

describe("the mark on a face tells who is at work", () => {
  const w = (x: { working?: boolean; waiting?: boolean; room?: string }) => ({ working: x.working, waiting: x.waiting ?? false, at: { room: x.room ?? "floor" } });
  it("work while at work, rest between tasks, the hand while its turn waits on the user, none asleep", () => {
    expect(markOf(w({ working: true }))).toBe("work");
    expect(markOf(w({ working: false, room: "cafe" }))).toBe("rest");
    expect(markOf(w({ working: false, waiting: true }))).toBe("hand");
    expect(markOf(w({ working: true, room: "sleep" }))).toBe("none");
    // (a world recorded before `working` was carried: not at work)
    expect(markOf(w({}))).toBe("rest");
  });
  it("the hand up wins over at work: a turn blocked on the user is what the mark says first", () => {
    expect(markOf(w({ working: true, waiting: true }))).toBe("hand");
  });
  it("an agent that is up keeps its face whole, between tasks too; only the dot tells rest from work; asleep left to the sleep look", () => {
    expect(faceOpacity("rest")).toBe("1");
    expect(faceOpacity("work")).toBe("1");
    expect(faceOpacity("hand")).toBe("1");
    expect(faceOpacity("none")).toBe("");
  });
});

describe("the follow-the-working view moves only between agents at work", () => {
  const ORDER = ["a", "b", "c", "d"];
  const step = (tour: Tour, working: string[], now: number) => tourStep(tour, ORDER, new Set(working), now);
  const none: Tour = { lane: null, since: 0 };

  it("goes to the first at work in the bar's order, and to nobody when none works", () => {
    expect(step(none, ["c", "b"], 10)).toEqual({ lane: "b", since: 10 });
    expect(step(none, [], 10)).toBe(none);
    expect(step({ lane: "b", since: 3 }, [], 10)).toEqual({ lane: null, since: 10 });
  });

  it("stays on one at work for the dwell while others work, then moves to the next, round to the first", () => {
    const on: Tour = { lane: "b", since: 100 };
    expect(step(on, ["a", "b", "d"], 100 + TOUR_DWELL_S - 0.1)).toBe(on);
    expect(step(on, ["a", "b", "d"], 100 + TOUR_DWELL_S)).toEqual({ lane: "d", since: 100 + TOUR_DWELL_S });
    expect(step({ lane: "d", since: 0 }, ["a", "b", "d"], 50)).toEqual({ lane: "a", since: 50 });
  });

  it("the dwell is 15 s, the lead's starting value, and the default the bar uses", () => {
    expect(TOUR_DWELL_S).toBe(15);
    const on: Tour = { lane: "b", since: 0 };
    expect(tourStep(on, ORDER, new Set(["b", "c"]), 14.9)).toBe(on);
    expect(tourStep(on, ORDER, new Set(["b", "c"]), 15)).toEqual({ lane: "c", since: 15 });
  });

  it("stays on the only one at work however long", () => {
    const on: Tour = { lane: "c", since: 0 };
    expect(step(on, ["c"], 10_000)).toBe(on);
  });

  it("leaves one that stopped at once, for the next at work after it", () => {
    expect(step({ lane: "b", since: 99 }, ["a", "c"], 100)).toEqual({ lane: "c", since: 100 });
    expect(step({ lane: "gone", since: 99 }, ["c"], 100)).toEqual({ lane: "c", since: 100 });
  });

  it("never lands on one not at work", () => {
    let tour: Tour = none;
    const working = ["b", "d"];
    for (let t = 0; t < 200; t += 1) {
      tour = step(tour, working, t);
      expect(working).toContain(tour.lane);
    }
  });
});
