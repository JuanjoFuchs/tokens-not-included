// THE MAGENTA FRINGE, CLEANED OFF THE PAGE'S THREAD (the cold-boot reading, road 3): the cast's
// sheets come lossy, so the pipeline's bake doesn't survive their encode (one count, 29 sheets: 20 dirty again, 693 visible pixels;
// lossless would be ~4.6x the bytes), and the page cleans each one as it loads (colony.ts `cleanFringe`). On a 4x phone that
// pass ran on the main thread, in the cold boot's mounted-to-agent gap. Here is the pass itself, once, as a pure function of
// the pixels, and the worker that runs it beside the page; the pixels shown are the same either way.

/** THE CLEAN, IN PLACE over one image's RGBA bytes, `w` pixels wide: the page's pass exactly, raster order included (it reads
 *  pixels it has already written: a lens taken see-through is the next pixel's left; the art pipeline's own pass ports the
 *  same quirk). SELF-CONTAINED, no import and no outer name, so its own text is the worker's code (WORKER_SOURCE). */
export function cleanPixels(d: Uint8ClampedArray, w: number, keepMagenta: boolean): void {
  const INK = 20;
  const pink = (i: number) => d[i] > d[i + 1] + 30 && d[i + 2] > d[i + 1] + 30;
  const hot = (i: number) => d[i] > 170 && d[i + 2] > 170 && d[i + 1] < 110;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    if (a === 0) { d[i] = d[i + 1] = d[i + 2] = INK; continue; }
    const edge = a < 255 || d[i - 1] < 255 || d[i + 7] < 255 || d[i + 3 - 4 * w] < 255 || d[i + 3 + 4 * w] < 255;
    const dark = Math.max(d[i], d[i + 2]) < 150;
    if ((a < 255 && pink(i)) || (edge && (hot(i) || (dark && pink(i))))) d[i] = d[i + 1] = d[i + 2] = INK;
    // the sheet's own colour left enclosed in a figure (inside a pair of glasses): see-through
    else if (!keepMagenta && hot(i) && Math.abs(d[i] - d[i + 2]) < 60) d[i + 3] = 0;
  }
}

/** THE WORKER: a sheet's file in, its cleaned bitmap out, upside down as WebGL wants it (as colony.ts's unclean path decodes
 *  one). It decodes, draws on a canvas, reads, cleans and writes back exactly as the main-thread pass does, so the pixels are
 *  the same; only the thread differs. Built from a Blob, so the page ships one bundle. */
export const WORKER_SOURCE = `const cleanPixels = ${cleanPixels.toString()};
onmessage = async (e) => {
  const { id, blob, keep } = e.data;
  try {
    const bm = await createImageBitmap(blob, { imageOrientation: "from-image", premultiplyAlpha: "none", colorSpaceConversion: "none" });
    const c = new OffscreenCanvas(bm.width, bm.height), g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(bm, 0, 0);
    bm.close();
    const im = g.getImageData(0, 0, c.width, c.height);
    cleanPixels(im.data, c.width, keep);
    g.putImageData(im, 0, 0);
    // (read back through the canvas, as the page's own path keeps them: a canvas stores premultiplied, so a part-covered
    // pixel's colour rounds there, and the page must see the same rounding; then the bytes, not a bitmap: a bitmap made
    // here came back GPU-backed, and the page reading its pixels cost a 317 ms readback on its thread, in one trace)
    const back = g.getImageData(0, 0, c.width, c.height);
    postMessage({ id, w: c.width, h: c.height, data: back.data.buffer }, [back.data.buffer]);
  } catch (err) { postMessage({ id, error: String(err) }); }
};`;

/** The worker's answer: the cleaned sheet's bytes, its size, or what went wrong. */
export interface Cleaned { id: number; w?: number; h?: number; data?: ArrayBuffer; error?: string }
/** The worker as the queue below sees it: what it is sent, and its answers. */
export interface CleanWorker { postMessage(m: { id: number; blob: Blob; keep: boolean }): void; onmessage: ((e: { data: Cleaned }) => void) | null; onerror?: ((e: unknown) => void) | null }
const realWorker = (): CleanWorker => new Worker(URL.createObjectURL(new Blob([WORKER_SOURCE], { type: "text/javascript" }))) as unknown as CleanWorker;
/** THE SHEET AS A CANVAS THE PAGE HOLDS, FROM THE BYTES (one trace: the worker's bitmap was GPU-backed, and the page
 *  reading its pixels cost a 317 ms readback; the next: a bitmap made here from the bytes was GPU-backed too, 411 ms
 *  before the first agent; main's own path pays 131 ms there). The bytes put on a canvas kept for reading
 *  (`willReadFrequently`, so in memory), which is what the page's own clean left: a CanvasTexture over it, the right way up,
 *  and every later read of its pixels a read of memory. */
const realCanvas = (c: Required<Pick<Cleaned, "w" | "h" | "data">>): Promise<HTMLCanvasElement> => {
  const cv = document.createElement("canvas");
  cv.width = c.w; cv.height = c.h;
  cv.getContext("2d", { willReadFrequently: true })!.putImageData(new ImageData(new Uint8ClampedArray(c.data), c.w, c.h), 0, 0);
  return Promise.resolve(cv);
};

/** The warm-up's image, a 1x1 transparent PNG, and its id, which no sheet's ever is. */
export const WARM_PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg=="), (ch) => ch.charCodeAt(0));
export const WARM_ID = -1;

