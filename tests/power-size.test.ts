// OVERLAY 8 STAYS SEEN ZOOMED OUT (JJ, on a real phone: each cable and its colour clearly, the
// sockets and the $/h labels too). Its parts were sized in world units only, so on a phone zoomed out (a ~3800-unit
// building in ~390 px, k ~0.1) a 10-unit cable was a 1 px hairline whose colour couldn't be told. Now each keeps a floor in
// screen px (power.ts powerSizes), and the page draws it again when a zoom moves its sizes (powerResized).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CABLE_BOTTOM, cableCenter, floorCable, floorPlates, floorPower, UNSPENT_SOCKETS, powerBuildWhy, powerFloors, powerInPlace, powerPieces, stackHeight, totalPlateX, POWER_MIN_PX, POWER_ORDER, POWER_WORLD, powerColor, powerResized, powerSizes, POWER_SCALE, socketX } from "../src/web/power";
import { colonyOrders } from "../src/web/orders";

const PHONE_LABEL = 15;    // colony.ts minPx() on a narrow screen
const OUT = 0.1, NEAR = 2; // screen px a world unit: the user's phone zoomed out; a desktop zoomed in

describe("overlay 8's sizes", () => {
  it("zoomed out on a phone, every part keeps its floor on screen", () => {
    const z = powerSizes(OUT, PHONE_LABEL);
    expect(z.cable * OUT).toBeGreaterThanOrEqual(POWER_MIN_PX.cable);
    expect(z.edge * OUT).toBeGreaterThanOrEqual(POWER_MIN_PX.edge);
    expect(z.drop * OUT).toBeGreaterThanOrEqual(POWER_MIN_PX.drop);
    expect(z.socket * OUT).toBeGreaterThanOrEqual(POWER_MIN_PX.socket);
    expect(z.plateH * OUT).toBeGreaterThanOrEqual(PHONE_LABEL);
    // (what main drew there: a 10-unit cable is 1 px)
    expect(POWER_WORLD.cable * OUT).toBeLessThan(POWER_MIN_PX.cable);
  });
  it("zoomed in, its world sizes, as before", () => {
    expect(powerSizes(NEAR, PHONE_LABEL)).toEqual(POWER_WORLD);
  });
  it("a grown socket lifts its rise and its plate's width with it, so the parts keep their places", () => {
    const z = powerSizes(OUT, PHONE_LABEL);
    expect(z.socketUp / z.socket).toBeCloseTo(POWER_WORLD.socketUp / POWER_WORLD.socket);
    expect(z.plateW / z.plateH).toBeCloseTo(POWER_WORLD.plateW / POWER_WORLD.plateH);
  });
  it("a thicker cable grows up into its own room: its bottom edge stays where it was, under its floor's line", () => {
    for (const k of [NEAR, OUT]) {
      const c = powerSizes(k, PHONE_LABEL).cable, mid = cableCenter(c);
      expect(mid - c / 2, `k ${k}`).toBeCloseTo(cableCenter(POWER_WORLD.cable) - POWER_WORLD.cable / 2);
    }
    expect(cableCenter(POWER_WORLD.cable)).toBe(-POWER_WORLD.cable);   // (zoomed in: where main drew it)
  });
  it("is drawn again when a zoom moves its sizes, not on every frame", () => {
    const at = powerSizes(OUT, PHONE_LABEL);
    expect(powerResized(null, OUT, PHONE_LABEL)).toBe(false);          // (overlay 8 off: nothing drawn)
    expect(powerResized(at, OUT, PHONE_LABEL)).toBe(false);
    expect(powerResized(at, OUT * 1.02, PHONE_LABEL)).toBe(false);     // (a hair: no redraw)
    expect(powerResized(at, OUT / 2, PHONE_LABEL)).toBe(true);
    const near = powerSizes(NEAR, PHONE_LABEL);
    expect(powerResized(near, NEAR * 3, PHONE_LABEL)).toBe(false);     // (zoomed in further: world sizes still)
  });
  // (the scale's colours against the floor's own art are measured by the art pipeline, with it: power-contrast)
});

