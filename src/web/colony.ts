// @ts-nocheck: ported from Command Bridge's colony.js, typed piece by piece from here
// THE COLONY: Command Bridge's colony, ported (JJ: "why aren't we just taking the code out of
// Command Bridge?"). Each repository is a floor, with its objects and machines; then the cafeteria and the bunks.
// A ladder in the middle, a wing each side, no doors (JJ: "I guess the doors are not necessary").
// This module only RENDERS a model: ./world.ts makes it from the world document.
import * as THREE from "three";
import { artBlob, forgetArt } from "./art";
import { BOOT_ROOMS } from "./boot";
import { cleanPixels, fringeWorker } from "./fringe";
import { mark, sheetSpan } from "./marks";
import { SheetCopies } from "./sheet-copies";
import { bunkArt, drawnAs, gateWorkers, PhoneStillState, sheetLoad, stillFile, stillsGate } from "./load-order";
import { axisAgents, axisRects, barRects, chartFloors, floorAtY, floorText, GIT_ORDER, GIT_Z, gitFloors, gitStateResized, gitStateSizes, MARK_INSET, ROW_PX, rowRightX, rowRoom, rowWidth as gitRowWidth, stateRowFor, stationMarks, STATION_Z } from "./gitchart";
import { COLONY_ORDER } from "./orders";
import { dimShown, OVERLAY_DIM, OVERLAY_DIM_ORDER } from "./dim";
import { fillOrder, HEAT_ORDER, heatCard, heatHit, HeatHold, heatTints, heatView, labelOrder, tintMeshes, tintPartKey, TintParts } from "./heat";
import { donutsOf, labelCanvas, labelPlace, RUNS_LABEL, RUNS_ORDER } from "./runs";
import { BUILT, panelKeys, unpricedLine, cardCuesOf, cardScaleOf, cardOnAt, cardUrl, floorCable, floorPower, UNSPENT_SOCKETS, nextOverlay, onOverlayKey, overlayCue, overlayCuesOf, OVERLAYS, overlayView, POWER_SCALE, powerFloors, powerOrderOf, powerPieces, powerResized, powerSizes, socketCard, socketX, totalPlateX } from "./power";
import { cardPlace, followY, pinAvoid, pinPlace, plateFoot, platePlace, plateSpot, fitRect, nextFit, NO_INSETS, panelPlace, restoredCamera, viewCentre, viewMoved, type Insets } from "./insets";
import { LookBook } from "./looks";
import { capFor, holds, LABEL_FLOOR, lruCache } from "./tex-cache";
import { CLOCK_DOT_R, CLOCK_H, CLOCK_RING, CLOCK_RING_PX, clockAt, clockFace, clockHeightFor, clockInk, clockLayout, showClocks } from "./runclock";
import { litMeshes, sampleOf, stationShift, WormBook, wormCuesOf, wormLane, wormPickAt, WORM_ORDER, WORM_VEIL, WORM_VEIL_SIZE, wormShade, wormShadeOrder, wormStampOrder } from "./worm";
import { castSettled, clock, floorSheets, lapseAt, loopOf, loopSheets, phaseOf, PREROLL_STEP_S, readyToShoot, sheetsToAsk, waitForCast, type CastMember } from "./clock";
import { characterOf, clickLane } from "./world";
import { followK, loopFrame, loopIndex, TEXT_ROOM, thingBoxes } from "./layout";
import { bob, bobStepped, bufferRatio, nextStep, Pace } from "./pace";
import { pokedAt, pokeOffset, reducedMotion } from "./poke";
import { climbFrame, passingOf, runFrame, strideOf } from "./gait";
import { assignSlots, fixedMeetings, keepSeats, meetingsChanged, BAR_INNER, barGrow, barInner, BAND, BAR_ROW, actsHave, drawnPose, poseOf, talkCell, talkRowsOf, labelLine, labelShown, orNullAfter, placeFloorPlate, STAND_IN, stillRow, camOf, followAt, followsOf, frameFloors, rearranged, BED_TIERS, bedOf, bestStationLine, blanketOf, clearOfTags,frameFit,bunksFor as bunksOf, carry, floorOrder, inBody, shoulderOf, fitLines, layoutRow, linesThatFit, MAX_LINE_CHARS, meetingSpot, plateH, pack, queueX, roomPieces as cutRoom, standsAt, startFloor, startFloors, stationName, STATION_MIN_PX, TEXT_FONT, TEXT_LINE_PX,textAsk, textFit, textHere, textStation, tipKeys, tipLine, unfix, walkPace, wingNeed, wings as sidesOf, withQueued, workedAt, JUST_UP_S, TIME_UP_S } from "./layout";

// (the cast, web/cast/: the named characters, in the repo since JJ "these are assets of the product")
const BASE = "./art/", PRIVATE = "./cast/";
// (the run and the climb have no rate here: they are framed by the way moved, ./gait.ts)
const FPS = { fix: 6, hammer: 7, lever: 4, rummage: 5, handup: 4, sleep: 1.2, coffee: 2.2, walk: 9,
              think: 1.6, vread: 2, vwrite: 4, talk: 3.5, nod: 2.5, listen: 2.5, speak: 3.5, post: 3, draw: 4, photograph: 2.5, aim: 2.5, read: 2, crank: 5 };
// world px/s: they RUN between rooms (JJ: "Run instead of walk."), and fast ("make
// them run and walk and climb faster")
// ...and half as fast again (JJ: "just accelerate the pace, the current pace, by fifty percent" · "That way, we
// make space for using the stations"): 680 before. One pace up the ladder and along the floor, so a walk keeps one speed
const RUN = 1020;
const FLOOR_Y = 0.885;     // where the floor is in each room image (fraction of its height)
// ONE COLUMN OF ROOMS, flush, with the ladder shaft down their left side and each room's door in its left
// wall, beside the ladder (JJ: "whenever there's doors there has to be a ladder next to it" ·
// "there's this weird spacing, extra spacing in between rooms" · "a single column of rooms stacked
// on top of each other").
// Round 4 (JJ): "the ladder should be against the wall and the doors should not overflow to the
// outside of the rooms, only to the inside. And all the rooms should be the same width." · "the ceiling of
// the room below is the floor of the room above."
// THE LADDER IN THE MIDDLE (JJ: "we should have the ladder in the middle of this" · "these
// rooms should stretch to both sides of the ladder" · "with doors on each side" · "so the agents don't have
// to walk all the way through a room to get to the ladder"): every floor is two wings, the left one the
// room's art mirrored, with the shaft between them and a door into it from each wing.
const LADDER_W = 70;
// the ladder's rung pitch, world units: its texture's rung step, one texture px a world unit (its repeat: one texture
// height per 256 world units), and what a climb frame is measured in (./gait.ts climbFrame)
const RUNG = 32;
const SHAFT_W = LADDER_W + 8;
const MIN_WING = 900;      // a wing never narrower than its art's walls and furniture need
// how much a label may grow to stay readable when zoomed out: an agent's tag, a machine's or floor's label
const WORK_ROWS = new Set(["fix", "hammer", "lever", "rummage"]), GENERIC_WORK_K = 0.89;
// (`TAG_BASE`: an agent's tag's line, world units; a station's clock takes a tag's size when no station title shows)
const TAG_GROW = 2.4, LABEL_GROW = 4.5, TAG_BASE = 30;
// a sub-agent copy's tool chip: a name plate's line height for a body about half a name's owner's
const COPY_CHIP = 18;
// on a phone a tap reveals the labels of things within REVEAL_PX of it, for REVEAL_S seconds
const REVEAL_PX = 90, REVEAL_S = 5;
// FULL DETAIL UP CLOSE (JJ: "twenty-three different character sheets at the 4x scale-up with full
// detail"): one agent's whole atlas at that size is hundreds of MB, so only the row being drawn, on screen, at a zoom
// that can show it, is loaded, one strip at a time, and the least recently used go
// THE ROOM ART'S SHAFT END, CUT OFF (JJ: "we shouldn't have a wall next tho the lader" · "I still see the walls
// being painted next to the ladder"): its wall, its big pipe (art x 74-110), the cafeteria's boiler (31-122) and the
// pipe column (148-174, measured on all four rooms), so floor and back wall run plainly to the shaft
const NO_WALL = 180;
const HD_PX = 260, HD_KEEP = 14, HD_LOADING = 2;
const MAX_ZOOM = 14;       // times the fit: one agent nearly fills the screen
const WALL = 20;           // where a door starts: on the room art's left wall, flush (JJ: "the door should be flush on the wall")
const SLAB = 46;           // a room's ceiling beam, hidden under the floor of the room above (one slab, not two)
// A ROOM GROWS by repeating a plain stretch of its own art (image px), so every repo and tool fits (
// "let's make the rooms grow horizontally"). Each stretch is wall and pipe only, no furniture.
const SLICE = { machines: [330, 500], workshop: [500, 700], sleep: [380, 780], cafe: [820, 1030] };
// repo floors alternate between the two work rooms' art, so floors read apart
const artOf = (order, k) => (k === "cafe" || k === "sleep" ? k : order.indexOf(k) % 2 ? "workshop" : "machines");

// A CANVAS THE PAGE READS IS KEPT IN MEMORY (`read`; the cold-boot trace: a proper fix and
// not a workaround): a plain 2D canvas is the GPU's, so a getImageData on it waits for the GPU to hand every pixel back
// (RasterImplementation::ReadbackImagePixels, 325 ms on the page's thread under a 4x CPU, in canvasTex < cachedTex < build2
// < apply, before the first agent was placed). A draw that reads its own pixels (the bunk's ladder and pillow, below) asks
// for `willReadFrequently`, which keeps the canvas in memory, so the read is a copy; the texture's one upload is the same.
// tests/readback.test.ts holds every reading draw to it.
function canvasTex(w, h, draw, read = false) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  draw(c.getContext("2d", read ? { willReadFrequently: true } : undefined), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
// NOTHING IS ALLOCATED PER UPDATE (a phone's colony died, "a dead page ... a white square with a
// dead face": the WebView's renderer crashed). The view rebuilds its machines and labels on every
// once-a-second update; each rebuild made a new plane, a new material and a new label texture per thing and
// never freed the old ones (the harness: +65 geometries, +27 textures per 60 updates). Now every mesh shares
// ONE unit plane (each is sized by its scale), textures are cached by what they draw, and a removed mesh's
// material is disposed.
const UNIT_PLANE = new THREE.PlaneGeometry(1, 1);
function quad(tex, w, h, z, opts = {}) {
  const m = new THREE.Mesh(UNIT_PLANE, new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, ...opts }));
  m.scale.set(w, h, 1); m.position.z = z; return m;
}
function drop(scene, m) { if (!m) return; (m.parent || scene).remove(m); if (m.material) m.material.dispose(); for (const c of m.children) c.material?.dispose(); }
const _texCache = new Map();
function cachedTex(key, make) { let t = _texCache.get(key); if (!t) { t = make(); _texCache.set(key, t); } return t; }
// (label plates only: their keys are text, so unbounded; icons, rooms and bunk parts above are a fixed set, ./tex-cache.ts)
// (its plates on screen are never let go: `_labelsHeld`, set by the view once it has its labels)
let _labelsHeld: () => Set<unknown> = () => new Set();
const _labelCache = lruCache(LABEL_FLOOR, () => _labelsHeld());

function ladderTexture() {
  return canvasTex(64, 256, (g, w, h) => {
    g.fillStyle = "#140d08"; g.fillRect(4, 0, 12, h); g.fillRect(w - 16, 0, 12, h);
    g.fillStyle = "#8a4a33"; g.fillRect(6, 0, 8, h); g.fillRect(w - 14, 0, 8, h);
    for (let y = 10; y < h; y += RUNG) { g.fillStyle = "#140d08"; g.fillRect(6, y - 2, w - 12, 10); g.fillStyle = "#6a3524"; g.fillRect(8, y, w - 16, 6); }
  });
}
// A label above a thing: green CRT text on a dark plate, its border in the lane colour (workers).
// A LIFE BAR BESIDE THE NAME (spec 004; JJ: "Instead of showing a blue square next to your name ... a live bar
// representing your context window ... same for the stations: their life bar is the stacked bar of the interactions"): a
// `bar` plate keeps a bordered frame UNDER its text, as wide as the text (JJ: "I would like the bars to be
// below the titles and the agent names, for both stations and agents, not next to them"), BAR_ROW tall (layout.ts), and
// draws no fill itself; the fill is quads on the plate (setBar), so it changes without a new texture and shows exactly
// when the plate does.
const BAR_ROW_PX = 40, FRAME = { h: 30, line: 4, inset: 5, gap: 2 };
// A FLOOR'S OR AGENT'S NAME IS WHOLE, never cut (JJ: "The repo names shouldn't have an ellipsis. They
// should have a line break. I should be able to see the full repo name."): it breaks onto as many lines as it takes.
// A station's name has its own rules: see placeStations.
// (the numbers are layout.ts's: the text fills its plate, so a small frame still reads it)
const FONT = "bold 62px Consolas, 'Lucida Console', monospace", LINE_H = 66, PLATE_W = 784, ONE_LINE = 14;   // chars
// (`inner`: the bar's inside, BAR_INNER but where that would draw under BAR_MIN_PX on screen, layout's barInner; the row
// and the frame grow by the difference, the text and everything above it as before)
function labelTexture(lines, color, bar = false, inner_ = BAR_INNER) {
  const grow = bar ? inner_ - BAR_INNER : 0;
  const textH = 96 + (lines.length - 1) * LINE_H, H = textH + (bar ? BAR_ROW_PX + grow : 0), W = PLATE_W;
  let frac = 1, inner = null;
  const tex = canvasTex(W, H, (g, w) => {
    g.font = FONT;
    const widest = Math.max(...lines.map((s) => g.measureText(s).width));
    const tw = Math.min(w - 4, widest + 44), x = (w - tw) / 2;
    frac = tw / w;
    g.fillStyle = "rgba(8,14,10,0.94)"; g.fillRect(x, 10, tw, H - 20);
    g.lineWidth = 6; g.strokeStyle = color || "#3f7f4a"; g.strokeRect(x + 3, 13, tw - 6, H - 26);
    if (bar) {
      // the frame runs under the text, the text's own width, in the row the plate grew by
      const f = grow ? { ...FRAME, h: FRAME.h + grow } : FRAME, fx = x + 22, fw = tw - 44, fy = textH - 20 + f.gap;
      g.lineWidth = f.line; g.strokeStyle = "#a6ffc4"; g.strokeRect(fx + f.line / 2, fy + f.line / 2, fw - f.line, f.h - f.line);
      inner = { x: fx + f.inset, y: fy + f.inset, w: fw - 2 * f.inset, h: f.h - 2 * f.inset, W: w, H };
    }
    g.fillStyle = "#a6ffc4"; g.textBaseline = "middle";
    lines.forEach((s, i) => g.fillText(s, x + 22, 50 + i * LINE_H));
  });
  tex.userData.frac = frac;        // how much of the plane the plate fills: the box labels collide with
  tex.userData.bar = inner;        // the frame's inside, in texture px: where setBar lays its fill
  tex.userData.aspect = W / H;     // plane width per unit of its height
  tex.userData.tall = H / 96;      // its height in one-line labels
  return tex;
}
const icon_ = (kind) => cachedTex(`icon|${kind}`, () => iconTexture(kind));
function iconTexture(kind) {
  return canvasTex(128, 128, (g) => {
    g.lineJoin = g.lineCap = "round";
    if (kind === "handup") {
      g.beginPath(); g.moveTo(64, 12); g.lineTo(120, 112); g.lineTo(8, 112); g.closePath();
      g.fillStyle = "#ffd23f"; g.fill(); g.lineWidth = 8; g.strokeStyle = "#2a1e06"; g.stroke();
      g.fillStyle = "#2a1e06"; g.fillRect(57, 44, 14, 38); g.beginPath(); g.arc(64, 96, 8, 0, 7); g.fill();
    } else if (kind === "talk") {
      // a speech bubble, its tail at the bottom left (towards the speaker's mouth), three dots in it
      g.beginPath(); g.roundRect(10, 14, 108, 74, 22); g.moveTo(26, 82); g.lineTo(14, 116); g.lineTo(52, 86);
      g.fillStyle = "#f4f1e6"; g.fill(); g.lineWidth = 7; g.strokeStyle = "#0b1420"; g.stroke();
      g.fillStyle = "#0b1420"; for (const x of [40, 64, 88]) { g.beginPath(); g.arc(x, 51, 8, 0, 7); g.fill(); }
    } else {
      g.font = "bold 46px Consolas, monospace"; g.lineWidth = 7; g.strokeStyle = "#0b1420";
      for (const [t, x, y, s] of [["z", 22, 100, 0.75], ["Z", 58, 62, 1]]) {
        g.save(); g.translate(x, y); g.scale(s, s); g.strokeText(t, 0, 0); g.fillStyle = "#9cc2ff"; g.fillText(t, 0, 0); g.restore(); }
    }
  });
}

// THE RUN'S PASSING FRAME, for standing side on: of the 8 run frames (move atlas rows 1-2), the one whose
// legs (the bottom third) are narrowest, i.e. feet together. Each character's run is drawn differently.
// A BODY'S VISIBLE HALF WIDTH, off its own art: the widest of the given cells' opaque pixels (alpha over 40) from the
// cell's centre line, in world units (the cell drawn `worldW` wide). Two in a meeting stand that far apart, nearly touching
// (JJ: "it should be closer together ... even more"). Null when the art can't be read.
// THE PEOPLE'S SHEETS KEEP THEIR PAGE COPY ONLY WHILE READ (./sheet-copies.ts): a character's or a generic look's sheet
// is let go once on the GPU and unread a while; every pixel read below goes through `sheetCopies.read`, which answers null
// while a copy is away (read as "not loaded yet", as before its first load) and fetches it back. Rooms, props and machine
// loops are not kept by it: clones of them are made later and upload from the same image.
const PEOPLE_SHEET = /^(char|workers-|move-|talk-)/;
const sheetCopies = new SheetCopies(() => performance.now(), {
  size: (img) => (img && img.width ? { width: img.width, height: img.height } : null),
  free: (img) => { if (typeof img?.close === "function") img.close(); else if (img) { img.width = 0; img.height = 0; } },
  blank: () => { const c = document.createElement("canvas"); c.width = c.height = 1; return c; },
});
const _hw = document.createElement("canvas"), _hwG = _hw.getContext("2d", { willReadFrequently: true });
function halfWidth(tex, cols, rows, cells, worldW) {
  try {
    const img = sheetCopies.read(tex);
    if (!img) return null;
    const cw = img.width / cols, ch = img.height / rows;
    _hw.width = Math.ceil(cw); _hw.height = Math.ceil(ch);
    let half = 0;
    for (const [c, r] of cells) {
      _hwG.clearRect(0, 0, _hw.width, _hw.height);
      blit(_hwG, tex, c * cw, r * ch, cw, ch, 0, 0, cw, ch);
      const d = _hwG.getImageData(0, 0, _hw.width, _hw.height).data;
      let l = Infinity, r1 = -1;
      for (let p = 3; p < d.length; p += 4) if (d[p] > 40) { const x = ((p - 3) / 4) % _hw.width; if (x < l) l = x; if (x > r1) r1 = x; }
      if (r1 >= l) half = Math.max(half, cw / 2 - l, r1 + 1 - cw / 2);
    }
    return half ? half * worldW / cw : null;
  } catch { return null; }
}
/** Each run frame's feet width in a move sheet (px; null where a frame shows none) and the cell's width, for its passing
 *  frame and its stride (./gait.ts passingOf, strideOf); null while its page copy is away, nothing kept for it. */
function runFeet(tex) {
  try {
    const img = sheetCopies.read(tex);
    if (!img) return null;   // (its copy away: nothing to read yet, and nothing kept for it)
    const W = img.width, H = img.height, cw = W / 4, ch = H / 3;
    const c = document.createElement("canvas"); c.width = W; c.height = H;
    // (read eight times: kept in memory, as canvasTex's reading draws are)
    const g = c.getContext("2d", { willReadFrequently: true }); blit(g, tex, 0, 0, W, H, 0, 0, W, H);
    const feet = [];
    for (let i = 0; i < 8; i++) {
      const x0 = (i % 4) * cw, y0 = (1 + (i >> 2)) * ch + ch * 0.66;
      const d = g.getImageData(x0, y0, cw, ch * 0.3).data;
      let l = cw, r = -1;
      for (let p = 3; p < d.length; p += 4) if (d[p] > 60) { const x = ((p - 3) / 4) % cw; if (x < l) l = x; if (x > r) r = x; }
      feet.push(r >= l ? r - l : null);
    }
    return { feet, cw };
  } catch { return { feet: null, cw: 1 }; }
}
/** The run frame a meeting stands on (./gait.ts passingOf); frame 1 when the sheet can't be read, null while it is away. */
function passingFrame(tex) {
  const r = runFeet(tex);
  return r == null ? null : r.feet == null ? 1 : passingOf(r.feet);
}

