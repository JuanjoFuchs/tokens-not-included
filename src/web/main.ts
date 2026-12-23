import { startBoot } from "./boot";
import { castOf, clock, lapseAt, prerollAt } from "./clock";
import { mount } from "./colony";
import { startFrames } from "./frames";
import { hintFor, isLive } from "./hint";
import { barPlace, followPlace, NO_INSETS, parseInsets, type Insets } from "./insets";
import { Latest, Stopped } from "./latest";
import { phoneStills } from "./load-order";
import { mark } from "./marks";
import { mountRoster } from "./roster";
import { due, parseWorld, sequence, worldModel, type World } from "./world";

// (a cold boot's stages, ./marks.ts: the script is parsed and running)
mark("run");

// THE BOOT'S ASKS GO OUT FIRST, ALL AT ONCE (./boot.ts): the art's colony.json and the rooms, before
// anything here waits for the cast files or the first world
const boot = startBoot();

// HIDDEN, IT RESTS: Command Bridge keeps this page alive in a tab nobody may be looking at and says so (`{tni: "pause"}`,
// `{tni: "resume"}`, posted by its own origin); its own tab hidden is the same. Paused, its /world stream is closed and
// nothing checks the build, records a frame or draws one; back, it opens the stream at once, whose first event is the world
// of now, and draws on from there, never the time away
// (set up before anything waits, so a word from the parent as the page loads isn't lost)
let view: Awaited<ReturnType<typeof mount>> | null = null, recorder: ReturnType<typeof startFrames> | null = null;
let paused = false, parentPaused = false, pausedAt = 0;   // `pausedAt`: which pause, so a poll sent before it is dropped
let pollTimer: ReturnType<typeof setTimeout> | undefined, buildTimer: ReturnType<typeof setInterval> | undefined;
// (the live world's stream and the read waiting on it: here, with the rest of what a rest touches, since a pause can
// arrive while the page is still loading, before anything below has run)
const pushed = new Latest<{ now: number; world: unknown }>();
let stream: EventSource | null = null;
function rest() {
  const now = parentPaused || document.hidden;
  if (now === paused) return;
  paused = now;
  if (paused) { pausedAt++; clearTimeout(pollTimer); closeStream(); clearInterval(buildTimer); buildTimer = undefined; recorder?.pause(); view?.pause(); return; }
  view?.resume(); recorder?.resume(); if (view) watchBuild();
  if (polls) void poll();
}
const STAGED_POLL_MS = 250;   // a staged scene's read until its frames pick (poll); live has no timer
let polls = false, polling = false;   // `polls`: the first poll has been sent (what it reads is set up by then)
// THE GLASS OVER THIS FRAME (./insets.ts; JJ): Command Bridge posts where its top bar, side strip and
// transcript lie over the frame; the floors fit inside what's left and the avatar bar stands just above the bottom glass.
// Kept here as it arrives (a word before the colony is up included), handed to the colony once it is
let glass: Insets = NO_INSETS;
// (the overlay icons stand top right, the colony's own: the bottom row is the bar alone, JJ)
function placeBar() {
  const bar = document.getElementById("roster");
  if (!bar) return;
  const r = barPlace(innerWidth, glass);
  Object.assign(bar.style, { left: `${r.left}px`, bottom: `${r.bottom}px`, maxWidth: `${r.maxWidth}px` });
  const follow = document.getElementById("follow");
  const f = followPlace(glass);
  if (follow) Object.assign(follow.style, { top: `${f.top}px`, left: `${f.left}px` });
  view?.setBar(bar.getBoundingClientRect().height);
}
addEventListener("resize", placeBar);
addEventListener("message", (e) => {
  if (window.parent === window || e.source !== window.parent || e.origin !== location.origin) return;
  const ins = parseInsets(e.data);
  if (ins) { glass = ins; view?.setInsets(ins); placeBar(); return; }
  if (e.data?.tni !== "pause" && e.data?.tni !== "resume") return;
  parentPaused = e.data.tni === "pause";
  rest();
});
document.addEventListener("visibilitychange", rest);
rest();

// THE BAR COMES FIRST: who's here shouldn't wait for the colony's art
const [own, hues]: [{ characters?: string[]; phone?: string[] } | null, Record<string, string>] = await Promise.all([
  fetch("./cast/colony.json").then((r) => (r.ok ? r.json() : null)).catch(() => null),
  fetch("./cast/roster.json").then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
]);
// (a narrow frame's stills at half size, decided once here, so the bar and the colony fetch the one file: ./load-order.ts)
const phone = phoneStills(innerWidth, innerHeight, own?.phone ?? []);
const roster = mountRoster({ follow: (lane) => view?.follow(lane), following: () => view?.following() ?? null }, new Set<string>(own?.characters ?? []), phone);
mark("bar");
let leaving = false;     // a reload aborts the poll in flight, which is no error (e2e, 2 runs of 3)
addEventListener("pagehide", () => { leaving = true; });
addEventListener("beforeunload", () => { leaving = true; });

