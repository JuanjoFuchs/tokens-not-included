// WHAT THE PAGE SHOWED, second by second: each second who it drew and where, every 5 s a small JPEG, sent to the
// local server, which keeps 15 minutes. A report of "it looked wrong at 11:55" can be checked against that instant.
const SEND_EVERY = 10, IMAGE_EVERY = 5, MAX_W = 960;

// (paused while the page is hidden: a frame of a scene nobody sees is the same frozen picture every time)
// NO PICTURE BEFORE THE FIRST AGENT (on the cold-boot trace): a picture is the WebGL canvas read back
// from the GPU on the page's thread (245 ms under a 4x CPU), and the first tick fell 1 s after mount, so on a phone, mounted at
// 4.4 s and its first agent at 16.6 s, about two of them landed inside the boot. Pictures start with the first image tick
// after an agent is drawn (`drawnYet`); the second-by-second record of who is where runs from the start as before, and the
// boot itself is the stage marks' (./marks.ts).
// ...OR 30 S AFTER MOUNT, WHICHEVER COMES FIRST: a colony with nobody in it
// never draws an agent, and its /frames would hold no picture at all; by the clock, not by ticks, which fall behind on a
// busy phone (one run: five ticks took 16 s)
export const PICTURES_WITHOUT_AGENT_MS = 30_000;
// A PICTURE EVERY 5 S OF THE CLOCK, NOT EVERY FIFTH TICK: a busy page's
// one-second timer falls behind (one run: five ticks took 16 s), so a tick count spread its pictures 16 s apart.
// The first comes on the first tick it is due, then one on the first tick 5 s or more after the last.
export const PICTURE_EVERY_MS = IMAGE_EVERY * 1000;
export function startFrames(view: { snapshot(): any; capture(): HTMLCanvasElement | null; takeRetargets(): unknown[]; drawnYet(): boolean }): { pause(): void; resume(): void } {
  if (/[?&]frames=0/.test(location.search)) return { pause() {}, resume() {} };
  const mounted = Date.now();
  const picturesDue = () => view.drawnYet() || Date.now() - mounted >= PICTURES_WITHOUT_AGENT_MS;
  let lastPicture: number | null = null;
  const pictureNow = () => picturesDue() && (lastPicture === null || Date.now() - lastPicture >= PICTURE_EVERY_MS);
  let tick = 0, buf: unknown[] = [], timer: ReturnType<typeof setInterval> | null = null;
  const control = { pause() { if (timer !== null) clearInterval(timer); timer = null; }, resume() { if (timer === null) timer = setInterval(record, 1000); } };
  control.resume();
  return control;
  function record() {
    try {
      const snap = view.snapshot(), t = Date.now() / 1000;
      const frame: Record<string, unknown> = { t, order: snap.order, view: snap.view, retargets: view.takeRetargets(),
        workers: snap.workers.map((w: any) => ({ lane: w.lane, pose: w.pose, floor: w.floor, walking: w.walking, x: Math.round(w.x), y: Math.round(w.y) })) };
      if (pictureNow()) {
        lastPicture = Date.now();
        const c = view.capture();
        if (c?.width) {
          const k = Math.min(1, MAX_W / c.width), out = document.createElement("canvas");
          out.width = Math.round(c.width * k); out.height = Math.round(c.height * k);
          const g = out.getContext("2d")!;
          g.fillStyle = "#0b0f17"; g.fillRect(0, 0, out.width, out.height);
          g.drawImage(c, 0, 0, out.width, out.height);
          frame.jpeg = out.toDataURL("image/jpeg", 0.6).split(",")[1];
        }
      }
      buf.push(frame);
      if (++tick % SEND_EVERY === 0) {
        const body = JSON.stringify(buf);
        buf = [];
        fetch("./frames", { method: "POST", headers: { "Content-Type": "application/json" }, body }).catch(() => {});
      }
    } catch (e) { console.error(e); }
  }
}
