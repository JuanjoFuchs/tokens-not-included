// EVERY OVERLAY IN FRONT OF THE COLONY, ON EVERY COMMIT (JJ: "whenever an overlay is displayed, the overlay takes the
// front ... That's why it's called an overlay."): every order a colony mesh can take is in ./orders.ts, so this can hold each
// overlay's lowest piece over all of them however an order is computed; and colony.ts may set a drawing order only from that
// table or an overlay's own module, so no order slips past it. scripts/power_check.py still reads the scene as drawn.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { labelOrder } from "../src/web/heat";
import { COLONY_ORDER, colonyOrders, DIM_ORDER, OVER_DIM, OVERLAY_FRONT } from "../src/web/orders";
import { orderWrites, type OrderRules } from "./order-writes";


describe("the colony's drawing orders, against the overlays", () => {
  // (JJ, asked whether overlay 7 keeps the names over it: "No, every overlay is truly an overlay.": no overlay has an exception)
  it.each(Object.entries(OVERLAY_FRONT))("overlay %s draws in front of every order a colony mesh can take, the names, hands, tip and tags included", (overlay, front) => {
    const orders = colonyOrders();
    for (const what of ["name, an overlay on", "name, an overlay on's bar fill", "hand", "tip", "tag", "tag's bar fill"]) expect(orders.map((o) => o.what), what).toContain(what);
    for (const { what, order } of orders) expect(order, `${what} under overlay ${overlay}`).toBeLessThan(front);
  });
  it("what the dim leaves lit is each an order the colony really takes, so a renamed one can't leave a hole", () => {
    const names = colonyOrders().map((o) => o.what);
    for (const e of OVER_DIM) expect(names, e).toContain(e);
  });
  it("a name's resting order is the table's", () => {
    expect(labelOrder(false)).toBe(COLONY_ORDER.name);
  });
});

// (JJ: "all the overlays should behave like that, like overlay seven, because it darkens everything else": one dim for all)
describe("the one dim, against every overlay's pieces and the colony", () => {
  it("over everything it darkens, the rooms, the stations and the agents with what they hold; under what stays read", () => {
    for (const { what, order } of colonyOrders()) {
      if (DIM_ORDER.darkens(what)) expect(order, `${what} under the dim`).toBeLessThan(DIM_ORDER.order);
      else expect(order, `${what} over the dim`).toBeGreaterThan(DIM_ORDER.order);
    }
    for (const what of ["agent", "blanket", "prop", "name", "clock"]) expect(DIM_ORDER.darkens(what), what).toBe(true);
  });
  it.each(Object.entries(OVERLAY_FRONT))("under overlay %s's pieces", (_, front) => {
    expect(DIM_ORDER.order).toBeLessThan(front);
  });
});

describe("the page sets a drawing order only from the table or an overlay's module", () => {
  // (read from each file's syntax tree, so a write spelled another way, `+=`, an Object.assign or a number behind a const, is seen)
  const RULES: OrderRules = {
    tables: ["COLONY_ORDER", "HEAT_ORDER", "WORM_ORDER", "GIT_ORDER", "POWER_ORDER", "RUNS_ORDER"],
    // (fillOrder's plate is an order, traced; the others take a flag, an id or a kind)
    fns: { labelOrder: null, fillOrder: 0, wormStampOrder: null, wormShadeOrder: null, powerOrderOf: null },
    consts: ["OVERLAY_DIM_ORDER"],
    // (each helper's order argument by position: pathMark(color, ro), solid(color, w, h, x, y, ro, g), gitSolid(color, w, h,
    // x, y, z, group, order))
    helpers: { pathMark: 1, solid: 5, gitSolid: 7 },
  };
  /** Which tables and order functions each module declares itself. */
  const OWNS: Record<string, string[]> = { "orders.ts": ["COLONY_ORDER"], "heat.ts": ["HEAT_ORDER", "labelOrder", "fillOrder"],
    "worm.ts": ["WORM_ORDER", "wormStampOrder", "wormShadeOrder"], "gitchart.ts": ["GIT_ORDER"], "power.ts": ["POWER_ORDER", "powerOrderOf"], "runs.ts": ["RUNS_ORDER"],
    "dim.ts": ["OVERLAY_DIM_ORDER"] };
  const WEB = join(__dirname, "..", "src", "web");
  const files = readdirSync(WEB).filter((f) => f.endsWith(".ts"));
  const writes = files.flatMap((f) => orderWrites(readFileSync(join(WEB, f), "utf8"), { ...RULES, own: OWNS[f] ?? [] }).map((w) => ({ ...w, file: f })));
  it("every order any page file sets traces to the table, an overlay's order, or an order helper's argument", () => {
    // (the page's files were read, the one that sets most orders among them: a count of files would move with every file
    // added or merged away)
    expect(files).toEqual(expect.arrayContaining(["colony.ts", "heat.ts", "power.ts", "gitchart.ts", "orders.ts"]));
    expect(writes.filter((w) => w.file === "colony.ts").length).toBeGreaterThan(20);
    expect(writes.filter((w) => w.refused).map((w) => `${w.file}:${w.line}: ${w.refused} (${w.text})`)).toEqual([]);
  });
  // (the reader itself, on the spellings a text pattern missed, each beside a clean twin)
  const one = (code: string) => orderWrites(`import { COLONY_ORDER } from "./orders";\nconst m = {};\n${code}`, RULES);
  it.each([
    ["no spaces", "m.renderOrder=13;"],
    ["changed in place", "m.renderOrder += 1;"],
    ["through Object.assign", "Object.assign(m, { renderOrder: 13 });"],
    ["a number behind a const", "const TOP = 13; m.renderOrder = TOP;"],
    ["a number behind two consts", "const A = 13, B = A; m.renderOrder = B;"],
    ["computed from the table", "m.renderOrder = COLONY_ORDER.tag + 1;"],
    ["named by a string", "m[\"renderOrder\"] = 13;"],
    ["a parameter of a function that isn't a helper", "const f = (o) => { m.renderOrder = o; };"],
    ["through an order function given a number", "import { fillOrder } from \"./heat\"; m.renderOrder = fillOrder(13);"],
    ["from a piece's own field", "const p = { order: 13 }; m.renderOrder = p.order;"],
    ["from a table of the file's own that shadows one", "const COLONY_ORDER = { tag: 13 }; m.renderOrder = COLONY_ORDER.tag;"],
  ])("refuses an order set %s", (_, code) => {
    expect(one(code).some((w) => w.refused)).toBe(true);
  });
  it.each([
    ["from the table", "m.renderOrder = COLONY_ORDER.tag;"],
    ["through Object.assign from the table", "Object.assign(m, { renderOrder: COLONY_ORDER.tag });"],
    ["through a const naming the table", "const T = COLONY_ORDER; m.renderOrder = T.tag;"],
    ["through a const holding a table order", "const TOP = COLONY_ORDER.tag; m.renderOrder = TOP;"],
    ["through an order function given a table order", "import { fillOrder } from \"./heat\"; m.renderOrder = fillOrder(COLONY_ORDER.tag);"],
    ["from a power piece's kind", "import { powerOrderOf } from \"./power\"; m.renderOrder = powerOrderOf(\"plate\");"],
  ])("takes an order set %s", (_, code) => {
    const w = one(code);
    expect(w.length).toBeGreaterThan(0);
    expect(w.filter((x) => x.refused)).toEqual([]);
  });
});