// A FLOOR THAT CAN'T HOLD ITS SOCKETS SHOWS ITS TOTAL ON THE CABLE (the first phone build's shot: zoomed all the way out a
// room is 25 CSS px, and cable, rise, socket and plate stood 29, so each floor's climbed into the room above). Then no
// sockets or drops: the cable, its colours run as before, and one plate on its line beside the feed.
describe("how a floor's power is laid out", () => {
  const cable = floorCable([{ key: "a", x: 1000 }, { key: "b", x: 1400 }],
    { window_s: 3600, stations: { a: { usd: 0.3, calls: 1, by: {} }, b: { usd: 4.5, calls: 1, by: {} } } }, 100)!;
  const ROOM = 250;                                                  // (a room's height above its line, world units)
  it("zoomed in, a room holds the stack: each station its socket and plate, over it", () => {
    const z = powerSizes(NEAR, PHONE_LABEL), l = floorPower("shop", cable, z, ROOM);
    expect(l.rise).toBe(z.socketUp);
    expect(l.plates.map((p) => p.key)).toEqual(["a", "b"]);
    for (const p of l.plates) expect(p.dy).toBeCloseTo(cableCenter(z.cable) + z.socketUp + z.socket / 2 + 4 + z.plateH / 2);
    expect(stackHeight(z)).toBeLessThanOrEqual(ROOM);
  });
  it("zoomed out, a 25 px room can't: the total on the cable line beside the feed, inside its own room (the sockets stay)", () => {
    const z = powerSizes(OUT, PHONE_LABEL), l = floorPower("shop", cable, z, ROOM);
    expect(ROOM * OUT).toBe(25);
    expect(stackHeight(z) * OUT).toBeGreaterThan(25);
    expect(l.plates).toHaveLength(1);
    const [p] = l.plates;
    expect([p.key, p.label]).toEqual(["floor|shop", "$4.80/h"]);
    expect(p.x - z.plateW / 2).toBeGreaterThan(100 + z.socket * 0.625);                 // (beside the feed, not on it)
    expect(p.dy - z.plateH / 2).toBeCloseTo(-CABLE_BOTTOM);                          // (its foot on the cable's)
    expect(p.dy + z.plateH / 2).toBeLessThanOrEqual(ROOM);                           // (its head in its own room)
  });
  it("a room that holds the stack but whose plates would touch: the same total on the cable", () => {
    const close = floorCable([{ key: "a", x: 1000 }, { key: "b", x: 1100 }],
      { window_s: 3600, stations: { a: { usd: 1, calls: 1, by: {} }, b: { usd: 1, calls: 1, by: {} } } }, 100)!;
    const l = floorPower("shop", close, powerSizes(NEAR, PHONE_LABEL), ROOM);
    expect(l.plates.map((p) => p.key)).toEqual(["floor|shop"]);
  });
});