/** HOW MANY WORKERS CLEAN AT ONCE (a world of fourteen working agents waited 0.78 s from mounting to its floors, five
 *  0.30 s: the floors wait for every awake agent's still, and one worker cleaned them one after another, 95 to 860 ms
 *  each): the stills a cold page waits on are cleaned side by side, each worker one sheet at a time. */
export const CLEAN_WORKERS = 3;

/** The page's cleaning workers, `count` of them, made the first time a sheet needs cleaning or when warmed (`warm`); null
 *  where a worker or an OffscreenCanvas is missing, and the page cleans on its own thread as before. `clean(blob, keep,
 *  urgent)`: the cleaned sheet on a canvas.
 *  ONE ACTION SHEET IN THE WORKERS AT A TIME, A STILL FIRST (measured CPU-only, the worker alone: all
 *  five agents 4.9 s sooner, the first 0.5 s later, its still sheet queued behind action sheets asked for at the same
 *  moment): a still sheet, which is all an agent needs to be drawn, goes in at once to the worker with the fewest sheets
 *  in it, before every waiting sheet that isn't. `make`: a worker, a real one unless a test hands its own. */
export function fringeWorker(make?: () => CleanWorker, toSheet: (c: Required<Pick<Cleaned, "w" | "h" | "data">>) => Promise<HTMLCanvasElement> = realCanvas,
                             count = CLEAN_WORKERS): { clean(blob: Blob, keep: boolean, urgent?: boolean): Promise<HTMLCanvasElement>; warm(): void } | null {
  if (!make && (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined" || typeof URL.createObjectURL !== "function")) return null;
  let workers: CleanWorker[] = [], next = 0, busy = false, warmed = false;
  const inside: number[] = [];   // (each worker's sheets in it now)
  const queue: { id: number; blob: Blob; keep: boolean; urgent: boolean; ok: (b: HTMLCanvasElement) => void; no: (e: Error) => void }[] = [];
  const waiting = new Map<number, { job: (typeof queue)[number]; at: number }>();
  // (the worker with the fewest sheets in it, the first such; a failed worker's count is Infinity, so it is never chosen)
  const freest = () => inside.indexOf(Math.min(...inside));
  // (with no worker left alive, the sheet fails: the page's load of it settles, and a still no longer holds the floors)
  const send = (job: (typeof queue)[number]) => {
    const at = freest();
    if (inside[at] === Infinity) {
      if (!job.urgent) busy = false;
      job.no(new Error("no cleaning worker left"));
      return;
    }
    inside[at]++;
    waiting.set(job.id, { job, at });
    workers[at].postMessage({ id: job.id, blob: job.blob, keep: job.keep });
  };
  const pump = () => {
    while (!busy && queue.length) {
      busy = true;
      send(queue.shift()!);
    }
  };
  // A WORKER THAT FAILS HANDS ITS SHEETS BACK: each goes to a worker still alive, or fails if none is, so no sheet waits on
  // an answer that will never come (the floors waited on such a still for STILLS_WAIT_MS, an action sheet for ever)
  const failed = (at: number) => {
    if (inside[at] === Infinity) return;
    inside[at] = Infinity;
    const stranded = [...waiting].filter(([, w]) => w.at === at);
    for (const [id, w] of stranded) {
      waiting.delete(id);
      if (!w.job.urgent) busy = false;
      if (w.job.urgent) send(w.job); else queue.unshift(w.job);
    }
    pump();
  };
  const ensure = () => {
    if (workers.length) return;
    workers = Array.from({ length: Math.max(1, count) }, () => (make ?? realWorker)());
    workers.forEach((worker, at) => {
      inside.push(0);
      worker.onerror = () => failed(at);
      worker.onmessage = (e) => {
        const w = waiting.get(e.data.id);
        if (!w) return;   // (and the warm-up's answer, which nobody waits for)
        waiting.delete(e.data.id);
        inside[w.at]--;
        if (!w.job.urgent) busy = false;
        const d = e.data;
        if (d.error || !d.data) w.job.no(new Error(d.error ?? "no pixels")); else toSheet({ w: d.w!, h: d.h!, data: d.data }).then(w.job.ok, w.job.no);
        pump();
      };
    });
  };
  return {
    /** THE WORKER MADE AND WARMED BEFORE THE FIRST SHEET (a live cold boot's trace: the worker was made only when the first
     *  still needed cleaning, at ~310 ms, and its first job took 415 -> 871 ms, ~170 ms of it the browser setting up the
     *  worker's GPU channel; the first agent was placed 9 ms after that answer): one 1x1 image through the whole path, its
     *  answer dropped, so the stills that land next are cleaned at once. Once; it holds no sheet back. */
    warm() {
      if (warmed) return;
      warmed = true;
      ensure();
      for (const worker of workers) worker.postMessage({ id: WARM_ID, blob: new Blob([WARM_PNG], { type: "image/png" }), keep: false });
    },
    clean(blob, keep, urgent = false) {
      ensure();
      // (AN URGENT SHEET GOES IN AT ONCE, to the freest worker, measured: one at a time held the first
      // agent's still sheet behind a sheet already in the worker, its placing 1.85 s -> 2.82 s; the rest still queue)
      return new Promise((ok, no) => {
        const job = { id: next++, blob, keep, urgent, ok, no };
        if (urgent) { send(job); return; }
        queue.push(job);
        pump();
      });
    },
  };
}
