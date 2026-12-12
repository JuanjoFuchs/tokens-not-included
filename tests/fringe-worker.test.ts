// THE FRINGE CLEANED OFF THE PAGE'S THREAD (src/web/fringe.ts): the worker's message, run with stand-ins for the browser's
// bitmap and canvas, decodes the right way up, cleans as the page's own clean does, and hands back the cleaned pixels; it
// takes sheets in the page's order and is warmed once; and the page wires it so. That its clean matches the art pipeline's
// independent port on real sheets is fringe-pipeline's, with the pipeline. What only a browser can show (its canvas round
// trip) is cold_boot's slot run.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { CLEAN_WORKERS, cleanPixels, fringeWorker, WARM_ID, WARM_PNG, WORKER_SOURCE } from "../src/web/fringe";

const REPO = join(__dirname, "..");
const differing = (a: Uint8ClampedArray, b: Uint8ClampedArray) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; };
// (a made-up 4x4 sheet with something for each rule of the clean: see-through pixels, a part-covered pink one, the sheet's
// own colour on an edge and enclosed in the figure, and plain figure pixels)
const W = 4, H = 4;
const SHEET = new Uint8ClampedArray([
  [0, 0, 0, 0], [220, 40, 220, 128], [220, 40, 220, 255], [0, 0, 0, 0],
  [90, 140, 90, 255], [100, 150, 100, 255], [100, 150, 100, 255], [90, 140, 90, 255],
  [100, 150, 100, 255], [220, 40, 220, 255], [100, 150, 100, 255], [60, 20, 70, 200],
  [0, 0, 0, 0], [100, 150, 100, 255], [100, 150, 100, 255], [0, 0, 0, 0],
].flat());
const cleaned = (() => { const d = new Uint8ClampedArray(SHEET); cleanPixels(d, W, false); return d; })();

