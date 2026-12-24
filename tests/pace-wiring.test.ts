// HOW COLONY.TS REPORTS TO ITS PACE (src/web/pace.ts, tests/pace.test.ts): the loop waits between frames for as long as
// the last frame asked, so a step the frame drew but didn't report, a smooth motion it didn't mark, or a change from outside
// that doesn't wake it, would show late, up to the longest wait. The loop's own timing needs a browser (the frame counter
// on an idle scene and a walking one, in the cloud page run); what decides it is held here, on the parsed source.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseAst } from "rolldown/parseAst";
import { describe, expect, it } from "vitest";

type Node = { type: string; start: number; end: number; [k: string]: any };
const SRC = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
const text = (n: Node) => SRC.slice(n.start, n.end);

/** Every node under `root`, each with its ancestors, nearest first. */
function walk(root: any): { n: Node; up: Node[] }[] {
  const out: { n: Node; up: Node[] }[] = [];
  const go = (n: any, up: Node[]): void => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { n.forEach((c) => go(c, up)); return; }
    const here = typeof n.type === "string" ? n : null;
    if (here) out.push({ n: here, up });
    for (const [k, v] of Object.entries(n)) if (k !== "type" && k !== "start" && k !== "end") go(v, here ? [here, ...up] : up);
  };
  go(root, []);
  return out;
}
const ALL = walk(parseAst(SRC, { lang: "ts" }));
const fn = (name: string): Node => {
  const f = ALL.find(({ n }) => n.type === "FunctionDeclaration" && n.id?.name === name);
  if (!f) throw new Error(`no function ${name} in colony.ts`);
  return f.n;
};
const inside = (outer: Node) => ALL.filter(({ n }) => n.start >= outer.start && n.end <= outer.end);
const calls = (outer: Node, callee: string) => inside(outer).filter(({ n }) => n.type === "CallExpression" && text(n.callee) === callee);
/** The nearest block around a node: its statement list is where its report must be. */
const block = (up: Node[]) => up.find((a) => a.type === "BlockStatement")!;

describe("the loop", () => {
  it("asks for a frame only through its one scheduler", () => {
    const raf = calls({ start: 0, end: SRC.length } as Node, "requestAnimationFrame");
    expect(raf.length).toBeGreaterThan(0);
    const next = fn("nextFrame");
    for (const { n } of raf) expect(n.start >= next.start && n.end <= next.end, text(n)).toBe(true);
  });
  it("a pause leaves no frame pending, and a resume exactly one: every request first drops both kinds of the last", () => {
    // (a pending frame is an animation frame or the timer that waits for one: a stop that dropped only one, then a resume,
    // ran two loops at once, each asking its own next frame)
    const stop = fn("stopFrames");
    expect(calls(stop, "cancelAnimationFrame").map(({ n }) => text(n))).toEqual(["cancelAnimationFrame(raf)"]);
    expect(calls(stop, "clearTimeout").map(({ n }) => text(n))).toEqual(["clearTimeout(sleeper)"]);
    expect(inside(stop).some(({ n }) => n.type === "AssignmentExpression" && text(n) === "sleeper = null")).toBe(true);
    const first = (fn("nextFrame").body.body as Node[])[0];
    expect(text(first)).toBe("stopFrames();");
    const prop = (name: string) => ALL.find(({ n }) => n.type === "Property" && n.key?.name === name && n.value?.type === "FunctionExpression")!.n;
    expect(calls(prop("pause"), "stopFrames")).toHaveLength(1);
    expect(calls(prop("resume"), "nextFrame").map(({ n }) => text(n))).toEqual(["nextFrame(0)"]);
  });
  it("starts each frame afresh and ends it by waiting as long as the frame asked", () => {
    const body = fn("frame").body.body as Node[];
    expect(calls(fn("frame"), "pace.start")).toHaveLength(1);
    expect(text(body.at(-1)!)).toBe("nextFrame(pace.waitMs(now));");
  });
});