// THE CLOTHES IN THE LANE COLOUR: the jumpsuit's green, and only it, is moved to the lane's hue with its
// shading kept. Hair, skin, boots and props are other hues and pass through.
// (an agent with its OWN character art is drawn as drawn: its jumpsuit is already its colour)
function workerMaterial(map, color, recolor = true) {
  const c = new THREE.Color(color || "#5fae4e"), hsl = {}; c.getHSL(hsl);
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { map: { value: map }, uOff: { value: new THREE.Vector2() }, uRep: { value: new THREE.Vector2(1, 1) },
                uFlip: { value: 0 }, uHue: { value: hsl.h }, uSat: { value: Math.max(0.45, hsl.s) },
                uRecolor: { value: recolor ? 1 : 0 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      uniform sampler2D map; uniform vec2 uOff, uRep; uniform float uFlip, uHue, uSat, uRecolor; varying vec2 vUv;
      vec3 rgb2hsv(vec3 c){ vec4 K=vec4(0.,-1./3.,2./3.,-1.); vec4 p=mix(vec4(c.bg,K.wz),vec4(c.gb,K.xy),step(c.b,c.g));
        vec4 q=mix(vec4(p.xyw,c.r),vec4(c.r,p.yzx),step(p.x,c.r)); float d=q.x-min(q.w,q.y); float e=1e-10;
        return vec3(abs(q.z+(q.w-q.y)/(6.*d+e)), d/(q.x+e), q.x); }
      vec3 hsv2rgb(vec3 c){ vec4 K=vec4(1.,2./3.,1./3.,3.); vec3 p=abs(fract(c.xxx+K.xyz)*6.-K.www);
        return c.z*mix(K.xxx, clamp(p-K.xxx,0.,1.), c.y); }
      void main(){
        vec2 uv = vec2(uFlip > 0.5 ? 1.0 - vUv.x : vUv.x, vUv.y);
        vec4 t = texture2D(map, uOff + uv * uRep);
        if (t.a < 0.02) discard;
        vec3 lin = t.rgb; vec3 s = pow(lin, vec3(1.0/2.2));
        vec3 h = rgb2hsv(s);
        // the suit green: hue ~85-160 deg, saturated, not too dark
        float g = smoothstep(0.20, 0.25, h.x) * (1.0 - smoothstep(0.43, 0.48, h.x)) * smoothstep(0.30, 0.42, h.y) * smoothstep(0.12, 0.2, h.z);
        vec3 re = hsv2rgb(vec3(uHue, min(1.0, uSat * 1.05), h.z));
        vec3 outc = mix(s, re, g * uRecolor);
        gl_FragColor = vec4(pow(outc, vec3(2.2)), t.a);
        #include <colorspace_fragment>
      }`,
  });
}

// THE MAGENTA FRINGE (JJ: "some weird magenta colour around the agents"): the art was cut from a
// magenta sheet, so its see-through pixels still hold magenta and its half-covered edge pixels are part magenta.
// Zoomed in, filtering blends them into the outline. The art pipeline (outside this repository) replaces them by ink now and
// marks its colony.json `fringe: "baked"`; only art not yet baked is cleaned here, pixel by pixel, as it loads (JJ,
// "Why does the colony take so long to render?": this over the whole cast was most of a cold load's 19 s).
// The cast's sheets are lossy, so their bake doesn't survive the encode, and they are cleaned here still: in a worker where
// the browser has one (./fringe.ts, road 3 of the cold-boot reading), on this thread only where it hasn't
export function cleanFringe(tex, keepMagenta = false) {
  const img = tex.image, c = document.createElement("canvas");
  c.width = img.width; c.height = img.height;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const im = g.getImageData(0, 0, c.width, c.height);
  cleanPixels(im.data, c.width, keepMagenta);
  g.putImageData(im, 0, 0);
  tex.dispose();
  tex.image.close?.();
  return new THREE.CanvasTexture(c);
}

// DECODED OFF THE PAGE'S THREAD (JJ): an <img> handed to WebGL unpremultiplied is decoded again, on this thread,
// as it uploads; a bitmap is decoded by the browser's own workers and uploads as a copy. It is decoded upside down, as WebGL
// wants it (a bitmap ignores flipY), so anything that reads its pixels on a canvas does so through `blit`.
// (one download per file, shared with the roster's faces: `artBlob`)
// (each sheet that lands wakes the colonies drawing, `artLanded`: a page waiting for its next step shows new art at once)
const artLanded = new Set<() => void>();
const landed = <T>(x: T): T => { for (const f of artLanded) f(); return x; };
// (each part of each sheet timed, ./marks.ts sheetSpan: its download, then its decode)
const bitmapOf = (url, upsideDown) => { const t0 = performance.now(); let t1 = t0;
  return artBlob(url).then((b) => { t1 = performance.now(); sheetSpan("fetch", url, t0, t1);
    return createImageBitmap(b, { imageOrientation: upsideDown ? "flipY" : "from-image", premultiplyAlpha: "none", colorSpaceConversion: "none" }); })
  .then((bm) => { sheetSpan("decode", url, t1, performance.now()); mark("sheet"); return landed(bm); }); };   // (a cold boot's first art decoded, ./marks.ts)
// a sprite's texture: the bitmap as it is, or (art not yet baked) cleaned: in the worker, which hands it back upside down as
// the bitmap path does, or on a canvas as before where there is no worker
// (its file kept on it, `userData.url`: a bitmap has no src, and the worms' debug read names each stamp's sheet by it)
const fringe = fringeWorker();
const STILL_SHEET = /\/cast\/char-[^/]+\.webp$/;
async function spriteTexture(url, clean, keepMagenta) {
  if (clean && !fringe) {
    const bm = await bitmapOf(url, false), t1 = performance.now();   // (its clean on this thread, timed: ./marks.ts sheetSpan)
    const c = cleanFringe(new THREE.Texture(bm), keepMagenta); sheetSpan("clean", url, t1, performance.now()); c.userData.url = url; return c;
  }
  // (cleaned in the worker: its canvas, as cleanFringe's, the right way up; a cast member's still sheet goes first, it is
  // all an agent needs to be drawn, ./fringe.ts)
  if (clean) {
    const t0 = performance.now(); let t1 = t0;   // (its download, then its clean in the worker, each timed: ./marks.ts sheetSpan)
    const c = new THREE.CanvasTexture(await artBlob(url).then((b) => { t1 = performance.now(); sheetSpan("fetch", url, t0, t1); return fringe.clean(b, keepMagenta, STILL_SHEET.test(url)); })
      .then((cv) => { sheetSpan("clean", url, t1, performance.now()); mark("sheet"); return landed(cv); }));
    c.userData.url = url;
    return c;
  }
  const t = new THREE.Texture(await bitmapOf(url, true));
  t.flipY = false; t.userData.upsideDown = true; t.userData.url = url; t.needsUpdate = true;
  return t;
}
// a texture's pixels drawn on a canvas the right way up, a source rectangle as on the file (canvas drawImage's arguments)
function blit(g, tex, sx, sy, sw, sh, dx, dy, dw, dh) {
  const img = tex.image;
  if (!tex.userData?.upsideDown) { g.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh); return; }
  g.save(); g.translate(0, 2 * dy + dh); g.scale(1, -1);
  g.drawImage(img, sx, img.height - sy - sh, sw, sh, dx, dy, dw, dh);
  g.restore();
}

// How much of a sprite's current cell has anything in it, 0..1: a loaded strip with an empty row reads as loaded.
const _ink = document.createElement("canvas"); _ink.width = _ink.height = 32;
const _inkG = _ink.getContext("2d", { willReadFrequently: true });
const _inkSeen = new WeakMap();
function inkOf(tex, off, rep) {
  const img = sheetCopies.read(tex);
  if (!img?.width) return 0;
  const key = `${off.x.toFixed(4)},${off.y.toFixed(4)},${rep.x.toFixed(4)},${rep.y.toFixed(4)}`;
  const seen = _inkSeen.get(img) ?? new Map(); _inkSeen.set(img, seen);
  if (seen.has(key)) return seen.get(key);
  _inkG.clearRect(0, 0, 32, 32);
  blit(_inkG, tex, off.x * img.width, (1 - off.y - rep.y) * img.height, rep.x * img.width, rep.y * img.height, 0, 0, 32, 32);
  const d = _inkG.getImageData(0, 0, 32, 32).data; let n = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 40) n++;
  seen.set(key, n / 1024);
  return n / 1024;
}
// Whether a sprite is drawn at (u, v) of its current cell, 0..1 from its left and bottom (its frame `off`, `rep`, mirrored
// with `flip`): its own pixel's alpha, one pixel read as inkOf reads a cell (overlay 7's hover, ./heat.ts heatHit: the
// silhouette the tint traces)
const _px = document.createElement("canvas"); _px.width = _px.height = 1;
const _pxG = _px.getContext("2d", { willReadFrequently: true });
function alphaAt(tex, off, rep, flip, u, v) {
  const img = sheetCopies.read(tex);
  if (!img?.width) return false;
  const uu = flip ? 1 - u : u;
  _pxG.clearRect(0, 0, 1, 1);
  blit(_pxG, tex, (off.x + uu * rep.x) * img.width, (1 - off.y - v * rep.y) * img.height, 1, 1, 0, 0, 1, 1);
  return _pxG.getImageData(0, 0, 1, 1).data[3] > 40;
}

// `own`: THE NAMED CAST, web/cast/colony.json (one art set, JJ: a lane with a character of its own is
// drawn as it, any other session as a generic worker), or null; main.ts has read it already for the roster, so it isn't
// asked for twice
// (`boot`: the art's colony.json, asked for as the script started, ./boot.ts; none, it's asked for here)
export async function mount(container, own, boot) {
  const meta = await (boot ?? fetch(BASE + "colony.json", { cache: "no-cache" }).then((r) => r.json()));
  // (a staged scene: a shot, or a fixture played live for a screen recorder such as OBS. Known before the first layout,
  // which fills its frame: ./layout.ts frameFit)
  const staged = typeof location !== "undefined" && (clock.shot !== null || /[?&](agents|state|contract)=/.test(location.search));
  // (what this frame needs of the next, `frame`; declared before anything that reports to it, ./pace.ts)
  const pace = new Pace(), steppedBob = typeof location !== "undefined" && bobStepped(location.search);
  if (own) Object.assign(meta, { characters: own.characters || [], acts: own.acts || [], act_rows: own.act_rows || [], act_have: own.act_have || {} });
  // which art is still to be cleaned here: the folder's sheets unless its pipeline baked them (cleanFringe, above)
  const cleanBase = meta.fringe !== "baked", cleanOwn = own?.fringe !== "baked";
  // (the cleaning worker made and warmed now, while the floors and the stills are still coming, so it cleans the first still
  // as it lands: ./fringe.ts warm. Only where something is still to be cleaned)
  if (cleanBase || cleanOwn) fringe?.warm();
  const hdNames = new Set((own && own.hd) || []);
  // A NARROW FRAME'S STILLS AT HALF SIZE (./load-order.ts phoneStills, decided once by the page: main.ts), each phone
  // still's cell height in its pixels as it landed, and the characters whose full still has been asked for since
  const phone = new Set((own && own.phone_now) || []), stills = new PhoneStillState(phone);
  // a character whose suit is in the key's hue keeps its magenta, measured by the art pipeline and listed in the
  // private colony.json (keep_magenta), since keying it here would make the suit see-through; no names in code
  const keeps = new Set((own && own.keep_magenta) || []);
  const keepsOf = (file) => keeps.has(String(file).replace(/^char[a-z]*-|\.webp$/g, ""));
  const hdTex = new Map();   // "lane/kind-row" -> texture, oldest first
  let hdBusy = 0;
  function hdStrip(lane, kind, row) {
    const key = `${lane}/${kind}-${row}`;
    const hit = hdTex.get(key);
    if (hit) { hdTex.delete(key); hdTex.set(key, hit); return hit; }
    if (hit === undefined && hdBusy < HD_LOADING) {
      hdBusy++;
      hdTex.set(key, null);
      // (an evicted strip's download goes too: the blob is kept only while it decodes)
      const url = `${PRIVATE}hd/${key}.webp`;
      spriteTexture(url, cleanOwn, keeps.has(lane)).then((out) => {
        hdBusy--; forgetArt(url);
        out.colorSpace = THREE.SRGBColorSpace; out.anisotropy = renderer.capabilities.getMaxAnisotropy();
        hdTex.set(key, out);
        for (const [k, v] of hdTex) { if (hdTex.size <= HD_KEEP) break; if (v) { hdTex.delete(k); v.dispose(); v.image.close?.(); } }
      }, () => { hdBusy--; forgetArt(url); });
    }
    return null;
  }
  const ownArt = (n) => own && /^char/.test(n);
  // (a character in a magenta suit keeps its magenta: only its outline's fringe goes)
  // (`file`: the file itself, as named; unnamed, a character's still from phone/ where the frame asks for those)
  const fetchSheet = (n, file?) => spriteTexture(ownArt(n) ? PRIVATE + (file ?? stillFile(n, phone)) : BASE + n,
    !/^room-/.test(n) && (ownArt(n) ? cleanOwn : cleanBase), ownArt(n) && keepsOf(n));
  const load = (n, file?) => fetchSheet(n, file)
    .then((out) => {
      out.colorSpace = THREE.SRGBColorSpace; out.anisotropy = renderer.capabilities.getMaxAnisotropy();
      // a person's sheet keeps its page copy only while read (`sheetCopies`); fetched again, the same file and cleaning,
      // its image only (the texture already on the GPU stays)
      if (PEOPLE_SHEET.test(n)) sheetCopies.add(out, () => fetchSheet(n, file).then((t) => t.image));
      // (the upload as each sheet lands goes here: the phone first-agent card)
      return out;
    }, () => null);
  // TRANSPARENT around the rooms, no dirt: the repo canvas's own background shows through (JJ:
  // "It can just be the black of the command bridge repo canvas" · on a painted black: "why
  // is the background of the colony view a different background than the rest of the repo canvas"). The
  // white once seen behind it was only a mock shot taken in the light colour scheme.
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setClearColor(0x000000, 0);
  // (one buffer pixel per CSS pixel on a computer, the screen's own density on a touch screen: ./pace.ts bufferRatio)
  renderer.setPixelRatio(bufferRatio(devicePixelRatio, matchMedia("(pointer: coarse)").matches));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.append(renderer.domElement);
  renderer.domElement.style.cssText = "display:block;width:100%;height:100%;touch-action:none;cursor:grab";
  // the people's sheets let go of their page copies once on the GPU and unread (`sheetCopies`); after a lost GPU context
  // three.js uploads every texture again from its image, so a let-go sheet gets a stand-in, then its copy back
  const releaseTimer = setInterval(() => sheetCopies.tick(), 5000);
  renderer.domElement.addEventListener("webglcontextrestored", () => sheetCopies.restored());
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -100, 100);
  const FLOOR = meta.floor_y || FLOOR_Y;

  // EVERYTHING LOADS IN PARALLEL, AND THE ROOMS PAINT FIRST (FR8; JJ: "it took a while to render"):
  // every request goes out at once (it used to be a dozen serial round trips), the rooms and ladder draw
  // the moment their four images land, and machines, doors and workers join when the rest does.
  // (the generic looks are not here: each is asked for only when an agent is drawn as it, `book` below)
  const want = floorSheets(meta);
  // Two phases, not one: requests share the bandwidth, so the rooms (~170 KB) loading beside the workers
  // (~1.2 MB) finished with them, 8.8 s on slow 4G. Rooms first, then the rest.
  const T = {};
  // (the rooms ./boot.ts already asked for: `artBlob` hands each load the download on its way)
  const artTex = Object.fromEntries(await Promise.all(BOOT_ROOMS.map(async (a) => [a, await load(`room-${a}.webp`)])));
  // (the building waits REST_LOAD_MS for a floor sheet at most, and goes up without one that failed: slow 4G took 8.8 s for
  // all of it. One that comes later, or on a second ask, is drawn then, ./load-order.ts `sheetLoad`)
  const REST_LOAD_MS = 30_000;
  // (THE LOAD ORDER, ./load-order.ts: the agents placed early; the floor sheets wait at `stillsFirst`'s gate, and each one
  // is drawn as it lands, `floorArtLanded`)
  const stillsFirst = stillsGate();
  let gateFed = false, restIn = false, landedDue = false;
  const restLoaded = stillsFirst.gate
    .then(() => Promise.all(Object.entries(want).map(([k, n]) => sheetLoad(() => load(n), (t) => { T[k] = t; floorArtLanded(); }, REST_LOAD_MS))))
    .then(() => { mark("rest"); });   // (a cold boot's every floor sheet in, ./marks.ts)
  // (a floor sheet in redraws the building once on the next frame, not once per sheet: the frame takes it before it draws,
  // and a loop waiting for its next step is woken for it, so the new art never waits out the wait)
  function floorArtLanded() {
    if (!isReady || landedDue) return;
    landedDue = true;
    wake();
  }
  // EACH AGENT ITS OWN CHARACTER (JJ: "Nice, I like them"), where its art is built, AS IT'S NEEDED (JJ: "Why
  // does the colony take so long to render?"): the floors don't wait for anyone's sheets; an agent joins them once its own
  // still atlas is in (`charReady`), and its run and its actions (two thirds of its pixels) are asked for first for those up,
  // the sleepers' after the floors are drawn (`loadTheRest`). Asked for in the world's order, by the first model that names each
  const charOf = new Set(meta.characters || []), actsOf = new Set(meta.acts || []), asked = new Set();
  // THE STILL FIRST, THE REST ONCE SOMEONE IS DRAWN (./clock.ts `sheetsToAsk`): `firstDrawn` flips in
  // `apply` the first time an agent is placed, and every lane then on the model is asked for again, which adds its run and
  // actions; `full`: a staged scene's cast, asked for whole (`castReady`)
  let firstDrawn = false;
  function wantArt(lane, awake, full = false) {
    const need = sheetsToAsk(lane, awake, charOf, actsOf, firstDrawn, full);
    const loads = [];
    for (const [k, n] of need) {
      if (asked.has(k)) continue;
      asked.add(k);
      loads.push(load(n).then((t) => {
        // (a phone still landing after its full one, which already took its place, is not wanted: `PhoneStillState`)
        if (k.startsWith("c-") && t && !stills.landed(lane, t.image.height, NR)) return;
        T[k] = t;
        if (t && k.startsWith("c-")) mark("still");   // (a cold boot's first agent's own still sheet in, ./marks.ts)
        // the newcomer drawn, or a known agent given its run or actions (its measured body width redone with them)
        // (whoever is drawn as this character: the agent of that name, or one the world gave its face, `o.art`)
        for (const o of drawnAs(workers.values(), lane)) {
          if (k.startsWith("cm-")) { o.move = t || moves[o.look] || null; o.half = undefined; o.standFr = undefined; }
          if (k.startsWith("ca-")) { o.acts = t; o.half = undefined; }
        }
        if (isReady) apply();
      }));
    }
    return Promise.all(loads);
  }
  // THE FULL STILL ONCE AN AGENT IS DRAWN BIGGER THAN ITS PHONE STILL HOLDS (a pinch or a follow on a narrow frame): asked for
  // once, and once in, it takes the phone still's place for every agent drawn as that character, its measures redone
  function wantFullStill(lane) {
    const n = `char-${lane}.webp`;
    void load(n, n).then((out) => {
      if (!out) return;
      stills.fullLanded(lane);
      T[`c-${lane}`] = out;
      for (const o of drawnAs(workers.values(), lane)) {
        o.still = out; o.half = undefined; o.standFr = undefined;
        for (const b of o.blankets || []) b.dispose();
        o.blankets = undefined;
      }
    });
  }
  // ...AND NONE LATE ON SCREEN: once the floors are drawn, everyone's run and actions follow in the background, one agent at a
  // time, so a sleeper who wakes runs in its own run, not its stand frame (only a wake in the load's first seconds can beat it)
  // (and only once the first agent is drawn as well, so no run or action sheet goes out before that draw: `restDue`)
  let restStarted = false;
  async function loadTheRest() { for (const lane of charOf) await wantArt(lane, true); }
  // (and once every floor sheet is in: placed early, the runs and actions would otherwise share the link with them)
  function restDue() { if (isReady && restIn && firstDrawn && !restStarted) { restStarted = true; void loadTheRest(); } }
  // THE GENERIC LOOKS, AS THEY ARE NEEDED (./looks.ts `LookBook`, tests/looks.test.ts): asked for once the floors are drawn, the
  // first time an agent is drawn as one; this page reads whether an agent can be drawn, each look's sheets and a shot's
  // readiness from the book alone
  // (a generic look's still atlas is a first agent's still sheet too, ./marks.ts)
  const book = new LookBook(T, charOf, { move: !!meta.move_cell, talk: !!meta.talk_cell },
                            (n) => orNullAfter(load(n), REST_LOAD_MS).then((t) => { if (t && n.startsWith("workers-")) mark("still"); return t; }),
                            () => { if (isReady) apply(); });
  const [RW, RH] = meta.rooms.machines;
  const ladderTex = ladderTexture(); ladderTex.wrapT = THREE.RepeatWrapping;
  const ladder = quad(ladderTex, LADDER_W, 1, -5); scene.add(ladder);
  // THE SHAFT HAS ITS OWN DARK BACK: the page is see-through inside Command Bridge's tab (so its background shows round
  // the building), and without this the gaps between the rungs would show that, a pale stripe in light mode
  const shaftBack = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0x0b0f17 }));
  shaftBack.position.z = -6; scene.add(shaftBack);
  const DOOR_HALF = 60;   // the clear stretch beside the shaft
  const STEP = RH - SLAB;             // floor to floor

  const rooms = {}, roomParts = {};
  // the shaft's geometry, set by layoutRooms: the wings' inner walls, the ladder, the two doors
  let HW = MIN_WING, X_L = MIN_WING, X_R = MIN_WING + SHAFT_W, LADDER_X = MIN_WING + SHAFT_W / 2;
  let DOOR_L = X_L - WALL - DOOR_HALF, DOOR_R = X_R + WALL + DOOR_HALF;
  let floorTop = [], bounds = null, widths = {};
  let order = ["cafe", "sleep"];   // the floors, top to bottom: a repo keeps its floor while it's in the building
  const roomPieces = (k, w) => cutRoom(RW, NO_WALL, SLICE[artOf(order, k)], w);
  const side = (x) => (x < LADDER_X ? -1 : 1);       // which wing a point is in
  const shownFloors = () => (narrow() ? order.length : startFloors(order.length, CHpx));
  // EVERY FLOOR AS WIDE AS THE WIDEST (JJ: "Each floor should be the same width as the largest floor";
  // "The rooms are still not the same width"): one wing width for the building, the most any floor's stations, the
  // bunks or the cafe need. Each floor packs its own stations from the ladder out (`pack`), the spare wall at the far ends.
  // IT FOLLOWS THE STATIONS, AND SHRINKS (JJ: "the floor or level width should be dynamic based on the amount of
  // stations available" · "It should also shrink when necessary"): the window's width no longer holds it open
  // (a staged scene's wings stretch to its frame's ratio, and its fit has no pad: ./layout.ts frameFit)
  const framed = (want) => frameFit(staged, Math.max(MIN_WING, ...order.map((k) => want[k] || MIN_WING)), order.length,
    { w: CWpx, h: CHpx }, { step: STEP, rh: RH, shaft: SHAFT_W });
  const wingFor = (want) => framed(want).wing;
  let laidOut = 0;
  function layoutRooms(want) {
    unfix(meetFixed);
    for (const k of Object.keys(roomParts)) { for (const m of roomParts[k]) drop(scene, m); delete roomParts[k]; delete rooms[k]; }
    const w = wingFor(want);
    laidOut = w;
    HW = w; X_L = w; X_R = w + SHAFT_W; LADDER_X = w + SHAFT_W / 2;
    DOOR_L = X_L - WALL - DOOR_HALF; DOOR_R = X_R + WALL + DOOR_HALF;
    order.forEach((k, f) => {
      const { pieces } = roomPieces(k, w), art = artOf(order, k);
      rooms[k] = { y: -f * STEP, floor: f, w, xL: X_L, xR: X_R };
      // drawn above the room below it, so this room's floor beam covers that one's ceiling beam
      const z = (order.length - f) * 0.01;
      roomParts[k] = [];
      for (const mirror of [false, true]) {
        for (const [u0, u1, x] of pieces) {
          // one texture per slice of the art, cached: a re-layout reuses them
          const t = cachedTex(`room|${art}|${u0}|${u1}|${mirror}`, () => {
            const c = artTex[art].clone(); c.needsUpdate = true;
            // the left wing is the art flipped, so its wall (and door) face the shaft too
            if (mirror) { c.repeat.set(-(u1 - u0) / RW, 1); c.offset.set(u1 / RW, 0); }
            else { c.repeat.set((u1 - u0) / RW, 1); c.offset.set(u0 / RW, 0); }
            return c;
          });
          // a hair over, so the seams between pieces never show the background
          const m = quad(t, u1 - u0 + 0.5, RH, z); scene.add(m);
          const cx = x + (u1 - u0) / 2;
          m.position.set(mirror ? X_L - cx : X_R + cx, -f * STEP - RH / 2, z);
          roomParts[k].push(m);
        }
      }
    });
    floorTop = order.map((k) => rooms[k].y);
    const W = 2 * w + SHAFT_W, H = (order.length - 1) * STEP + RH;
    const e = framed(want).pad / 2;
    bounds = { x0: -e, x1: W + e, y0: -H - e, y1: e };
    ladder.scale.set(LADDER_W, H + 20, 1); ladder.position.set(LADDER_X, -H / 2, -5); ladderTex.repeat.set(1, (H + 20) / 256);
    shaftBack.scale.set(SHAFT_W, H + 20, 1); shaftBack.position.set(LADDER_X, -H / 2, -6);
  }
  // THE FLOORS ARE NAMED (JJ: "We should name them or assign numbers"): a plate at each floor's far
  // left. No numbers (JJ: "depending on what we're doing, the amount of repos that are going to show is going
  // to vary")
  const floorY = (f) => floorTop[f] - RH * FLOOR;   // world y of a floor's walking line
  const CEIL_IN = 50;                                 // the ceiling beam's depth: labels stay under it
  const roomCeil = (k) => rooms[k].y - CEIL_IN;
  // how wide each room has to be for this model: its machines, cots and coffee spots, at a fixed spacing
  // SHOULDER TO SHOULDER (JJ: "the agents in the cafeteria could be standing closer together ... The same with agents
  // working on the same station"; a name only shows on hover now, so no tag needs the room): a body is about 80 wide, so
  // these overlap a little and each still reads, and a hover takes the nearest
  const MF_STEP = 300, MC_STEP = 280, COT_STEP = 185, CAFE_STEP = 72, SHARE_STEP = 64;
  // TWO IN A MEETING, NEARLY TOUCHING (JJ: "When the agents talk to each other, it should be closer together. I
  // know we moved them closer, but it should be even more"): centre to centre, each one's own visible half width (its stand
  // frame and its talking rows, measured off its art: `bodyHalf`) and MEET_PAD between them. Until its art can be read, the
  // widest body of all (MAX_HALF, measured over every character's and worker's meeting frames: 68.4).
  const MEET_PAD = 4, MAX_HALF = 69;
  // NOBODY BETWEEN OR ON THEM (JJ: "they shouldn't be doing it on top of other agents ... Bellatrix is in the
  // middle"): anyone else stands clear of the pair by the widest body, AWAY, the cafe queue included
  const AWAY = 2 * MAX_HALF;
  // MEASURED ONCE PER ART, WHEN AN AGENT IS FIRST DRAWN AWAKE (below, in `apply`), never as its first meeting starts: the
  // pixel reads blocked the page 0.6-0.9 s there under software GL (the profile: getImageData under passingFrame <
  // bodyHalf < pairGap < meetingSpot), and the walker's walk, timed by the world, set off that late (measured on the page)
  const halfByArt = new Map(), standByArt = new Map();
  // EACH MOVE SHEET'S STRIDE (./gait.ts strideOf), read with its passing frame, so its run steps as far as it draws; a sheet
  // not yet read steps the move cell's width, about the cast's stride
  // (measured in `bodyHalf`, when the agent is first drawn awake, never mid-walk: a pixel read there would hold the page)
  const strideByArt = new Map();
  const strideFor = (o) => (o.move && strideByArt.get(o.move.uuid)) || MCW;
  /** A move sheet's passing frame, its stride kept beside it; null while its page copy is away. */
  function readMove(o) {
    const r = runFeet(o.move);
    if (r == null) return null;
    if (r.feet) strideByArt.set(o.move.uuid, strideOf(r.feet, r.cw, moveDims(o)[0]) || MCW);
    return r.feet == null ? 1 : passingOf(r.feet);
  }
  function bodyHalf(o) {
    if (o.half) return o.half;
    const art = [o.still?.uuid, o.move?.uuid, o.acts?.uuid, ...(o.have || [])].join("|");
    // (its stand frame with it: the meeting's first frame reads it, `stand` below)
    if (halfByArt.has(art)) { if (o.move) o.standFr ??= standByArt.get(o.move.uuid); return (o.half = halfByArt.get(art)); }
    const halves = [];
    // (a sheet whose page copy is away reads as one not loaded: null here, measured once it is back)
    const has = (tex) => !!sheetCopies.size(tex);
    if (has(o.move)) {
      const sf = o.standFr ?? (standByArt.has(o.move.uuid) ? standByArt.get(o.move.uuid) : readMove(o));
      if (sf == null) halves.push(null);
      else {
        o.standFr = sf;
        standByArt.set(o.move.uuid, sf);
        halves.push(halfWidth(o.move, 4, 3, [[sf % 4, 1 + (sf >> 2)]], moveDims(o)[0]));
      }
    }
    const talk = ["talk", "nod", "listen", "speak"].filter((r) => actIx[r] != null && (o.have || []).includes(r));
    if (has(o.acts) && talk.length) halves.push(halfWidth(o.acts, 4, NA, talk.flatMap((r) => [0, 1, 2, 3].map((c) => [c, actIx[r]])), CW));
    else if (has(o.still)) halves.push(halfWidth(o.still, 4, NR, [[0, rowIx.walk]], CW));
    const ok = halves.filter((h) => h != null);
    if (!(ok.length && halves.length === ok.length)) return MAX_HALF;
    halfByArt.set(art, (o.half = Math.max(...ok)));
    return o.half;
  }
  const pairGap = (a, b) => (a && b ? bodyHalf(a) + bodyHalf(b) : 2 * MAX_HALF) + MEET_PAD;
  const COT_X0 = 280;   // the first bunk, clear of the door
  const BUNK_STEP = 262, TIER_H = 72;   // a bunk's pitch (its 242 at BUNK_K and a gap), and (without bunk art) the upper cot's height
  // ON THE MATTRESS (JJ: "I just saw an agent sleeping on the floor"): measured on prop-bunk-bare, each
  // mattress's cream band's foot plus 5, as the two-high bunk's 38 and 124 were. A character lies flat on it; the
  // cot-carrying generic frame sits lower by its cot.
  // THREE HIGH, ONE FRAME (JJ: "for the four I see that we have superposed two of these things that have two
  // beds each, one on top of each other, that looks weird. So we need to design one that's three beds high"): the art is
  // one three-tier bunk (the prop-bunk art), its beds at BED_Y from its base.
  const BED_Y = [31, 123, 215];
  // NOTHING TOUCHES THE BED ABOVE (the tall-haired sleepers' hair reached the mattress over them): the
  // tallest sleep frame (hair) is 98 over its feet line and a tier's clear height only 76 of art, so the bunk is drawn at
  // BUNK_K of its art and a sleeper at SLEEP_K of a standing body: its hair 0.85 x 98 - 4 = 79 over its bed's line, under
  // the tier above's underside at (107 - 31) x 1.1 - 2 = 81.6, and the top sleeper's, 215 x 1.1 + 79 = 316, under the
  // ceiling beam's 327. `blanket_audit.py` checks both on every character.
  // A sleeper lies with its head on the pillow (SLEEP_DX from the bunk's centre), so the blanket runs on to the foot.
  const BUNK_K = 1.1, SLEEP_K = 0.85, SLEEP_DX = -40;
  // the mattress and pillow in the bunk art, in its world units: the mattress's end MATT.right from the bunk's centre (the
  // post in front of it from there), its top surface and its foot MATT.top and MATT.foot from a bed's line (the made bed's
  // blanket covers its front from foot to top); the pillow PILLOW [x0, x1, y0, y1] from the centre and the bed's line, as cut
  // from the made bunk's top bed; a made bed TIERS_SRC [y0, y1] from the base, each tier with its pillow; and the ladder and
  // the foot post, LADDER [x0, x1] from the centre, which stand in front of a bed
  const MATT = { right: 99, top: 19, foot: -7.5 }, PILLOW = [-99, -54, 3, 32], LADDER = [58, 112];
  const TIERS_SRC = [[12, 60], [105, 153], [197, 245]];
  // the generic sleep frame's own cot starts at cell row COT_TOP (measured on workers-a: its bar is rows 173-178)
  const COT_TOP = 172;
  // EACH SLEEPER'S OWN BLANKET (JJ: "I still see their body behind it. And sometimes, I guess when they breathe,
  // it's hidden and shown" · "there's different body shapes around the blanket"): one fixed patch fitted nobody. Now,
  // once its art has loaded, each character's four sleep frames are read off its own atlas and each gets the blanket
  // `blanketOf` shapes for that frame (its body from the neck right, grown by a margin, draped), made into a made bed's
  // blanket (JJ asked for quality): the made bunk's own olive cloth (BUNK_CLOTH, fractions of prop-bunk) at its own scale, its
  // top never below the mattress's top, a cream sheet turned down over it at the chest (HEM), running on past the feet to
  // tuck in TUCK short of the mattress's end, with the same ink edge and a crease where it folds over the mattress's front.
  // Its canvas starts at the sprite's left and runs to that end (`o.blanketW` world units wide); its bottom is the sprite's.
  const BLANKET_INK = "#1b1d0e", BLANKET_OLIVE = "#6b7a2a", SHEET = "#eadfc4", BUNK_CLOTH = [0.256, 0.106, 0.767, 0.193];
  const HEM = 10, TUCK = 2, OVERSAMPLE = 2;
  function blanketsOf(o) {
    if (o.blankets !== undefined) return o.blankets;
    const img = sheetCopies.read(o.still), cloth = props.bunk?.image;
    if (!img?.width || !cloth?.width) return null;
    try {
      const cw = Math.round(img.width / 4), ch = Math.round(img.height / NR), row = rowIx.sleep;
      const c = document.createElement("canvas"); c.width = cw; c.height = ch;
      const g = c.getContext("2d", { willReadFrequently: true });
      const pixels = [0, 1, 2, 3].map((f) => {
        g.clearRect(0, 0, cw, ch); blit(g, o.still, f * cw, row * ch, cw, ch, 0, 0, cw, ch);
        return g.getImageData(0, 0, cw, ch).data;
      });
      // ONLY THE HEAD OUT (a review: the shoulder stayed out past a "neck" the hair had pushed right): the body is
      // what's below and past the shoulder, found by the suit (`shoulderOf`); with no suit to go by, the outline's neck
      // (every breathing frame's, the highest and leftmost of them: a shoulder that rises with the breath is still body;
      // the first frame's alone left it out on the third, on the very character JJ named)
      const ss = pixels.map((d) => shoulderOf(d, cw, ch)).filter(Boolean);
      const s = ss.length ? { x: Math.min(...ss.map((q) => q.x)), y: Math.min(...ss.map((q) => q.y)) } : null;
      o.shoulder = s;
      const alphas = pixels.map((d) => {
        const a = new Uint8Array(cw * ch);
        for (let i = 0; i < a.length; i++) a[i] = !s || inBody(s, i % cw, Math.floor(i / cw)) ? d[i * 4 + 3] : 0;
        return a;
      });
      const m = Math.max(3, Math.round(cw / 50));
      const { tops } = blanketOf(alphas, cw, ch, m, Math.round(cw / 12), 40, s ? s.x : null);
      // cell px per world unit; the canvas from the sprite's left to the tuck, and from its top down past its bottom (the bed's
      // line less 4) to the mattress's foot, `drop` below it; the mattress's top in it
      const px = cw / (CW * SLEEP_K), worldW = (CW * SLEEP_K) / 2 - SLEEP_DX + MATT.right * BUNK_K - TUCK;
      const drop = -(MATT.foot * BUNK_K - 2) - 4, H = Math.ceil(ch + drop * px);
      const W = Math.ceil(worldW * px), mTop = ch - (MATT.top * BUNK_K - 2 + 4) * px, hem = HEM * px, ink = 1.3 * px;
      const [f0, f1, f2, f3] = BUNK_CLOTH, s0 = f0 * cloth.width, s1 = f1 * cloth.height, sw = (f2 - f0) * cloth.width, sh = (f3 - f1) * cloth.height;
      const tileW = (sw / cloth.width) * meta.prop_size.bunk[0] * BUNK_K * px;
      o.blanketW = W / px; o.blanketH = H / px; o.blanketDrop = drop;
      o.blankets = tops.map((top) => canvasTex(W * OVERSAMPLE, H * OVERSAMPLE, (bg) => {
        bg.scale(OVERSAMPLE, OVERSAMPLE);
        const B = H;   // (the shape closes at the canvas's bottom, the mattress's foot)
        const body = [...top.keys()].filter((x) => top[x] < ch);
        if (!body.length) return;
        const xL = body[0], xr = body[body.length - 1], ease = 14 * px, r = m;
        // the top edge: the body's, never below the mattress's top, then easing down past the feet to lie on it
        const t = (x0) => {
          const x = Math.round(x0);
          if (x <= xr) return Math.min(top[x], mTop);
          const k = Math.min(1, (x - xr) / ease), s = k * k * (3 - 2 * k);
          return Math.min(top[xr], mTop) * (1 - s) + mTop * s;
        };
        const edge = new Path2D();
        edge.moveTo(xL - 2 * px, B); edge.lineTo(xL, t(xL) + r); edge.quadraticCurveTo(xL, t(xL), xL + r, t(xL + r));
        for (let x = xL + r; x <= W - r; x++) edge.lineTo(x, t(x));
        edge.quadraticCurveTo(W, mTop, W, mTop + r); edge.lineTo(W, B); edge.closePath();
        bg.save(); bg.clip(edge);
        bg.fillStyle = BLANKET_OLIVE; bg.fillRect(0, 0, W, B);
        // the cloth at its own scale along the bed, every other tile mirrored so no seam shows
        const y0 = Math.min(...body.map((x) => t(x)));
        for (let x = xL - tileW, i = 0; x < W; x += tileW, i++) {
          bg.save(); bg.translate(i % 2 ? x + tileW : x, 0); bg.scale(i % 2 ? -1 : 1, 1);
          blit(bg, props.bunk, s0, s1, sw, sh, 0, y0, tileW, B - y0); bg.restore();
        }
        // where it folds over the mattress's front edge: a soft crease, a touch darker below it
        bg.fillStyle = "rgba(20,24,6,0.07)"; bg.fillRect(0, mTop, W, B - mTop);
        bg.strokeStyle = "rgba(20,24,6,0.35)"; bg.lineWidth = 0.7 * px;
        bg.beginPath(); bg.moveTo(xL + hem, mTop); bg.lineTo(W, mTop); bg.stroke();
        // the sheet turned down at the chest, its fold a soft curve
        const foldTo = (p) => p.quadraticCurveTo(xL + hem * 1.4, (t(xL + hem) + B) / 2, xL + hem - px, B);
        const fold = new Path2D();
        fold.moveTo(xL - 2 * px, B); fold.lineTo(xL, t(xL) + r); fold.quadraticCurveTo(xL, t(xL), xL + r, t(xL + r));
        fold.lineTo(xL + hem, t(xL + hem)); foldTo(fold); fold.closePath();
        bg.fillStyle = SHEET; bg.fill(fold);
        bg.fillStyle = "rgba(120,100,60,0.22)"; bg.fillRect(xL - 2 * px, mTop, hem + 3 * px, B - mTop);
        bg.strokeStyle = BLANKET_INK; bg.lineWidth = ink * 0.9;
        const crease = new Path2D(); crease.moveTo(xL + hem, t(xL + hem)); foldTo(crease); bg.stroke(crease);
        bg.lineWidth = 2 * ink; bg.lineJoin = "round"; bg.stroke(edge);
        bg.restore();
      }));
    } catch { o.blankets = null; }
    return o.blankets;
  }
  // a bed per roster agent, three to a bunk (a model without a roster: its sleepers and a spare)
  const bunksFor = (m) => bunksOf(m.beds || (m.workers || []).filter((w) => w.at.room === "sleep").length + 1);
  // EVERY MACHINE KEEPS ITS SLOT (JJ: "sometimes the tools shift positions"). Their order came from
  // the model's list, which is sorted by who is at what and by recency, so a machine moved whenever that
  // order did. Now a new one takes the first free slot, and one that leaves frees its slot for the next.
  const slots = {};   // floor -> its things' keys, by slot
  const seats = {};   // "x,y" of a spot -> the lanes at it, by seat (each keeps its own)
  const meetFixed = new Map();   // "walker|host" -> the spot that meeting's walker goes to (world coordinates: gone when the floors move)
  let stationXs = {};            // each station's x at the last build
  // the first machine's centre from the shaft, clear of the door; bunks from COT_X0, short of the lockers
  const STATIONS = { first: 300, tail: 150, step: MF_STEP }, BUNKS = { first: COT_X0, tail: 520, step: BUNK_STEP };
  // MOST USED NEAREST THE LADDER (JJ: "the most used commands should be placed near the ladder and the
  // least used ones farther from the ladder"): slots alternate right and left of the shaft (`assignSlots`), and each
  // wing's things stand in slot order from the ladder out, a pitch apart with no gap
  const perWing = (n) => Math.ceil(n / 2);
  const along = (side, off) => (side > 0 ? X_R + off : X_L - off);
  function slotXs(s, row) {
    const { right, left } = sidesOf(s), out = {};
    pack(right.length, row).forEach((d, j) => { if (right[j] != null) out[right[j]] = along(1, d); });
    pack(left.length, row).forEach((d, j) => { if (left[j] != null) out[left[j]] = along(-1, d); });
    return out;
  }
  function widthsFor(m) {
    const ws = m.workers || [], n = (room) => ws.filter((w) => w.at.room === room).length;
    const out = {};
    for (const f of m.floors || []) { const { right, left } = sidesOf(slots[f.key] || []); out[f.key] = wingNeed(Math.max(right.length, left.length), STATIONS); }
    // coffee spots from 500, past the counter and the table
    out.sleep = wingNeed(perWing(bunksFor(m)), BUNKS); out.cafe = 570 + perWing(Math.max(6, n("cafe"))) * CAFE_STEP;
    return out;
  }

  // the rest of the art: filled in when `restLoaded` settles (see `ready` at the bottom)
  let looks = book.looks, moves = book.moves, talks = book.talks, props = {}, machines = {}, isReady = false, anyoneDrawn = false;
  // THE WORKING LOOPS (JJ: "I would like all of those things live"), the machines' and the stations': each drawn loop with
  // its still, laid by `build`, its frame and which of the two shows set every frame from the model's `working` (`frame`);
  // a sheet cut once into one texture per frame (`loopTexOf`, by its texture key, ./clock.ts loopOf), asked for after the
  // floors and never waited on (`loadLoops`)
  let loopsDrawn = [];
  const loopSlices = {};
  function loopTexOf(key, l) {
    if (loopSlices[key]) return loopSlices[key];
    const sheet = T[key];
    if (!sheet || !l) return null;
    const n = l.frames;
    return (loopSlices[key] = Array.from({ length: n }, (_, i) => {
      const c = sheet.clone();
      c.repeat.set(1 / n, 1); c.offset.set(i / n, 0); c.needsUpdate = true;
      return c;
    }));
  }
  function loadLoops() {
    for (const [k, n] of Object.entries(loopSheets(meta))) {
      load(n).then((t) => { if (!t) return; T[k] = t; if (isReady) apply(); }, () => {});
    }
  }
  const [MCW, MCH] = meta.move_cell || [0, 0];
  // a generic look's talk sheet (talk-<look>.webp: talk, nod, still, side on, and think once built), cells of its own size
  const [TCW, TCH] = meta.talk_cell || [0, 0];
  const TALK_ROWS = talkRowsOf(meta);
  // A CHARACTER'S OWN MOVE CELL (a character's run, cut to the generic cell, ran at 0.72 of its walk): its move atlas is
  // cut to a cell sized to its run at its walk height, listed in the private colony.json (move_cells: the factors over the
  // generic cell), and its move quad is drawn that much bigger; anyone not listed keeps the generic cell
  const moveCells = (own && own.move_cells) || {};
  const moveDims = (o) => { const k = o.own && moveCells[o.art]; return k ? [MCW * k[0], MCH * k[1]] : [MCW, MCH]; };
  const [CW, CH] = meta.cell, rowIx = Object.fromEntries(meta.rows.map((r, i) => [r, i])), NR = meta.rows.length;
  // a character's own talking and station actions (characts-<name>.webp), rows meta.act_rows
  const actIx = Object.fromEntries((meta.act_rows || []).map((r, i) => [r, i])), NA = (meta.act_rows || []).length || 1;

  const things = new THREE.Group(); scene.add(things);   // mainframes, machines, cots: rebuilt per model
  const labels = [];    // {m, base, frac, bx, by, worker}
  const workers = new Map();
  let model = { floors: [], workers: [] }, spots = {}, bunkDraw = [], pillowDraw = [];   // (each bunk's frame and each taken bed's pillow as drawn, for the checks)

  // (a grown bar's plate is its own texture; every other keeps the key and the texture it had)
  const plateTex = (lines, color = null, bar = false, inner = BAR_INNER) => _labelCache.get(`label|${lines.join("\n")}|${color}|${bar}${bar && inner !== BAR_INNER ? `|${inner}` : ""}`, () => labelTexture(lines.map((s) => s.toUpperCase()), color, bar, inner));
  function addLabel(text, color, base, worker = false, bar = false) {
    const lines = fitLines(text, ONE_LINE), tex = plateTex(lines, color, bar), { aspect, tall } = tex.userData;
    const m = quad(tex, base * tall * aspect, base * tall, 6); m.material.depthTest = false; m.renderOrder = COLONY_ORDER.name;
    const l = { m, base, frac: tex.userData.frac, aspect, tall, bx: 0, by: 0, worker, text, lines, color, bar, fills: [] };
    labels.push(l); scene.add(m); return l;
  }
  // the same plate saying less, or more, as the zoom changes (its bar's fill laid again in the new frame)
  function setLines(l, lines, inner = BAR_INNER) {
    if (l.lines.join("\n") === lines.join("\n") && (l.inner ?? BAR_INNER) === inner) return;
    const tex = plateTex(lines, l.color, l.bar, inner);
    l.m.material.map = tex; l.lines = lines; l.inner = inner; l.frac = tex.userData.frac; l.aspect = tex.userData.aspect; l.tall = tex.userData.tall;
    if (l.bar) layBar(l);
  }
  // THE BAR'S FILL: `segs` [{color, f}] left to right, each a fraction of the frame. Quads on the plate itself, so they
  // move, scale and hide with it (FR5: a bar shows exactly when its name does); remade only when the fill changes
  function setBar(l, segs) {
    const key = segs.map((s) => `${s.color}:${s.f.toFixed(4)}`).join();
    if (l.segKey === key) return;
    l.segKey = key;
    for (const c of l.fills || []) { c.parent?.remove(c); c.material.dispose(); }
    l.fills = [];
    for (const s of segs) {
      if (!(s.f > 0)) continue;
      const c = new THREE.Mesh(UNIT_PLANE, new THREE.MeshBasicMaterial({ color: new THREE.Color(s.color), depthTest: false, depthWrite: false, transparent: true }));
      c.renderOrder = fillOrder(l.worker ? COLONY_ORDER.tag : l.m.renderOrder); c.userData.f = s.f; c.userData.color = s.color; l.m.add(c); l.fills.push(c);
    }
    layBar(l);
  }
  function layBar(l) {
    const b = l.m.material.map.userData.bar; if (!b) return;
    let left = 0;
    for (const c of l.fills || []) {
      const a = b.x + left * b.w, w = c.userData.f * b.w; left += c.userData.f;
      c.scale.set(w / b.W, b.h / b.H, 1); c.position.set((a + w / 2) / b.W - 0.5, 0.5 - (b.y + b.h / 2) / b.H, 0.01);
    }
  }
  // a station's stacked shares, biggest first, each agent's segment in its colour (JJ's stacked bar)
  function shareSegs(key) {
    const rows = Object.entries((model.shares || {})[key] || {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    const total = rows.reduce((t, [, n]) => t + n, 0);
    return total ? rows.map(([lane, n]) => ({ color: (model.colors || {})[lane] || "#888", f: n / total, lane })) : [];
  }
  // a station's whole name, over everything, when its plate is cut or hidden: the hovered one's, the followed agent's and
  // each worked one's (layout's tipKeys), one tip each, made as more are needed and hidden when not
  const tips = [];
  function tipAt(i) {
    while (tips.length <= i) {
      const m = quad(plateTex(["…"]), 1, 1, 7); m.material.depthTest = false; m.renderOrder = COLONY_ORDER.tip; m.visible = false; scene.add(m);
      tips.push({ m, lines: ["…"], key: null, worked: false });
    }
    return tips[i];
  }
  // (the plates on screen now, which the label cache never lets go: every live label's and each tip's)
  _labelsHeld = () => new Set([...labels.map((l) => l.m.material.map), ...tips.map((t) => t.m.material.map)]);
  function sprite(tex, w, h, x, yBase, z = STATION_Z) {
    const m = quad(tex, w, h, z); m.position.set(x, yBase + h / 2, z); things.add(m);
    if (!tex) m.visible = false;   // (placed early: a sheet not in yet is drawn when it lands, never as a white box)
    return m;
  }

  // WHO HAS TOUCHED IT is the stacked bar beside its name (spec 004 FR4; JJ, of the old bar on the floor under
  // it: "It looks kind of weird ... maybe the positioning or the fact that it doesn't have a border"): see shareSegs
  // WHAT'S LIT IS THE SUNFLOWER'S CHOICE (JJ: "how we choose which files to draw and which commands
  // and subcommands to draw should be driven by the same logic that drives the sunflower"; chose: the
  // furniture stays, dimmed): a thing with no share, and nobody at it, is dim, with no name and no bar
  const DIM_K = 0.42;
  const dim = (m, on) => { if (!on) m.material.color.setScalar(DIM_K); return m; };

  // Lay out the machines for this model, and the spot each worker goes to.
  function build() {
    for (const c of [...things.children]) drop(scene, c);
    loopsDrawn = [];   // (their meshes went with `things`)
    for (let i = labels.length - 1; i >= 0; i--) if (!labels[i].worker) { drop(scene, labels[i].m); labels.splice(i, 1); }
    spots = {};
    // each floor's name plate at its far left, under the ceiling: a label like the rest, so it is never
    // drawn smaller than a readable size
    const NAMES = { cafe: "cafeteria", sleep: "bunks" };
    // ...AND AT ITS FAR RIGHT TOO (JJ: "visible at both sides of the floor, not just on the left"): a
    // second plate, `plateSide` "right", placed by layout's placeFloorPlate at the right wall
    order.forEach((k, f) => {
      for (const side of ["left", "right"]) {
        const l = addLabel(NAMES[k] || k, null, 34);
        l.bx = X_L - rooms[k].w + 190; l.left = X_L - rooms[k].w + 30; l.right = X_R + rooms[k].w - 30; l.by = rooms[k].y - SLAB - 40; l.ceil = roomCeil(k) + 20; l.plate = true; l.floor = f;
        l.plateSide = side;
        if (side === "right") l.bx = X_R + rooms[k].w - 190;
      }
    });
    const fs = floorY(rooms.sleep.floor), fc = floorY(rooms.cafe.floor);
    // A STATION THAT CHANGES SLOT IS DRAWN AT ITS NEW SLOT AT ONCE (JJ: "This should just shift
    // immediately. I don't like that walking."; it slid there before, from an earlier ruling, "the rest should, you know, slide"),
    // and whoever stands at it goes with it (`rearrangeShift`, in `update`)
    // A FLOOR IS A REPOSITORY, ITS FILES THE OBJECTS ON IT (JJ): each thing keeps its slot, most
    // used nearest the ladder, a stacked bar of who touched it under it, dimmed until lit. A file's name shows
    // only while an agent is on it
    for (const fl of model.floors || []) {
      const room = rooms[fl.key], fy = floorY(room.floor), byKey = new Map(fl.things.map((t) => [t.key, t]));
      const xs = slotXs(slots[fl.key] || [], STATIONS);
      (slots[fl.key] || []).forEach((key, slot) => {
        const t = byKey.get(key);
        if (!t) return;
        const [kind, name] = t.art.split(":"), x = xs[key];
        const tex = kind === "station" ? T[`st-${name}`] : kind === "vstation" ? T[`vs-${name}`] : machines[name];
        const [w, h] = (kind === "station" ? meta.station_size : kind === "vstation" ? meta.vault_size : meta.machine_size)[name];
        // A THING OF THE SCRATCH FLOOR IS BOXES (`stack`, the world's count; ./layout.ts thingBoxes says where each stands): a
        // loose box one, the pile as many as its files ask, growing upward; any other station its art once. Overlay 7 tints
        // every one of them (`boxes`, ./heat.ts tintMeshes), so a hot pile is hot all over
        const drawn = thingBoxes(t.stack, w, h, x, fy - 4);
        const boxes = drawn.boxes.map((b) => dim(sprite(tex, b.w, b.h, b.x, b.yBase), t.lit)), still = boxes[0];
        // ITS WORKING LOOP, where its art has one and the sheet has landed: drawn over the still's place, shown only while
        // the world says someone works at it (`working`), its frame chosen by the clock in `frame` (JJ)
        const lo = loopOf(meta, kind, name), lf = lo ? loopTexOf(lo.key, lo.loop) : null;
        let loopMesh = null;
        if (lf) {
          const g = loopFrame(w, h, x, fy - 4, lo.loop);
          const m = dim(sprite(lf[0], g.w, g.h, g.x, g.yBase), t.lit);
          m.visible = false;
          // (a loop drawn over its still is drawn after it, so it lies on top)
          if (lo.loop.over) m.renderOrder = COLONY_ORDER.stationOver;
          loopsDrawn.push({ key, still, loop: m, frames: lf, frameS: lo.loop.frame_s || 0.15, over: !!lo.loop.over });
          loopMesh = m;
        }
        // (ITS NAME IS THE WORLD'S, ONE TEXT whether someone is at it or it is only lit: a name made here from the file being
        // touched, its .md cut, made README.md read README each time an agent arrived)
        const label = t.touching || t.lit ? t.label : null;
        const top = drawn.top;
        // (`art`, its still, `boxes`, every sprite it is drawn as (more than the still only for a scratch pile), and `loop`,
        // its working loop where it has one: overlay 7 tints what is shown, tintSources, the loop's frame in its map's
        // offset and repeat)
        spots[key] = { x, y: fy - 6, floor: room.floor, face: 1, front: true, span: drawn.span, top, label, art: still, boxes };
        if (loopMesh) spots[key].loop = loopMesh;
        if (!label) return;
        const l = addLabel(label, null, 34, false, true);
        setBar(l, shareSegs(key));
        // (`by`: where a tap looks for it)
        // (its name over `labelTop`, not the thing's own top: a scratch box is knee high, and a name just over it was behind
        // the head of the agent at it)
        l.bx = x; l.by = drawn.labelTop + 24; l.key = key;
        l.station = { top: drawn.labelTop, ceil: roomCeil(fl.key), floor: room.floor, touched: !!t.touching };
      });
    }
    // a floor's stations close a gap when one goes, which moves them as a re-lay does: a meeting's fixed
    // spot was chosen beside where its host's station stood, so it is chosen again
    if (Object.keys(spots).some((k) => k in stationXs && stationXs[k] !== spots[k].x)) unfix(meetFixed);
    stationXs = Object.fromEntries(Object.keys(spots).map((k) => [k, spots[k].x]));
    // the sleeping quarters: a bed for every roster agent, in bunks three high (JJ, on the bunks: "Yes, that makes
    // sense."; three). Bed i is bunk i/3, tier i%3 from the floor (`bedOf`); a sleeper lies in its own.
    const [pcw, pch] = meta.prop_size.cot, cotW = CW * 0.95, cotH = pch * cotW / pcw;
    const taken = new Set(model.workers.filter((w) => w.at.room === "sleep").map((w) => w.at.bed));
    const nb = bunksFor(model), bunkXs = slotXs(Array.from({ length: nb }, (_, b) => String(b)), BUNKS);
    const [bw0, bh0] = meta.prop_size.bunk || [0, TIER_H * BED_TIERS];
    const sk = BUNK_K, bw = bw0 * sk, bh = bh0 * sk;
    // a piece of the bunk art: its x from the centre and y from the base (art world units) -> a cached texture
    const bunkPart = (tex, x0, x1, y0, y1) => cachedTex(`bunk|${tex.uuid}|${x0}|${x1}|${y0}|${y1}`, () => {
      const t = tex.clone(); t.needsUpdate = true;
      t.repeat.set((x1 - x0) / bw0, (y1 - y0) / bh0); t.offset.set((x0 + bw0 / 2) / bw0, y0 / bh0);
      return t;
    });
    // the ladder and the foot post, without the mattress behind them: drawn again over a bunk's sleepers and their blankets,
    // as they stand in front of the made beds in the art
    const ladder = props.bunkBare && cachedTex("bunk|ladder", () => {
      const img = props.bunkBare.image, k = img.width / bw0, x0 = Math.round((LADDER[0] + bw0 / 2) * k), w = Math.round((LADDER[1] - LADDER[0]) * k);
      return canvasTex(w, img.height, (g) => {
        blit(g, props.bunkBare, x0, 0, w, img.height, 0, 0, w, img.height);
        const im = g.getImageData(0, 0, w, img.height), d = im.data;
        for (let i = 0; i < d.length; i += 4) if (d[i] > 185 && d[i + 1] > 165 && d[i + 2] > 120) d[i + 3] = 0;   // the cream mattress
        g.putImageData(im, 0, 0);
      }, true);
    });
    // A TAKEN BED'S PILLOW, ITS OWN (a review: cut from the top bed, a lower bed's pillow carried the top bed's
    // headboard behind it): the made art's pillow from that bed's own tier, and only what the made bed has that the bare one
    // doesn't (the pillow, never the frame behind it, nor the blanket's corner)
    const pillowOf = (tier) => cachedTex(`bunk|pillow|${tier}`, () => {
      const [px0, px1, py0, py1] = PILLOW, base = BED_Y[tier], made = props.bunk.image, bare = props.bunkBare.image;
      const cut = (img) => [(px0 + bw0 / 2) * img.width / bw0, (bh0 - base - py1) * img.height / bh0, (px1 - px0) * img.width / bw0, (py1 - py0) * img.height / bh0];
      const W = Math.round(cut(made)[2]), Hh = Math.round(cut(made)[3]);
      const under = document.createElement("canvas"); under.width = W; under.height = Hh;
      const ug = under.getContext("2d", { willReadFrequently: true }); blit(ug, props.bunkBare, ...cut(bare), 0, 0, W, Hh);
      const u = ug.getImageData(0, 0, W, Hh).data;
      return canvasTex(W, Hh, (g) => {
        blit(g, props.bunk, ...cut(made), 0, 0, W, Hh);
        const im = g.getImageData(0, 0, W, Hh), d = im.data;
        for (let i = 0; i < d.length; i += 4) {
          const same = Math.abs(d[i] - u[i]) + Math.abs(d[i + 1] - u[i + 1]) + Math.abs(d[i + 2] - u[i + 2]) + Math.abs(d[i + 3] - u[i + 3]) < 60;
          const olive = d[i + 1] > d[i + 2] + 30 && d[i + 1] > d[i] - 10 && !(d[i] > 185 && d[i + 2] > 120);
          if (same || olive) d[i + 3] = 0;
        }
        g.putImageData(im, 0, 0);
      }, true);
    });
    bunkDraw = []; pillowDraw = [];
    // (both bunk sheets in, or only the made one: ./load-order.ts bunkArt)
    const bunks = bunkArt(!!props.bunk, !!props.bunkBare);
    for (let b = 0; b < nb; b++) {
      const x = bunkXs[b];
      // made while all its beds are free. With anyone in it, the bare frame, each free bed made again over it (the made
      // art's own tier) and each taken one given the made bed's pillow; the sleeper brings its own blanket
      if (bunks !== "none") {
        const used = bunks === "both" && [...taken].some((i) => bedOf(i).bunk === b);
        bunkDraw.push(sprite(used ? props.bunkBare : props.bunk, bw, bh, x, fs - 2, 1.4));
        if (used && ladder) {
          const m = sprite(ladder, (LADDER[1] - LADDER[0]) * sk, bh, x + (LADDER[0] + LADDER[1]) / 2 * sk, fs - 2, 3.3);
          m.material.depthTest = false; m.renderOrder = COLONY_ORDER.prop;
        }
        if (used) for (let i = b * BED_TIERS; i < (b + 1) * BED_TIERS; i++) {
          const { tier } = bedOf(i), [y0, y1] = TIERS_SRC[tier];
          if (!taken.has(i)) sprite(bunkPart(props.bunk, -bw0 / 2, bw0 / 2, y0, y1), bw, (y1 - y0) * sk, x, fs - 2 + y0 * sk, 1.42);
          else {
            const [px0, px1, py0, py1] = PILLOW;
            pillowDraw.push(sprite(pillowOf(tier), (px1 - px0) * sk, (py1 - py0) * sk, x + (px0 + px1) / 2 * sk, fs - 2 + (BED_Y[tier] + py0) * sk, 1.42));
          }
        }
      }
      for (let i = b * BED_TIERS; i < (b + 1) * BED_TIERS; i++) {
        const { tier } = bedOf(i), y = fs + (props.bunk ? BED_Y[tier] * sk : tier * TIER_H);
        const top = fs + (props.bunk ? bh : BED_TIERS * TIER_H + 80);
        // a sleeper lies with its head on the pillow, SLEEP_DX from the bunk's centre
        spots["bed:" + i] = { x: x + (props.bunk ? SLEEP_DX : 0), y, floor: rooms.sleep.floor, face: 1, cot: true, tagY: top + 22, tier };
        // no bunk art yet: a cot per bed, the made one where nobody sleeps
        if (!props.bunk && !taken.has(i)) sprite(props.cot, cotW, cotH, x, y - 2, 1.5);
      }
    }
    // the cafeteria: places to stand with a coffee, past the counter and the table, one per idle agent
    const cafes = Math.max(6, model.workers.filter((w) => w.at.room === "cafe").length);
    // (one spot, a queue rightwards, a seat per agent; `cafes` sizes the room)
    void cafes;
    // coffee on both sides of the ladder: the queue fills right, then left, outward from the shaft
    const COFFEE = 590 - NO_WALL;   // past the art's counter
    spots["cafe:0"] = { x: X_R + COFFEE, y: fc, floor: rooms.cafe.floor, face: 1, queue: CAFE_STEP, both: X_L - COFFEE };
    // A FURNISHED CAFETERIA (JJ: "the cafeteria should have more stuff, wouldn't it?"): the art's own
    // table and stools again every TABLE_STEP out to the far wall (cut from the art, so the wall behind them
    // matches), a lamp over every table, a mug on it, and a plant by the far wall, in both wings
    const crop = (tex, [x0, y0, x1, y1], mirror) => {
      const t = tex.clone(); t.needsUpdate = true;
      t.repeat.set((mirror ? -1 : 1) * (x1 - x0) / RW, (y1 - y0) / RH); t.offset.set((mirror ? x1 : x0) / RW, 1 - y1 / RH);
      return t;
    };
    // (TABLE_D: the art's own table, from the shaft)
    const TABLE = [565, 225, 810, 335], TABLE_D = 687 - NO_WALL, TABLE_STEP = 330, cy = rooms.cafe.y;
    const at = (s, d) => (s > 0 ? X_R + d : X_L - d);
    for (const s of [1, -1]) {
      for (let d = TABLE_D; d < rooms.cafe.w - 300; d += TABLE_STEP) {
        if (d > TABLE_D) {
          const m = quad(cachedTex(`table|${s}`, () => crop(artTex.cafe, TABLE, s < 0)), TABLE[2] - TABLE[0], TABLE[3] - TABLE[1], 0.5);
          m.position.set(at(s, d), cy - (TABLE[1] + TABLE[3]) / 2, 0.5); things.add(m);
        }
        if (props.lamp) { const lm = sprite(props.lamp, 67, 50, at(s, d) - s * 20, cy - 150, 0.6); lm.scale.x *= s; }
        if (props.mug) sprite(props.mug, 26, 22, at(s, d) + s * 30, cy - 232, 0.6);
      }
      if (props.plant) sprite(props.plant, 93, 102, at(s, rooms.cafe.w - 220), fc - 4, 0.6);
    }
    drawPower();
    drawGit();
    drawHeat();
    drawRuns();
    drawDim();
  }

  // OVERLAY 6, HOW LONG THE CALLS RUN (./runs.ts decides every part of the picture; this only lays it out in the world): each
  // station with runs a donut over its sprite, its slices in the five bands' colours, its hours in the centre, over the one
  // dim every overlay lays (drawDim). A donut's canvas is kept by what it shows and dropped once nothing shows it, so an update that changes
  // nothing allocates nothing
  const runsG = new THREE.Group(); scene.add(runsG);
  const runsTex = new Map();   // what a donut shows -> its texture
  const RUNS_TEX = 256, RUNS_SURFACE = "#05070b";
  function donutTex(d) {
    const sig = JSON.stringify([d.slices, d.ring / d.r]);
    let t = runsTex.get(sig);
    if (!t) {
      t = canvasTex(RUNS_TEX, RUNS_TEX, (g, w, h) => {
        const cx = w / 2, cy = h / 2, R = w / 2 - 2, inner = R * (1 - d.ring / d.r);
        for (const s of d.slices) {
          const a0 = -Math.PI / 2 + s.from * 2 * Math.PI, a1 = -Math.PI / 2 + s.to * 2 * Math.PI;
          g.beginPath(); g.arc(cx, cy, R, a0, a1); g.arc(cx, cy, inner, a1, a0, true); g.closePath();
          g.fillStyle = s.color; g.fill();
          // (the mock's surface gap between slices)
          if (d.slices.length > 1) { g.lineWidth = 4; g.strokeStyle = RUNS_SURFACE; g.stroke(); }
        }
      });
      runsTex.set(sig, t);
    }
    return { sig, t };
  }
  /** A donut's total, its own canvas (./runs.ts labelCanvas), kept by its text: the outline under the ink, round every letter,
   *  so it reads on any sprite (RUNS_LABEL). */
  function labelTex(text) {
    const sig = `label|${text}`;
    let t = runsTex.get(sig);
    if (!t) {
      const c = labelCanvas(text);
      t = canvasTex(c.w, c.h, (g, w, h) => {
        g.font = `bold ${RUNS_LABEL.fontPx}px Consolas, 'Lucida Console', monospace`; g.textAlign = "center"; g.textBaseline = "middle";
        g.lineJoin = "round"; g.lineWidth = RUNS_LABEL.outlinePx; g.strokeStyle = RUNS_LABEL.outline; g.strokeText(text, w / 2, h / 2);
        g.fillStyle = RUNS_LABEL.ink; g.fillText(text, w / 2, h / 2);
      });
      runsTex.set(sig, t);
    }
    return { sig, t };
  }
  function drawRuns() {
    for (const c of [...runsG.children]) drop(scene, c);
    const on = overlayView(overlay, model.power, model.git, model.runs).runs;
    runsG.visible = on;
    const used = new Set();
    if (on) {
      for (const [key, d] of donutsOf(model.runs)) {
        const sp = spots[key];
        if (!sp) continue;
        const { sig, t } = donutTex(d);
        used.add(sig);
        const m = quad(t, 2 * d.r, 2 * d.r, POWER_Z, { depthTest: false });
        m.position.set(sp.x, (sp.y + sp.top) / 2, POWER_Z); m.renderOrder = RUNS_ORDER.donut;
        m.userData.kind = "donut"; m.userData.key = key; runsG.add(m);
        // (its total in the hole, or under the ring where it doesn't fit: ./runs.ts labelPlace)
        const p = labelPlace(d), lt = labelTex(d.label);
        used.add(lt.sig);
        const lm = quad(lt.t, p.w, p.h, POWER_Z, { depthTest: false });
        lm.position.set(sp.x, (sp.y + sp.top) / 2 + p.dy, POWER_Z); lm.renderOrder = RUNS_ORDER.label;
        lm.userData.kind = "donut-label"; lm.userData.key = key; runsG.add(lm);
      }
    }
    for (const [sig, t] of runsTex) if (!used.has(sig)) { t.dispose(); runsTex.delete(sig); }
  }

  // OVERLAY 8, SPEND AS POWER (./power.ts decides every part of the picture; this only lays it out in the world): each floor
  // one cable in the floor, fed from its left wall, a termination up to a raised socket at each station that drew, its $ an
  // hour over the socket in the socket's colour, the colony dimmed under it. Nothing allocated per update but materials, as
  // the rest of build(): the cable is solid runs (`cableRuns`), the socket one cached white tinted by its material, and each
  // socket's label one canvas of its own, redrawn in place when its text changes
  const powerG = new THREE.Group(); scene.add(powerG);
  const powerLabels = new Map();   // station key -> { tex, g, text }
  // (each part's size at this zoom, never under its floor on screen: ./power.ts powerSizes; JJ on a phone)
  const POWER_Z = 2.6;
  let powerDrawn = null;   // the sizes overlay 8 was last drawn at, so a zoom that moves them draws it again (`powerResized`)
  // (each floor's total plate and what places it, and each floor name's right end this frame, by floor: `placeTotals`)
  let totals = [];
  let nameRight = {}, nameLeft = {};   // (where each floor's left name ends, and its right one starts, this frame: placeLabels)
  // (overlay 8's meshes by piece id, and the ids drawn: a zoom with the same ids resizes them, `resizePower`)
  let powerMeshes = new Map();
  const feedTex = () => cachedTex("power|feed", () => canvasTex(48, 48, (g) => {
    g.fillStyle = "#0b1118"; g.strokeStyle = "#e8f4ff"; g.lineWidth = 4; g.beginPath(); g.roundRect(3, 3, 42, 42, 6); g.fill(); g.stroke();
    g.fillStyle = "#ffffff"; g.beginPath(); for (const [x, y] of [[26, 8], [14, 26], [22, 26], [19, 40], [34, 20], [26, 20]]) g.lineTo(x, y); g.closePath(); g.fill();
  }));
  /** Each floor's power total stands past its name plate, which moves as the view pans: so every frame, after the labels
   * (./power.ts totalPlateX; ruling (c)); hidden where nothing is clear. */
  function placeTotals() {
    for (const t of totals) {
      // (never under the floor's right-hand name: the room ends where that plate starts, less the gap)
      const x = totalPlateX({ nameRight: nameRight[t.floor] ?? -Infinity, roomLeft: t.roomLeft, roomRight: Math.min(t.roomRight, (nameLeft[t.floor] ?? Infinity) - t.gap), endX: t.endX,
                              stations: t.stations, plateW: t.plateW, gap: t.gap });
      t.mesh.visible = x !== null;
      if (x !== null) t.mesh.position.x = x;
    }
  }
  const socketTex = () => cachedTex("power|socket", () => canvasTex(48, 48, (g) => {
    g.fillStyle = "#ffffff"; g.beginPath(); g.roundRect(3, 3, 42, 42, 8); g.fill();
    g.lineWidth = 5; g.strokeStyle = "#05070b"; g.stroke();
    g.fillStyle = "#05070b"; g.fillRect(14, 13, 6, 12); g.fillRect(28, 13, 6, 12); g.beginPath(); g.arc(24, 33, 3.2, 0, 7); g.fill();
  }));
  function powerLabel(key, text, color) {
    let p = powerLabels.get(key);
    if (!p) {
      const c = document.createElement("canvas"); c.width = 200; c.height = 52;
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
      p = { tex, g: c.getContext("2d"), text: null, color: null }; powerLabels.set(key, p);
    }
    if (p.text !== text || p.color !== color) {
      const g = p.g; g.clearRect(0, 0, 200, 52);
      g.fillStyle = "#05070b"; g.beginPath(); g.roundRect(0, 0, 200, 52, 8); g.fill();
      g.fillStyle = color; g.font = "700 34px system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(text, 100, 28);
      p.text = text; p.color = color; p.tex.needsUpdate = true;
    }
    return p.tex;
  }
  // THE CLOCK BELOW EACH STATION IN USE (./runclock.ts decides what each plate reads and where it stands; this draws it):
  // always on, every frame, each plate one canvas of its own, redrawn only when its text, colour or dots change. A fixed
  // canvas width, the plate drawn centred in it, so its texture is never resized
  const clockG = new THREE.Group(); scene.add(clockG);
  const clockPlates = new Map();   // station key -> { mesh, tex, g, face }
  const CLOCK_Z = 2.55, CLOCK_PX = 64, CLOCK_W = 448;
  // (none in a time-lapse, a scene played faster than the page's clock: ./runclock.ts showClocks; the page's lapse, as main.ts
  // reads it, ./clock.ts lapseAt)
  const clocksShown = showClocks(lapseAt(typeof location !== "undefined" ? location.search : "", staged));
  // (the line every station title shares this frame, placeStations; 0 while none shows)
  let stationLineNow = 0;
  clockG.visible = clocksShown;
  function placeClocks(now) {
    if (!clocksShown) return;
    // (with no station title to take the size from, an agent's tag's line at this zoom, by the tags' own rule and cap)
    const seen = new Set(), h = clockHeightFor(stationLineNow, labelLine({ kind: "worker", base: TAG_BASE, minPx: minPx(), k: view ? view.k : 1, grow: TAG_GROW }));
    for (const fl of model.floors || []) {
      const room = rooms[fl.key];
      if (!room) continue;
      for (const t of fl.things) {
        if (!t.clock || !spots[t.key]) continue;
        const f = clockFace(t.clock, now, model.colors || {}), id = `${f.text}|${f.color}|${f.dots.join(",")}`;
        // (a running clock reads its seconds since it started: it next changes at the next whole one)
        if (t.clock.held == null) pace.at(t.clock.at + nextStep(now - t.clock.at, 1));
        let p = clockPlates.get(t.key);
        if (!p) {
          const c = document.createElement("canvas"); c.width = CLOCK_W; c.height = CLOCK_PX;
          const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
          const mesh = quad(tex, CLOCK_H * CLOCK_W / CLOCK_PX, CLOCK_H, CLOCK_Z, { depthTest: false });
          mesh.renderOrder = COLONY_ORDER.clock; clockG.add(mesh);
          p = { mesh, tex, g: c.getContext("2d"), face: null }; clockPlates.set(t.key, p);
        }
        if (p.face !== id) {
          const g = p.g;
          g.clearRect(0, 0, CLOCK_W, CLOCK_PX);
          g.font = "700 44px ui-monospace, Consolas, monospace"; g.textBaseline = "middle";
          const L = clockLayout(g.measureText(f.text).width, f.dots.length, CLOCK_W);
          // (a pill in the run's band colour, its number in the ink that reads on it: ./runclock.ts clockInk)
          g.fillStyle = f.color; g.beginPath(); g.roundRect(L.x0, 2, L.w, CLOCK_PX - 4, 12); g.fill();
          // (each job dot in its lane's colour inside a dark ring, so it reads on any band: ./runclock.ts CLOCK_RING)
          f.dots.forEach((d, i) => {
            g.fillStyle = CLOCK_RING; g.beginPath(); g.arc(L.dotX[i], CLOCK_PX / 2, CLOCK_DOT_R + CLOCK_RING_PX, 0, 7); g.fill();
            g.fillStyle = d; g.beginPath(); g.arc(L.dotX[i], CLOCK_PX / 2, CLOCK_DOT_R, 0, 7); g.fill();
          });
          g.fillStyle = clockInk(f.color); g.fillText(f.text, L.textX, CLOCK_PX / 2 + 2);
          p.face = id; p.tex.needsUpdate = true;
        }
        const a = clockAt(spots[t.key].x, floorY(room.floor), h);
        p.mesh.position.set(a.x, a.y, CLOCK_Z);
        p.mesh.scale.set(h * CLOCK_W / CLOCK_PX, h, 1);
        seen.add(t.key);
      }
    }
    for (const [k, p] of clockPlates) if (!seen.has(k)) { clockG.remove(p.mesh); p.mesh.material.dispose(); p.tex.dispose(); clockPlates.delete(k); }
  }
  const solid = (color, w, h, x, y, ro, g = powerG) => {
    const m = quad(null, w, h, POWER_Z, { color: new THREE.Color(color), depthTest: false });
    m.position.set(x, y, POWER_Z); m.renderOrder = ro; g.add(m); return m;
  };

  // THE ONE DIM EVERY OVERLAY LAYS (./dim.ts): one black layer over the whole building while any of overlays 6 to 9 shows,
  // over the rooms, the stations and the agents, under the names (raised over it while it shows, ./heat.ts labelOrder), the
  // hands, the tip, the tags and every overlay's own pieces. Drawn here only, never by an overlay of its own, so every overlay
  // darkens the colony the same way
  const dimG = new THREE.Group(); scene.add(dimG);
  function drawDim() {
    for (const c of [...dimG.children]) drop(scene, c);
    const on = dimShown({ ...overlayView(overlay, model.power, model.git, model.runs), heat: heatView(overlay, model.heat).glow });
    dimG.visible = on;
    for (const l of labels) if (!l.worker) { l.m.renderOrder = labelOrder(on); for (const c of l.fills) c.renderOrder = fillOrder(l.m.renderOrder); }
    if (!on) return;
    const dim = solid("#000000", bounds.x1 - bounds.x0 + 400, bounds.y1 - bounds.y0 + 400, (bounds.x0 + bounds.x1) / 2, (bounds.y0 + bounds.y1) / 2, OVERLAY_DIM_ORDER, dimG);
    dim.material.transparent = true; dim.material.opacity = OVERLAY_DIM;
  }

  // OVERLAY 7, TOKEN HEAT (./heat.ts decides every tint; this lays them out; JJ, the revision):
  // each hot station and agent its own silhouette, at its own size, tinted over its sprite in its heat's colour (dim to bright
  // red), added to what's under it, over the one dim every overlay lays (drawDim). On top of everything (./heat.ts
  // HEAT_ORDER: the tints over the names and tags too), the hover card the page's own HTML
  const heatG = new THREE.Group(); scene.add(heatG);
  // (keyed by each sprite's key, ./heat.ts tintPartKey: a tint's own id for its first sprite, another for each further box of a
  // pile; `heatParts` records whose each key is as the meshes are made)
  let heatMeshes = new Map(), heatLast = new Map();   // sprite key -> its tint mesh; sprite key -> its HeatTint and bounds as last placed
  let heatParts = new TintParts();
  /** A tint over a sprite: its texture's alpha, its frame and its facing, from the very uniforms the sprite draws with (so
   *  it follows the sprite's every frame), in one colour, added (JJ: "trace the shape ... instead of just being a
   *  circle"), as strongly as it is hot (./heat.ts heatStrength: a cool machine barely shows). */
  function tintMaterial(u, color, strength) {
    return new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
      uniforms: { map: u.map, uOff: u.uOff, uRep: u.uRep, uFlip: u.uFlip, uColor: { value: new THREE.Color(color) }, uStrength: { value: strength } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `
        uniform sampler2D map; uniform vec2 uOff, uRep; uniform float uFlip; uniform vec3 uColor; uniform float uStrength; varying vec2 vUv;
        void main(){
          vec2 uv = vec2(uFlip > 0.5 ? 1.0 - vUv.x : vUv.x, vUv.y);
          float a = texture2D(map, uOff + uv * uRep).a;
          if (a < 0.02) discard;
          gl_FragColor = vec4(uColor, a * uStrength);
          #include <colorspace_fragment>
        }`,
    });
  }
  /** The sprites a tint traces, and the uniforms each draws with: an agent's own material's; a station's from each texture,
   *  every box of a scratch pile its own (./heat.ts tintMeshes). */
  function tintSources(h) {
    if (h.kind === "agent") { const o = workers.get(h.key); return o ? [{ mesh: o.mesh, u: o.mat.uniforms }] : []; }
    return tintMeshes(spots[h.key]).filter((m) => m.material?.map).map((m) => {
      const tex = m.material.map;
      return { mesh: m, u: { map: { value: tex }, uOff: { value: tex.offset }, uRep: { value: tex.repeat }, uFlip: { value: 0 } } };
    });
  }
  function drawHeat() {
    for (const c of [...heatG.children]) drop(scene, c);
    heatMeshes = new Map(); heatLast = new Map(); heatParts = new TintParts();
    const on = heatView(overlay, model.heat).glow;
    heatG.visible = on;
    if (!on) return;
    for (const h of heatTints(model.heat)) tintSources(h).forEach((src, n) => {
      const m = new THREE.Mesh(UNIT_PLANE, tintMaterial(src.u, h.color, h.strength)); m.renderOrder = HEAT_ORDER.tint; heatG.add(m);
      heatMeshes.set(heatParts.add(h.id, n), m);
    });
    placeHeat();
  }
  /** Each tint where its sprite is this frame, at its size and facing, shown only while it is; every frame, since agents
   *  walk and stations shift. A tint the build didn't make (the heat changed between builds, an agent's sprite just made)
   *  builds the layer again. */
  function placeHeat() {
    if (!heatG.visible || !model.heat) return;
    heatLast = new Map();
    const seen = new Set();
    for (const h of heatTints(model.heat)) {
      const srcs = tintSources(h);
      for (let n = 0; n < srcs.length; n++) {
        const id = tintPartKey(h.id, n), m = heatMeshes.get(id), s = srcs[n].mesh;
        if (!m) { drawHeat(); return; }
        seen.add(id);
        m.visible = s.visible;
        if (!m.visible) continue;
        m.position.set(s.position.x, s.position.y, s.position.z); m.scale.copy(s.scale);
        // (the texture the sprite draws now, with its frame: a station's loop swaps its map each frame (the station loops),
        // so the tint reads it here rather than once at build; an agent's uniforms are its own material's, shared)
        if (h.kind === "station") { const tex = s.material.map; m.material.uniforms.map.value = tex; m.material.uniforms.uOff.value = tex.offset; m.material.uniforms.uRep.value = tex.repeat; }
        const hw = Math.abs(s.scale.x) / 2, hh = Math.abs(s.scale.y) / 2;
        heatLast.set(id, { ...h, id, x0: s.position.x - hw, x1: s.position.x + hw, y0: s.position.y - hh, y1: s.position.y + hh });
      }
    }
    for (const [id, m] of heatMeshes) if (!seen.has(id)) m.visible = false;
  }
  // THE WORMS (./worm.ts decides every part; this keeps what was drawn and lays it out): every agent's
  // stamps kept as drawn, each frame (`recordWorms`); with the layer on, one agent's alone: the colony under a veil, its own
  // stations lit over it, each stamp its sprite as drawn then, a stay one stamp shaded by its time there (`wormShade`), the
  // newest on top, no fade. A stamp's material belongs to the book: freed when the book lets it go, never when the layer is
  // rebuilt
  const worms = new WormBook((p) => p.mat.dispose());
  const wormG = new THREE.Group(); scene.add(wormG);
  let wormMeshes = new Map(), wormDrawn = { lane: null, lit: "" };   // stamp id -> its mesh and shade; whose worm and which lit, as built
  let wormPicked = null;   // (a staged scene's pick, `&worm=`; null live, where the follow picks)
  /** This frame of every agent drawn, into its worm: a stamp's picture is its material as it draws now (its sheet, its cell,
   *  its facing), at its place and size; its sprite's very uniforms copied, so a later frame never changes it. */
  function recordWorms(now) {
    for (const o of workers.values()) {
      if (o.x == null) continue;
      worms.record(o.lane, sampleOf(now, o),
        // (its sprite's place against the agent's own, `dx`/`dy`, so a stamp a re-lay carries keeps its sprite where it stood;
        // less any hop, which is the viewer's click and no part of what it did: ./poke.ts)
        () => ({ mat: o.mat.clone(), dx: o.mesh.position.x - o.x - (o.hop?.x ?? 0), dy: o.mesh.position.y - o.y - (o.hop?.y ?? 0), z: o.mesh.position.z, sx: o.mesh.scale.x, sy: o.mesh.scale.y }));
    }
  }
  /** One stamp's meshes out of the layer: the stamp's own material left to the book, its shade's freed. */
  function dropStamp(e) { wormG.remove(e.m); wormG.remove(e.shade); e.shade.material.dispose(); }
  /** The layer emptied: the veil freed, each lit station's copy taken out (it draws with the station's own material), each
   *  stamp's meshes out (`dropStamp`). */
  function clearWorms() {
    for (const e of wormMeshes.values()) dropStamp(e);
    wormMeshes = new Map();
    for (const c of [...wormG.children]) { if (c.userData.liveOf) wormG.remove(c); else drop(scene, c); }
  }
  /** The layer, built again when whose worm or its lit stations change; its stamps added as they come, each one's shade set
   *  to its stay every frame, and those the book has let go taken out. */
  function placeWorms(now) {
    const lane = wormLane(overlay, wormPicked, followLane);
    wormG.visible = !!lane;
    if (!lane) { if (wormDrawn.lane) { clearWorms(); wormDrawn = { lane: null, lit: "" }; } return; }
    const lit = worms.lit(lane, now), litKey = [...lit].sort().join("\n");
    if (wormDrawn.lane !== lane || wormDrawn.lit !== litKey) {
      clearWorms(); wormDrawn = { lane, lit: litKey };
      // (the veil past any building: floors added after it was laid are under it too)
      const veil = solid("#000000", WORM_VEIL_SIZE, WORM_VEIL_SIZE, 0, 0, WORM_ORDER.veil, wormG);
      veil.material.transparent = true; veil.material.opacity = WORM_VEIL;
      // (its stations over the veil as they are drawn: the still, every box of a scratch pile, or the working loop where it
      // shows: ./worm.ts litMeshes)
      for (const k of lit) for (const m of litMeshes(spots[k])) {
        const c = m.clone(); c.renderOrder = WORM_ORDER.lit; c.userData.liveOf = m; wormG.add(c);
      }
    }
    for (const c of wormG.children) if (c.userData.liveOf) { const m = c.userData.liveOf; c.visible = m.visible; c.material = m.material; c.position.copy(m.position); c.scale.copy(m.scale); }
    const keep = new Set();
    for (const s of worms.stamps(lane, now)) {
      keep.add(s.id);
      let e = wormMeshes.get(s.id);
      if (!e) {
        const p = s.pic, m = new THREE.Mesh(UNIT_PLANE, p.mat);
        // (a shade is overlay 7's tint of the same pixels, in black, laid over rather than added)
        const shade = new THREE.Mesh(UNIT_PLANE, tintMaterial(p.mat.uniforms, "#000000", 0));
        shade.material.blending = THREE.NormalBlending;
        for (const x of [m, shade]) { x.scale.set(p.sx, p.sy, 1); wormG.add(x); }
        // (the newest on top: each a hair over the one before, its shade between, `wormStampOrder`)
        m.renderOrder = wormStampOrder(s.id); shade.renderOrder = wormShadeOrder(s.id);
        e = { m, shade }; wormMeshes.set(s.id, e);
      }
      e.shade.material.uniforms.uStrength.value = wormShade(s.stay);
      // (where it stands now: a re-lay may have carried it, `worms.move`)
      for (const x of [e.m, e.shade]) x.position.set(s.x + s.pic.dx, s.y + s.pic.dy, s.pic.z);
    }
    for (const [id, e] of wormMeshes) if (!keep.has(id)) { dropStamp(e); wormMeshes.delete(id); }
  }

  /** What overlay 7's hover can hit, world units: each tinted sprite placed this frame, by its bounds. */
  const heatTargets = () => [...heatLast.values()].map((h) => ({ id: h.id, kind: h.kind, x0: h.x0, x1: h.x1, y0: h.y0, y1: h.y1 }));

  // OVERLAY 9, THE GIT CHART (./gitchart.ts decides the bars; this lays them out): each repo floor's time axis through the
  // middle of its room, now at the right, 8 h across, its bars green up and red down, over the one dim every overlay lays
  // (drawDim) (the axis its own group, laid out again whenever an agent on its floor moves: `placeGitAxis`, each frame)
  const gitG = new THREE.Group(), gitAxisG = new THREE.Group(); scene.add(gitG); scene.add(gitAxisG);
  /** A repo floor's chart frame: its axis's y, its ends, and the bars' half height. */
  function gitFrame(k) {
    const room = rooms[k], fy = floorY(room.floor), top = roomCeil(k);
    return { y: (fy + top) / 2, x0: X_L - room.w + 40, x1: X_R + room.w - 40, half: ((top - fy) / 2) * 0.8 };
  }
  let gitAxes = [];     // (each charted floor: its frame, its room's floor, the agents' key it was last laid out for)
  // THE CHART ON TOP OF EVERYTHING (JJ: "on top of everything ... even in front of the labels"): the axis and bars at
  // GIT_ORDER, over the stations, the agents and every name (./gitchart.ts GIT_Z, GIT_ORDER)
  const gitSolid = (color, w, h, x, y, z, group, order) => {
    const m = quad(null, w, h, z, { color: new THREE.Color(color), depthTest: false });
    m.position.set(x, y, z); m.renderOrder = order; group.add(m); return m;
  };
  function drawGit() {
    for (const c of [...gitG.children]) drop(scene, c);
    for (const c of [...gitAxisG.children]) drop(scene, c);
    gitAxes = [];
    const on = overlayView(overlay, model.power, model.git).git;
    gitG.visible = on;
    if (!on) return;
    for (const k of chartFloors(model.git, (key) => !!rooms[key])) {
      const g = gitFrame(k);
      gitAxes.push({ g, floor: rooms[k].floor, key: null, meshes: [] });
      for (const r of barRects(model.git.floors[k], model.git, g)) gitSolid(r.color, r.w, r.h, r.x, r.y, GIT_Z.bar, gitG, GIT_ORDER.bar);
    }
    drawGitState();
    placeGitAxis();
  }
  // THE REPO STATE BESIDE THE CHART (./gitchart.ts stateRow, stationMarks): each floor's row of numbers at the top right of its
  // room, and a mark at the top right of each dirty station, both at the bars' order, over everything
  const gitTex = new Map();     // row text -> its texture, kept while drawn
  let gitStateDrawn = null;     // the sizes the state was last drawn at, so a zoom that moves them draws it again
  let gitRows = [];             // each floor's row as drawn: its mesh, its room's right wall and its width (`placeGitRows`)
  /** Each floor's row kept on screen as the view pans: its right edge at the room's wall or the screen's edge (rowRightX). */
  function placeGitRows() {
    if (!view) return;
    const viewRight = view.cx + CWpx / 2 / view.k;
    for (const r of gitRows) r.mesh.position.x = rowRightX(r.roomRight, viewRight, 8 / view.k) - r.w / 2;
  }
  function drawGitState() {
    const st = model.git.state, used = new Set();
    gitRows = [];
    // (each size its world size or its floor on screen, whichever is bigger: ./gitchart.ts gitStateSizes)
    const z = gitStateSizes(view ? view.k : 1, minPx());
    gitStateDrawn = z;
    for (const k of gitFloors(model.git, (key) => !!rooms[key])) {
      const s = st?.floors[k];
      if (!s) continue;
      // (the room the row has: from past the right wing's last station to the row's own right edge, the wall or the screen's
      // edge, never across a station, ./gitchart.ts rowRoom; the row in full, short, or its numbers alone, whichever fits,
      // and none when nothing does: its words are on the hover)
      const room = rooms[k], top = roomCeil(k), viewRight = view ? view.cx + CWpx / 2 / view.k : Infinity;
      const wing = Object.values(spots).filter((sp) => sp.floor === room.floor && sp.x > X_R).map((sp) => sp.x + (sp.span || 0) / 2);
      const avail = rowRoom(rowRightX(X_R + room.w, viewRight, view ? 8 / view.k : 8), X_R, wing);
      const text = stateRowFor(s, avail, z.rowH);
      if (text === null) continue;
      let t = gitTex.get(text);
      if (!t) {
        t = canvasTex(Math.ceil(text.length * 15 + 24), ROW_PX, (g, w, h) => {
          g.fillStyle = "rgba(11,17,24,0.9)"; g.fillRect(0, 0, w, h);
          g.font = "bold 24px Consolas, 'Lucida Console', monospace"; g.textBaseline = "middle"; g.fillStyle = "#e8f4ff"; g.fillText(text, 12, h / 2);
        });
        gitTex.set(text, t);
      }
      used.add(text);
      const h = z.rowH, w = gitRowWidth(text.length, h);
      const m = quad(t, w, h, GIT_Z.bar, { depthTest: false });
      // (under the floor's right name plate, its right edge with the plate's, so the name still reads; its x set each frame,
      // `placeGitRows`)
      m.position.set(X_R + room.w - 40 - w / 2, top - z.drop - h / 2, GIT_Z.bar); m.renderOrder = GIT_ORDER.bar;
      m.userData.kind = "git-state"; m.userData.key = k; gitG.add(m);
      gitRows.push({ mesh: m, roomRight: X_R + room.w, w });
    }
    for (const { key, color } of stationMarks(st, (key) => !!spots[key])) {
      const sp = spots[key], half = (sp.span || 2 * z.mark) / 2;
      const m = gitSolid(color, z.mark, z.mark, sp.x + half - MARK_INSET - z.mark / 2, sp.top - MARK_INSET - z.mark / 2, GIT_Z.bar, gitG, GIT_ORDER.bar);
      m.userData.kind = "git-mark"; m.userData.key = key;
    }
    for (const [text, t] of gitTex) if (!used.has(text)) { t.dispose(); gitTex.delete(text); }
  }
  /** Each charted floor's axis, broken around the agents drawn on it (./gitchart.ts axisAgents, axisRects), laid out again
   *  only when one of them has moved. */
  function placeGitAxis() {
    gitAxisG.visible = gitG.visible;
    if (!gitAxes.length) return;
    const ws = [...workers.values()].map((o) => ({ floor: o.floor, x: o.x, half: o.half, shown: !!o.mesh?.visible }));
    for (const a of gitAxes) {
      const { agents, key } = axisAgents(ws, a.floor, MAX_HALF);
      if (key === a.key) continue;
      for (const m of a.meshes) drop(scene, m);
      a.key = key;
      a.meshes = axisRects(a.g, agents).map((r) => gitSolid(r.color, r.w, r.h, r.x, r.y, GIT_Z.axis, gitAxisG, GIT_ORDER.axis));
    }
  }
  /** The repo floor under a world point, on overlay 9 (`floorAtY`): the room it is in, between its floor and its ceiling. */
  const gitFloorAt = (p) => floorAtY(p.y, gitFloors(model.git || { floors: {} }, (key) => !!rooms[key]).map((k) => ({ key: k, bottom: floorY(rooms[k].floor), top: roomCeil(k) })));
  // (each draw's time and how it went, the last POWER_TIMES of them, for a frame check: powerDebug, scripts/power_frames.py;
  // the build before overlay 8 sets itself in place records them too, so before and after compare like for like)
  // (a build also says why: the first floor whose pieces differ, ./power.ts powerBuildWhy; null for a first build)
  const powerTimes = [], POWER_TIMES = 600;
  let powerWhy = null;
  function timed(how) {
    powerWhy = null;
    const t0 = performance.now(), got = how();
    powerTimes.push({ t: t0, ms: performance.now() - t0, how: got, ...(got === "built" || got === "floor" ? { why: powerWhy } : {}) });
    if (powerTimes.length > POWER_TIMES) powerTimes.shift();
    return got;
  }
  function drawPower() { timed(paintPower); }
  /** Overlay 8's pieces' drawing orders (lowest, highest) and the highest of every other mesh in the scene, the other overlays'
   *  layers left out (one shows at a time): an overlay takes the front, so its lowest must be over that, however an order was
   *  set (a literal, a constant, a function's). For scripts/power_check.py, through powerDebug. */
  function powerOrders() {
    const layers = [powerG, heatG, wormG, gitG, gitAxisG, runsG, dimG];
    const inLayer = (o) => { for (let p = o; p; p = p.parent) if (layers.includes(p)) return true; return false; };
    const pieces = powerG.children.filter((m) => m.userData.kind).map((m) => m.renderOrder), rest = [];
    scene.traverse((o) => { if ((o.isMesh || o.isSprite) && !inLayer(o)) rest.push(o.renderOrder); });
    return { pieces: pieces.length ? [Math.min(...pieces), Math.max(...pieces)] : null, rest: rest.length ? Math.max(...rest) : null };
  }
  // (each floor's pieces on screen by id, so an update sets the floors with the same pieces in place: ./power.ts powerFloors)
  let powerShown = null;   // floor -> its pieces by id
  const powerFloorMeshes = new Map();   // floor -> the meshes it drew, so one floor is dropped or built alone
  /** One floor's meshes gone: off the scene and out of the id map. */
  function dropPowerFloor(floor) {
    for (const m of powerFloorMeshes.get(floor) ?? []) { drop(scene, m); powerMeshes.delete(m.userData.id); }
    powerFloorMeshes.delete(floor);
  }
  /** Overlay 8 for this update and zoom: "off"; set "in place" on the meshes it has; "floor", the floors whose pieces
   *  changed built again alone (a floor switching to its total), the rest set in place; or "built", the whole layer. */
  function paintPower() {
    totals = [];
    const on = overlayView(overlay, model.power).power;
    powerG.visible = on;
    const short = on ? unpricedLine(model.power) : null;
    note.textContent = short ?? "";
    note.style.display = short ? "" : "none";
    const z = powerSizes(view ? view.k : 1, minPx());
    powerDrawn = on ? z : null;
    const laid = on ? powerLayout(z) : null;
    if (!laid) {
      for (const f of [...powerFloorMeshes.keys()]) dropPowerFloor(f);
      powerShown = null;
      for (const [, p] of powerLabels) p.tex.dispose();
      powerLabels.clear();
      return "off";
    }
    const plan = powerFloors(powerShown, laid.floors);
    for (const f of plan.gone) dropPowerFloor(f);
    for (const u of plan.floors) {
      if (u.build) {
        // (every part a piece, one mesh each, kept by its id so an update or a zoom only sets them: ./power.ts powerPieces)
        dropPowerFloor(u.floor);
        const meshes = [];
        for (const p of u.set) {
          const m = p.kind === "feed" ? quad(feedTex(), p.w, p.h, POWER_Z, { color: new THREE.Color(p.color), depthTest: false })
            : p.kind === "socket" ? quad(socketTex(), p.w, p.h, POWER_Z, { color: new THREE.Color(p.color), depthTest: false })
            : p.kind === "plate" ? quad(powerLabel(p.plate.key, p.plate.label, p.plate.color), p.w, p.h, POWER_Z, { depthTest: false })
            : quad(null, p.w, p.h, POWER_Z, { color: new THREE.Color(p.color), depthTest: false });
          m.position.set(p.x, p.y, POWER_Z); m.renderOrder = powerOrderOf(p.kind); powerG.add(m);
          m.userData.kind = p.kind; m.userData.color = p.color; m.userData.id = p.id;   // (for powerDebug, and dropPowerFloor)
          powerMeshes.set(p.id, m); meshes.push(m);
        }
        powerFloorMeshes.set(u.floor, meshes);
      } else for (const p of u.set) {
        const m = powerMeshes.get(p.id);
        m.scale.set(p.w, p.h, 1); m.position.set(p.x, p.y, POWER_Z);
        if (p.plate) m.material.map = powerLabel(p.plate.key, p.plate.label, p.plate.color);
        else m.material.color.set(p.color);
        m.userData.color = p.color;
      }
    }
    // (a build's why: the first floor built again, ./power.ts powerBuildWhy; null for a first build)
    powerWhy = plan.floors.find((u) => u.build)?.why ?? null;
    powerShown = new Map(laid.floors.map((f) => [f.floor, new Map(f.pieces.map((p) => [p.id, p]))]));
    totals = laid.totals.map((t) => ({ ...t, mesh: powerMeshes.get(t.id) }));
    // (a socket gone takes its label's canvas with it)
    const plates = new Set(laid.floors.flatMap((f) => f.pieces).filter((p) => p.plate).map((p) => p.plate.key));
    for (const [k, p] of powerLabels) if (!plates.has(k)) { p.tex.dispose(); powerLabels.delete(k); }
    return plan.how;
  }
  /** Each floor's pieces at sizes `z`, their ids in order, and each floor total's placing (`placeTotals`). */
  function powerLayout(z) {
    const floors = [], totalsOut = [];
    for (const fl of model.floors || []) {
      const room = rooms[fl.key];
      if (!room) continue;
      const fy = floorY(room.floor), feed = X_L - room.w + 40;
      // (each station's power at its socket, at the station's centre: ./power.ts socketX)
      const cable = floorCable(fl.things.filter((t) => spots[t.key]).map((t) => ({ key: t.key, x: socketX(spots[t.key].x) })), model.power, feed, POWER_SCALE, UNSPENT_SOCKETS);
      if (!cable) continue;
      // (every station its socket, its rise fitted to the room; each station's plate while the room holds it, else the
      // floor's total on the cable: floorPower)
      const lay = floorPower(fl.key, cable, z, roomCeil(fl.key) - fy);
      floors.push({ floor: fl.key, pieces: powerPieces(fl.key, fy, cable, lay, z) });
      // (a floor's total: placed each frame past its name, `placeTotals`)
      for (const p of lay.plates) if (p.key.startsWith("floor|")) totalsOut.push({ id: `${fl.key}|plate|${p.key}`, floor: room.floor, roomLeft: X_L - room.w + 40, roomRight: X_R + room.w - 40, endX: cable.endX,
        stations: cable.drops.map((d) => { const s = spots[d.key], half = (s?.span ?? 0) / 2; return { left: d.x - half, right: d.x + half }; }),
        plateW: z.plateW, gap: z.plateW / 10 });
    }
    return { floors, totals: totalsOut };
  }

  // THE OVERLAY ICONS AND KEYS (the icons top right, JJ, the mock
  // layout-full-height-glass-bar): a glass panel with an icon per built overlay, its number on a badge the page draws, the
  // one on outlined blue; and the keys 7, 8, 9, 0; one at a time (`nextOverlay`). Its look is web/index.html's #overlays; where
  // it stands, inside the glass, is ./insets.ts panelPlace, and the fit keeps the floors under it (clearArea's `panelH`)
  let overlay = null;
  if (getComputedStyle(container).position === "static") container.style.position = "relative";
  const strip = document.createElement("div");
  strip.id = "overlays";
  // (a staged scene may show only some, `&panel=7,8,9`: ./power.ts panelKeys)
  const buttons = panelKeys(location.search, /[?&](agents|state|contract)=/.test(location.search)).map((k) => {
    const b = document.createElement("button");
    b.dataset.overlay = k; b.title = `${k} ${OVERLAYS[k]}`; b.setAttribute("aria-label", b.title); b.setAttribute("aria-pressed", "false");
    const icon = document.createElement("img");
    icon.src = `./art/overlay-${k}.webp`; icon.alt = ""; icon.draggable = false;
    const badge = document.createElement("span");
    badge.className = "badge"; badge.textContent = k;
    b.append(icon, badge);
    b.addEventListener("click", () => setOverlay(k));
    strip.append(b); return b;
  });
  container.append(strip);
  // (under the panel, on overlay 8 only: what its figures leave out, ./power.ts unpricedLine. Its look is index.html's #unpriced)
  const note = document.createElement("div");
  note.id = "unpriced"; note.style.display = "none";
  container.append(note);
  const UNDER_PANEL = 14;   // px from the panel to the note: past the badges, which hang 8 px below their buttons
  /** Where the panel stands, from the glass, and so how much of the top the fit leaves it. */
  function placePanel() {
    const p = panelPlace(insets);
    strip.style.top = `${p.top}px`; strip.style.right = `${p.right}px`;
    panelH = strip.getBoundingClientRect().height;
    note.style.top = `${p.top + panelH + UNDER_PANEL}px`; note.style.right = `${p.right}px`;
  }
  function setOverlay(key) { showOverlay(nextOverlay(overlay, key)); }
  function showOverlay(next) {
    overlay = next;
    if (hold.id) letGo();   // (a held heat card is overlay 7's as it stood: another overlay, or 7 taken off, lets it go)
    for (const b of buttons) { const lit = b.dataset.overlay === overlay; b.classList.toggle("on", lit); b.setAttribute("aria-pressed", String(lit)); }
    if (!overlayView(overlay, model.power).card) card.style.display = "none";
    drawPower();
    drawGit();
    drawHeat();
    drawRuns();
    drawDim();
  }
  const onKey = (e) => { if (hold.key(e.key)) letGo(); const next = onOverlayKey(e, overlay); if (next !== undefined) showOverlay(next); };
  window.addEventListener("keydown", onKey);

  // THE SOCKET CARD (JJ): over a socket, on overlay 8 only, who drew from it and how much, its calls
  // and cost a call, its last hour; `socketCard` makes its contents, the engine its numbers (`/power`, cached 10 s a station)
  const card = document.createElement("div");
  // (`ck`: a scene's pinned card drawn bigger, to read on a phone: ./power.ts cardScaleOf; every size here times it)
  const ck = cardScaleOf(location.search, /[?&](agents|state|contract)=/.test(location.search));
  card.style.cssText = `position:absolute;display:none;z-index:6;pointer-events:none;background:#0b1118ee;border:${ck}px solid #3a4656;border-radius:${8 * ck}px;padding:${8 * ck}px ${10 * ck}px;color:#e8f4ff;font:500 ${13 * ck}px system-ui,sans-serif;min-width:${180 * ck}px;white-space:pre-line`;
  container.append(card);
  // AN AGENT'S HEAT CARD, HELD, AND A BUCKET OF ITS LINE OPENED (the owner: "Click a token spike in the heat map to see the
  // turns right before it, so you see what sent usage up"): ./heat.ts HeatHold decides what is held, which bucket a click
  // means, what is asked and every word shown; this paints its card and passes it the clicks. A held card takes the
  // pointer, so a click on its line reaches it: which bucket, and what to ask for it, is HeatHold.point's answer, and the
  // server's is painted when it comes, if that bucket is still the one open
  const hold = new HeatHold();
  card.addEventListener("click", (e) => {
    const s = card.querySelector("svg");
    if (!hold.id || !s) return;
    const b = s.getBoundingClientRect(), url = hold.point({ x: e.clientX - b.left, y: e.clientY - b.top }, { w: b.width, h: b.height });
    paintHeld();
    if (url) void fetch(url, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((got) => { hold.answered(url, got); paintHeld(); });
  });
  // WHAT THE FOLLOWED AGENT IS WRITING OR READING, BESIDE IT (JJ: "If I zoom in to an agent working at a station. I would
  // like to see what is being written. or read."): the last lines of its newest file call, asked of the server for that one
  // agent about once a second while layout's `textAsk` says so, and never on a page made to be shown to others (a staged
  // one, or one a program drives). Plain text, set as text. A plate over the canvas, not on it: the page's picture record
  // reads the canvas alone, so no picture it keeps holds a line of this
  const textPlate = document.createElement("div"), textHead = document.createElement("div"), textBody = document.createElement("pre");
  textPlate.style.cssText = "position:absolute;display:none;z-index:6;pointer-events:none;background:#0b1118ee;border:1px solid #3a4656;border-radius:8px;padding:8px 10px;color:#e8f4ff;box-sizing:border-box;max-height:60%;overflow:hidden";
  textHead.style.cssText = "font:600 12px system-ui,sans-serif;color:#8a96a6;margin-bottom:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis";
  // (A LINE LONGER THAN THE PLATE ENDS IN A CUT MARK: cut hard at the plate's edge, mid-letter, a cut line read as a
  // whole one. The browser cuts each line where it stops fitting and marks it, `text-overflow`, so nothing here measures)
  textBody.style.cssText = `margin:0;font:12px/${TEXT_LINE_PX}px ${TEXT_FONT};white-space:pre;overflow:hidden;text-overflow:ellipsis`;
  textPlate.append(textHead, textBody);
  container.append(textPlate);
  let textFor = null, textAt = null, textAsked = 0, textGot = null, textSent = 0, textTaken = 0;
  function placeText() {
    const fo = followLane ? workers.get(followLane) : null;
    // (the station this page draws it at, or the one it walks to: the ask names it, so the answer is the text of the
    // station in the picture, and on a walk it is asked ahead, to be there when the agent is)
    // (and none where it is drawn only standing, its work there over: ./layout.ts textStation)
    const walking = !!fo?.path.length, stn = fo ? textStation({ walking, to: fo.forPlace ?? null, at: fo.arrPlace ?? null, pose: fo.pose ?? null }) : null;
    const at = stn && spots[stn]?.label ? stn : null;
    const lane = textAsk({ followed: followLane, at, agentPx: CH * view.k, staged, automated: navigator.webdriver === true, search: location.search });
    if (!lane) { textFor = null; textPlate.style.display = "none"; return; }
    const now = performance.now();
    if (textFor !== lane || textAt !== at || now - textAsked >= 1000) {
      if (textFor !== lane) textGot = null;
      textFor = lane; textAt = at; textAsked = now;
      // (answers may come back out of order: one is taken only if no later ask's has been)
      const sent = ++textSent;
      fetch(`./text?lane=${encodeURIComponent(lane)}&at=${encodeURIComponent(at)}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
        // (an answer taken wakes the loop: the plate is written by the next frame, which a loop at rest might not draw for a second)
        .then((got) => { if (textFor === lane && sent > textTaken) { textTaken = sent; textGot = got?.text ?? null; wake(); } });
    }
    // (shown only where it is the text of: standing at the station the answer names, never on a walk: ./layout.ts textHere)
    if (!textHere(textGot, walking ? null : at)) { textPlate.style.display = "none"; return; }
    // (where it goes about the agent: beside it, or below or above where no side has room, never over it; and how wide
    // and tall it may be there: ./insets.ts plateSpot)
    const r = container.getBoundingClientRect();
    const ax = CWpx / 2 + (fo.x - view.cx) * view.k, half = (CW * view.k) / 2;
    const agentBox = { x0: ax - half, x1: ax + half, y: CHpx / 2 - (fo.y + CH - view.cy) * view.k, y1: CHpx / 2 - (fo.y - view.cy) * view.k };
    // (its room ends at the avatar bar's top, never under the roster's buttons: ./insets.ts plateFoot)
    const room = { w: r.width, h: plateFoot(r.height, insets, barH) };
    const spot = plateSpot(agentBox, room, r.height * TEXT_ROOM);
    // (the last lines that fit the plate there, and the count above them: ./layout.ts textFit)
    const fit = textFit(textGot.lines, textGot.more || 0, r.height, spot.maxH);
    const head = `${textGot.op === "write" ? "writing" : "reading"} ${String(textGot.path).replaceAll("\\", "/").split("/").pop()}${fit.more ? `  (${fit.more} lines above)` : ""}`;
    const text = fit.lines.join("\n");
    if (textHead.textContent !== head) textHead.textContent = head;
    if (textBody.textContent !== text) textBody.textContent = text;
    textPlate.style.display = "block";
    // (no wider and no taller than its spot gives, set before the plate is measured; then placed there: beside the agent
    // as a scene's pinned card stands beside its station, or below or above it, centred: ./insets.ts platePlace)
    textPlate.style.maxWidth = `${spot.maxW}px`; textPlate.style.maxHeight = `${spot.maxH}px`;
    const p = platePlace(spot, agentBox, { w: textPlate.offsetWidth, h: textPlate.offsetHeight }, room);
    textPlate.style.left = `${p.left}px`; textPlate.style.top = `${p.top}px`;
  }
  // (a card's last hour, by its URL: overlay 8's `./power?station=`, overlay 7's `./heat?station=` or `?agent=`; asked again
  // after 10 s)
  const seriesOf = new Map();   // url -> { t, series }
  // (in a contract scene, the scene's own last hour as of the world drawn: ./power.ts cardUrl)
  const worldT = () => model?.git?.now ?? null;
  const powerUrl = (key) => cardUrl(`./power?station=${encodeURIComponent(key)}`, location.search, worldT());
  const heatUrl = (id) => { const [kind, ...rest] = id.split("|"); return cardUrl(`./heat?${kind === "agent" ? "agent" : "station"}=${encodeURIComponent(rest.join("|"))}`, location.search, worldT()); };
  async function seriesFor(url) {
    const hit = seriesOf.get(url), now = performance.now();
    if (hit && now - hit.t < 10_000) return hit.series;
    seriesOf.set(url, { t: now, series: hit?.series ?? null });
    const s = await fetch(url, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    seriesOf.set(url, { t: now, series: s });
    return s;
  }
  /** A card as both overlays lay it out (overlay 8's socket card, overlay 7's heat card: JJ, "Similar to what we do
   *  with the spend power on eight"): a title if it has one, its rate in its colour, its lines, and its sparkline. */
  function paintCard(c) {
    // (a held card's line is as wide and tall as the card says, `sparkW` by `sparkH`; a hover card's the socket card's own)
    const held = c.sparkW != null, w = held ? c.sparkW : 160 * ck, h = held ? c.sparkH : 28 * ck, n = c.spark.length;
    const at = (i) => `${n > 1 ? (i * w) / (n - 1) : 0}" cy="${h - c.spark[i] * h}`, pts = c.spark.map((v, i) => `${n > 1 ? (i * w) / (n - 1) : 0},${h - v * h}`).join(" ");
    // (held: as wide as its line, no taller than the page, scrolled inside itself, and taking the pointer; a hover card
    // none of these)
    card.style.width = held ? `${w}px` : ""; card.style.pointerEvents = held ? "auto" : "none";
    card.style.maxHeight = held ? `${Math.max(120, container.getBoundingClientRect().height - 40)}px` : ""; card.style.overflowY = held ? "auto" : "";
    card.innerHTML = "";
    const line = (text, css = "") => { const d = document.createElement("div"); d.textContent = text; d.style.cssText = css; card.append(d); return d; };
    if (c.title) line(c.title, `font-weight:700;margin-bottom:${2 * ck}px`);
    line(c.rate, `color:${c.sparkColor};font-weight:700;font-size:${16 * ck}px`);
    if (c.calls) line(c.calls, `color:#8a96a6;margin-bottom:${4 * ck}px`);
    for (const r of c.who ?? []) { const d = line(`${r.lane}  ${r.usd}`, `font-size:${15 * ck}px`); d.style.borderLeft = `${4 * ck}px solid ${r.color}`; d.style.paddingLeft = `${6 * ck}px`; }
    // (a held card's line: a ring on each bucket marked a spike, a dot on the one opened)
    const rings = (c.marks ?? []).map((m, i) => (m && i < n ? `<circle cx="${at(i)}" r="6" fill="none" stroke="#6aa9c9" stroke-width="2"/>` : "")).join("");
    const dot = c.open != null && c.open < n ? `<circle cx="${at(c.open)}" r="4" fill="#6aa9c9"/>` : "";
    if (n) { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("width", String(w)); s.setAttribute("height", String(h)); s.style.marginTop = `${6 * ck}px`; if (held) s.style.cssText += ";display:block;overflow:visible;cursor:pointer"; s.innerHTML = `<polyline points="${pts}" fill="none" stroke="${c.sparkColor}" stroke-width="${2 * ck}"/>${rings}${dot}`; card.append(s); }
    if (cardAt) placeCard(cardAt.px, cardAt.py);   // (its size just changed: the sparkline came in)
  }
  /** AN OPENED BUCKET, UNDER A HELD CARD'S LINE: every part is a piece of text ./heat.ts spikeRows worded, set as text and
   *  laid out here as the approved mock lays it (the opened heat card, a laptop's and a phone's): its head, where the
   *  tokens went, a row a station with its bar, then the turns, what began each standing out. */
  function paintList(l) {
    const put = (parent, tag, text, css) => { const d = document.createElement(tag); if (text) d.textContent = text; d.style.cssText = css; parent.append(d); return d; };
    const dim = "color:#a8a59c;font-size:13px", sub = "color:#a8a59c;font-size:12px;margin:12px 0 4px;letter-spacing:.04em;text-transform:uppercase";
    const box = put(card, "div", "", "border-top:1px solid #3a4656;margin-top:12px;padding-top:12px");
    const row = () => put(box, "div", "", "display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 12px;padding:4px 0;border-bottom:1px solid #1c2530");
    const tokens = (r, text) => put(r, "div", text, "font:13px ui-monospace,monospace;color:#a8a59c;text-align:right;white-space:nowrap");
    // (a row's second part: after a dot on the same line, or, stacked, on a line of its own)
    const second = (name, text, css) => { if (!text) return; if (l.stack) put(name, "br", "", ""); else put(name, "span", " · ", dim); put(name, "span", text, css); };
    put(box, "div", l.head, "font-weight:600");
    if (l.stationsHead) put(box, "div", l.stationsHead, sub);
    for (const st of l.stations) {
      const r = row(), name = put(r, "div", st.name, "overflow-wrap:anywhere");
      second(name, st.did, "color:#e8e6e1;font-weight:600;font-size:13px");
      tokens(r, st.tokens);
      put(r, "div", "", `grid-column:1 / -1;height:4px;border-radius:2px;background:#6aa9c9;width:${Math.round(st.bar * 100)}%`);
    }
    if (l.more) put(box, "div", l.more, `${dim};padding-top:8px`);
    if (l.turnsHead) put(box, "div", l.turnsHead, sub);
    for (const t of l.turns) {
      const r = row(), name = put(r, "div", t.lead, "overflow-wrap:anywhere");
      if (t.woke) put(name, "span", t.woke, "color:#6aa9c9;font-weight:600");
      if (t.tail) put(name, "span", t.tail, "");
      second(name, t.did, dim);
      tokens(r, t.tokens);
    }
    if (l.moreTurns) put(box, "div", l.moreTurns, `${dim};padding-top:8px`);
  }
  /** The held card, painted as HeatHold says it stands now (nothing, with none held): its rate and line by the one
   *  paintCard, then under the line its help, and the opened bucket or the line said while it is read; placed again, its
   *  size having changed. */
  function paintHeld() {
    const c = hold.card(container.getBoundingClientRect().width);
    if (!c) return;
    paintCard(c);
    const under = (text, css) => { const d = document.createElement("div"); d.textContent = text; d.style.cssText = css; card.append(d); };
    if (c.hint) under(c.hint, "color:#a8a59c;font-size:12px;margin-top:6px");
    if (c.wait) under(c.wait, "color:#a8a59c;border-top:1px solid #3a4656;margin-top:12px;padding-top:12px");
    if (c.list) paintList(c.list);
    if (cardAt) placeCard(cardAt.px, cardAt.py);
  }
  /** A held card let go: hidden, and a hover card's again, with no width of its own and the pointer passing through it. */
  function letGo() {
    hold.tap(null);
    card.style.display = "none"; card.style.pointerEvents = "none";
    card.style.width = ""; card.style.maxHeight = ""; card.style.overflowY = "";
  }
  /** A CLICK OR A TAP ON OVERLAY 7 (`px`, `py`, client px): the hover's own card at that point, by the hover's own hit (a
   *  touch has no hover, so the tap is what shows it), and HeatHold told what was hit: an agent's card is held, anything
   *  else lets a held one go. */
  function holdHeat(px, py) {
    const hit = showHeat(px, py);
    hold.tap(hit, hit ? seriesOf.get(heatUrl(hit.id))?.series ?? null : null);
    if (hold.id) paintHeld(); else if (!hit) letGo();
  }
  /** Show the card by the pointer (`px`, `py`, client px), inside the canvas at every edge (./insets.ts cardPlace), measured
   *  as painted. Every card goes through here: overlay 7's, 8's and 9's. */
  // (`pinAt`: a scene's pinned card stands beside its station instead, clear of the agent, ./insets.ts pinPlace: client px)
  let cardAt = null, pinAt = null;
  function placeCard(px, py) {
    cardAt = { px, py };
    const r = container.getBoundingClientRect();
    card.style.display = "block";
    const size = { w: card.offsetWidth, h: card.offsetHeight }, room = { w: r.width, h: r.height };
    const p = pinAt ? pinPlace({ x0: pinAt.x0 - r.left, x1: pinAt.x1 - r.left, y: pinAt.y - r.top, y1: pinAt.y1 - r.top }, size, room,
                               pinAt.avoid.map((b) => ({ x0: b.x0 - r.left, x1: b.x1 - r.left, y0: b.y0 - r.top, y1: b.y1 - r.top })))
      : cardPlace({ x: px - r.left, y: py - r.top }, size, room);
    card.style.left = `${p.left}px`; card.style.top = `${p.top}px`;
  }
  // (overlay 9's hover: over a repo floor, its last 8 h, `floorText`)
  function showFloor(px, py) {
    const k = gitFloorAt(toWorld(px, py)), f = k && model.git.floors[k], s = k && model.git.state?.floors[k];
    if (!f && !s) { card.style.display = "none"; return; }
    card.textContent = floorText(k, f || undefined, model.git.span_s, s || undefined); card.dataset.key = k;
    placeCard(px, py);
  }
  // (overlay 7's hover: over a tinted sprite, an agent before its station, its tokens a minute and its last hour, no name:
  // ./heat.ts heatHit, heatCard; JJ, "the name of the agent is already shown on top on its live bar")
  // (`pinned`: a scene's pinned card names its target, `agent|<lane>`, rather than hitting it under a pointer)
  function showHeat(px, py, pinned = null) {
    // (on the sprite's own pixels, the silhouette the tint traces: its texture and frame as drawn now)
    const hit = pinned ? (heatLast.get(pinned) ? { id: pinned } : null) : heatHit(toWorld(px, py), heatTargets(), (t, uv) => {
      // (mirrored by its shader's flip, an agent's facing, or by a negative scale, a station on the left wing)
      const m = heatMeshes.get(t.id), u = m?.material.uniforms;
      return !!u && alphaAt(u.map.value, u.uOff.value, u.uRep.value, (u.uFlip.value > 0.5) !== (m.scale.x < 0), uv.u, uv.v);
    });
    if (!hit) { card.style.display = "none"; return null; }
    // (any box of a pile is the pile: its card, its last hour, by the record kept as the boxes were made, ./heat.ts TintParts)
    const id = heatParts.tintOf(hit.id) ?? hit.id, g = heatLast.get(hit.id), url = heatUrl(id);
    cardAt = { px, py };
    paintCard(heatCard(g.perMinute, seriesOf.get(url)?.series ?? null));
    // (its last hour, when it comes: a card held meanwhile takes it as its own and is painted as held, never painted over
    // as a hover card)
    void seriesFor(url).then((s) => {
      if (card.style.display !== "block" || card.dataset.key !== id) return;
      if (hold.id === id) { hold.drew(id, s); paintHeld(); } else if (!hold.id) paintCard(heatCard(g.perMinute, s));
    });
    card.dataset.key = id;
    // (what it showed, for a click or a tap to hold: the tint and its heat)
    return { id, perMinute: g.perMinute };
  }
  function showCard(key, px, py) {
    if (heatView(overlay, model.heat).tip) { showHeat(px, py); return; }
    if (overlayView(overlay, model.power, model.git).git) { showFloor(px, py); return; }
    if (!overlayView(overlay, model.power).card || !key || !model.power?.stations?.[key]) { card.style.display = "none"; return; }
    const paint = (series) => paintCard(socketCard(spots[key]?.label || key, model.power, key, series, model.colors || {}));
    const url = powerUrl(key);
    cardAt = { px, py };
    paint(seriesOf.get(url)?.series ?? null);
    void seriesFor(url).then((s) => { if (card.style.display === "block" && card.dataset.key === key) paint(s); });
    card.dataset.key = key;
  }
  /** A SCENE'S PINNED CARD (`&card=`, ./power.ts cardCuesOf; JJ): the hover card of the overlay showing,
   *  on the agent the camera follows, as a pointer over it would open it: overlay 7's on the agent itself, overlay 8's on the
   *  station it works at. Painted again when the world moves on, placed every frame by the agent as drawn. */
  let pinnedKey = null, pinnedT = null;
  function pinCard(o) {
    const r = el.getBoundingClientRect();
    const sx = (x) => r.left + CWpx / 2 + (x - view.cx) * view.k, sy = (y) => r.top + CHpx / 2 - (y - view.cy) * view.k;
    const px = sx(o.x), py = sy(o.y + CH * 0.6);
    // (beside its station, clear of the agent: the station's edges and top; an agent at no station, its own body's)
    const st = spots[o.place];
    pinAt = st && st.span ? { x0: sx(st.x - st.span / 2), x1: sx(st.x + st.span / 2), y: sy(st.top), y1: sy(st.y) }
      : { x0: sx(o.x - CW * 0.4), x1: sx(o.x + CW * 0.4), y: sy(o.y + CH), y1: sy(o.y) };
    // (and on the side clear of the floor's other stations and agents, ./insets.ts pinAvoid: the README bookcase)
    const things = [
      ...Object.entries(spots).filter(([, s]) => s.span).map(([key, s]) => ({ key, floor: s.floor, x0: sx(s.x - s.span / 2), x1: sx(s.x + s.span / 2), y0: sy(s.top), y1: sy(s.y) })),
      ...[...workers.values()].filter((w) => w.mesh?.visible).map((w) => { const h = w.half || MAX_HALF; return { key: `agent|${w.lane}`, floor: w.floor, x0: sx(w.x - h), x1: sx(w.x + h), y0: sy(w.y + CH), y1: sy(w.y) }; }),
    ];
    pinAt.avoid = pinAvoid(things, o.floor, [o.place, `agent|${o.lane}`]);
    const heat = heatView(overlay, model.heat).tip, key = heat ? `agent|${o.lane}` : o.place;
    if (key !== pinnedKey || worldT() !== pinnedT) {
      pinnedKey = key; pinnedT = worldT();
      if (heat) showHeat(px, py, key); else showCard(key, px, py);
    } else if (card.style.display === "block") placeCard(px, py);
  }
  function unpinCard() { pinAt = null; if (pinnedKey !== null) { pinnedKey = pinnedT = null; card.style.display = "none"; } }

  function placeFor(w, idx) {
    if (w.at.room === "floor") return spots[w.at.thing];
    if (w.at.room === "sleep") return spots["bed:" + (w.at.bed != null ? w.at.bed : idx.sleep++)];
    return spots["cafe:0"];
  }
  function poseFor(w, o) {
    // (its radio isn't queued: the frame draws it the moment it's up, and drops it the moment it's down)
    // (layout `poseOf`: thinking, a named character by its own think row and a generic one by its look's; else its place's)
    return poseOf(w, !!o.own, meta.act_have || {}, TALK_ROWS);
  }

  // EVERY ACTION PLAYS IN FULL, IN ORDER (JJ: "the animations for the actions ... their duration makes
  // sense so that they all get to play" · "always queue the animations. So the animations for every
  // action that the agents are doing always play sequentially"): a new pose waits in the agent's queue until
  // the one showing has played a whole cycle (and at least POSE_MIN_S); the frame loop advances it. Before
  // it, the recorded frames showed an agent flipping between radio_listen and hammer every second or two.
  const POSE_MIN_S = 1.2, POSE_Q_MAX = 4;
  const poseHold = (p) => Math.max(POSE_MIN_S, 4 / (FPS[p] || FPS.fix));
  function queuePose(o, p) {
    const nowS = clock.now();
    if (o.pose == null) { o.pose = p; o.poseT = nowS; o.poseQ = []; return; }
    o.poseQ = o.poseQ || [];
    const last = o.poseQ.length ? o.poseQ[o.poseQ.length - 1] : o.pose;
    if (p === last) return;
    o.poseQ.push(p);
    if (o.poseQ.length > POSE_Q_MAX) o.poseQ.splice(0, o.poseQ.length - POSE_Q_MAX);
  }
  /** A worker's body, tag and icon off the scene, and the worker forgotten (a gone agent's, or one whose face changed). */
  function dropWorker(lane, o) {
    drop(scene, o.mesh); drop(scene, o.tag.m); drop(scene, o.icon); drop(scene, o.blanket); labels.splice(labels.indexOf(o.tag), 1); workers.delete(lane);
  }
  function ensureWorker(w) {
    let o = workers.get(w.lane);
    // THE CHARACTER IT IS DRAWN AS (./world.ts characterOf): its own name, or the face the world gave it (src/server/faces.ts).
    // A face that changed (its owner came, or one came free for a generic worker) is another body: the old one goes as a
    // gone agent's does, and it is made again where it stands
    // (a sub-agent's copy is its parent's character: ./world.ts characterOf)
    const art = characterOf(w);
    if (o && o.art !== art) { dropWorker(w.lane, o); o = undefined; }
    if (!o) {
      const own = T[`c-${art}`], ownMove = T[`cm-${art}`];   // (o.own, below: drawn as its character)
      // (its own run still loading: none yet, so it moves in its own stand frame rather than in someone else's run; failed to
      // load, the generic run, as before)
      const still = own || looks[w.look] || looks.a, move = own ? (ownMove === undefined ? null : ownMove || moves[w.look] || null) : moves[w.look] || null;
      const mat = workerMaterial(still, w.color, !own);
      mat.uniforms.uRep.value.set(1 / 4, 1 / NR);
      // OVER EVERY MACHINE AND FLOOR LABEL (JJ: "the agents should always draw on top of the labels
      // of the machines and the floors. Never behind."): labels are renderOrder 10, tags and icons above this
      mat.depthTest = false;
      const mesh = new THREE.Mesh(UNIT_PLANE, mat); mesh.position.z = 3; mesh.renderOrder = COLONY_ORDER.agent; scene.add(mesh);
      // A COPY HAS NO NAME TAG: its plate is a small chip of its tool's name, drawn as a name plate is
      const tag = w.copy ? addLabel(w.copy.tool || "…", w.color, COPY_CHIP, true, false) : addLabel(w.lane, w.color, TAG_BASE, true, true); tag.lane = w.lane;
      // (the world says whether it shows without a hover: a copy's tool does, always)
      tag.pinned = !!(w.copy && w.copy.pinned);
      // (both sides: a speech bubble is mirrored by a negative scale for a speaker facing left)
      const icon = quad(icon_("handup"), 40, 40, 8, { side: THREE.DoubleSide }); icon.material.depthTest = false; icon.renderOrder = COLONY_ORDER.hand; scene.add(icon);
      o = { lane: w.lane, art, look: w.look, color: w.color, mesh, mat, tag, icon, iconKind: "handup", x: null, y: null, floor: 0, path: [], t0: phaseOf(w.lane, clock.shot),
            still, move, own: !!own, acts: (own && T[`ca-${art}`]) || null, copy: w.copy || null, toolText: w.copy ? w.copy.tool || "…" : null,
            have: actsHave(art, meta) };
      workers.set(w.lane, o);
    }
    return o;
  }

  function apply() {
    // a floor stays where it is while its repo is in the building; a new one takes the top of the free ones
    const names = (model.floors || []).map((f) => f.key);
    const next = floorOrder(order, names);
    const moved = next.length !== order.length + 0 || next.some((k, i) => order[i] !== k);
    const was = { order, ladder: LADDER_X };
    if (moved) order = [...new Set(next)];
    for (const k of Object.keys(slots)) if (!names.includes(k)) delete slots[k];
    const inUse = new Set((model.workers || []).flatMap((w) => (w.at.room === "floor" ? [w.at.thing] : [])));
    const slotsWas = Object.fromEntries(Object.entries(slots).map(([k, s]) => [k, [...s]]));
    for (const f of model.floors || []) slots[f.key] = assignSlots(slots[f.key] || [], f.things.map((t) => t.key), inUse, BAND);
    const want = widthsFor(model);
    widths = want;
    if (moved || wingFor(want) !== laidOut) {
      layoutRooms(widths);
      const kept = pendingCamera && names.length;   // a new build reopens where the viewer was, moved or not: the opening floors may have changed since
      if (kept) applyPending();
      // THE FLOORS MOVED, AND THEY CARRY WHOEVER IS ON THEM (JJ: "Like if it teleports"): an agent and its whole
      // trip stay where they are on their floor, wherever that floor now is. Starting them over at their spot was the jump.
      const keep = (p) => p && carry(p, was.order, order, was.ladder, LADDER_X, STEP, (f) => rooms[order[f]].w - 40);
      for (const o of workers.values()) {
        if (o.x == null) continue;
        Object.assign(o, keep({ x: o.x, y: o.y, floor: o.floor }));
        o.path = o.path.map((p) => ({ ...p, ...keep(p) }));
        o.goal = keep(o.goal); o.pending = keep(o.pending);
      }
      // (and every worm's stamps with them, ./worm.ts move)
      worms.move((s) => keep(s));
      if (!userMoved && !kept) fit();
    }
    if (pendingCamera && names.length) applyPending();
    build();
    // A REARRANGE SHIFTS AT ONCE, ANYONE AT A MOVED STATION WITH IT (JJ: "This should just shift immediately.
    // I don't like that walking."): each station's shift is its new slot's x against its old slot's, both on today's
    // layout, so a re-lay (carried above) is never counted twice; whoever's place is that station goes with it
    for (const [fk, was] of Object.entries(slotsWas)) {
      if (!rooms[fk] || !slots[fk]) continue;
      for (const [o, s] of rearranged(workers.values(), rooms[fk].floor, was, slots[fk], (sl) => slotXs(sl, STATIONS))) Object.assign(o, s);
      // (and each stamp stood at a moved station with it, ./worm.ts stationShift)
      worms.move(stationShift(rooms[fk].floor, slotXs(was, STATIONS), slotXs(slots[fk], STATIONS)));
    }
    const idx = { sleep: 0, cafe: 0, loose: {} }, seen = new Set(), here = {}, asideN = {};
    // (an agent whose own art is still loading isn't drawn yet: never as somebody else)
    for (const w of model.workers) wantArt(characterOf(w), w.at.room !== "sleep");
    // (every agent the world has is placed, drawn yet or not: its seat is the world's order, never its art's load order)
    const all = model.workers.map((w) => [w, placeFor(w, idx)]);
    const placed = all.filter(([w]) => book.drawable(w));
    if (placed.length) mark("agent");   // (a cold boot's first agent placed, ./marks.ts)
    if (placed.length) anyoneDrawn = true;   // (and the picture record may start, `drawnYet`)
    if (placed.length && !firstDrawn) { firstDrawn = true; for (const w of model.workers) wantArt(characterOf(w), w.at.room !== "sleep"); restDue(); }
    for (const [w, sp] of all) if (sp) (here[`${sp.x},${sp.y}`] = here[`${sp.x},${sp.y}`] || []).push(w.lane);
    keepSeats(seats, here);
    // (`place`: the place the model gives it, for the checks: a station's key, `bed:<n>` or `cafe`)
    for (const [w] of placed) ensureWorker(w).place = w.at.room === "floor" ? w.at.thing : w.at.room === "sleep" ? `bed:${w.at.bed}` : "cafe";
    // (its body measured now, while nothing it does is timed, so no meeting waits on the pixel reads; a sleeper meets nobody)
    for (const [w] of placed) if (w.at.room !== "sleep") bodyHalf(workers.get(w.lane));
    // ITS CONTEXT WINDOW, BESIDE ITS NAME (spec 004 FR3; JJ: "it has to be with the agent's colour ... that bar
    // is going to be encased in something, that's how I'll determine how full it is"): unknown is the empty frame
    // (a copy's chip has no bar: the context is its parent's to show; it says the tool of the moment instead)
    for (const [w] of placed) {
      const o = workers.get(w.lane);
      if (!o.copy) { setBar(o.tag, [{ color: o.color, f: w.context ?? 0 }]); continue; }
      const tool = (w.copy && w.copy.tool) || "…";
      if (tool !== o.toolText) { setLines(o.tag, fitLines(tool, ONE_LINE)); o.toolText = tool; }
    }
    // (the label cache sized by the plates now on screen, every station's and agent's made: ./tex-cache.ts capFor)
    _labelCache.setCap(capFor(_labelsHeld().size));
    // A BRIEF IS A MEETING (JJ:"whenever agents communicate with each other, should that be
    // drawn as agents talking to each other rather than going to a machine" · "They should walk to a center
    // meeting point, that's in a room nearby, and just talk to each other" · "in front of each other"): the
    // two walk to the floor halfway between where they'd be, just inside the wing's door on their side of the
    // ladder (the bunks' floor is passed over: it's where they sleep), and stand a tag apart, facing.
    // THE ONE BRIEFING WALKS TO THE ONE BRIEFED (JJ, replacing the meeting point: "the agent that is
    // going to brief the other walks towards that agent, so that they don't have to chase each other. So the
    // agent that is going to be briefed just stays where they are"): the recipient keeps its place; the sender
    // walks to stand beside it, a tag apart, on the side it comes from (the ladder's, from another floor), and
    // when it arrives the recipient turns to face it. They talk, then the sender goes back.
    // Everyone but the walkers moves first, so the host's trip is known before its meeting's spot is chosen.
    // A WALKER THE USER SPEAKS TO STAYS AT ITS MEETING'S SPOT (`beside`, the world's: JJ, "pull it to their ear to
    // listen, wherever they are"; "there's no need to run somewhere"): the same spot, kept, radio to its ear,
    // its host free of the meeting
    const meetAt = {}, hostAt = {}, byLane = new Map(placed.map((p) => [p[0].lane, p]));
    const walks = (w) => (!!w.meet && w.meet.side === 0) || !!w.beside;
    const fixedBefore = fixedMeetings(meetFixed);
    for (const [w, sp0] of placed) if (!walks(w)) stand(w, sp0, null);
    const meeting = new Set();
    for (const [w, sp] of placed) {
      if (!walks(w) || !sp) continue;
      const other = byLane.get(w.meet ? w.meet.with : w.beside);
      if (!other || !other[1] || (w.meet && (!other[0].meet || other[0].meet.with !== w.lane))) continue;
      const [b, sb] = other, host = workers.get(b.lane), key = `${w.lane}|${b.lane}`;
      meeting.add(key);
      const mt = meetingSpot(meetFixed, key, !!host && (host.path.length > 0 || !!host.pending), () => {
        // where the recipient actually stands (its seat at a shared machine), else its spot
        const hx = host && host.goal && host.goal.floor === sb.floor ? host.goal.x : sb.x, hy = sb.cot ? floorY(sb.floor) - 6 : sb.y;
        // CLOSE, FACE TO FACE, ALWAYS ADJACENT (JJ; "they shouldn't be doing it on top of other agents";
        // "even more"): the walker stands right beside its host, their visible bodies nearly touching (`pairGap`);
        // anyone else in the way steps aside (`aside`, the cafe's `queueX`), so nobody is ever between them
        const gap = pairGap(workers.get(w.lane), host);
        let from = sp.floor === sb.floor ? Math.sign(sp.x - hx) || 1 : side(hx) < 0 ? 1 : -1;
        // ON THE OPEN SIDE (from an audit: the briefer squeezed in at a shared machine): of the two sides,
        // the one clear of anyone else standing on that floor (whoever shares its station steps aside), the approach first
        const mates = seats[`${sb.x},${sb.y}`] || [];
        const others = [...workers.values()].filter((o) => o.lane !== w.lane && o.lane !== b.lane && !mates.includes(o.lane) && o.goal && o.goal.floor === sb.floor).map((o) => o.goal.x);
        const room = (x) => Math.min(Infinity, ...others.map((ox) => Math.abs(ox - x)));
        // ...in the recipient's own wing, clear of its door and inside its far wall (one tried at first went across the
        // ladder into the other wing's doorway)
        const inWing = (x) => side(x) === side(hx) && Math.abs(x - LADDER_X) > SHAFT_W / 2 + WALL + DOOR_HALF * 2 + 40
                              && Math.abs(x - LADDER_X) < SHAFT_W / 2 + rooms[order[sb.floor]].w - 80;
        const sides = [from, -from].filter((s) => inWing(hx + s * gap));
        from = sides.find((s) => room(hx + s * gap) >= AWAY) ?? sides[0] ?? from;
        return { x: hx + from * gap, y: hy, floor: sb.floor, face: -from, side: 0, t0: w.meet ? w.meet.t0 : 0, with: b.lane, hx };
      });
      if (!mt) continue;   // the host is still on its way: for now the walker just carries on
      // (the spot is fixed for the meeting; whose turn it is, the world's newest; beside it, no one's)
      mt.talks = w.meet ? w.meet.talks : false;
      meetAt[w.lane] = mt;
      if (w.meet) hostAt[b.lane] = { side: 1, t0: mt.t0, with: w.lane, host: true, talks: b.meet.talks };
    }
    for (const key of meetFixed.keys()) if (!meeting.has(key)) meetFixed.delete(key);
    // A MEETING FIXED OR ENDED THIS UPDATE MOVES WHOEVER IT PASSES OVER: everyone but the walkers was laid before the
    // meetings were fixed (the host's own trip comes first), so on a meeting's first update the cafe queue had none to
    // pass over and stood in it until the next. Laid again now, from a fresh count of who has stepped aside (`asideN`).
    if (meetingsChanged(fixedBefore, fixedMeetings(meetFixed))) {
      for (const k of Object.keys(asideN)) delete asideN[k];
      for (const [w, sp0] of placed) if (!walks(w)) stand(w, sp0, null);
    }
    for (const [w, sp0] of placed) if (walks(w)) stand(w, sp0, meetAt[w.lane] || null);
    for (const [w] of placed) if (!walks(w)) workers.get(w.lane).meet = hostAt[w.lane] || null;
    for (const [lane, o] of workers) if (!seen.has(lane)) { dropWorker(lane, o); worms.forget(lane); }
    // the new labels are placed now, not at the next frame: until then they all sat at the origin, and a
    // snapshot in between read them as a stack of overlapping tiny labels (the harness, flaky)
    if (bounds) placeLabels();
    // NOT ON TOP OF A MEETING, NOR BETWEEN ITS TWO (JJ: "Bellatrix is in the middle. So their conversation
    // doesn't make sense"): anyone else whose place falls within the widest body (AWAY) of the pair steps out past its
    // nearer end, the next one a body further. Read off the meetings already fixed, so it holds still
    function spans(floor, lane) {
      return [...meetFixed].filter(([key, m]) => m && m.floor === floor && m.hx != null && !key.split("|").includes(lane))
        .map(([key, m]) => ({ key, lo: Math.min(m.hx, m.x) - AWAY, hi: Math.max(m.hx, m.x) + AWAY }));
    }
    function aside(lane, x, floor) {
      for (const { key, lo, hi } of spans(floor, lane)) {
        if (x <= lo || x >= hi) continue;
        const s = x < (lo + hi) / 2 ? -1 : 1, k = (asideN[key + s] = (asideN[key + s] ?? -1) + 1);
        return s < 0 ? lo - k * AWAY : hi + k * AWAY;
      }
      return x;
    }
    // one agent's place this update: `mt`, its meeting spot if it's walking to one
    function stand(w, sp0, mt) {
      const o = workers.get(w.lane);
      if (!sp0) return;
      o.meet = mt;
      const sp = mt ? { x: mt.x, y: mt.y, floor: mt.floor, face: mt.face } : sp0;
      if (mt) {
        o.radio = w.radio || null;
        o.pose = "stand"; o.poseQ = []; o.face = mt.face; o.waiting = !!w.waiting; o.cot = false; o.tagY = null; o.tier = 0;
        // (its walk there timed by the world, as any move)
        const want = { x: mt.x, y: mt.y, floor: mt.floor, arriveAt: w.arriveAt ?? null };
        const moved = !o.goal || Math.abs(o.goal.x - mt.x) > 1 || o.goal.floor !== mt.floor;
        if (o.x == null) { o.x = mt.x; o.y = mt.y; o.floor = mt.floor; o.path = []; o.goal = want; }
        else if (o.path.length) waitFor(o, moved ? want : null, "meeting");
        else if (moved) setOff(o, want, "meeting");
        if (o.iconKind !== "talk") { o.icon.material.map = icon_("talk"); o.iconKind = "talk"; }
        o.icon.visible = false;   // the frame shows it beside whoever is talking
        seen.add(w.lane);
        return;
      }
      // MORE THAN ONE AT A MACHINE, spread across its front, not on top of each other (JJ: "a bunch
      // [of agents] crumpled on top of each other"): centre, then right, left, ...
      const key = `${sp.x},${sp.y}`, k = seats[key].indexOf(w.lane);
      const P = sp.queue || SHARE_STEP;
      const off = sp.queue ? k * P : sp.front ? (k === 0 ? 0 : (k % 2 ? 1 : -1) * Math.ceil(k / 2) * P) : -k * 70;
      // the cafeteria's queue fills right then left of the ladder, outward (seat k: side k%2, place k>>1)
      // (passing over any meeting held in the cafe, as `aside` does at a station)
      const qx = sp.both != null ? (k % 2 === 0 ? queueX(k >> 1, sp.x, P, 1, spans(sp.floor, w.lane)) : queueX(k >> 1, sp.both, P, -1, spans(sp.floor, w.lane))) : null;
      // a generic sleeper's frame brings its own cot, so it sits lower on the mattress by the cot's height
      const tx = sp.cot ? sp.x : qx != null ? qx : w.meet ? sp.x + off : aside(w.lane, sp.x + off, sp.floor), ty = sp.y;
      // in the cafeteria, neighbours face each other in pairs
      const face = sp.queue && sp.queue > 0 ? ((k >> 1) % 2 ? -1 : 1) : sp.face;
      queuePose(o, poseFor(w, o)); o.face = face; o.waiting = !!w.waiting; o.cot = !!sp.cot; o.tagY = sp.tagY; o.tier = sp.tier || 0;
      o.radio = w.radio || null;
      const want = { x: tx, y: ty, floor: sp.floor, arriveAt: w.arriveAt ?? null };
      const moved = !o.goal || Math.abs(o.goal.x - tx) > 1 || Math.abs(o.goal.y - ty) > 1 || o.goal.floor !== sp.floor;
      // (the same place, hurried: the user's clip came up while it was on the way, and the world has it there sooner)
      if (!moved && o.path.length && o.arriveAt != null && w.arriveAt != null && w.arriveAt < o.arriveAt) { o.arriveAt = w.arriveAt; o.pace = null; }
      // (placed there at first sight, it is there as much as one that walked there: a step to another seat at that place is
      // the page's own seating, as after an arrival; without it, the cafe's queue passing over a meeting read
      // as two walks 185 s late, timed by an `arrive` of the first world's)
      if (o.x == null) { o.x = tx; o.y = ty; o.floor = sp.floor; o.path = []; o.goal = want; o.arrPlace = o.place; }
      // A MOVE UNDER WAY IS FINISHED FIRST (JJ:"if the status changes, then the agent that was
      // halfway through goes back"): a new place waits until it arrives, then it sets off again
      else if (o.path.length) waitFor(o, moved ? want : null, "target");
      else if (moved) setOff(o, want, "target");
      // ...and A BUBBLE OVER THE LEAD WHILE IT TALKS TO THE USER ON THE RADIO (JJ: "when you speak to me using
      // the radio, I would like the speech bubble to be on top of you"), for as long as its clip plays
      const kind = w.waiting ? "handup" : (o.pose === "sleep" ? "sleep" : w.radio === "talk" ? "talk" : null);
      if (kind && o.iconKind !== kind) { o.icon.material.map = icon_(kind); o.iconKind = kind; }
      o.icon.visible = !!kind;
      seen.add(w.lane);
    }
    if (placed.length) mark("applied");   // (a cold boot's first placing done: the thread free to draw it, ./marks.ts)
  }
  // EVERY CHANGE OF DESTINATION, WITH ITS CAUSE (JJ: "It goes to multiple places but then turns around"): kept
  // here, and sent with the frames, so a walk questioned can be read back
  const RETARGET_KEEP = 300;
  let retargets = [], arrivals = [];
  function logRetarget(o, cause, want) {
    retargets.push({ t: Date.now() / 1000, lane: o.lane, cause, from: order[o.floor], to: order[want.floor], x: Math.round(want.x - LADDER_X), walking: o.path.length > 0 });
    if (retargets.length > RETARGET_KEEP) retargets.shift();
  }
  function setOff(o, want, cause) {
    logRetarget(o, cause, want); o.path = route(o, want); o.goal = want; o.pending = null; o.pace = null;
    // a time already up (a walk the world timed long ago, set off now: back from a meeting's spot, or after a walk before
    // it ran late) is no time to keep: its own run
    // (a leg that waited behind another walk never gets the grace below: it sets off as its time runs out by construction, and
    // hurried then it speeds up at the end of what reads as one walk, JJ; 3 of 10 runs, 1.27-1.29x)
    o.arriveAt = want.arriveAt != null && want.arriveAt > clock.now() + (cause === "arrived" ? TIME_UP_S : -JUST_UP_S) ? want.arriveAt : null;
    // (the way and the time the world gave it, for a check to hold the two against each other)
    const r = retargets[retargets.length - 1];
    if (r) { r.len = Math.round(pathLeft(o)); r.secs = o.arriveAt != null ? +(o.arriveAt - clock.now()).toFixed(2) : null; }
    o.setAt = clock.now(); o.setLen = Math.round(pathLeft(o)); o.setCause = cause; o.setReseat = !o.meet && o.arrPlace != null && o.arrPlace === o.place;
    // THE PLACE THIS WALK IS FOR, kept for its arrival: `o.place` is the world's newest, which a walk queued behind this one has
    // already moved on, so an arrival that took it read the next walk as a reseat and the check skipped it (a
    // walk 4.1 s late was hidden that way)
    o.forPlace = o.meet ? null : o.place;
  }
  // the length of the way it has left to go
  function pathLeft(o) { return wayOf(o, o.path); }
  function wayOf(from, path) {
    let n = 0, x = from.x, y = from.y;
    for (const p of path) { n += Math.hypot(p.x - x, p.y - y); x = p.x; y = p.y; }
    return n;
  }
  function waitFor(o, want, cause) {
    const same = (a, b) => a === b || (a && b && a.x === b.x && a.y === b.y && a.floor === b.floor);
    if (want && !same(want, o.pending)) logRetarget(o, `${cause}:queued`, want);
    o.pending = want;
  }
  // A run: along this floor to its door, out to the ladder beside it, up or down, and in through the next
  // room's door.
  // ONLY ALONG FLOORS AND THE LADDER, never through the air (JJ:"the paths that the agents follow
  // is weird, because I sometimes see them flying"). Every leg is horizontal or vertical: off a bunk
  // straight down to the floor, along it, up the ladder, and up into a bunk at the end. A new goal that
  // lands mid-climb carries on along the ladder, rather than cutting across to a door from mid-air.
  function route(o, want) {
    const p = [], fy = floorY(o.floor), wy = floorY(want.floor);
    const door = (x) => (side(x) < 0 ? DOOR_L : DOOR_R);     // each wing's own door onto the shaft
    const onLadder = Math.abs(o.x - LADDER_X) < 2 && Math.abs(o.y - fy) > 2;
    if (onLadder) {
      p.push({ x: LADDER_X, y: wy, floor: want.floor, climb: true });
      p.push({ x: door(want.x), y: wy, floor: want.floor });
    } else {
      if (Math.abs(o.y - fy) > 1) p.push({ x: o.x, y: fy, floor: o.floor });   // down off a bunk
      if (o.floor !== want.floor) {
        p.push({ x: door(o.x), y: fy, floor: o.floor });
        p.push({ x: LADDER_X, y: fy, floor: o.floor });
        p.push({ x: LADDER_X, y: wy, floor: want.floor, climb: true });
        p.push({ x: door(want.x), y: wy, floor: want.floor });
      } else if (side(o.x) !== side(want.x)) {
        // the other wing of the same floor: out through this door, across the shaft, in through that one
        p.push({ x: door(o.x), y: fy, floor: o.floor });
        p.push({ x: door(want.x), y: fy, floor: o.floor });
      }
    }
    if (Math.abs(want.y - wy) > 1) p.push({ x: want.x, y: wy, floor: want.floor });   // under the bunk, then up
    p.push({ x: want.x, y: want.y, floor: want.floor });
    return p;
  }

  // ---- the camera: fit, pan, zoom, pinch ----
  let view = { cx: 0, cy: 0, k: 1 }, CWpx = 1, CHpx = 1, userMoved = false;
  // THE FLOORS FIT INSIDE THE GLASS (./insets.ts; JJ): where Command Bridge's glass lies over this frame,
  // posted by it (`setInsets`), the avatar bar's height (`setBar`) and the icon panel's (`placePanel`); the fit works in the
  // clear rectangle they leave, or the whole frame (`fullFit`, ./insets.ts fitRect; JJ). THE PAGE OPENS ON THE WHOLE
  // FRAME (JJ:"the default zoom that just happens automatically ... zooms it out a little bit. I would like it
  // to be the same zoom as the double click."); a double click switches to the glass's fit and back
  let insets = NO_INSETS, barH = 0, panelH = 0, fullFit = true;
  placePanel();
  const clear = () => fitRect(fullFit, CWpx, CHpx, insets, barH, panelH);
  const fitK = () => Math.min(CWpx / (bounds.x1 - bounds.x0), CHpx / (bounds.y1 - bounds.y0));
  const minPx = () => (CWpx < 600 ? 15 : 20);   // a label's smallest line height on screen
  // ON A NARROW SCREEN, FIT THE HEIGHT, centred on the ladder (a phone, in `frames`): fitting the
  // whole width put a ~3800-unit building into ~370 px, where every label's readable minimum is several
  // times its size and they piled out through the roof. The viewer pans sideways to the wings instead.
  const narrow = () => clear().w / clear().h < 1.2;
  const viewK = () => { const c = clear(); return narrow() ? Math.min(c.h / (bounds.y1 - bounds.y0), c.w / (2 * MIN_WING))
    : Math.min(c.w / (bounds.x1 - bounds.x0), c.h / ((shownFloors() - 1) * STEP + RH + framed(widths).pad)); };
  // THE VIEW OPENS WHERE NAMES CAN BE READ (a review, a tab at 1600 x 900: 0 of 89 station names at 19 floors, and
  // in-use commands always get a floor, so a cap can't hold it): every floor stands at least FLOOR_MIN_PX tall, on the
  // run of floors with the most agents at work. A drag reaches the rest, and the wheel still zooms out to all of them.
  function openOn(k) {
    const ch = clear().h;
    const shown = Math.min(order.length, 1 + Math.floor((ch / k - RH - framed(widths).pad) / STEP + 1e-6));
    const active = order.map((key) => (model.workers || []).filter((w) => w.at.room === "floor" && w.at.floor === key).length);
    const top = startFloor(active, shown), hh = ch / 2 / k, cy = -top * STEP - ((shown - 1) * STEP + RH) / 2;
    return shown < order.length ? Math.max(bounds.y0 + hh, Math.min(bounds.y1 - hh, cy)) : cy;
  }
  function fit() {
    const k = viewK();
    // (the building's point the fit centres on, put at the clear rectangle's centre, not the frame's: viewCentre)
    const c = viewCentre(narrow() ? LADDER_X : (bounds.x0 + bounds.x1) / 2, narrow() ? (bounds.y0 + bounds.y1) / 2 : openOn(k), k, CWpx, CHpx, clear());
    view = { cx: c.cx, cy: c.cy, k };
    userMoved = false;
    // (the view as the fit left it, kept inside the building as applyCam keeps it: a double click asks whether the viewer has moved
    // off it, ./insets.ts viewMoved)
    fitted = { cx: Math.max(bounds.x0, Math.min(bounds.x1, c.cx)), cy: Math.max(bounds.y0, Math.min(bounds.y1, c.cy)), k };
  }
  let fitted = { cx: 0, cy: 0, k: 1 };
  /** The glass over the frame, or the avatar bar's height, changed: an unmoved view fits again inside what's left. */
  function glassChanged() {
    if (!userMoved) fit();
    if (isReady) apply();
  }
  function applyCam() {
    // THE CAMERA NEVER LEAVES THE BUILDING (JJ: "the colony is failing to render"): `frames` showed
    // the page 1 px wide for a minute, the fit shrunk to match, and the next wheel event jumped from that scale
    // to a normal one, throwing the view 127,000 px away with nothing to bring it back
    view.cx = Math.max(bounds.x0, Math.min(bounds.x1, view.cx));
    view.cy = Math.max(bounds.y0, Math.min(bounds.y1, view.cy));
    const hw = CWpx / 2 / view.k, hh = CHpx / 2 / view.k;
    camera.left = view.cx - hw; camera.right = view.cx + hw; camera.top = view.cy + hh; camera.bottom = view.cy - hh;
    camera.updateProjectionMatrix();
  }
  let pendingCamera = null;
  // (with the fit it was judged against and which fit, so a double click after a new build reads it as before: ./insets.ts
  // restoredCamera)
  function applyPending() {
    const c = restoredCamera(pendingCamera, fitted);
    view = c.view; userMoved = c.moved; followLane = c.follow; fitted = c.fitted; fullFit = c.full; pendingCamera = null;
  }
  const pts = new Map(); let pinch0 = null;
  const el = renderer.domElement;
  const toWorld = (px, py) => { const r = el.getBoundingClientRect(); return { x: view.cx + (px - r.left - CWpx / 2) / view.k, y: view.cy - (py - r.top - CHpx / 2) / view.k }; };
  let tap0 = null, hoverLane = null, hoverThing = null, followLane = null;
  // the named station under the pointer: its sprite, or the space above it where its plate goes
  function thingAt(px, py) {
    const p = toWorld(px, py);
    for (const [key, s] of Object.entries(spots)) {
      if (s.label && Math.abs(p.x - s.x) < s.span / 2 && p.y > s.y && p.y < floorTop[s.floor] - CEIL_IN) return key;
    }
    return null;
  }
  const hoverAt = (px, py) => { hoverLane = agentAt(px, py); hoverThing = thingAt(px, py); };
  // the agent under the pointer (its drawn body), for its name on hover
  function agentAt(px, py) {
    const p = toWorld(px, py);
    let best = null, bd = Infinity;
    for (const o of workers.values()) {
      if (o.x == null) continue;
      const sleeping = o.pose === "sleep" && !o.path.length;
      // (a copy's body is the world's size of it: `copy.scale`)
      const k = o.copy ? o.copy.scale : 1;
      const cx = o.x, cy = o.y + (sleeping ? 30 : CH * 0.45 * k), hw = CW * 0.4 * k, hh = sleeping ? 34 : CH * 0.48 * k;
      const dx = Math.abs(p.x - cx), dy = Math.abs(p.y - cy);
      if (dx < hw && dy < hh && dx + dy < bd) { bd = dx + dy; best = o.lane; }
    }
    return best;
  }
  // (a held heat card stays as it is while the pointer moves, and when it leaves the canvas for the card itself)
  el.addEventListener("pointermove", (e) => { if (!pts.size && e.pointerType !== "touch") { hoverAt(e.clientX, e.clientY); if (!hold.id) showCard(hoverThing, e.clientX, e.clientY); } });
  el.addEventListener("pointerleave", () => { hoverLane = hoverThing = null; if (!hold.id) card.style.display = "none"; });
  el.addEventListener("pointerdown", (e) => {
    el.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); el.style.cursor = "grabbing";
    tap0 = pts.size === 1 ? { x: e.clientX, y: e.clientY, t: performance.now() } : null;
  });
  el.addEventListener("pointerup", (e) => {
    if (tap0 && Math.hypot(e.clientX - tap0.x, e.clientY - tap0.y) < 10 && performance.now() - tap0.t < 500) {
      reveal(e.clientX, e.clientY);
      // TAP AN AGENT TO FOLLOW IT (JJ: "a way to follow an agent with the camera ... when I tap
      // you, to follow you, so that the camera at the current zoom level follows you"): the camera keeps it
      // centred at this zoom, its name showing; a tap on empty space, or a drag, lets go
      // (a tap on a sub-agent's copy follows the lane the world names for it, its parent's: `clickLane`)
      const tapped = agentAt(e.clientX, e.clientY);
      followLane = tapped ? clickLane(workers.get(tapped)) : null;
      if (followLane) userMoved = true;
      // (and the one tapped reacts, a copy itself and not its parent: ./poke.ts)
      if (tapped) { const o = workers.get(tapped); o.poked = pokedAt(o.poked ?? null, clock.now(), reducedMotion()); }
      // (on overlay 7 the same tap holds a hot agent's card, or lets a held one go: holdHeat. Never on a page made to be
      // shown, whose server has no bucket to open)
      if (heatView(overlay, model.heat).tip && !staged) holdHeat(e.clientX, e.clientY);
    }
    tap0 = null;
  });
  // a tap reveals every label whose thing is within REVEAL_PX of it on screen: an agent's tag by its body,
  // a machine's label by the machine under it, a floor's plate by its floor
  function reveal(px, py) {
    const p = toWorld(px, py), r = REVEAL_PX / view.k, until = performance.now() + REVEAL_S * 1000;
    for (const l of labels) {
      const o = l.worker ? [...workers.values()].find((w) => w.tag === l) : null;
      const ax = o ? o.x : l.plate ? p.x : l.bx, ay = o ? o.y + CH * 0.45 : l.plate ? l.by : l.by - 120;
      const near = l.plate ? Math.abs(p.y - (l.by - 120)) < 140 : Math.hypot(p.x - ax, p.y - ay) < r;
      if (near) l.revealUntil = until;
    }
  }
  el.addEventListener("pointermove", (e) => {
    if (!pts.has(e.pointerId)) return;
    const prev = pts.get(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) {
      const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
      view.cx -= dx / view.k; view.cy += dy / view.k; userMoved = true;
      if (tap0 && Math.hypot(e.clientX - tap0.x, e.clientY - tap0.y) >= 10) followLane = null;   // a drag lets go
    }
    else if (pts.size === 2) {
      const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch0) zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, d / pinch0);
      pinch0 = d;
    }
  });
  const up = (e) => { pts.delete(e.pointerId); if (pts.size < 2) pinch0 = null; if (!pts.size) el.style.cursor = "grab"; };
  el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
  function zoomAt(px, py, f) {
    const before = toWorld(px, py);
    view.k = Math.max(fitK() * 0.7, Math.min(fitK() * MAX_ZOOM, view.k * f));
    const after = toWorld(px, py); view.cx += before.x - after.x; view.cy += before.y - after.y; userMoved = true;
  }
  el.addEventListener("wheel", (e) => { e.preventDefault(); zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
  // a double tap on an agent follows it (the taps did); on empty space it fits the building again (./insets.ts
  // nextFit): back to the whole page, edge to edge under the glass, where the page opens (JJ),
  // once the viewer has panned or zoomed; from an untouched fit, the other one, the glass's inside the bars; an unmoved view keeps the fit it has as the glass moves
  el.addEventListener("dblclick", (e) => { if (!agentAt(e.clientX, e.clientY)) { followLane = null; fullFit = nextFit(fullFit, viewMoved(fitted, view)); fit(); } });

  function resize() {
    const r = container.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) return;   // collapsed or hidden: nothing to fit, the view waits as it is
    CWpx = r.width; CHpx = r.height;
    placePanel();   // (a phone's icons are smaller: web/index.html)
    renderer.setSize(CWpx, CHpx, false);
    if (!userMoved || view.k < fitK() * 0.7) fit();
    if (isReady) apply();
  }
  // (a resize of the page's box alone, the window unchanged, as when it sits in another page's panel: drawn at once)
  const ro = new ResizeObserver(() => { resize(); wake(); }); ro.observe(container);
  layoutRooms(widths);
  resize();

  // LABELS: readable at any zoom (never under MIN_PX on screen).
  // AN AGENT'S TAG NEVER MOVES OFF ITS HEAD (JJ: "the agent names, the tags, to follow the agents
  // closely, and always be on top of them at the same distance ... you move the labels around whenever I
  // guess they are going to collide with other labels, but that shouldn't happen. The agent labels should
  // always be on top of other labels."): it sits at its base every frame, drawn over every other label.
  // ...AND NO LABEL GROWS PAST ITS ROOM (the same phone frame): enlargement is capped, an agent's tag at
  // TAG_GROW and a floor's at LABEL_GROW; a floor plate too small to read at that cap is hidden until the viewer zooms in.
  let tagsNow = [];   // the tags drawn this frame over agents standing still, as plates (`clearOfTags`)
  /** A station's name plate `m`, `w` by `h` as its mesh and `tall` as seen, stood on `foot`, clear of the tags there. */
  function standName(m, x, foot, w, h, frac, tall, ceil, line, z) {
    const at = clearOfTags({ x, w: w * frac, y0: foot, y1: foot + tall }, tagsNow, ceil, Math.min(1, STATION_MIN_PX / (line * view.k)));
    m.visible = true; m.scale.set(w * at.k, h * at.k, 1); m.position.set(x, at.y0 + (tall * at.k) / 2, z);
  }
  function placeLabels() {
    const MIN_PX = minPx(), plateEnd = {}, plateEndRight = {};
    // (this frame's names only: a plate hidden now leaves no end behind for the total to stand against)
    nameRight = {}; nameLeft = {};
    tagsNow = [];
    // WHO WORKS AT A STATION NOW, AND WHERE (JJ: "Whenever an agent is working on a station ... the agent label and the
    // station label should be visible"): their tags and their stations' names show, by layout's workedAt and the station
    // each agent stands at (standsAt, as for the followed one)
    const worked = workedAt((model?.floors || []).flatMap((fl) => fl.things),
      [...workers.values()].map((o) => ({ lane: o.lane, at: standsAt({ arrived: o.arrPlace ?? null, walking: o.path.length > 0, walkFor: o.forPlace ?? null }) })));
    for (const l of labels) {
      // (a tap's reveal ends on a timer of its own: a frame then, to hide it)
      const left = l.revealUntil - performance.now();
      if (left > 0) pace.at(clock.now() + left / 1000);
      if (l.station) continue;
      // h: one line's height, never under MIN_PX on screen; the plate is `tall` lines high
      // ON A PHONE, A LABEL SHOWS ONLY WHEN TAPPED (JJ: "in a constrained view like the phone, the
      // labels for the agents and the machines and the floors should only be visible on hover"): a tap
      // reveals the labels near it for REVEAL_S
      // AN AGENT'S NAME ONLY ON HOVER, EVERYWHERE (JJ, superseding the one above:"the agents' names should only
      // be visible on hover, even on the desktop" · "for everybody, the ones working and the ones sleeping"):
      // shown while the pointer is over that agent (a tap on a phone), still fixed above its head
      // A FLOOR'S NAME ALWAYS (JJ): the rules are layout's labelShown and labelLine
      const kind = l.worker ? "worker" : l.plate ? "plate" : "other";
      const line = labelLine({ kind, base: l.base, minPx: MIN_PX, k: view.k, grow: l.worker ? TAG_GROW : LABEL_GROW });
      const shown = labelShown({ kind, narrow: narrow(), followed: !!l.worker && l.lane === followLane,
        revealed: l.revealUntil > performance.now(), hovered: !!l.worker && hoverLane === l.lane, linePx: line * view.k, working: !!l.worker && worked.lanes.has(l.lane), pinned: !!l.pinned });
      if (!shown) { l.m.visible = false; continue; }
      // (an agent's context bar is held to BAR_MIN_PX as a station's is, layout's barInner: far out its tag's line is
      // under 12 px, where the bar drew 2.2 px)
      if (l.worker && l.bar) setLines(l, l.lines, barInner(line * view.k));
      const h = line * l.tall, w = h * l.aspect;
      const y0 = l.by + (h - h / l.tall) / 2;   // a taller plate grows upward from its first line
      if (l.worker) {
        l.m.visible = true; l.m.scale.set(w, h, 1); l.m.position.set(l.bx, y0, 7); l.m.renderOrder = COLONY_ORDER.tag;
        // (the tags of those standing, for the stations' names to keep clear of: one walking past moves no name)
        if (!workers.get(l.lane)?.path.length) {
          const tall = plateH(l.lines.length, line, !!l.bar) + (l.bar ? line * barGrow(barInner(line * view.k)) : 0);
          tagsNow.push({ x: l.bx, w: w * l.frac, y0: y0 - tall / 2, y1: y0 + tall / 2 });
        }
        continue;
      }
      // a floor plate keeps its left edge on the building's left wall as it grows, or on the screen's left edge when the wall
      // is off screen (a phone's view centres on the ladder: JJ, the floor names always visible), never past
      // its floor's right end; its floor's station row starts after it at its wall, wherever it's drawn (layout `placePlate`)
      // (its room in the layout: its width at the capped size every other label has, LABEL_GROW)
      const rowWidth = Math.min(line, l.base * LABEL_GROW) * l.tall * l.aspect * l.frac;
      // (the floor's name at both ends, JJ: each plate placed by its side, layout's placeFloorPlate)
      const fp = l.plate ? placeFloorPlate(l.plateSide === "right" ? "right" : "left", { left: l.left, right: l.right, width: w * l.frac,
        viewLeft: view.cx - CWpx / 2 / view.k, viewRight: view.cx + CWpx / 2 / view.k, margin: 8 / view.k, rowWidth }) : null;
      const bx = fp ? fp.x : l.bx;
      // NEVER THROUGH ITS ROOM'S CEILING (JJ:"fix Phoenix's tag floating above the roof")
      l.m.visible = true; l.m.scale.set(w, h, 1); l.m.position.set(bx, Math.min(y0, l.ceil - h / 2), 6);
      // (where each wing's station row starts or ends, and where its names end and start this frame: a floor's power total
      // stands between them, `placeTotals`)
      if (fp?.side === "left") { plateEnd[l.floor] = fp.row; nameRight[l.floor] = fp.edge; }
      if (fp?.side === "right") { plateEndRight[l.floor] = fp.row; nameLeft[l.floor] = fp.edge; }
    }
    placeStations(MIN_PX, plateEnd, plateEndRight, worked.stations);
  }
  // A STATION'S NAME STANDS ABOVE THE STATION (JJ: labels "readable and not covering what it names"): only in
  // the wall between the station's top and the ceiling, so it covers neither the station nor the agent working at it,
  // and never reaches another floor. Along the floor, neighbours share the room (layoutRow): one plate never touches
  // another, a name ends in … rather than run into the next, and when a name can't keep even a readable piece of
  // itself the least important one nearby is hidden: first a station nobody is at, the furthest from the ladder.
  // The size is the same along the whole building. A cut or hidden name shows whole on hover (the tip, below).
  const STATION_GAP = 8, ROW_GAP = 16;
  function placeStations(MIN_PX, plateEnd, plateEndRight, worked) {
    const rows = {}, now = performance.now();
    const list = labels.filter((l) => l.station);
    // as big as the plain wall over the tallest station lets it be: on a smaller window that's under MIN_PX, so all of
    // them go only when even that can't be read (at 17.4 px, every name left a 1600 x 900 window at once)
    const band = (l) => l.station.ceil - l.station.top - STATION_GAP;
    const bands = list.map(band);
    // THE STATION THE FOLLOWED AGENT IS AT KEEPS ITS NAME (JJ: "whenever a focused agent is interacting with a file ... Or
    // with a station, the name of the station should be visible"): asked for on a narrow view too, and last to give way
    // in a crowded row; whether a name is asked for and its rank are layout's (`stationName`), and where it still can't
    // be laid out or is cut short, it shows whole over its station (`placeTips`); and so does each one an agent works at
    // (`worked`, layout's workedAt), ranked after a tapped one
    // (the station it stands at, once arrived: never the one it is still walking to, layout's `standsAt`)
    const fo = followLane ? workers.get(followLane) : null;
    const followedAt = fo ? standsAt({ arrived: fo.arrPlace ?? null, walking: fo.path.length > 0, walkFor: fo.forPlace ?? null }) : null;
    for (const l of list) {
      l.m.visible = false; l.cut = true;
      const name = stationName({ narrow: narrow(), revealed: l.revealUntil > now, followedAt: l.key === followedAt, worked: worked.has(l.key), touched: l.station.touched, fromLadder: Math.abs(l.bx - LADDER_X) });
      if (!name.asked) continue;
      const s = side(l.bx), key = `${l.station.floor}|${s}`;
      (rows[key] = rows[key] || []).push({ id: l.key, x: l.bx, text: l.text, rank: name.rank, maxLines: 1, l, bar: l.bar });
    }
    const laidOut = (line) => Object.values(rows).map((items) => {
      const { l: first } = items[0], left = side(first.bx) < 0;
      const sized = items.map((it) => ({ ...it, maxLines: linesThatFit(band(it.l) - (it.bar ? line * BAR_ROW : 0), line) }));
      return [items, layoutRow(sized, { x0: left ? (plateEnd[first.station.floor] ?? 0) + ROW_GAP : X_R + ROW_GAP,
                                        x1: left ? X_L - ROW_GAP : (plateEndRight[first.station.floor] ?? X_R + rooms[order[first.station.floor]].w + ROW_GAP) - ROW_GAP, line, gap: ROW_GAP })];
    });
    const lost = (line) => laidOut(line).reduce((n, [items, shown]) => n + items.filter(({ id }) => !shown.get(id) || shown.get(id).at(-1).endsWith("…")).length, 0);
    const line = bestStationLine(view.k, MIN_PX, bands, lost);
    stationLineNow = line;   // (the clocks' number takes this size: ./runclock.ts clockHeightFor)
    for (const [items, shown] of line ? laidOut(line) : []) {
      for (const { l, id } of items) {
        const lines = shown.get(id);
        if (!lines) continue;
        // (a bar under BAR_MIN_PX on screen at this size grows its row to it, layout's barInner: NFR2)
        const inner = l.bar ? barInner(line * view.k) : BAR_INNER;
        setLines(l, lines, inner);
        const h = line * l.tall;
        standName(l.m, l.bx, l.station.top + STATION_GAP, h * l.aspect, h, l.frac, plateH(lines.length, line, !!l.m.material.map.userData.bar) + line * barGrow(inner), l.station.ceil, line, 6);
        l.cut = lines.at(-1).endsWith("…");
      }
    }
    placeTips(MIN_PX, list, followedAt, worked, line);
  }
  // what's cut or hidden shows whole on hover, just over the station, however it fits: it's only there while it's asked for
  // ...AND ON THE STATION THE FOLLOWED AGENT IS AT, with no pointer needed, when the pointer's own shows whole or is nowhere
  // (layout's `tipKeys`): that name is never cut and never missing
  // ...AND ON EACH STATION AN AGENT WORKS AT (`worked`), at the labels' size, cut or hidden in its row as it may be
  function placeTips(MIN_PX, list, followedAt, worked, stationLine) {
    const at = tipKeys(hoverThing, followedAt, worked, (k) => { const l = list.find((x) => x.key === k); return !!spots[k]?.label && (!l || l.cut); });
    const shown = at.filter((k) => spots[k]);
    for (let i = shown.length; i < tips.length; i++) tips[i].m.visible = false;
    shown.forEach((k, i) => {
      const s = spots[k], t = tipAt(i);
      t.key = k; t.worked = k !== hoverThing && k !== followedAt;
      t.lines = fitLines(s.label, MAX_LINE_CHARS);
      const tex = plateTex(t.lines), { aspect, tall, frac } = tex.userData;
      t.m.material.map = tex; t.m.visible = true;
      // (a worked station's at the station titles' size, layout's tipLine; the hovered and followed one's at its own)
      const line = tipLine(t.worked, stationLine, Math.min(Math.max(34, MIN_PX / view.k), 34 * LABEL_GROW)), h = line * tall, w = h * aspect, half = (w * frac) / 2;
      const seen = plateH(t.lines.length, line);
      standName(t.m, Math.max(half, Math.min(2 * HW + SHAFT_W - half, s.x)), Math.min(s.top + STATION_GAP, -h / 2 - seen / 2), w, h, frac, seen, floorTop[s.floor] - CEIL_IN, line, 7);
    });
  }

  // THE WALK AHEAD, ON THE ONE FOLLOWED (JJ: "I could see the path it was going to take"): the walker's own
  // route, leg by leg, then the trip it has queued; nothing is worked out just for the drawing. A dark edge under a
  // light line, so it reads over any room.
  const PATH_PX = 3, PATH_EDGE_PX = 2, PATH_LEGS = 16, PATH_END_PX = 11, PATH_Z = 2.8;
  const pathMark = (color, ro) => { const m = quad(null, 1, 1, PATH_Z, { color: new THREE.Color(color) }); m.material.depthTest = false; m.renderOrder = ro; m.visible = false; scene.add(m); return m; };
  const pathLegs = Array.from({ length: PATH_LEGS }, () => [pathMark("#10141a", COLONY_ORDER.pathShadow), pathMark("#ffe27a", COLONY_ORDER.pathLine)]);
  const pathEnd = [pathMark("#10141a", COLONY_ORDER.pathShadow), pathMark("#ffe27a", COLONY_ORDER.pathLine)];
  let pathPts = [];
  function plannedPath(o) {
    if (o.x == null || !(o.path.length || o.pending)) return [];
    const pts = [{ x: o.x, y: o.y }, ...o.path.map((p) => ({ x: p.x, y: p.y }))];
    if (o.pending) {
      const end = o.path.at(-1) ?? o;
      pts.push(...route({ x: end.x, y: end.y, floor: end.floor }, o.pending).map((p) => ({ x: p.x, y: p.y })));
    }
    return pts;
  }
  // IN THE AGENT'S OWN COLOUR (JJ: "I would like the path to be drawn the same colour as the agents")
  function drawPath(o) {
    pathPts = o ? plannedPath(o) : [];
    if (o?.color) for (const m of [...pathLegs.map(([, over]) => over), pathEnd[1]]) m.material.color.set(o.color);
    const edge = PATH_EDGE_PX / view.k, w = PATH_PX / view.k;
    pathLegs.forEach(([under, over], i) => {
      const a = pathPts[i], b = pathPts[i + 1];
      under.visible = over.visible = !!(a && b);
      if (!a || !b) return;
      const len = Math.hypot(b.x - a.x, b.y - a.y), cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2 + 4, rot = Math.atan2(b.y - a.y, b.x - a.x);
      for (const [m, t] of [[under, w + 2 * edge], [over, w]]) { m.scale.set(len + t, t, 1); m.position.set(cx, cy, PATH_Z); m.rotation.z = rot; }
    });
    const end = pathPts.at(-1), size = PATH_END_PX / view.k;
    pathEnd.forEach((m, i) => {
      m.visible = !!end;
      if (!end) return;
      const s = i ? size : size + 2 * edge;
      m.scale.set(s, s, 1); m.position.set(end.x, end.y + 4, PATH_Z);
    });
  }

  // for the blanket audit (scripts/blanket_audit.py): every sleeper held at one breathing frame, and one sprite left out
  const sleepDebug = { frame: null, hide: null, all: false };
  let last = clock.now(), raf = 0, disposed = false, paused = false;
  // a shot's caller (main.ts) puts the document due at this frame's time on the model before the frame is drawn
  let beforeFrame: (() => void) | null = null;
  const w_ = window as any;
  w_.__frames = 0; w_.__ready = false;
  w_.__advance = (n) => clock.advance(n);
  // (a staged scene's camera (`staged`, at the top): its times run from the first frame that draws the workers, as a shot's
  // clock does)
  const shotCam = staged ? camOf(location.search) : null;
  const shotFollows = staged ? followsOf(location.search) : [];
  // (a staged scene's overlays, `&overlay=`, cued on the scene's clock as its follows are: `overlayCue`)
  const shotOverlays = staged ? overlayCuesOf(location.search) : [];
  let overlayApplied = -1;
  // (and its pinned hover card, `&card=on@6,off@24`: `cardOnAt`, `pinCard`)
  const shotCards = staged ? cardCuesOf(location.search) : [];
  // (and its worm's agent, `&worm=`, picked on the scene's clock without moving the camera: `wormPickAt`)
  const shotWorms = staged ? wormCuesOf(location.search) : [];
  // (`sceneOn`: the scene's clock has started, `startScene`: once the floors are drawn and, in a staged scene, its whole cast in)
  // (`castGaveUp`: the cast's wait ran out with a sheet never settled, which is drawn generic, so `__ready` stops waiting for it)
  let sceneT0 = null, sceneOn = false, castGaveUp = false;
  // (a staged scene's pre-roll under way, `preroll`: each frame stepped by hand, its logic run, nothing drawn or scheduled)
  let prerolling = false;
  // A FRAME WHEN THE PICTURE CHANGES (./pace.ts): each frame says when it next needs one, and the loop waits that long.
  // One scheduler, so a wait, a wake and a resume never run two loops; the bob of the z's and bubbles steps with the
  // sprites unless the url asks for `&bob=smooth`
  let sleeper: ReturnType<typeof setTimeout> | null = null;
  function stopFrames() { cancelAnimationFrame(raf); if (sleeper !== null) { clearTimeout(sleeper); sleeper = null; } }
  function nextFrame(ms: number) {
    stopFrames();
    if (ms <= 0) raf = requestAnimationFrame(frame);
    else sleeper = setTimeout(() => { sleeper = null; raf = requestAnimationFrame(frame); }, ms);
  }
  /** Something the last frame didn't know of (input, a new world, a resize): drawn at the next refresh, not at the wait's end.
   *  The frame's real length then counts from now: nothing walked while the loop waited (a wait is never taken mid-walk), so
   *  a walk the new world set off takes its first step, not a second's worth at once. */
  function wake() { if (sleeper !== null && !paused && !disposed && !prerolling) { last = clock.now(); nextFrame(0); } }
  const WAKE_ON = ["pointermove", "pointerdown", "pointerup", "wheel", "keydown", "touchstart", "touchmove", "resize"];
  for (const e of WAKE_ON) window.addEventListener(e, wake, { capture: true, passive: true });
  artLanded.add(wake);
  function frame() {
    if (disposed || paused) return;
    pace.start();
    // (floor sheets landed since the last frame: the building re-laid once, before this frame draws it, `floorArtLanded`)
    if (landedDue) { landedDue = false; takeFloorArt(); apply(); }
    // (a staged scene or a shot runs on its own clock, which needn't keep to the screen's: every frame, as before; and so
    // until the first frame is ready to shoot, while the art lands)
    if (staged || !w_.__ready) pace.everyRefresh();
    if (!prerolling) clock.tick();
    beforeFrame?.();
    // (`rdt` the frame's real length: a walk paced to the world's arrival keeps to the clock however slow the frames come;
    // in a shot, one step)
    const now = clock.now(), rdt = now - last, dt = Math.min(0.1, rdt); last = now;
    // A SHOT FOLLOWS AS THE ROSTER BAR DOES (`&follow=`): the same follow, switched on at its time on the shot's clock
    // (a shot's scene starts at its clock's 0 after any pre-roll, `skipped`: cued from 0 it read 960 s in)
    if (sceneT0 === null && sceneOn) sceneT0 = clock.shot !== null ? clock.skipped() : now;
    const want = shotFollows.length && sceneT0 !== null ? followAt(shotFollows, now - sceneT0) : undefined;
    if (want && want !== followLane && workers.get(want)) { followLane = want; userMoved = true; view.k = followK(view.k, fitK(), CH, MAX_ZOOM); }
    const cue = shotOverlays.length && sceneT0 !== null ? overlayCue(shotOverlays, now - sceneT0, overlayApplied) : null;
    if (cue) { overlayApplied = cue.i; showOverlay(cue.overlay); }
    // (a staged scene's pinned card, `&card=`: the overlay's hover card on the agent followed, while its cue is on)
    const pinFo = shotCards.length && sceneT0 !== null && cardOnAt(shotCards, now - sceneT0) && followLane ? workers.get(followLane) : null;
    if (pinFo && pinFo.x != null) pinCard(pinFo); else if (shotCards.length) unpinCard();
    wormPicked = shotWorms.length && sceneT0 !== null ? wormPickAt(shotWorms, now - sceneT0) : null;
    const fo = followLane && workers.get(followLane);
    if (followLane && !fo) followLane = null;   // it left the building
    if (fo && fo.x != null) {
      // eased, so a run reads as a chase and not a snap; the zoom stays the viewer's
      const e = Math.min(1, dt * 8);
      const gx = fo.x - view.cx, gy = followY(fo.y + CH * 0.45, bounds.y1, view.k, CWpx, CHpx, insets.top) - view.cy;
      view.cx += gx * e; view.cy += gy * e;
      // (the camera still easing towards it, by more than a tenth of a screen px)
      if (Math.hypot(gx, gy) * view.k > 0.1) pace.always();
    }
    // A SHOT'S CAMERA (`&cam=`, `&camside=`): those floors filling the frame, every frame, so it holds as the building re-lays
    if (shotCam && shotCam.floors.every((k) => rooms[k])) {
      const W = 2 * HW + SHAFT_W, x0 = shotCam.side === "right" ? X_L - 40 : 0, x1 = shotCam.side === "left" ? X_R + 40 : W;
      view = frameFloors(shotCam.floors.map((k) => rooms[k].y), RH, x0, x1, CWpx, CHpx);
    }
    applyCam();
    // A MACHINE SOMEONE WORKS AT PLAYS ITS LOOP (the world's `working`, read off the model every frame, since a new model
    // needn't re-lay the building): the loop in place of the still, its frame a pure function of the clock (`loopIndex`).
    // A loop drawn OVER its still (`over`: a station's, only the pixels that change) leaves the still showing under it
    if (loopsDrawn.length) {
      const on = new Set();
      for (const fl of (model && model.floors) || []) for (const t of fl.things) if (t.working) on.add(t.key);
      for (const d of loopsDrawn) {
        const w = on.has(d.key);
        d.still.visible = !w || d.over; d.loop.visible = w;
        if (w) { d.loop.material.map = d.frames[loopIndex(now, d.frames.length, d.frameS)]; pace.at(nextStep(now, 1 / d.frameS)); }
      }
    }
    // (overlay 8 at a zoom that moves its sizes: drawn again, so it never shrinks past its floor; `powerResized`)
    // (a zoom past 5% sets the same pieces at their new sizes and places, in place, as a world update does: powerInPlace;
    // a review round: a pinch that rebuilt the whole layer every 5% held frames to 600-1117 ms; drawPower times it)
    if (powerResized(powerDrawn, view.k, minPx())) drawPower();
    // (overlay 9's repo state likewise: its row and marks never shrink past their floor on screen; `gitStateResized`)
    if (gitG.visible && gitStateResized(gitStateDrawn, view.k, minPx())) drawGit();
    for (const o of workers.values()) {
      // the next queued action, once the one showing has played in full
      if (o.poseQ && o.poseQ.length && now - (o.poseT || 0) >= poseHold(o.pose)) { o.pose = o.poseQ.shift(); o.poseT = now; }
      if (o.poseQ && o.poseQ.length) pace.at((o.poseT || 0) + poseHold(o.pose));
      let pose = o.pose, flip = o.face < 0, hk = null, hr = 0, hc = 0;   // which HD strip this frame is, if any
      // (how far this frame's walking took it, and in how long: for a check of its pace, apart from a re-lay's carry)
      const x0 = o.x, y0 = o.y;
      o.moved = 0; o.movedDt = rdt;
      if (o.path.length) {
        const p = o.path[0], dx = p.x - o.x, dy = p.y - o.y, dist = Math.hypot(dx, dy);
        const climbing = Math.abs(dy) > Math.abs(dx);
        // AT THE WORLD'S PACE (JJ, "climbing the ladder and talking at the same time"): the world says when it
        // arrives (`arriveAt`, this clock), so the whole way left is walked in the time left, however long it is; with none
        // (a meeting's walk), its own run, the same up a ladder (the world times the whole way at one pace; a climb looks
        // right by its frames, which follow the way climbed: ./gait.ts)
        // never past twice its run, so nothing crosses the building in a frame: late (its time already up, or too short for
        // the way), it runs at that, and gets there as soon as it can. Hurried by the user's clip (the world brought its arrival in
        // on the way, so it can talk as the user hears it), up to four times
        // ...and so with the user's clip already on the world (it talks to the user as soon as it is there): a walk the world didn't time
        // (back from a meeting's spot) or one running late
        const onAir = o.radio === "talk" || o.radio === "listen";
        // A STEADY PACE (JJ:"the agents speed up when they're close to wherever they're going ... Is that on
        // purpose?"): the way left over the time left, worked out every frame, rose as a late walk neared its end (a time
        // too short at the start, or up), so it burst at the end. Now one pace per walk, set when it sets off and again only
        // when the world hurries it or the page finds it can't make the time it was given, so a catch-up is spread over the
        // whole way left; a walk with no time, or past it, keeps its own run
        // (`walkPace`, layout.ts: up to four times the run for a walk the world timed, so one set off already hurried keeps one pace)
        // ...a walk queued behind this one included, so the two go at one pace and the second never speeds up (`withQueued`)
        const end = o.path.at(-1) ?? o, more = o.pending?.arriveAt != null ? wayOf(end, route({ x: end.x, y: end.y, floor: end.floor }, o.pending)) : 0;
        const [way, left] = withQueued(pathLeft(o), o.arriveAt != null ? o.arriveAt - now : null, more, o.pending?.arriveAt != null ? o.pending.arriveAt - now : null);
        o.pace = walkPace(o.pace ?? null, way, left, RUN, onAir);
        let step = o.pace * rdt;
        if (dist > step) { o.x += dx / dist * step; o.y += dy / dist * step; }
        // (at the world's pace a step left over at a corner carries on along the next leg, so it takes the time it was given)
        else while (o.path.length) {
          const q = o.path[0], d = Math.hypot(q.x - o.x, q.y - o.y);
          if (d > step) { o.x += (q.x - o.x) / d * step; o.y += (q.y - o.y) / d * step; break; }
          o.x = q.x; o.y = q.y; o.floor = q.floor; o.path.shift(); step -= d;
          // (when it got there, against when the world said it would: for a check of the world's walk times)
          // (`reseat`: a step to another seat at the place it was already at, the page's own seating, which the world doesn't time)
          if (!o.path.length) { arrivals.push({ lane: o.lane, at: now, due: o.goal?.arriveAt ?? null, set: o.setAt ?? null, len: o.setLen ?? null, cause: o.setCause ?? null, to: order[o.floor], reseat: !!o.setReseat }); o.arrPlace = o.meet ? null : o.forPlace ?? null; if (arrivals.length > RETARGET_KEEP) arrivals.shift(); }
          if (!o.path.length && o.pending) { setOff(o, o.pending, "arrived"); break; }
        }
        // (the frame it arrives in already shows what it came for: a sleeper climbing into its bunk lies down under its
        // blanket that same frame, never one frame on its ladder pose in an empty bed)
        if (o.path.length) { pose = climbing ? "climb" : "walk"; flip = !climbing && dx < -0.01; }
        o.moved = Math.hypot(o.x - x0, o.y - y0);
        // (the way run and the way climbed so far, which frame the run and the climb: ./gait.ts)
        if (pose === "climb") o.climbed = (o.climbed || 0) + o.moved;
        else if (pose === "walk") o.walked = (o.walked || 0) + o.moved;
      }
      if (o.waiting && !o.path.length && !o.cot) pose = "handup";
      const u = o.mat.uniforms;
      // A MEETING WITH ITS OWN POSES (JJ:"an animation and proper poses when the agents talk to each
      // other"): side on, gesturing while it speaks, nodding while it listens, when its atlas has them
      // The talk starts when the one briefing has arrived; the one briefed then turns to face it (JJ)
      const peer = o.meet && workers.get(o.meet.with);
      const there = !!(o.meet && peer && peer.meet && !o.path.length && !(o.meet.host && peer.path.length));
      o.there = there;
      if (there && o.meet.host) { o.face = peer.x >= o.x ? 1 : -1; flip = o.face < 0; }
      // (a generic worker with its look's talk sheet talks and nods as a character does)
      const talky = !!o.acts || (!o.own && !!talks[o.look]);
      if (there && (talky || o.meet.host)) pose = talky ? (o.meet.talks ? "talk" : "nod") : "stand";
      // ONE ACTION AT A TIME (spec 003; JJ: "The animations should queue up"): the world gives an agent a
      // meeting or its radio to the user, never both, and the server's queue has already put the user's radio first (JJ: "It was
      // the whole time you speaking to Vela"), so it is drawn as it comes, up while the world says so and not one frame
      // longer ("the animations are behind the reality on Command Bridge")
      const toHim = o.radio === "talk" && !o.path.length;
      if (toHim) pose = "radio_talk";
      else if (o.radio === "listen" && !o.path.length) pose = "radio_listen";
      // A QUIET LEAD HOLDS ITS RADIO STILL (JJ: "They should hold the radio, same as Magnus"): the radio row's
      // first frame, unmoving, since its moving row read as speaking; not mid-meeting, and only with the art for it
      // (its own flag: `o.still` is the standing texture, and a boolean there left sprites with no texture)
      o.holdStill = o.radio === "hold" && !o.path.length && !there && (o.have || []).includes("radio_listen");
      if (o.holdStill) pose = "radio_listen";
      // A LEAD WITHOUT ITS RADIO ROWS still reads as talking to the user, its talk row and its nod, while a generic worker
      // keeps the radio pose for its talk sheet; and reading and writing, until a character has its own rows, on its
      // station read and draw (layout `drawnPose`: `radioPose`, then `filePose`)
      pose = drawnPose(pose, o.have || [], !!o.own);
      // A WORKER WITHOUT ITS OWN ART STANDS STILL WHILE IT TALKS (JJ, "whenever they talked to you or they
      // talked to other agents, they did it on a running pose"): the generic still atlas has no talk, nod, radio or think row,
      // and their fallback, its walk row, is a walk cycle (a character's own walk row is its idle stand), so it strode on the
      // spot. It holds its walk row's first frame instead, both feet down, still (JJ:"[the agent]
      // still talks in a running position", on the run's passing frame it held before; a stopgap until generic talk art).
      // A generic worker's meeting stand is the same frame. (`drawn` keeps the pose it stands in for)
      const standIn = !o.own && !o.path.length && STAND_IN.has(pose);
      o.drawn = pose;
      // THE Z'S BY THE BLANKET'S RULE (of a sleeper running to the cafe with its z's over it: z's show
      // only while the sleeper is lying in the bed): its action is still sleep on its way out and on its way in, so the
      // z's go by what this frame draws
      if (o.iconKind === "sleep") o.icon.visible = pose === "sleep" && !o.path.length;
      // and the talk bubble by the talk pose's: never on the move
      if (o.iconKind === "talk" && !o.meet) o.icon.visible = o.radio === "talk" && !o.path.length;
      // a row this character's acts atlas actually has (colony.json act_have; the radio rows come later)
      const ap = o.acts && actIx[pose] != null && (o.have || []).includes(pose) && (!o.waiting || o.meet) ? pose : null;
      // A GENERIC WORKER TALKS WITH ITS OWN ROWS (JJ, "Yes, go.", on its look's talk sheet): talk and nod,
      // its radio by them, and its other stand-ins standing still, side on (layout `genericTalkRow`)
      // (and thinks, reads a file and listens or speaks to the user on its sheet's own rows, each once its look has it:
      // TALK_ROWS, layout's GENERIC_OWN_ROW)
      // (layout `talkCell`: the row, frame, repeat and offset, so this only applies them)
      const talkFps = (r) => (r === "still" ? FPS.sleep : FPS[r] || FPS.fix);
      const gt = !o.own && !o.path.length && (!o.waiting || o.meet)
        ? talkCell(pose, !!talks[o.look], TALK_ROWS, now + o.t0, talkFps) : null;
      if (gt) {
        pace.at(nextStep(now + o.t0, talkFps(gt.row)) - o.t0);
        u.map.value = talks[o.look]; u.uRep.value.set(...gt.rep); u.uOff.value.set(...gt.off);
        hk = "talk"; hr = gt.ti; hc = gt.fr; o.fr = gt.fr;
        o.mesh.scale.set(TCW, TCH, 1); o.mesh.position.set(o.x, o.y + TCH / 2 - 4, 3);
      } else if (ap) {
        const fr = o.holdStill ? 0 : Math.floor((now + o.t0) * (FPS[ap] || FPS.fix)) % 4;
        if (!o.holdStill) pace.at(nextStep(now + o.t0, FPS[ap] || FPS.fix) - o.t0);
        u.map.value = o.acts; u.uRep.value.set(1 / 4, 1 / NA); u.uOff.value.set(fr / 4, 1 - (actIx[ap] + 1) / NA);
        hk = "acts"; hr = actIx[ap]; hc = fr; o.fr = fr;
        o.mesh.scale.set(CW, CH, 1); o.mesh.position.set(o.x, o.y + CH / 2 - 4, 3);
      } else if (pose === "stand" && there && o.own && o.move) {
        // FACE TO FACE (JJ:"in front of each other"): a character's stand frame looks at the camera,
        // so a meeting holds the run's passing frame (feet together, side on), turned towards the other
        // (a move sheet whose page copy is away: frame 1 meanwhile, its own passing frame once it is read back)
        if (o.standFr == null) o.standFr = standByArt.get(o.move.uuid) ?? passingFrame(o.move);
        const sf = o.standFr ?? 1, srow = 1 + (sf >> 2);
        u.map.value = o.move; u.uRep.value.set(1 / 4, 1 / 3); u.uOff.value.set((sf % 4) / 4, 1 - (srow + 1) / 3);
        hk = "move"; hr = srow; hc = sf % 4;
        const [mw, mh] = moveDims(o);
        o.mesh.scale.set(mw, mh, 1); o.mesh.position.set(o.x, o.y + mh / 2 - 4, 3);
      } else if ((pose === "walk" || pose === "climb") && o.move) {
        // the move atlas: row 0 the climb (4 frames), rows 1-2 one 8-frame run, each framed by the way moved, its own stride a
        // step and CLIMB_RUNGS rungs a climb frame, at any pace (./gait.ts); the page draws every frame while it moves
        const fr = pose === "climb" ? climbFrame(o.climbed || 0, RUNG) : runFrame(o.walked || 0, strideFor(o));
        const row = pose === "climb" ? 0 : 1 + Math.floor(fr / 4);
        u.map.value = o.move; u.uRep.value.set(1 / 4, 1 / 3); u.uOff.value.set((fr % 4) / 4, 1 - (row + 1) / 3);
        hk = "move"; hr = row; hc = fr % 4;
        const [mw, mh] = moveDims(o);
        o.mesh.scale.set(mw, mh, 1); o.mesh.position.set(o.x, o.y + mh / 2 - 4, 3);
      } else if (pose === "sleep" && o.cot && props.bunk && !o.path.length && !o.own) {
        // ONE LOOK IN A BUNK (JJ: "the ones not covered with a blanket seem to be laying on their
        // mattress. But the agents that are covered seem to be laying on a cot on top of the cot"): a generic
        // sleeper's frame comes with its own cot, so it's drawn only down to the cot (cell rows 0..COT_TOP)
        // and lies on the bunk's mattress like everyone else, under its own blanket
        const fr = Math.floor((now + o.t0) * FPS.sleep) % 4, row = rowIx.sleep, k = COT_TOP / CH;
        pace.at(nextStep(now + o.t0, FPS.sleep) - o.t0);
        u.map.value = o.still; u.uRep.value.set(1 / 4, k / NR); u.uOff.value.set(fr / 4, 1 - (row + k) / NR);
        o.mesh.scale.set(CW * SLEEP_K, COT_TOP * SLEEP_K, 1); o.mesh.position.set(o.x, o.y + COT_TOP * SLEEP_K / 2 - 2, 3);
      } else {
        // an action this atlas doesn't have takes the closest one it does (layout.ts `stillRow`)
        const { row: p2, still } = stillRow(pose, (r) => rowIx[r] != null, standIn);
        const fr = still ? 0 : p2 === "sleep" && sleepDebug.frame != null ? sleepDebug.frame : Math.floor((now + o.t0) * FPS[p2]) % 4, row = rowIx[p2];
        if (!still) pace.at(nextStep(now + o.t0, FPS[p2]) - o.t0);
        u.map.value = o.still; u.uRep.value.set(1 / 4, 1 / NR); u.uOff.value.set(fr / 4, 1 - (row + 1) / NR);
        hk = "char"; hr = row; hc = fr;
        // THE SAME SIZE AS EVERYONE (JJ:"Orion is a bit bigger than the other agents, why is
        // that?"): the generic workers' back-view work rows were drawn ~185 px tall against ~165 for the
        // characters', so a worker without its own art looked 12% bigger at a machine
        // (and a sleeper in a bunk at SLEEP_K, so nothing reaches the bed above)
        const gk = !o.own && WORK_ROWS.has(p2) ? GENERIC_WORK_K : p2 === "sleep" && o.cot && props.bunk && !o.path.length ? SLEEP_K : 1;
        o.mesh.scale.set(CW * gk, CH * gk, 1); o.mesh.position.set(o.x, o.y + CH * gk / 2 - 4, 3);
      }
      // (on a narrow frame, the phone still while the agent is drawn no taller than its cell, in the renderer's pixels;
      // past that, and on screen, as the HD strips below are, the full one: `wantFullStill`)
      const onScreen = Math.abs(o.x - view.cx) * view.k < CWpx / 2 + CW * view.k && Math.abs(o.y - view.cy) * view.k < CHpx / 2 + CH * view.k;
      if (o.own && stills.wantsFull(o.art, CH * view.k * renderer.getPixelRatio() * (o.copy ? o.copy.scale : 1), onScreen)) wantFullStill(o.art);
      if (hk && o.own && hdNames.has(o.art) && CH * view.k * (o.copy ? o.copy.scale : 1) >= HD_PX
          && Math.abs(o.x - view.cx) * view.k < CWpx / 2 + CW * view.k && Math.abs(o.y - view.cy) * view.k < CHpx / 2 + CH * view.k) {
        const strip = hdStrip(o.art, hk, hr);
        if (strip) { u.map.value = strip; u.uRep.value.set(1 / 4, 1); u.uOff.value.set(hc / 4, 0); }
      }
      // ...and an agent drawn as itself wears its own blanket for the frame it's showing, laid exactly over its sprite
      const blankets = pose === "sleep" && o.cot && props.bunk && !o.path.length && o.own ? blanketsOf(o) : null;
      if (blankets && !o.blanket) {
        o.blanket = quad(blankets[0], CW, CH, 3.2); o.blanket.material.depthTest = false; o.blanket.renderOrder = COLONY_ORDER.blanket;
        scene.add(o.blanket);
      }
      if (o.blanket) {
        o.tucked = !!blankets;
        o.blanket.visible = o.tucked && !(sleepDebug.all && sleepDebug.hide === o.lane);
        if (blankets) {
          // from the sprite's left edge on to the tuck at the mattress's end, its bottom on the sprite's
          o.blanket.material.map = blankets[hc]; o.blanket.scale.set(o.blanketW, o.blanketH, 1);
          const foot = o.mesh.position.y - o.mesh.scale.y / 2 - o.blanketDrop;
          o.blanket.position.set(o.mesh.position.x - o.mesh.scale.x / 2 + o.blanketW / 2, foot + o.blanketH / 2, 3.2);
        }
      }
      // A SUB-AGENT'S COPY AT THE WORLD'S SIZE (`copy.scale`): whatever frame it shows, shrunk about its feet
      const ck = o.copy ? o.copy.scale : 1;
      if (ck !== 1) { const h = o.mesh.scale.y; o.mesh.scale.set(o.mesh.scale.x * ck, h * ck, 1); o.mesh.position.y -= (h * (1 - ck)) / 2; }
      // POKED (./poke.ts): the sprite alone, its blanket with it, a hop off where it stands; never `o.x` or `o.y`, the world's
      if (o.poked != null) {
        const off = pokeOffset(now - o.poked, pose === "sleep" && !o.path.length);
        o.hop = off && { x: off.x * ck, y: off.y * ck };
        if (off) {
          for (const m of blankets ? [o.mesh, o.blanket] : [o.mesh]) { m.position.x += o.hop.x; m.position.y += o.hop.y; }
          pace.always();
        } else o.poked = null;
      }
      o.mesh.visible = sleepDebug.hide !== o.lane;
      u.uFlip.value = flip ? 1 : 0;
      const top = o.y + (pose === "sleep" ? CH * 0.5 : CH * 0.86) * ck;
      if (pose === "sleep" && o.tagY != null && !o.path.length) {
        // in a bunk: its name (on hover) just above it, and THE Z'S AT ITS HEAD (JJ: "the Z's that are
        // supposed to signal that they're asleep are displayed at their feet, not at their heads"): every
        // sleep frame lies head left
        o.tag.bx = o.x; o.tag.by = o.y + 78 * SLEEP_K;
        o.icon.scale.x = Math.abs(o.icon.scale.x);
        const b = bob(now, 2.6, 3, steppedBob, FPS.sleep);
        o.icon.position.set(o.x - CW * SLEEP_K * 0.36, o.y + 62 * SLEEP_K + b.y, 8);
        if (o.icon.visible) pace.at(b.next);
      } else if (o.meet) {
        // in a meeting: the one the world says is talking, a bubble beside its head on the side facing the other, so the
        // tags above their heads never move
        const talking = there && o.meet.talks;
        if (o.iconKind !== "talk") { o.icon.material.map = icon_("talk"); o.iconKind = "talk"; }
        o.icon.visible = talking;
        // IN FRONT OF THE FACE, ON EITHER SIDE (JJ:"the bubble ... should depend on the direction
        // Magnus is looking. The current bubble works only if the agent looks to the right"): the bubble is
        // mirrored with the speaker, so its tail always points back at the mouth
        const b = bob(now, 3.2, 2, steppedBob, FPS.talk);
        o.icon.position.set(o.x + o.face * 48, top - 6 + b.y, 8);
        if (o.icon.visible) pace.at(b.next);
        o.icon.scale.x = Math.abs(o.icon.scale.x) * (o.face < 0 ? -1 : 1);
        o.tag.bx = o.x; o.tag.by = top + 22;
      } else {
        o.icon.scale.x = Math.abs(o.icon.scale.x);
        const b = bob(now, 2.6, 3, steppedBob, FPS[pose] || FPS.fix);
        o.icon.position.set(o.x + (pose === "sleep" ? 34 : 0), top + 20 + b.y, 8);
        if (o.icon.visible) pace.at(b.next);
        o.tag.bx = o.x; o.tag.by = top + (o.icon.visible ? 64 : 22);
      }
      // under its room's ceiling, unless it's on the ladder between floors
      const onLadder = Math.abs(o.x - LADDER_X) < 2;
      o.tag.ceil = onLadder ? null : floorTop[o.floor] - CEIL_IN;
      // (on its way, after this frame's step: an arrival that set off its next walk is still walking)
      if (o.path.length) pace.always();
    }
    placeLabels();
    placeTotals();
    placeClocks(now);
    placeText();
    placeHeat();
    placeGitAxis();
    placeGitRows();
    // (the worms: this frame kept as drawn, then the layer laid out from it, ./worm.ts)
    recordWorms(now);
    placeWorms(now);
    // (a worm's stamps shade by how long each stay has lasted, which moves with the clock: every frame while one shows)
    if (wormG.visible) pace.always();
    drawPath(followLane ? workers.get(followLane) : null);
    if (prerolling) return;   // (a pre-roll's step: its logic run, never drawn, never scheduled; `preroll` calls the next)
    renderer.render(scene, camera);
    if (anyoneDrawn) mark("painted");   // (a cold boot's first frame drawn with an agent in it, ./marks.ts)
    // READY TO SHOOT (the shot hook's `window.__ready`): the art is in and this frame drew the workers, live; in a shot, the
    // frame at the shot's time, which every later frame repeats, since its clock has stopped; and either way, every agent
    // in the world drawn as itself, its own sheets in (`readyToShoot`)
    w_.__frames++;
    // (a recording, `&rec=1`: the time this frame drew, and whether the workers can be drawn yet; scripts/record.py)
    w_.__t = clock.now(); w_.__drawable = !!isReady;
    // (and every look someone is drawn as: no longer loaded before the floors, so waited for here, `book.settled`)
    if (!w_.__ready && readyToShoot(isReady && (castGaveUp || book.settled(model?.workers || [])), clock.shot === null || clock.done(),
        (model?.workers || []).map((w) => ({ lane: characterOf(w), awake: w.at.room !== "sleep" })), charOf, actsOf, (k) => castGaveUp || k in T)) w_.__ready = true;
    nextFrame(pace.waitMs(now));
  }
  nextFrame(0);
  // THE REST LANDS: machines, doors and workers join the rooms already on screen. A model that arrived
  // before this is applied now.
  function takeFloorArt() {
    props = { mainframe: T["p-mainframe"], cot: T["p-cot"], bunk: T["p-bunk"] || null, bunkBare: T["p-bunk-bare"] || null,
              lamp: T["p-lamp"] || null, mug: T["p-mug"] || null, plant: T["p-plant"] || null };
    machines = Object.fromEntries(meta.machines.map((f) => [f, T[`mc-${f}`]]));
  }
  function floorsUp() {
    // (looks, moves and talks fill as each look lands, the book's own; asked for from here on, the floors drawn)
    takeFloorArt();
    layoutRooms(widths);
    isReady = true;
    book.floorsDrawn((model && model.workers) || []);   // (the rooms first: only now are the looks asked for)
    apply();
  }
  void restLoaded.then(() => {
    restIn = true;
    if (isReady) { takeFloorArt(); apply(); } else floorsUp();
    loadLoops();   // (the machines' working loops: after the floors, never waited on)
    restDue();
  });
  // (placed early: the building goes up once the stills are in, each floor sheet joining it as it lands)
  const ready = stillsFirst.gate.then(() => { if (!isReady) floorsUp(); });
  return {
    update(m) {
      model = m || model;
      if (isReady) apply();
      else {
        // (the first world's stills, a sleeper's left for after the floors, hold the floor sheets back until they are in,
        // ./load-order.ts gateWorkers; `apply` asks the sleepers' once the building is up)
        const stills = gateWorkers(model.workers || []).map((w) => wantArt(characterOf(w), true));
        if (!gateFed) { gateFed = true; stillsFirst.stills(stills); }
      }
      wake();
    },
    ready,
    // the people's sheets it keeps, and how many of their page copies are let go now (./sheet-copies.ts; a check's read)
    sheets: () => sheetCopies.counts(),
    // WHAT IT HOLDS, counts only (./tex-cache.ts `holds`): the fixed textures, the label plates, the power labels and the
    // clocks; cheap enough to ask every few seconds
    holds: () => holds([_texCache.values(), _labelCache.values(), [...powerLabels.values()].map((p) => p.tex),
                        [...clockPlates.values()].map((p) => p.tex)],
                       (img) => typeof HTMLCanvasElement !== "undefined" && img instanceof HTMLCanvasElement, _labelCache, _labelsHeld().size),
    // A STAGED SCENE STARTS WITH EVERYONE IN: resolves once each of `cast` (./clock.ts `castOf`) has its sheets settled, asking
    // for them first; for nobody (the live page) at once; and past `CAST_WAIT_S` anyway, a sheet that never settled drawn generic
    // (the looks its members are drawn as: the book's decision, `forCast`)
    castReady(cast: CastMember[]): Promise<void> {
      for (const c of cast) wantArt(characterOf(c), c.awake, true);
      const looksIn = book.forCast(cast);
      const settled = () => castSettled(cast, charOf, actsOf, (k) => k in T) && looksIn();
      return waitForCast(() => disposed || settled()).then(() => { castGaveUp = !settled(); });
    },
    // the scene's clock has started: a staged scene's follows (`&follow=`) run from here
    startScene() { sceneOn = true; },
    /** A STAGED SCENE'S PRE-ROLL (./clock.ts prerollAt): `seconds` stepped through before its second 0, a
     *  PREROLL_STEP_S frame at a time, each frame's logic run (walks, poses, the worms kept) and nothing drawn; `before` puts
     *  each step's document on the model, as a shot's frames do. A breath to the browser every 200 steps. The clock's real
     *  part is held the while, so the time the steps take never moves the scene on; and a page paused (hidden, or Command
     *  Bridge's pause) waits, since a paused frame runs nothing and its step would be lost. Then the
     *  frames run on as before, from the scene's clock after those seconds. */
    async preroll(seconds, before) {
      stopFrames(); prerolling = true; clock.hold();
      try {
        for (let i = 0, n = Math.round(seconds / PREROLL_STEP_S); i < n && !disposed; i++) {
          while (paused && !disposed) await new Promise((r) => setTimeout(r, 100));
          clock.skip(PREROLL_STEP_S); before(); frame();
          if (i % 200 === 199) await new Promise((r) => setTimeout(r, 0));
        }
      } finally { clock.release(); prerolling = false; last = clock.now(); if (!paused && !disposed) nextFrame(0); }
    },
    fit,
    // the colony as drawn this instant (spec 065): rendered now, so the WebGL canvas still holds the frame
    // when the caller copies it in the same task (no preserveDrawingBuffer needed)
    capture() { if (disposed) return null; renderer.render(scene, camera); return renderer.domElement; },
    /** Whether any agent has been placed yet: the picture record waits for it (./frames.ts). */
    drawnYet() { return anyoneDrawn; },
    // what is on the GPU now (the harness checks it stays flat while the model updates every second)
    memory() { return { ...renderer.info.memory }; },
    hdLoaded: () => [...hdTex.entries()].filter(([, v]) => v).map(([k]) => k),
    // the blanket audit's two knobs: hold every sleeper at breathing frame `frame` (null: breathe), and leave out `hide`'s sprite
    // (the sprite goes at once, so a capture before and after this call differ by that sprite alone)
    // (`all`: its blanket too, so the capture's difference is everything drawn for that sleeper)
    // (`pillows`: false leaves every pillow out, so a capture's difference is the pillows alone)
    holdSleep(frame, hide = null, all = false, pillows = true) {
      sleepDebug.frame = frame; sleepDebug.hide = hide; sleepDebug.all = all;
      for (const o of workers.values()) { o.mesh.visible = o.lane !== hide; if (o.blanket) o.blanket.visible = !!o.tucked && !(all && o.lane === hide); }
      for (const m of pillowDraw) m.visible = pillows;
    },
    // each bunk's frame as drawn, world units: its centre x, its base, its width and height
    bunksDebug: () => bunkDraw.map((m) => ({ x: m.position.x, y0: m.position.y - m.scale.y / 2, w: m.scale.x, h: m.scale.y })),
    // every change of destination since the last call (frames.ts sends them)
    takeRetargets() { const out = retargets; retargets = []; return out; },
    // every walk's end: when it got there (`at`, this clock), when the world said (`due`), when it set off, and its way
    takeArrivals() { const out = arrivals; arrivals = []; return out; },
    // the followed agent's drawn path, world units
    pathDebug: () => ({ points: pathPts.map((p) => ({ x: p.x, y: p.y })), shown: pathLegs.filter(([, m]) => m.visible).length, end: pathEnd[1].visible }),
    // what each agent is actually drawn with this instant: its mesh, its art, and how much of the cell has any pixel in it
    drawnDebug() {
      const sx = (x) => (x - view.cx) * view.k + CWpx / 2, sy = (y) => (view.cy - y) * view.k + CHpx / 2;
      return [...workers.values()].map((o) => {
        const u = o.mat.uniforms;
        // (its art is in whether or not its page copy is: sheetCopies.size)
        return { lane: o.lane, inScene: !!o.mesh.parent, visible: o.mesh.visible, opacity: o.mat.opacity, ready: !!sheetCopies.size(u.map.value), hd: ![o.still, o.move, o.acts].includes(u.map.value),
                 x: sx(o.mesh.position.x), y: sy(o.mesh.position.y), w: o.mesh.scale.x * view.k, h: o.mesh.scale.y * view.k, ink: inkOf(u.map.value, u.uOff.value, u.uRep.value),
                 // the sprite itself in world units: its centre x and its feet (the bottom of its quad), and the floor that's on
                 wx: o.mesh.position.x, wb: o.mesh.position.y - o.mesh.scale.y / 2, on: order[o.floor],
                 // its visible half width off its art (a meeting's spacing), and the widest any body has
                 half: bodyHalf(o), maxHalf: MAX_HALF, pad: MEET_PAD,
                 // where its blanket starts: where its head meets its body, in its sleep cell's px (`shoulderOf`)
                 shoulder: o.shoulder ?? null,
                 // WHICH ATLAS AND POSE THIS FRAME WAS DRAWN FROM, so a figure in the wrong pose can be read, not inferred
                 // (JJ: "climbing the stairs while hammering"): the pose the page meant, and the sheet it took the cell from
                 pose: o.drawn ?? null, onPath: !!(o.path && o.path.length),
                 // the lane a click on it follows, a copy's its parent's (scripts/record.py holds its taps to it)
                 follow: clickLane(o),
                 atlas: u.map.value === o.move ? "move" : u.map.value === o.acts ? "acts" : u.map.value === o.still ? "still"
                   : u.map.value === talks[o.look] ? "talk" : "hd" };
      });
    },
    // overlay 8's sockets as drawn, screen px as drawnDebug's, each with its tint (scripts/power_check.py: seen, and on no agent)
    powerDebug() {
      const sx = (x) => (x - view.cx) * view.k + CWpx / 2, sy = (y) => (view.cy - y) * view.k + CHpx / 2;
      return { on: powerG.visible, k: view.k, sockets: [...powerMeshes.entries()].filter(([, m]) => m.userData.kind === "socket").map(([id, m]) => (
        { id, color: m.userData.color, x: sx(m.position.x), y: sy(m.position.y), w: m.scale.x * view.k, h: m.scale.y * view.k })),
        times: powerTimes.slice(),   // (each draw's start on the page clock, its ms, "built", "floor", "in place" or "off", and a build's why)
        // (the drawing order of every piece of overlay 8, and the highest of every other mesh in the scene but the other overlays'
        // layers: its pieces must all draw over the rest, however an order was set, scripts/power_check.py)
        orders: powerOrders() };
    },
    // overlay 7's glows as placed this frame, screen px as drawnDebug's (scripts/heat_check.py)
    // (each glow AS DRAWN, off its pool mesh: its place and its size on screen, whatever placeHeat did or didn't do this frame;
    // and every mesh in the layer by what it is, so a check sees a flow line the heat layer should never hold)
    /** Overlay 7 as drawn, screen px: each tint's sprite box, its colour and order, the meshes in the layer by what they are,
     *  and the names' order (scripts/heat_check.py). */
    heatDebug() {
      const sx = (x) => (x - view.cx) * view.k + CWpx / 2, sy = (y) => (view.cy - y) * view.k + CHpx / 2;
      // (`tint`: whose each sprite is, from the record, so a pile's every box reads its pile's heat)
      const tints = [...heatMeshes.entries()].filter(([, m]) => m.visible).map(([id, m]) => [id, heatParts.tintOf(id) ?? id, m]).map(([id, tint, m]) => ({
        id, tint, kind: tint.split("|")[0], key: tint.slice(tint.indexOf("|") + 1), x: sx(m.position.x), y: sy(m.position.y), w: Math.abs(m.scale.x) * view.k, h: Math.abs(m.scale.y) * view.k,
        color: "#" + m.material.uniforms.uColor.value.getHexString(), order: m.renderOrder }));
      // (the layer as drawn: the one dim every overlay lays, while it shows, and the heat's own meshes)
      const kindOf = (c) => (c.isLine || c.isLineSegments || c.isPoints ? "line"
        : c.material?.uniforms?.uColor ? "tint" : !c.material?.map && c.material?.opacity === OVERLAY_DIM ? "dim" : "other");
      const layer = [...(dimG.visible ? dimG.children : []), ...heatG.children].map(kindOf);
      return { on: heatG.visible, k: view.k, dim: OVERLAY_DIM, tints, layer, labelOrder: labels.find((l) => !l.worker)?.m.renderOrder ?? null };
    },
    reveal,
    hover(px, py) { hoverAt(px, py); if (bounds) placeLabels(); return hoverLane; },
    following: () => followLane,
    camera: () => ({ view: { ...view }, moved: userMoved, follow: followLane, fitted: { ...fitted }, full: fullFit }),
    // (waits for the real floors: the placeholder building's bounds would clamp it)
    setCamera(c) { pendingCamera = c; },
    /** Where Command Bridge's glass lies over this frame (./insets.ts parseInsets), and the avatar bar's height. */
    setInsets(i: Insets) { insets = i; placePanel(); glassChanged(); },
    setBar(h: number) { if (h === barH) return; barH = h; glassChanged(); },
    insetsDebug: () => ({ insets, barH, panelH, fullFit, clear: clear(), view: { ...view }, W: CWpx, H: CHpx }),
    /** An agent's worm as the book holds it now, for checks and the space-time mock: each stamp's time,
     *  stay, place, floor and station, its sprite's place and size, and the frame it drew (its sheet's url, cell and facing). */
    wormsDebug: (lane) => worms.stamps(lane, clock.now()).map((s) => {
      const u = s.pic.mat.uniforms;
      return { id: s.id, t: s.t, until: s.until, stay: s.stay, x: s.x, y: s.y, floor: s.floor, at: s.at,
               sprite: { x: s.x + s.pic.dx, y: s.y + s.pic.dy, w: s.pic.sx, h: s.pic.sy, sheet: u.map.value?.userData?.url ?? null,
                         off: [u.uOff.value.x, u.uOff.value.y], rep: [u.uRep.value.x, u.uRep.value.y], flip: u.uFlip.value } };
    }),
    // from the roster bar: at a zoom that shows the agent, if it's at the fit (layout.ts followK)
    follow(lane) {
      followLane = lane;
      if (!lane) { fit(); return; }
      userMoved = true;
      view.k = followK(view.k, fitK(), CH, MAX_ZOOM);
    },
    // every label, shown or not, with its text and where it was meant to go (for a label probe)
    labelsDebug() {
      return labels.map((l) => ({ text: l.text, worker: l.worker, visible: l.m.visible, bx: Math.round(l.bx), by: Math.round(l.by), lines: l.lines,
                                  x: Math.round(l.m.position.x), y: Math.round(l.m.position.y), ceil: l.ceil, tall: l.tall, plate: !!l.plate, side: l.plateSide ?? null,
                                  plateH: (l.m.scale.y * (76 + (l.lines.length - 1) * 66)) / (96 + (l.lines.length - 1) * 66),
                                  top: l.station ? Math.round(l.station.top) : null }));
    },
    // every life bar as drawn (spec 004 AC3, AC4): its frame's inside and each fill segment, screen px off the meshes' own
    // scales, each segment's colour, and whether its plate is shown; `under`: thin untextured quads on the floor (the old
    // share bar under a station)
    barsDebug() {
      // drawn: it and every parent up to the scene visible (what three.js renders)
      const drawn = (o) => { for (let x = o; x; x = x.parent) { if (!x.visible) return false; if (x === scene) return true; } return false; };
      return {
        under: things.children.filter((m) => !m.material?.map && m.scale.y < 16).length,
        bars: labels.filter((l) => l.bar || l.worker).map((l) => {
          const b = l.m.material.map.userData.bar, W = l.m.scale.x * view.k, H = l.m.scale.y * view.k;
          return { worker: l.worker, lane: l.lane ?? null, key: l.key ?? null, text: l.text, shown: drawn(l.m), frame: b ? (W * b.w) / b.W : 0, frameH: b ? (H * b.h) / b.H : 0,
                   segs: (l.fills || []).map((c) => ({ color: c.userData.color, w: c.parent === l.m ? c.scale.x * W : c.scale.x * view.k, visible: drawn(c) })) };
        }),
      };
    },
    // the whole-name tip showing on hover, if any
    // (`tip`: the hovered or followed station's, as before there were more; `tips`: every one shown, with its station)
    tip: () => { const t = tips.find((x) => x.m.visible && !x.worked); return t ? t.lines.join(" ") : null; },
    tips: () => tips.filter((x) => x.m.visible).map((x) => ({ key: x.key, text: x.lines.join(" ") })),
    snapshot() {
      const sx = (x) => (x - view.cx) * view.k + CWpx / 2, sy = (y) => (view.cy - y) * view.k + CHpx / 2;
      return { cols: 1, view: { ...view }, roof: sy(0), order: [...order], rooms: Object.fromEntries(order.map((k) => [k, { w: rooms[k].w }])),
               // every machine with a working loop, and which of its loop and still this frame shows (scripts/loops_check.py)
               loops: loopsDrawn.map((d) => ({ key: d.key, loop: !!d.loop.visible, still: !!d.still.visible, over: d.over })),
               slots: { ...slots },
               // every place's spot in world units, its floor's walking line `y` (beds, the cafe queue's first spot, stations), so a
               // check can hold a drawn sprite against the station the world names
               // (the cafe's queue fills right of the ladder from `x` and left from `both`, a CAFE_STEP apart)
               spots: Object.fromEntries(Object.entries(spots).map(([k, s]) => [k, { x: s.x, y: s.y, both: s.both ?? null, dl: s.x - LADDER_X, on: order[s.floor] }])),
               // `pose` the action it's at, `drawn` what this frame shows (`still`: one frame, unmoving; `fr` its acts frame),
               // `radio` talk, listen or hold
               // `art` the character it is drawn as (its name, or the face the world gave it), `own` whether from that
               // character's sheet (else a generic look's)
               workers: [...workers.values()].map((o) => ({ lane: o.lane, art: o.art, own: !!o.own, pose: o.pose, drawn: o.drawn, blanket: !!(o.blanket && o.blanket.visible), still: !!o.holdStill, fr: o.fr ?? null, radio: o.radio, walking: o.path.length > 0, floor: o.floor, x: sx(o.x), y: sy(o.y),
                                                            // where it is against its own floor and the ladder, so the floors moving under it isn't read as it moving
                                                            on: order[o.floor], dl: o.x - LADDER_X, df: o.y - floorTop[o.floor], wx: o.x, wy: o.y, moved: o.moved ?? 0, movedDt: o.movedDt ?? 0,
                                                            goal: o.pending || o.goal, face: o.face, meet: o.meet ? o.meet.side : null, place: o.place,
                                                            talking: o.meet ? o.icon.visible : false, icon: o.iconKind, iconOn: o.icon.visible,
                                                            bubble: o.meet && o.icon.visible ? { dx: o.icon.position.x - o.x, sx: o.icon.scale.x } : null })),
               labels: labels.filter((l) => l.m.visible).map((l) => { const s = l.m.scale; return { worker: l.worker, x: sx(l.m.position.x), y: sy(l.m.position.y),
                                                                         w: s.x * l.frac * view.k, h: s.y * view.k }; }) };
    },
    dispose() { disposed = true; clearInterval(releaseTimer); stopFrames(); for (const e of WAKE_ON) window.removeEventListener(e, wake, { capture: true }); artLanded.delete(wake); ro.disconnect(); window.removeEventListener("keydown", onKey); strip.remove(); card.remove(); textPlate.remove(); renderer.dispose(); el.remove(); },
    // hidden (main.ts): no frames drawn; back, the clock restarts at this frame, so the time away is no frame's length and
    // nothing leaps to make it up
    pause() { paused = true; stopFrames(); },
    // (mid pre-roll, the pre-roll's own loop goes on and schedules the frames when it ends)
    resume() { if (!paused || disposed) return; paused = false; last = clock.now(); if (!prerolling) nextFrame(0); },
    // a shot's document, put on the model at the start of every frame (main.ts)
    beforeFrame(fn) { beforeFrame = fn; },
  };
}