describe("the worker's message", () => {
  // (a trace: a bitmap the worker made came back GPU-backed, and the page's read of its pixels cost a 317 ms readback;
  // it hands back the bytes, read back through its canvas as the page's own path keeps them, and makes no bitmap)
  it("decodes the right way up, cleans what it read, and hands back the cleaned bytes through its canvas, transferred, no bitmap", async () => {
    // (the made-up sheet is not already clean: the case proves a clean that does something)
    expect(differing(SHEET, cleaned)).toBeGreaterThan(0);
    const [w, h] = [W, H], calls: { opts: Record<string, string>; from: string }[] = [];
    let posted: { id: number; w?: number; h?: number; data?: ArrayBuffer; error?: string } | null = null, sent: unknown[] = [];
    // (stand-ins: a bitmap is its pixels; a canvas keeps what is drawn or put on it)
    const ctx = {
      createImageBitmap: async (src: { blob?: true; data?: Uint8ClampedArray }, opts: Record<string, string>) => {
        calls.push({ opts, from: src.blob ? "blob" : "canvas" });
        return { width: w, height: h, data: src.blob ? new Uint8ClampedArray(SHEET) : new Uint8ClampedArray(src.data!), close() {} };
      },
      OffscreenCanvas: class {
        width: number; height: number; data: Uint8ClampedArray<ArrayBufferLike> = new Uint8ClampedArray(0);
        constructor(cw: number, ch: number) { this.width = cw; this.height = ch; }
        getContext() {
          return { drawImage: (bm: { data: Uint8ClampedArray }) => { this.data = new Uint8ClampedArray(bm.data); },
                   getImageData: () => ({ data: new Uint8ClampedArray(this.data) }),
                   putImageData: (im: { data: Uint8ClampedArray }) => { this.data = im.data; } };
        }
      },
      postMessage: (m: typeof posted, transfer: unknown[] = []) => { posted = m; sent = transfer; },
      onmessage: null as null | ((e: { data: unknown }) => Promise<void>),
    };
    runInNewContext(WORKER_SOURCE, ctx);
    await ctx.onmessage!({ data: { id: 7, blob: { blob: true }, keep: false } });
    expect(calls.map((c) => [c.from, c.opts.imageOrientation])).toEqual([["blob", "from-image"]]);
    expect([posted!.id, posted!.w, posted!.h]).toEqual([7, w, h]);
    expect(sent).toEqual([posted!.data]);
    expect(differing(new Uint8ClampedArray(posted!.data!), cleaned)).toBe(0);
  }, 60_000);
  // (the first agent came 0.5 s later on the worker alone, its still sheet queued behind action sheets)
  // (one at a time held the still sheet behind the sheet already in the worker; an urgent one goes in at once)
  it("action sheets one at a time; a still sheet goes into the worker at once, beside the one already there", async () => {
    const posted: number[] = [];
    const fake = { onmessage: null as null | ((e: { data: { id: number; w?: number; h?: number; data?: ArrayBuffer } }) => void), postMessage: (m: { id: number }) => { posted.push(m.id); } };
    const w = fringeWorker(() => fake, async () => ({}) as HTMLCanvasElement, 1)!;
    const blob = {} as Blob, done: string[] = [];
    const acts = [0, 1, 2].map((n) => w.clean(blob, false).then(() => { done.push(`acts${n}`); }));
    // (the first action sheet is in the worker; the other two wait)
    expect(posted).toEqual([0]);
    const still = w.clean(blob, false, true).then(() => { done.push("still"); });
    expect(posted).toEqual([0, 3]);       // the still sheet, at once, without waiting for action sheet 0
    const answer = async (id: number) => { fake.onmessage!({ data: { id, w: 1, h: 1, data: new ArrayBuffer(4) } }); await new Promise((ok) => setTimeout(ok, 0)); };
    await answer(3);
    expect(posted).toEqual([0, 3]);       // its answer frees no place: action sheet 0 still holds the one
    await answer(0);
    expect(posted).toEqual([0, 3, 1]);
    await answer(1); await answer(2);
    await Promise.all([...acts, still]);
    expect([posted, done]).toEqual([[0, 3, 1, 2], ["still", "acts0", "acts1", "acts2"]]);
  });
  // (a live cold boot's trace: the worker made at the first still, its first job 415 -> 871 ms, ~170 ms the worker's GPU
  // channel; the first agent placed 9 ms after that answer)
  it("warmed: made at once and sent one 1x1 image, once; its answer is dropped and holds no sheet back", async () => {
    const posted: { id: number; blob: Blob }[] = [];
    let made = 0;
    const fake = { onmessage: null as null | ((e: { data: { id: number; w?: number; h?: number; data?: ArrayBuffer } }) => void), postMessage: (m: { id: number; blob: Blob }) => { posted.push(m); } };
    const w = fringeWorker(() => { made++; return fake; }, async () => ({}) as HTMLCanvasElement, 1)!;
    w.warm(); w.warm();
    expect(made).toBe(1);
    expect(posted.map((p) => p.id)).toEqual([WARM_ID]);
    expect(posted[0].blob.type).toBe("image/png");
    expect([...WARM_PNG.slice(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);   // a PNG's signature
    // (a sheet asked for while the warm-up is in the worker goes in at once: the warm-up takes no place in the queue)
    const done = w.clean({} as Blob, false).then(() => "acts");
    expect(posted.map((p) => p.id)).toEqual([WARM_ID, 0]);
    fake.onmessage!({ data: { id: WARM_ID, w: 1, h: 1, data: new ArrayBuffer(4) } });
    fake.onmessage!({ data: { id: 0, w: 1, h: 1, data: new ArrayBuffer(4) } });
    expect(await done).toBe("acts");
    expect(made).toBe(1);
  });
  // (a world of fourteen working agents waited 0.78 s from mounting to its floors against 0.30 s for five: one worker
  // cleaned every awake agent's still one after another)
  it("several workers: the stills go in side by side, each to the worker with the fewest sheets, and action sheets still one at a time", async () => {
    const fakes = [0, 1, 2].map(() => {
      const f = { posted: [] as number[], onmessage: null as null | ((e: { data: { id: number; w?: number; h?: number; data?: ArrayBuffer } }) => void),
        postMessage: (m: { id: number }) => { f.posted.push(m.id); } };
      return f;
    });
    let made = 0;
    const w = fringeWorker(() => fakes[made++], async () => ({}) as HTMLCanvasElement, 3)!;
    const blob = {} as Blob;
    const stills = [0, 1, 2, 3].map(() => w.clean(blob, false, true));
    // (three stills, one in each worker at once; the fourth to the first of the freest)
    expect(fakes.map((f) => f.posted)).toEqual([[0, 3], [1], [2]]);
    const acts = [0, 1].map(() => w.clean(blob, false));
    // (one action sheet in, to the freest worker; the other waits)
    expect(fakes.map((f) => f.posted)).toEqual([[0, 3], [1, 4], [2]]);
    const answer = async (f: (typeof fakes)[number], id: number) => { f.onmessage!({ data: { id, w: 1, h: 1, data: new ArrayBuffer(4) } }); await new Promise((ok) => setTimeout(ok, 0)); };
    // (its answer lets the next action sheet in, to the first of the freest: workers 1 and 2 hold one each)
    await answer(fakes[1], 4);
    expect(fakes.map((f) => f.posted)).toEqual([[0, 3], [1, 4, 5], [2]]);
    await answer(fakes[0], 0); await answer(fakes[0], 3); await answer(fakes[1], 1); await answer(fakes[2], 2); await answer(fakes[1], 5);
    await Promise.all([...stills, ...acts]);
    expect(made).toBe(3);
  });
  // (a worker that fails never answers: its sheets would wait for ever, a still holding the floors back STILLS_WAIT_MS)
  it("a worker that fails hands its sheets to one still alive, takes no more, and with none left alive a sheet fails", async () => {
    type Fake = { posted: number[]; onerror?: ((e: unknown) => void) | null; onmessage: null | ((e: { data: { id: number; w?: number; h?: number; data?: ArrayBuffer } }) => void); postMessage(m: { id: number }): void };
    const fakes: Fake[] = [0, 1].map(() => { const f: Fake = { posted: [], onmessage: null, postMessage: (m) => { f.posted.push(m.id); } }; return f; });
    let made = 0;
    const w = fringeWorker(() => fakes[made++], async () => ({}) as HTMLCanvasElement, 2)!;
    const blob = {} as Blob, done: string[] = [];
    const s0 = w.clean(blob, false, true).then(() => done.push("s0"), () => done.push("s0 failed"));
    const a0 = w.clean(blob, false).then(() => done.push("a0"), () => done.push("a0 failed"));
    expect(fakes.map((f) => f.posted)).toEqual([[0], [1]]);
    // (worker 0 fails with still 0 in it: the still goes to worker 1, beside action sheet 1)
    fakes[0].onerror!(new Error("gone"));
    expect(fakes.map((f) => f.posted)).toEqual([[0], [1, 0]]);
    // (a later still goes to worker 1 too, never to the failed one)
    const s2 = w.clean(blob, false, true).then(() => done.push("s2"), () => done.push("s2 failed"));
    expect(fakes.map((f) => f.posted)).toEqual([[0], [1, 0, 2]]);
    // (worker 1 fails too: what it held fails, and so does whatever comes after)
    fakes[1].onerror!(new Error("gone"));
    const a3 = w.clean(blob, false).then(() => done.push("a3"), () => done.push("a3 failed"));
    await Promise.all([s0, a0, s2, a3]);
    expect(done.sort()).toEqual(["a0 failed", "a3 failed", "s0 failed", "s2 failed"]);
  });
  it("the page makes its workers at the pool's own count, three", () => {
    const src = readFileSync(join(REPO, "src", "web", "colony.ts"), "utf8");
    expect(src).toContain("const fringe = fringeWorker();");
    expect(CLEAN_WORKERS).toBe(3);
  });
  it("warmed: each worker sent its one 1x1 image, once", () => {
    const posted: number[][] = [[], [], []];
    let made = 0;
    const w = fringeWorker(() => { const i = made++; return { onmessage: null, postMessage: (m: { id: number }) => { posted[i].push(m.id); } }; }, async () => ({}) as HTMLCanvasElement, 3)!;
    w.warm(); w.warm();
    expect([made, posted]).toEqual([3, [[WARM_ID], [WARM_ID], [WARM_ID]]]);
  });
  it("the page warms it as it mounts, only where some art is still to be cleaned", () => {
    const src = readFileSync(join(REPO, "src", "web", "colony.ts"), "utf8").replaceAll("\r\n", "\n");
    expect(src).toMatch(/const cleanBase = meta\.fringe !== "baked", cleanOwn = own\?\.fringe !== "baked";\n(?:\s*\/\/.*\n)*\s*if \(cleanBase \|\| cleanOwn\) fringe\?\.warm\(\);/);
  });
  it("the page marks a cast member's still sheet urgent, and nothing else", () => {
    const src = readFileSync(join(REPO, "src", "web", "colony.ts"), "utf8");
    expect(src).toContain("fringe.clean(b, keepMagenta, STILL_SHEET.test(url))");
    const still = new RegExp(/const STILL_SHEET = (\/.*\/);/.exec(src)![1].slice(1, -1));
    expect(["./cast/char-vega.webp", "./cast/charmove-vega.webp", "./cast/characts-vega.webp", "./cast/hd/vega/char-4.webp", "./art/workers-c.webp"].map((u) => still.test(u)))
      .toEqual([true, false, false, false, false]);
  });
  it("where there is no Worker (here, and an old browser) the page cleans on its own thread", () => {
    expect(fringeWorker()).toBeNull();
    const src = readFileSync(join(REPO, "src", "web", "colony.ts"), "utf8");
    expect(src).toMatch(/if \(clean && !fringe\) \{\r?\n[^\n]*\r?\n\s*const c = cleanFringe\(new THREE\.Texture\(bm\), keepMagenta\);/);
    expect(src).toMatch(/new THREE\.CanvasTexture\(await artBlob\(url\)\.then\(\(b\) => \{[^\n]*return fringe\.clean\(b, keepMagenta, STILL_SHEET\.test\(url\)\); \}\)/);
  });
});