// EVERY STATION ITS SOCKET, AT EVERY ZOOM (JJ, live: "I'm toggling number eight, the spend
// power. And ... at this some l zoom level I don't see um the sockets in all of the stations. I would expect to see them.
// Always."). Until now a floor whose plates didn't fit side by side, or whose room was short of the whole stack, dropped
// every socket with its plates, and a station that drew nothing had none. The plates still switch to the floor's total
// (option b); the sockets stay, their rise shrunk where the room is short, and an idle station has one too,
// at $0.00/h in the scale's coolest colour (built with idle stations in; UNSPENT_SOCKETS the one switch).
describe("every station its socket, at every zoom", () => {
  const spend = { window_s: 3600, stations: { a: { usd: 1, calls: 1, by: {} }, b: { usd: 1, calls: 1, by: {} } } };
  // (a and b 100 apart, so their plates touch at any zoom; c drew nothing)
  const stations = [{ key: "a", x: 1000 }, { key: "b", x: 1100 }, { key: "c", x: 1600 }];
  const sockets = (k: number, roomH: number) => {
    const z = powerSizes(k, PHONE_LABEL), cable = floorCable(stations, spend, 100, POWER_SCALE, true)!;
    return { z, lay: floorPower("shop", cable, z, roomH), ps: powerPieces("shop", 500, cable, floorPower("shop", cable, z, roomH), z) };
  };
  for (const k of [NEAR, 1, 0.6, 0.4, 0.3, 0.2, OUT]) for (const roomH of [250, 4000]) it(`k ${k}, a room ${roomH} tall: a, b and c each a socket on its drop`, () => {
    const { ps } = sockets(k, roomH), ids = ps.map((p) => p.id);
    for (const s of ["a", "b", "c"]) {
      expect(ids, s).toContain(`shop|socket|${s}`);
      expect(ids, s).toContain(`shop|drop|${s}|0`);
    }
  });
  it("the idle station's socket and drop: $0.00/h, the scale's coolest colour", () => {
    const { ps } = sockets(NEAR, 4000), c = floorCable(stations, spend, 100, POWER_SCALE, true)!;
    expect(c.drops.find((d) => d.key === "c")).toMatchObject({ perH: 0, label: "$0.00/h", color: powerColor(0) });
    expect(ps.find((p) => p.id === "shop|socket|c")!.color).toBe(powerColor(0));
  });
  it("a floor where nothing drew still has its cable and sockets; with the switch off, none, as before", () => {
    const none = { window_s: 3600, stations: {} };
    expect(floorCable(stations, none, 100, POWER_SCALE, true)!.drops.map((d) => d.key)).toEqual(["a", "b", "c"]);
    expect(floorCable(stations, none, 100, POWER_SCALE, false)).toBeNull();
    expect(floorCable(stations, spend, 100, POWER_SCALE, false)!.drops.map((d) => d.key)).toEqual(["a", "b"]);
  });
  it("the page passes the switch: UNSPENT_SOCKETS, on", () => {
    expect(UNSPENT_SOCKETS).toBe(true);
    expect(readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8")).toMatch(/model\.power, feed, POWER_SCALE, UNSPENT_SOCKETS\);/);
  });
  it("a short room: the socket's rise shrinks so the socket stays inside it; a tall one keeps its whole rise", () => {
    // (zoomed all the way out on a phone a room is 25 px: OUT, 250 world units; the socket's top under the ceiling)
    for (const k of [NEAR, 0.4, OUT]) {
      const { z, lay } = sockets(k, 250);
      expect(cableCenter(z.cable) + lay.rise + z.socket / 2, `k ${k}`).toBeLessThanOrEqual(250);
      expect(lay.rise, `k ${k}`).toBeGreaterThanOrEqual(0);
      expect(lay.rise, `k ${k}`).toBeLessThanOrEqual(z.socketUp);
    }
    const tight = (() => { const z = powerSizes(OUT, PHONE_LABEL); return { z, lay: floorPower("shop", floorCable(stations, spend, 100, POWER_SCALE, true)!, z, cableCenter(z.cable) + z.socket / 2 + 40) }; })();
    expect(tight.lay.rise).toBeCloseTo(40);
    expect(sockets(NEAR, 4000).lay.rise).toBe(sockets(NEAR, 4000).z.socketUp);
  });
  // THE RISE IS THE ROOM'S SPARE HEIGHT, IN THREE CASES (M2 on the sockets-always merge: a plant forcing rise 0 in the
  // whole short-room branch stayed green, and at phone minimum zoom every socket sat flat on the cable, though those rooms
  // hold the full rise). a and b are 100 apart, so their plates never fit and every case below is that branch.
  for (const k of [NEAR, 0.4, OUT]) describe(`the rise at k ${k}`, () => {
    const z = powerSizes(k, PHONE_LABEL), floorTop = cableCenter(z.cable) + z.socket / 2;   // (the socket's top, at rise 0)
    const at = (roomH: number) => sockets(k, roomH);
    const finite = (ps: ReturnType<typeof at>["ps"]) => ps.every((p) => [p.x, p.y, p.w, p.h].every(Number.isFinite) && p.w >= 0 && p.h >= 0);
    it("a room that holds the whole rise: the whole rise, even with the plates switched to the floor's total", () => {
      const { lay, ps } = at(floorTop + z.socketUp + 1);
      expect(lay.plates[0].key).toBe("floor|shop");
      expect(lay.rise).toBe(z.socketUp);
      expect(finite(ps)).toBe(true);
    });
    it("a room between the socket at the cable and the whole rise: a rise between none and whole, the socket's top at the ceiling", () => {
      const roomH = floorTop + z.socketUp / 2, { lay, ps } = at(roomH);
      expect(lay.rise).toBeGreaterThan(0);
      expect(lay.rise).toBeLessThan(z.socketUp);
      expect(floorTop + lay.rise).toBeCloseTo(roomH);
      expect(finite(ps)).toBe(true);
    });
    it("only a room too short for the socket at the cable: no rise, the socket on the cable, still drawn, no size negative", () => {
      const { lay, ps } = at(floorTop - 5);
      expect(lay.rise).toBe(0);
      expect(ps.map((p) => p.id)).toContain("shop|socket|a");
      expect(finite(ps)).toBe(true);
    });
  });
  it("each socket stands at its rise, its drop up to it, in a room short enough to cut the rise", () => {
    const z0 = powerSizes(OUT, PHONE_LABEL), { z, lay, ps } = sockets(OUT, cableCenter(z0.cable) + z0.socket / 2 + 40), cy = 500 + cableCenter(z.cable);
    expect(lay.rise).toBeLessThan(z.socketUp);
    expect(ps.find((p) => p.id === "shop|socket|a")!.y).toBeCloseTo(cy + lay.rise);
    const drops = ps.filter((p) => p.id.startsWith("shop|drop|a|"));
    expect(drops.reduce((h, p) => h + p.h - 0.5, 0)).toBeCloseTo(lay.rise);
  });
});

// A PINCH RESIZES, IT DOESN'T REBUILD (a round on power-min: with overlay 8 on, zoom-out frames p95 100 ms,
// worst 600-1117 ms against 33/50 off: the whole layer was rebuilt every 5%). Every part of a floor's power is a piece with a
// stable id; a zoom within one mode gives the same pieces at new sizes, so the page moves and scales the meshes it has.
describe("a floor's power as pieces", () => {
  const cable = floorCable([{ key: "a", x: 1000 }, { key: "b", x: 3000 }],
    { window_s: 3600, stations: { a: { usd: 0.3, calls: 1, by: {} }, b: { usd: 4.5, calls: 1, by: {} } } }, 100)!;
  const piecesAt = (k: number, roomH: number) => { const z = powerSizes(k, PHONE_LABEL); return powerPieces("shop", 500, cable, floorPower("shop", cable, z, roomH), z); };
  it("a zoom within one mode: the same pieces, by id, at new sizes", () => {
    const a = piecesAt(0.4, 4000), b = piecesAt(0.3, 4000);
    expect(a.map((p) => p.id)).toEqual(b.map((p) => p.id));
    expect(a.some((p, i) => p.h !== b[i].h)).toBe(true);
    expect(a.map((p) => p.id)).toContain("shop|socket|a");
  });
  // AS THE PAGE LAYS IT OUT, ACROSS A WHOLE PINCH (card 71 on the TNI board: 12 full builds were left in a phone pinch sweep
  // after the in-place path). The page hands floorCable each socket's x (socketX), which moves with the socket's size at the
  // zoom, so the cable's length moves; cut into runs of a fixed length, a floor gained or lost a run as its length crossed a
  // multiple of it, and every such zoom rebuilt the layer. Stations far apart and a tall room keep one mode throughout.
  it("a pinch within one mode, the cable laid out as the page does: the same pieces, by id, at every zoom", () => {
    const at = [{ key: "a", x: 1000 }, { key: "b", x: 30000 }];
    const spend = { window_s: 3600, stations: { a: { usd: 0.3, calls: 1, by: {} }, b: { usd: 4.5, calls: 1, by: {} } } };
    const ids = (k: number) => {
      const z = powerSizes(k, PHONE_LABEL), c = floorCable(at.map((s) => ({ key: s.key, x: socketX(s.x) })), spend, 100)!;
      return powerPieces("shop", 500, c, floorPower("shop", c, z, 1e6), z).map((p) => p.id).join(" ");
    };
    const first = ids(OUT);
    for (let k = OUT; k <= NEAR; k += 0.01) expect(ids(k), `k ${k.toFixed(2)}`).toBe(first);
  });
  it("a switch of mode, stations' plates to the total: other pieces, so the page rebuilds; the sockets in both", () => {
    const stations = piecesAt(0.4, 4000).map((p) => p.id), total = piecesAt(0.1, 250).map((p) => p.id);
    expect(stations).not.toEqual(total);
    expect(total).toContain("shop|plate|floor|shop");
    for (const ids of [stations, total]) expect(ids).toEqual(expect.arrayContaining(["shop|socket|a", "shop|socket|b"]));
  });
  it("each piece where drawPower drew it: the cable on its line, a socket atop its drop, a plate over its socket", () => {
    const z = powerSizes(NEAR, PHONE_LABEL), ps = piecesAt(NEAR, 4000), by = (id: string) => ps.find((p) => p.id === id)!;
    const cy = 500 + cableCenter(z.cable);
    expect(by("shop|edge").y).toBe(cy);
    expect(by("shop|socket|a")).toMatchObject({ x: 1000, y: cy + z.socketUp, w: z.socket, h: z.socket, order: POWER_ORDER.socket });
    expect(by("shop|plate|a").y).toBeCloseTo(cy + z.socketUp + z.socket / 2 + 4 + z.plateH / 2);
  });
});

// THE SOCKET ARRIVES AT THE STATION'S HORIZONTAL CENTRE (JJ: "I would like the sockets to arrive on the
// horizontal center of the stations, not to the left"): it stood on the feed side of the widest body any agent has, so a
// busy station's socket showed; now it stands where the agent works, centred like it, drawn over it (POWER_ORDER).
describe("where a station's socket stands", () => {
  it("at the station's centre, at every zoom that draws sockets", () => {
    for (const x of [0, 1000, 31337.5]) expect(socketX(x)).toBe(x);
  });
  it("the drop rises under its socket, and the plate stands over it", () => {
    const z = powerSizes(NEAR, PHONE_LABEL), x = socketX(1000);
    const cable = floorCable([{ key: "a", x }], { window_s: 3600, stations: { a: { usd: 1, calls: 1, by: {} } } }, 100)!;
    const ps = powerPieces("shop", 500, cable, floorPower("shop", cable, z, 4000), z);
    for (const id of ["shop|socket|a", "shop|drop|a|0", "shop|dedge|a", "shop|plate|a"]) expect(ps.find((p) => p.id === id)!.x, id).toBe(x);
  });
});

// A RESIZE MOVES THE PIECES, NOT ONLY SCALES THEM (a delta round: a resizePower that scaled without moving
// stayed green): between two zooms the cable's centre (cableCenter) and each socket's rise and place change
describe("a zoom moves the pieces", () => {
  const cable = floorCable([{ key: "a", x: 1000 }, { key: "b", x: 3000 }],
    { window_s: 3600, stations: { a: { usd: 0.3, calls: 1, by: {} }, b: { usd: 4.5, calls: 1, by: {} } } }, 100)!;
  const at = (k: number) => { const z = powerSizes(k, PHONE_LABEL); return powerPieces("shop", 500, cable, floorPower("shop", cable, z, 4000), z); };
  it("the cable, its socket and its plate stand elsewhere at another zoom", () => {
    const a = at(NEAR), b = at(0.3), by = (ps: typeof a, id: string) => ps.find((p) => p.id === id)!;
    for (const id of ["shop|edge", "shop|run|0", "shop|socket|a", "shop|plate|a"]) expect(by(b, id).y, id).not.toBeCloseTo(by(a, id).y);
  });
  it("the page's in-place path places each mesh where its piece is, as well as sizing it", () => {
    const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
    const body = /\} else for \(const p of u\.set\) \{[\s\S]*?m\.userData\.color = p\.color;/.exec(src)![0];
    expect(body).toContain("m.position.set(p.x, p.y, POWER_Z);");
    expect(body).toContain("m.scale.set(p.w, p.h, 1);");
  });
});

// A WORLD UPDATE CHANGES THE LAYER IN PLACE (on the resize-in-place build: 17-19 full rebuilds per zoom sweep from the
// scene's own world updates, ~17 ms each): the same pieces set on the meshes it has; other pieces build it again
describe("overlay 8 in place", () => {
  const spend = (a: number, b: number, c?: number) => ({ window_s: 3600, stations: { a: { usd: a, calls: 1, by: {} }, b: { usd: b, calls: 1, by: {} },
    ...(c === undefined ? {} : { c: { usd: c, calls: 1, by: {} } }) } });
  const at = (power: ReturnType<typeof spend>, k = 0.4, roomH = 4000) => {
    const z = powerSizes(k, PHONE_LABEL), cable = floorCable([{ key: "a", x: 1000 }, { key: "b", x: 3000 }, { key: "c", x: 5000 }], power, 100)!;
    return powerPieces("shop", 500, cable, floorPower("shop", cable, z, roomH), z);
  };
  const shown = (ps: ReturnType<typeof at>) => new Map(ps.map((p) => [p.id, p]));
  it("nothing drawn yet: built", () => {
    expect(powerInPlace(null, at(spend(0.3, 4.5)))).toBeNull();
  });
  it("the same spend again: in place, nothing to set", () => {
    expect(powerInPlace(shown(at(spend(0.3, 4.5))), at(spend(0.3, 4.5)))).toEqual([]);
  });
  it("a station's spend moved: in place, its socket, its plate and the cable's colours set, nothing else", () => {
    // (b from green to yellow, on the scale's 0.9 and 4.3: its colour moves, not only its number)
    const was = at(spend(0.3, 0.5)), now = at(spend(0.3, 3)), set = powerInPlace(shown(was), now)!;
    expect(set).not.toBeNull();
    const ids = set.map((p) => p.id);
    expect(ids).toContain("shop|socket|b");
    expect(ids).toContain("shop|plate|b");
    expect(ids).toContain("shop|run|0");            // (the cable from the feed carries b's spend too)
    expect(set.find((p) => p.id === "shop|plate|b")!.plate!.label).toBe("$3.00/h");
    expect(ids).not.toContain("shop|socket|a");     // (a's own spend and place unchanged)
    expect(ids).not.toContain("shop|plate|a");
  });
  // (a plant: the label compare dropped stayed green, the move above crossing colours. Past red, 4.3 $/h, a
  // move keeps its colour and changes only its number: the plate alone is set, the world power_frames.py plays)
  it("a spend move within one colour: in place, its plate with the new label, and nothing of the same colour", () => {
    const was = at(spend(0.3, 5)), now = at(spend(0.3, 9)), set = powerInPlace(shown(was), now)!;
    expect(set).not.toBeNull();
    const plate = set.find((p) => p.id === "shop|plate|b");
    expect(plate?.plate?.label).toBe("$9.00/h");
    expect(plate?.color).toBe(was.find((p) => p.id === "shop|plate|b")!.color);
    expect(set.map((p) => p.id)).not.toContain("shop|socket|b");
  });
  // (since every station keeps its socket, JJ, UNSPENT_SOCKETS: a station stopping drawing keeps its pieces, at
  // $0.00/h, and is set in place; with the switch off it would leave, and the layer be built again)
  it("a station stopping drawing: in place, its socket and plate at $0.00/h; and a layout one piece shorter, built", () => {
    const set = powerInPlace(shown(at(spend(0.3, 4.5, 1))), at(spend(0.3, 4.5, 0)))!;
    expect(set).not.toBeNull();
    expect(set.find((p) => p.id === "shop|socket|c")!.color).toBe(powerColor(0));
    const ps = at(spend(0.3, 4.5));
    expect(powerInPlace(shown(ps), ps.slice(0, -1))).toBeNull();
  });
  it("a zoom within one mode: in place, the pieces at their new sizes", () => {
    const set = powerInPlace(shown(at(spend(0.3, 4.5), 0.4)), at(spend(0.3, 4.5), 0.3))!;
    expect(set.map((p) => p.id)).toContain("shop|socket|a");
  });
  it("a floor switching its plates to its total: built", () => {
    expect(powerInPlace(shown(at(spend(0.3, 4.5), 0.4)), at(spend(0.3, 4.5), 0.1, 250))).toBeNull();
  });
  // (a round on the before-and-after measure of the in-place path: plant Q6, a piece that moves without resizing, stayed
  // green; every move above came
  // with a size or a colour)
  it("a piece that only moves, its size and colour the same: in place, that piece alone, by x and by y", () => {
    const ps = at(spend(0.3, 4.5));
    const byX = ps.map((p) => (p.id === "shop|socket|a" ? { ...p, x: p.x + 10 } : p));
    expect(powerInPlace(shown(ps), byX)!.map((p) => p.id)).toEqual(["shop|socket|a"]);
    const byY = ps.map((p) => (p.id === "shop|plate|b" ? { ...p, y: p.y - 7 } : p));
    expect(powerInPlace(shown(ps), byY)!.map((p) => p.id)).toEqual(["shop|plate|b"]);
  });
  it("the same ids in another order: built", () => {
    const ps = at(spend(0.3, 4.5));
    expect(powerInPlace(shown(ps), [...ps].reverse())).toBeNull();
  });

  // WHY IT WAS BUILT (an open point on power-runs: the 4 builds left on the phone pinch, read as
  // plate switches, unproven): the first floor whose pieces differ, and the ids that differ there
  it("a build says why: nothing for a first build, the floor and its two plates for a switch to its total", () => {
    expect(powerBuildWhy(null, at(spend(0.3, 4.5)))).toBeNull();
    expect(powerBuildWhy(shown(at(spend(0.3, 4.5), 0.4)), at(spend(0.3, 4.5), 0.1, 250)))
      .toEqual({ floor: "shop", was: "shop|plate|a", now: "shop|plate|floor|shop" });
    // (and back, zoomed in again)
    expect(powerBuildWhy(shown(at(spend(0.3, 4.5), 0.1, 250)), at(spend(0.3, 4.5), 0.4)))
      .toEqual({ floor: "shop", was: "shop|plate|floor|shop", now: "shop|plate|a" });
  });
  it("a layout one piece shorter says what is gone; another order names the first piece out of place; the same pieces, null", () => {
    const ps = at(spend(0.3, 4.5));
    expect(powerBuildWhy(shown(ps), ps.slice(0, -1))).toEqual({ floor: "shop", was: ps.at(-1)!.id, now: null });
    expect(powerBuildWhy(shown(ps), [...ps].reverse())).toEqual({ floor: "shop", was: ps[0].id, now: ps.at(-1)!.id });
    expect(powerBuildWhy(shown(ps), ps)).toBeNull();
  });
  // ONE FLOOR SWITCHING ITS PLATES REBUILDS THAT FLOOR ALONE (the 4 whole-layer builds left on the phone pinch, each one
  // floor's switch between its stations' plates and its total): each floor is compared with what it drew, on its own
  const two = (shopK: number, shopRoom: number, labK = 0.4) => [
    { floor: "shop", pieces: at(spend(0.3, 4.5), shopK, shopRoom) },
    { floor: "lab", pieces: (() => { const z = powerSizes(labK, PHONE_LABEL), c = floorCable([{ key: "x", x: 1000 }, { key: "y", x: 3000 }], spend(1, 2), 100)!;
      return powerPieces("lab", 900, c, floorPower("lab", c, z, 4000), z); })() },
  ];
  const drawnOf = (fs: ReturnType<typeof two>) => new Map(fs.map((f) => [f.floor, new Map(f.pieces.map((p) => [p.id, p]))]));
  it("a pinch where one floor switches to its total: that floor built, every other set in place", () => {
    const was = two(0.4, 4000), now = two(0.1, 250, 0.3), plan = powerFloors(drawnOf(was), now);
    expect(plan.floors.map((u) => [u.floor, u.build])).toEqual([["shop", true], ["lab", false]]);
    expect(plan.how).toBe("floor");
    expect(plan.floors[0].why).toEqual({ floor: "shop", was: "shop|plate|a", now: "shop|plate|floor|shop" });
    // (the floor in place is set as powerInPlace says, its pieces at their new sizes; the built one carries all its pieces)
    expect(plan.floors[1].set).toEqual(powerInPlace(drawnOf(was).get("lab")!, now[1].pieces));
    expect(plan.floors[0].set).toEqual(now[0].pieces);
    expect(plan.gone).toEqual([]);
  });
  it("nothing drawn: every floor built, the whole layer", () => {
    const plan = powerFloors(null, two(0.4, 4000));
    expect(plan.floors.every((u) => u.build)).toBe(true);
    expect(plan.how).toBe("built");
  });
  it("the same pieces: in place, no floor built; every floor switching: the whole layer built", () => {
    const fs = two(0.4, 4000);
    expect(powerFloors(drawnOf(fs), fs)).toMatchObject({ how: "in place", gone: [] });
    expect(powerFloors(drawnOf(fs), fs).floors.every((u) => !u.build && u.set.length === 0)).toBe(true);
    const lab = (k: number, room: number) => { const z = powerSizes(k, PHONE_LABEL), c = floorCable([{ key: "x", x: 1000 }, { key: "y", x: 3000 }], spend(1, 2), 100)!;
      return { floor: "lab", pieces: powerPieces("lab", 900, c, floorPower("lab", c, z, room), z) }; };
    const both = (k: number, room: number) => [{ floor: "shop", pieces: at(spend(0.3, 4.5), k, room) }, lab(k, room)];
    expect(powerFloors(drawnOf(both(0.4, 4000)), both(0.1, 250)).how).toBe("built");
  });
  it("a floor gone is dropped alone; a new floor is built alone", () => {
    const fs = two(0.4, 4000);
    expect(powerFloors(drawnOf(fs), fs.slice(0, 1))).toMatchObject({ how: "floor", gone: ["lab"] });
    const grown = powerFloors(drawnOf(fs.slice(0, 1)), fs);
    expect(grown.floors.map((u) => [u.floor, u.build])).toEqual([["shop", false], ["lab", true]]);
    expect(grown.how).toBe("floor");
  });
  it("floors drawn and none laid: every floor dropped, the whole layer; nothing drawn and none laid: in place", () => {
    const fs = two(0.4, 4000);
    expect(powerFloors(drawnOf(fs), [])).toEqual({ floors: [], gone: ["shop", "lab"], how: "built" });
    expect(powerFloors(new Map(), [])).toEqual({ floors: [], gone: [], how: "in place" });
  });
  it("the page records the why on each build, and only on builds (powerDebug's times, scripts/power_frames.py)", () => {
    const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
    const paint = /function paintPower\(\) \{[\s\S]*?\n  \}/.exec(src)![0];
    expect(paint).toContain("powerWhy = plan.floors.find((u) => u.build)?.why ?? null;");
    expect(src).toContain('how: got, ...(got === "built" || got === "floor" ? { why: powerWhy } : {})');
  });
});

// the test gaps, each a case that goes red if its rule is dropped
describe("overlay 8's rules, pinned", () => {
  it("the floors are these numbers: a cable 4 px, its edge 2, a drop 3, a socket 12", () => {
    expect(POWER_MIN_PX).toEqual({ cable: 4, edge: 2, drop: 3, socket: 12 });
    const z = powerSizes(OUT, PHONE_LABEL);
    expect([z.cable * OUT, z.edge * OUT, z.drop * OUT, z.socket * OUT].map((n) => Math.round(n * 10) / 10)).toEqual([4, 2, 3, 12]);
  });
  it("a 25 px room switches the plates to the total on the stack's height alone, its plates not touching", () => {
    const far = floorCable([{ key: "a", x: 1000 }, { key: "b", x: 4000 }],
      { window_s: 3600, stations: { a: { usd: 1, calls: 1, by: {} }, b: { usd: 1, calls: 1, by: {} } } }, 100)!;
    const z = powerSizes(OUT, PHONE_LABEL);
    expect(floorPlates("shop", far, z.plateW)).toHaveLength(2);                // (they'd fit side by side)
    expect(floorPower("shop", far, z, 250).plates.map((p) => p.key)).toEqual(["floor|shop"]);   // (but the room can't hold the stack)
    expect(floorPower("shop", far, z, 4000).plates.map((p) => p.key)).toEqual(["a", "b"]);     // (and a tall one can)
  });
  it("redraws past a 5% move of any size, not before (4% no, 6% yes)", () => {
    const at = powerSizes(OUT, PHONE_LABEL);
    expect(powerResized(at, OUT * 1.04, PHONE_LABEL)).toBe(false);
    expect(powerResized(at, OUT * 1.06, PHONE_LABEL)).toBe(true);
  });
});

// WHERE A FLOOR'S TOTAL STANDS (the zoomed-out total's first phone shot had it beside the feed, over the floor's name; JJ:
// "I would like the floor names to always be visible"; the bolt on the feed in the total's colour,
// so the total belongs at the feed). Just right of the name plate, on the cable line; where that would cover a station or
// leave the room, right of its last station; nowhere if neither fits.
describe("where a floor's total stands", () => {
  const base = { nameRight: 300, roomLeft: 100, roomRight: 1200, endX: 650, plateW: 200, gap: 20 };
  const covers = (x: number, w: number, s: { left: number; right: number }) => x - w / 2 < s.right && x + w / 2 > s.left;
  it("just right of the name, by the feed, when that covers no station", () => {
    const stations = [{ left: 600, right: 700 }];
    const x = totalPlateX({ ...base, stations })!;
    expect(x).toBe(300 + 20 + 100);
    expect(x - 100).toBeGreaterThanOrEqual(base.nameRight);                       // (the name stays seen)
    expect(stations.some((s) => covers(x, 200, s))).toBe(false);
  });
  it("right of the last station when a station stands just after the name", () => {
    const stations = [{ left: 350, right: 450 }, { left: 600, right: 700 }];
    const x = totalPlateX({ ...base, stations })!;
    expect(x).toBe(700 + 20 + 100);
    expect(stations.some((s) => covers(x, 200, s))).toBe(false);
    expect(x + 100).toBeLessThanOrEqual(base.roomRight);
  });
  it("nowhere when neither place is clear inside the room", () => {
    expect(totalPlateX({ ...base, roomRight: 800, stations: [{ left: 350, right: 450 }, { left: 600, right: 700 }] })).toBeNull();
  });
  it("never left of the room's wall, even when the name plate is off screen", () => {
    expect(totalPlateX({ ...base, nameRight: -5000, stations: [] })).toBe(100 + 20 + 100);
  });
});

// JJ, option b: zoomed out each floor shows only its total; zoomed in, each station's
describe("the plates a floor shows", () => {
  const cable = floorCable([{ key: "a", x: 1000 }, { key: "b", x: 1150 }, { key: "c", x: 1400 }],
    { window_s: 3600, stations: { a: { usd: 0.3, calls: 1, by: {} }, b: { usd: 1.2, calls: 1, by: {} }, c: { usd: 4.5, calls: 1, by: {} } } }, 100)!;
  it("zoomed in, where its stations' plates fit side by side: each station's", () => {
    const plates = floorPlates("shop", cable, powerSizes(NEAR, PHONE_LABEL).plateW);
    expect(plates.map((p) => [p.key, p.label])).toEqual([["a", "$0.30/h"], ["b", "$1.20/h"], ["c", "$4.50/h"]]);
  });
  it("zoomed out, where two would touch: the floor's total alone, by its feed, inside the wall", () => {
    const w = powerSizes(OUT, PHONE_LABEL).plateW;
    expect(w).toBeGreaterThan(150);                                        // (a, b are 150 apart: they'd overlap)
    const plates = floorPlates("shop", cable, w);
    expect(plates).toEqual([{ key: "floor|shop", x: 100 + w / 2, label: "$6.00/h", color: cable.color }]);
  });
  it("switches where they'd touch, a fifth of a plate apart, not at a fixed zoom", () => {
    expect(floorPlates("shop", cable, 125).length).toBe(3);               // (150 apart: 125 and a gap of 25 fit)
    expect(floorPlates("shop", cable, 126).length).toBe(1);
  });
  it("a floor of one station keeps its station's plate at any zoom", () => {
    const one = floorCable([{ key: "a", x: 1000 }], { window_s: 3600, stations: { a: { usd: 2, calls: 1, by: {} } } }, 100)!;
    expect(floorPlates("one", one, 10_000).map((p) => p.key)).toEqual(["a"]);
  });
});

describe("the page draws overlay 8 at those sizes", () => {
  const src = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");
  it("its sizes come from powerSizes at the view's zoom, never fixed world units", () => {
    expect(src).toContain("powerSizes(view ? view.k : 1, minPx())");
    expect(src).not.toMatch(/CABLE_H = 10\b/);
  });
  it("the pieces (cableCenter's cable among them) come from powerPieces, one mesh each at its place", () => {
    expect(src).toContain("floors.push({ floor: fl.key, pieces: powerPieces(fl.key, fy, cable, lay, z) });");
    expect(src).toContain("m.position.set(p.x, p.y, POWER_Z); m.renderOrder = powerOrderOf(p.kind);");
  });
  // (JJ: "whenever an overlay is displayed, the overlay takes the front ... That's why it's called
  // an overlay.")
  it("every piece, the cable and socket too, is drawn over every station, sprite, name and mark the colony draws", () => {
    // (every order a colony mesh can take, ./orders.ts; tests/orders.test.ts holds colony.ts to that table)
    expect(Math.min(...Object.values(POWER_ORDER))).toBeGreaterThan(Math.max(...colonyOrders().map((o) => o.order)));
    expect(src).toContain("m.renderOrder = powerOrderOf(p.kind);");   // (every piece at its kind's order: power.ts powerOrderOf)
  });
  it("its layout comes from floorPower at the room's height (its dim is every overlay's one dim, tests/dim.test.ts)", () => {
    expect(src).toContain("const lay = floorPower(fl.key, cable, z, roomCeil(fl.key) - fy);");
  });
  it("each frame, after the labels, a floor's total stands where totalPlateX says, past its name plate", () => {
    expect(src).toContain('if (fp?.side === "left") { plateEnd[l.floor] = fp.row; nameRight[l.floor] = fp.edge; }');
    expect(src).toMatch(/placeLabels\(\);\r?\n\s*placeTotals\(\);/);
    expect(src).toContain("const x = totalPlateX({");
  });
  it("a frame whose zoom moved them draws again, which sets the meshes it has in place, timed", () => {
    expect(src).toContain("if (powerResized(powerDrawn, view.k, minPx())) drawPower();");
    // (each draw timed and kept for scripts/power_frames.py: its start, its ms, and how it went; a frame check reads them)
    // (and a build's why, power-why: cleared before each draw, set by paintPower when it builds)
    expect(src).toMatch(/function timed\(how\) \{\r?\n\s*powerWhy = null;\r?\n\s*const t0 = performance\.now\(\), got = how\(\);\r?\n\s*powerTimes\.push\(\{ t: t0, ms: performance\.now\(\) - t0, how: got, \.\.\.\(got === "built" \|\| got === "floor" \? \{ why: powerWhy \} : \{\}\) \}\);/);
    expect(src).toContain("function drawPower() { timed(paintPower); }");
    expect(src).toMatch(/times: powerTimes\.slice\(\),/);
  });
  // (the layer in front of everything, as the scene draws it: every mesh's order read at run time, not only the literals in
  // colony.ts, scripts/power_check.py)
  it("hands power_check its pieces' drawing orders and the highest of every other mesh, the other overlays' layers left out", () => {
    expect(src).toContain("orders: powerOrders() };");
    expect(src).toContain("const layers = [powerG, heatG, wormG, gitG, gitAxisG, runsG, dimG];");
    expect(src).toContain("scene.traverse((o) => { if ((o.isMesh || o.isSprite) && !inLayer(o)) rest.push(o.renderOrder); });");
  });
  // (the page applies powerFloors' answer alone: removing the call, a floor's branch, or the drop of a floor, leaves every
  // helper test green)
  it("every draw asks powerFloors, builds only the floors it names, alone, and sets the rest on the meshes they have", () => {
    const body = /function paintPower\(\) \{[\s\S]*?\n  \}/.exec(src)![0];
    expect(body).toContain("const plan = powerFloors(powerShown, laid.floors);");
    expect(body).toContain("for (const f of plan.gone) dropPowerFloor(f);");
    // (a floor built: its own meshes dropped first, then made, kept under the floor; never the whole layer's)
    expect(body).toMatch(/for \(const u of plan\.floors\) \{\r?\n      if \(u\.build\) \{[\s\S]{0,200}?dropPowerFloor\(u\.floor\);\r?\n        const meshes = \[\];\r?\n        for \(const p of u\.set\) \{/);
    expect(body).toContain("powerMeshes.set(p.id, m); meshes.push(m);");
    expect(body).toContain("powerFloorMeshes.set(u.floor, meshes);");
    expect(body).not.toMatch(/for \(const c of \[\.\.\.powerG\.children\]\) drop\(scene, c\);/);
    // (a floor in place: what powerFloors names set on its meshes)
    expect(body).toMatch(/\} else for \(const p of u\.set\) \{\r?\n        const m = powerMeshes\.get\(p\.id\);[\s\S]{0,300}?m\.material\.map = powerLabel\(p\.plate\.key, p\.plate\.label, p\.plate\.color\);\r?\n        else m\.material\.color\.set\(p\.color\);/);
    // (what was drawn kept by floor for the next ask, each floor total's placing taken again, and how it went returned)
    expect(body).toContain("powerShown = new Map(laid.floors.map((f) => [f.floor, new Map(f.pieces.map((p) => [p.id, p]))]));");
    expect(body).toContain("totals = laid.totals.map((t) => ({ ...t, mesh: powerMeshes.get(t.id) }));");
    expect(body).toContain("return plan.how;");
    // (a floor's meshes go off the scene and out of the id map together)
    expect(src).toMatch(/function dropPowerFloor\(floor\) \{\r?\n\s*for \(const m of powerFloorMeshes\.get\(floor\) \?\? \[\]\) \{ drop\(scene, m\); powerMeshes\.delete\(m\.userData\.id\); \}\r?\n\s*powerFloorMeshes\.delete\(floor\);/);
    expect(src).toContain("floors.push({ floor: fl.key, pieces: powerPieces(fl.key, fy, cable, lay, z) });");
  });
});