// WHERE THE WORLD COMES FROM (spec 002 FR7): the live world, pushed (`/world/stream`), or a fixture played in its own time
// from the moment the page opens: `?state=<name>` a world fixture, `?agents=<name>` an agent-state fixture through the
// transform, which the server runs (`/world?agents=`): the page holds no rule of place or activity (stage 4), so it can't
// run one
// WHO SPEAKS RIDES IN THE WORLD (JJ: "the animations are behind the reality on Command Bridge"): the server redoes
// each radio from Command Bridge's voice of the moment and pushes the world when it changes, so a talk or listen shows as
// it happens though the world itself moves once a second
const fetchSeq = async (url: string, what: string) => {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(`no ${what} (${r.status})`);
  return sequence<World>(await r.json());
};
const q = new URLSearchParams(location.search);
// a fixture's clock starts once the workers can be drawn, so a check sees it from its first document
let drawing = false, t0 = 0;
// ...or, with `&step`, one document at a time as a check asks (`__tniStep(i)`): a fixture's own gaps run from a second, too
// short to settle a walk, to fifteen minutes, too long to wait out
let stepAt: number | null = q.has("step") ? 0 : null;
(window as any).__tniStep = (i: number) => { stepAt = i; };
// WHERE A WORLD'S TIME IS ON THIS PAGE'S CLOCK (`clockAt`: the page's seconds when it was the world's `t`): a fixture's
// document is due at its own offset from the first; the live world says what time it is where it was made (`X-TNI-Now`),
// so a move's arrival lands when the world means it to, however late the poll
let clockAt: number | null = null;
// (`t0` and every time here in seconds on the page's clock, ./clock.ts: the real one live, a shot's own under `?shot=`)
// (a staged scene's time-lapse, `&lapse=<x>`: its documents due x times sooner, ./clock.ts lapseAt; 1 live)
const lapse = lapseAt(location.search, q.has("state") || q.has("agents") || q.has("contract"));
// (a staged scene's backdrop: web/index.html's html.staged, the colony's dark round a building narrower than the screen)
if (q.has("state") || q.has("agents") || q.has("contract")) document.documentElement.classList.add("staged");
const pick = (worlds: World[]) => () => {
  if (stepAt !== null) { clockAt = null; return worlds[Math.min(stepAt, worlds.length - 1)]; }
  const d = due(worlds, drawing ? (clock.now() - t0) * lapse : 0);
  clockAt = drawing ? t0 + (d.t - worlds[0].t) / lapse : null;
  return d;
};
// A STAGED SCENE'S DOCUMENTS ARE PICKED AT EACH FRAME (`framePick`), never on the poll's timer, so which document a frame
// draws depends on its time alone: a shot's frames, and a scene played for a recording. A TIME-LAPSE NEVER SKIPS ONE (JJ,
// of the story's git scene: "I see commits appear but I don't see the commit station being
// activated"): at `&lapse=600` a minute's document is due every 100 ms, and the 250 ms poll drew one in three (read off
// the page as it played: 35 commits landing, the commit's own document drawn before 12). The live world has no fixed scene: it polls.
let framePick: (() => World) | null = null;
// (a staged scene's documents, whose cast its clock waits for; null live)
let scene: World[] | null = null;
// (and its pick of the document due now, for a pre-roll's steps: `prerollAt`; null live)
let scenePick: (() => World) | null = null;
async function source(): Promise<() => Promise<World>> {
  const fixture = q.has("state") ? fetchSeq(`./fixtures/world/${encodeURIComponent(q.get("state")!)}.json`, `world fixture ${q.get("state")}`)
    : q.has("agents") ? fetchSeq(`./world?agents=${encodeURIComponent(q.get("agents")!)}`, `agent-state fixture ${q.get("agents")}`)
    // (a contract fixture: the gatherer's stream through the server's builder, transform and overlays, as live; the scenes
    // for a recording)
    : q.has("contract") ? fetchSeq(`./world?contract=${encodeURIComponent(q.get("contract")!)}`, `contract fixture ${q.get("contract")}`) : null;
  if (fixture) { scene = (await fixture).map(parseWorld); const p = pick(scene); scenePick = p; framePick = p; return async () => p(); }
  if (clock.shot !== null) throw new Error("?shot= needs a fixture: ?state=<name>, ?agents=<name> or ?contract=<name>");
  // LIVE, THE WORLD IS PUSHED (./latest.ts, the server's /world/stream): each world as it changes, with what time it is
  // where it was made; opened on the first read and again after a rest, whose first event is the world at once
  return async () => {
    stream ??= openStream();
    const m = await pushed.next(), w = parseWorld(m.world), now = Number(m.now);
    clockAt = Number.isFinite(now) && now > 0 ? clock.now() - (now - w.t) : null;
    return w;
  };
}
function openStream(): EventSource {
  const es = new EventSource("./world/stream");
  es.onmessage = (e) => { try { pushed.push(JSON.parse(e.data)); } catch { /* not a world: dropped */ } };
  return es;
}
/** Resting: the stream closed, and the read waiting on it let go (`Stopped`), so the resume reads afresh. */
function closeStream() { stream?.close(); stream = null; pushed.stop(); }
const current = await source().catch((e) => { console.error(e); (window as any).__fatal = String(e); return null; });