describe("every step the frame draws, reported", () => {
  const frame = fn("frame");
  it("each sprite frame worked out from the clock asks for its next one, in the same block", () => {
    // (the run and the climb are framed by the way moved, ./gait.ts: drawn every frame while they move, no clock to report)
    const steps = calls(frame, "Math.floor").filter(({ n }) => /\(now \+ o\.t0\)/.test(text(n)));
    expect(steps.length).toBeGreaterThanOrEqual(3);
    for (const { n, up } of steps) {
      const reports = calls(block(up), "pace.at").filter(({ n: c }) => /^nextStep\(now \+ o\.t0, /.test(text(c.arguments[0])));
      expect(reports.length, `no report beside ${text(n)}`).toBeGreaterThan(0);
    }
  });
  it("a generic worker's talk sheet asks for its next frame", () => {
    const at = calls(frame, "talkCell")[0];
    expect(at).toBeDefined();
    const ifs = inside(frame).filter(({ n }) => n.type === "IfStatement" && text(n.test) === "gt");
    expect(ifs).toHaveLength(1);
    expect(calls(ifs[0].n.consequent, "pace.at").some(({ n }) => /^nextStep\(now \+ o\.t0, talkFps\(gt\.row\)\)/.test(text(n.arguments[0])))).toBe(true);
  });
  it("a working machine's loop asks for its next frame", () => {
    const loop = calls(frame, "loopIndex")[0];
    expect(calls(block(loop.up), "pace.at").map(({ n }) => text(n))).toContain("pace.at(nextStep(now, 1 / d.frameS))");
  });
  it("a running clock asks for its next second", () => {
    expect(calls(fn("placeClocks"), "pace.at").map(({ n }) => text(n))).toContain("pace.at(t.clock.at + nextStep(now - t.clock.at, 1))");
  });
  it("a tap's reveal asks for a frame when it ends", () => {
    expect(calls(fn("placeLabels"), "pace.at").length).toBe(1);
  });
  it("every bob goes through bob(), and asks for its next change while its icon shows", () => {
    expect(SRC).not.toMatch(/Math\.sin\(now/);
    const bobs = calls(frame, "bob");
    expect(bobs).toHaveLength(3);
    for (const { up } of bobs) {
      const ifs = inside(block(up)).filter(({ n }) => n.type === "IfStatement" && text(n.test) === "o.icon.visible");
      expect(ifs.map(({ n }) => text(n.consequent))).toContain("pace.at(b.next);");
    }
  });
});

describe("what moves smoothly draws at the smooth rate, a staged scene every refresh", () => {
  const marks = (outer: Node, callee: string) => inside(outer).filter(({ n }) => n.type === "IfStatement" && calls(n.consequent, callee).length).map(({ n }) => text(n.test));
  it("a walk, the camera easing, the worm layer", () => {
    const tests = marks(fn("frame"), "pace.always");
    for (const t of ["o.path.length", "Math.hypot(gx, gy) * view.k > 0.1", "wormG.visible"]) expect(tests).toContain(t);
  });
  it("a staged scene or a boot keeps every refresh: it runs on its own clock", () => {
    expect(marks(fn("frame"), "pace.everyRefresh")).toEqual(["staged || !w_.__ready"]);
  });
  it("a walk is judged after the frame's step, so an arrival that set off the next walk keeps walking", () => {
    const frame = fn("frame"), step = inside(frame).find(({ n }) => n.type === "IfStatement" && text(n.test) === "o.path.length" && !calls(n.consequent, "pace.always").length)!;
    const mark = inside(frame).find(({ n }) => n.type === "IfStatement" && text(n.test) === "o.path.length" && calls(n.consequent, "pace.always").length)!;
    expect(mark.n.start).toBeGreaterThan(step.n.end);
  });
});

describe("the renderer's buffer", () => {
  it("is set once, by bufferRatio, from the screen's density and whether its main pointer is a finger", () => {
    const set = calls({ start: 0, end: SRC.length } as Node, "renderer.setPixelRatio").map(({ n }) => text(n));
    expect(set).toEqual(['renderer.setPixelRatio(bufferRatio(devicePixelRatio, matchMedia("(pointer: coarse)").matches))']);
  });
});

describe("a change from outside the frame wakes the loop", () => {
  it("a new world", () => {
    const update = ALL.find(({ n }) => n.type === "Property" && n.key?.name === "update" && n.value?.type === "FunctionExpression")!;
    expect(calls(update.n, "wake")).toHaveLength(1);
  });
  it("any input, and a resize of the window or of the page's own box", () => {
    const on = ALL.find(({ n }) => n.type === "VariableDeclarator" && n.id?.name === "WAKE_ON")!;
    const names = on.n.init.elements.map((e: Node) => e.value);
    for (const e of ["pointermove", "pointerdown", "pointerup", "wheel", "keydown", "touchstart", "touchmove", "resize"]) expect(names).toContain(e);
    const ro = ALL.find(({ n }) => n.type === "NewExpression" && text(n.callee) === "ResizeObserver")!;
    expect(calls(ro.n, "wake")).toHaveLength(1);
  });
  it("art that lands", () => {
    expect(calls({ start: 0, end: SRC.length } as Node, "artLanded.add").map(({ n }) => text(n))).toEqual(["artLanded.add(wake)"]);
    expect(calls({ start: 0, end: SRC.length } as Node, "landed").length).toBe(2);
  });
  it("a file's text that comes back for the plate: taking it wakes the loop", () => {
    const took = inside({ start: 0, end: SRC.length } as Node).filter(({ n }) => n.type === "IfStatement" && /^textFor === lane && sent > textTaken$/.test(text(n.test)));
    expect(took).toHaveLength(1);
    expect(calls(took[0].n.consequent, "wake")).toHaveLength(1);
  });
  it("a floor sheet that lands: it wakes the loop, and the frame lays the building before anything is drawn", () => {
    expect(calls(fn("floorArtLanded"), "wake")).toHaveLength(1);
    const body = fn("frame").body.body as Node[];
    const lay = body.findIndex((s) => s.type === "IfStatement" && text(s.test) === "landedDue");
    expect(lay, "the frame takes landed floor art").toBeGreaterThan(-1);
    expect(calls(body[lay], "takeFloorArt")).toHaveLength(1);
    expect(calls(body[lay], "apply")).toHaveLength(1);
    const draw = calls(fn("frame"), "renderer.render")[0];
    expect(body[lay].end).toBeLessThan(draw.n.start);
  });
  it("and a wake restarts the frame's real length, so a walk the world set off takes one step, not the wait's worth", () => {
    expect(inside(fn("wake")).some(({ n }) => n.type === "AssignmentExpression" && text(n) === "last = clock.now()")).toBe(true);
  });
});