// (a meeting's turns run on the page clock of the world that set them: a world whose t hasn't moved, only its radios, keeps
// that clock, so a redraw for the voice alone doesn't restart a meeting's turns)
let world: World | null = null, worldPerf = 0;
// (an empty live building says why in one line, ./hint.ts; a staged scene never does)
const live = isLive(q), hintEl = document.getElementById("hint");
function showHint() {
  const line = hintFor(world, live);
  if (hintEl) { hintEl.textContent = line ?? ""; hintEl.hidden = line === null; }
}
function draw() {
  if (!world) return;
  (window as any).__tniWorld = world;   // what was drawn, for the checks
  const m = worldModel(world, worldPerf, { hues });
  view?.update(m);
  roster.update(m);
  placeBar();   // (faces come and go, so the bar's size with them)
  showHint();
}
function take(next: World) {
  if (clockAt !== null) worldPerf = clockAt;
  else if (next.t !== world?.t) worldPerf = clock.now();
  if (next === world && framePick) return;   // (a staged frame with no new document: the model already has it)
  world = next;
  mark("world");
  draw();
}
async function poll() {
  if (!current || paused || polling) return;
  polling = true;
  clearTimeout(pollTimer);
  const asked = pausedAt;
  try {
    const next = await current();
    // (a world asked for before a pause is from then: dropped, and the one asked for at the resume drawn instead)
    if (asked === pausedAt) take(next);
  } catch (e) { if (!leaving && !(e instanceof Stopped)) console.error(e); /* the server restarting: keep the last picture */ }
  polling = false;
  if (paused || (framePick && view)) return;   // (a staged scene's frames pick its documents from here on)
  // (live, the next read waits on the stream itself: no timer between them. A staged scene's read answers at once, so
  // until its frames pick (the view mounted) it is asked every STAGED_POLL_MS, never in a loop of zero timers)
  if (asked !== pausedAt) void poll();
  else pollTimer = setTimeout(poll, framePick ? STAGED_POLL_MS : 0);
}
polls = true;
// (the first world and the colony load side by side: mount no longer waits behind the world, the draw below waits for both)
const firstPoll = poll();

// (no wait for the faces: the colony's art no longer holds this thread as it loads, so the bar fills beside it; and the
// private colony.json read above is handed over, not asked for again, as the art's is from the boot)
view = await mount(document.getElementById("colony")!, own && { ...own, phone_now: [...phone] }, boot);
await firstPoll;
view.setInsets(glass); placeBar();   // (the glass posted while it loaded, and the bar's height, before the first fit is kept)
mark("mounted");
(window as any).__tni = view;
// (cast: set inside `source()`, which the checker's narrowing doesn't see)
const framing = framePick as (() => World) | null;
if (framing) view.beforeFrame(() => take(framing()));
draw();   // the world already polled, so the colony knows who's here, and asks for their art, without waiting for the next poll
// (a shot records nothing: its frames are a staged scene's, not what was seen live)
recorder = clock.shot === null ? startFrames(view) : null;
// a staged scene's clock starts with its whole cast in (./clock.ts `castOf`), so nobody joins it late; live, as the floors draw
// A STAGED SCENE'S PRE-ROLL (`&preroll=<s>`, ./clock.ts prerollAt, null live): its first seconds stepped through undrawn
// before its second 0, each step's document on the model; then the scene starts, its cues counting from there, and a page
// in a frame tells its parent (a recording page holds its black until then)
// (the floors drawn: a cold boot's last stage, ./marks.ts)
void view.ready.then(() => { mark("floors"); }).then(() => view!.castReady(castOf(scene))).then(async () => {
  clock.start(); drawing = true; t0 = clock.now();
  const pre = prerollAt(location.search, scene !== null), steps = scenePick;
  if (pre !== null && steps) await view!.preroll(pre, () => take(steps()));
  view!.startScene();
  if (pre !== null) { (window as any).__prerolled = true; if (window.parent !== window) window.parent.postMessage({ tni: "prerolled" }, "*"); }
});

// A NEW BUILD LANDS BY ITSELF, CAMERA KEPT: the page checks what's on disk, and reloads into the same view
const CAMERA_KEY = "tni-camera";
const kept = clock.shot === null ? sessionStorage.getItem(CAMERA_KEY) : null;
if (kept) { sessionStorage.removeItem(CAMERA_KEY); view.setCamera(JSON.parse(kept)); }
let build: string | null = null;
function watchBuild() {
  if (buildTimer !== undefined) return;
  buildTimer = setInterval(async () => {
    const now = await fetch("./build", { cache: "no-store" }).then((r) => (r.ok ? r.text() : null)).catch(() => null);
    if (!now) return;
    if (build && now !== build) { sessionStorage.setItem(CAMERA_KEY, JSON.stringify(view!.camera())); location.reload(); }
    build = now;
  }, 2000);
}
// (paused while it loaded: it waits for the resume)
if (paused) { recorder?.pause(); view.pause(); } else if (clock.shot === null) watchBuild();
