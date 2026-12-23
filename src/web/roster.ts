// THE ROSTER BAR (JJ: "a bar on the bottom ... where I see in circles the agents' faces, so that
// I can select them there"): a round portrait per agent, those up first. Click one to follow it; click again to let go.
import { artBlob } from "./art";
import { faceOpacity, markOf, portraitOf, ringOf, shelfOf, sleepersRows, tourStep, type Tour } from "./agent-bar";
import { stillFile } from "./load-order";
import type { Model, ModelWorker } from "./model";
import { characterOf } from "./world";

const FACE = 96, HEAD = 0.5;   // the portrait's size, and how much of a cell's top is the head
const ROWS = 8, COLS = 4;

// (a character's file is the colony's own sheet, downloaded once for both: `artBlob`; asked for first, and ahead of the
// rest, since an empty ring says nothing; decoded off the page's thread. On a narrow frame, the phone still the colony asks
// for too: ./load-order.ts stillFile; the crop is in shares of the sheet, so it reads either size. A generic look's is its
// own portrait, drawn whole: ./agent-bar.ts portraitOf)
function face(lane: string, look: string, own: boolean, phone: ReadonlySet<string>): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = FACE;
  const p = portraitOf(own, lane, look, (f) => stillFile(f, phone));
  artBlob(p.file, "high").then((b) => createImageBitmap(b)).then((img) => {
    const g = c.getContext("2d")!;
    if (p.cut === null) g.drawImage(img, 0, 0, FACE, FACE);
    else {
      const cw = img.width / COLS, ch = img.height / ROWS, side = ch * HEAD;
      g.drawImage(img, (cw - side) / 2, p.cut * ch + ch * 0.06, side, side, 0, 0, FACE, FACE);
    }
    img.close();
  }, () => {});
  return c;
}

export function mountRoster(view: { follow(lane: string | null): void; following(): string | null }, own: Set<string>, phone: ReadonlySet<string> = new Set()) {
  const bar = document.createElement("div");
  bar.id = "roster";
  bar.setAttribute("aria-label", "Agents");
  // ITS NAME ON HOVER (JJ: "in the agent row that shows all their faces below in circles, I would like to
  // see their names on hover"): a plate over the face, at once. The bar scrolls, so a plate inside it would be cut
  // off; this one is the page's, placed over the face it names.
  const name = document.createElement("div");
  name.id = "roster-name";
  name.hidden = true;
  // FOLLOW WHO IS WORKING STANDS APART FROM THE BAR, TOP LEFT (JJ: "I would put it on the top left like we did with the
  // overlays on the top right"): its own glass panel, placed from the glass with the bar (main.ts placeBar)
  const follow = document.createElement("div");
  follow.id = "follow";
  const show = (b: HTMLButtonElement, lane: string) => {
    const r = b.getBoundingClientRect();
    name.textContent = lane;
    name.hidden = false;
    name.style.left = `${r.left + r.width / 2}px`;
    name.style.bottom = `${window.innerHeight - r.top + 8}px`;
  };
  const hide = () => { name.hidden = true; };
  const items = new Map<string, HTMLButtonElement>();
  // FOLLOW WHO IS WORKING (./agent-bar.ts tourStep): off until pressed; on, the view follows only agents at work, moving
  // between them; a click on a face takes the view back by hand and turns it off. Named by its title, as the overlay icons
  const tourBtn = document.createElement("button");
  tourBtn.id = "follow-working";
  tourBtn.title = "Follow who is working";
  tourBtn.setAttribute("aria-label", tourBtn.title);
  tourBtn.setAttribute("aria-pressed", "false");
  tourBtn.textContent = "◎";
  follow.append(tourBtn);
  // THE SLEEPERS SIT BEHIND ONE COUNTER AT THE BAR'S END (./agent-bar.ts shelfOf): a round button with a z and how many are
  // asleep, hidden when none is; a tap opens their faces above the bar, rows of five, three rows and a scroll past them
  // (index.html #sleepers), each a face to tap and follow as in the bar
  const count = document.createElement("button");
  count.id = "roster-sleepers";
  count.hidden = true;
  const list = document.createElement("div");
  list.id = "sleepers";
  list.setAttribute("aria-label", "Sleeping agents");
  list.hidden = true;
  const placeList = () => {
    const r = bar.getBoundingClientRect();
    list.style.bottom = `${window.innerHeight - r.top + 8}px`;
    list.style.left = `${Math.max(12, r.right - list.getBoundingClientRect().width)}px`;
  };
  count.onclick = () => { list.hidden = !list.hidden; count.setAttribute("aria-expanded", String(!list.hidden)); if (!list.hidden) placeList(); };
  document.body.append(bar, name, follow, list);
  let tour: Tour | null = null, barOrder: string[] = [], working = new Set<string>();
  const now = () => performance.now() / 1000;
  const touring = (on: boolean) => {
    tour = on ? { lane: null, since: now() } : null;
    tourBtn.setAttribute("aria-pressed", String(on));
    if (on) steer(); else view.follow(null);
    paint();
  };
  const steer = () => {
    if (!tour) return;
    const next = tourStep(tour, barOrder, working, now());
    if (next === tour) return;
    tour = next;
    view.follow(next.lane);
    paint();
  };
  tourBtn.onclick = () => touring(!tour);
  setInterval(steer, 1000);
  const sync = (workers: ModelWorker[]) => {
    const order = [...workers].sort((a, b) => Number(a.at.room === "sleep") - Number(b.at.room === "sleep") || a.lane.localeCompare(b.lane));
    for (const w of order) {
      let b = items.get(w.lane);
      // (its portrait is the character it is drawn as, ./world.ts characterOf; a face that changed is another portrait)
      const art = characterOf(w);
      if (b && b.dataset.art !== art) { b.dataset.art = art; b.replaceChildren(face(art, w.look, own.has(art), phone)); }
      if (!b) {
        const btn = (b = document.createElement("button"));
        b.setAttribute("aria-label", `Follow ${w.lane}`);
        b.onpointerenter = b.onfocus = () => show(btn, w.lane);
        b.onpointerleave = b.onblur = hide;
        b.dataset.art = art;
        b.append(face(art, w.look, own.has(art), phone));
        b.onclick = () => { if (tour) { tour = null; tourBtn.setAttribute("aria-pressed", "false"); } view.follow(view.following() === w.lane ? null : w.lane); paint(); };
        items.set(w.lane, b);
      }
      // (the ring is its context window, the mark whether it is at work: ./agent-bar.ts)
      b.style.setProperty("--ring", ringOf(w.color, w.context));
      const mark = markOf(w);
      b.dataset.mark = mark;
      b.style.opacity = faceOpacity(mark);
      b.classList.toggle("asleep", w.at.room === "sleep");
      b.classList.toggle("waiting", w.waiting);
    }
    const shelf = shelfOf(order);
    for (const lane of shelf.bar) bar.append(items.get(lane)!);
    for (const lane of shelf.asleep) list.append(items.get(lane)!);
    bar.append(count);
    count.hidden = !shelf.asleep.length;
    count.replaceChildren(Object.assign(document.createElement("span"), { textContent: "z" }), String(shelf.asleep.length));
    count.setAttribute("aria-label", `${shelf.asleep.length} asleep: show them`);
    if (!shelf.asleep.length) list.hidden = true;
    // (more than three rows: the list shows the top of the fourth, so a face below says there is more to scroll to)
    list.dataset.scrolls = String(sleepersRows(shelf.asleep.length).scrolls);
    count.setAttribute("aria-expanded", String(!list.hidden));
    if (!list.hidden) placeList();
    for (const [lane, b] of items) if (!workers.some((w) => w.lane === lane)) { if (b.matches(":hover")) hide(); b.remove(); items.delete(lane); }
    barOrder = order.map((w) => w.lane);
    working = new Set(workers.filter((w) => w.working).map((w) => w.lane));
    steer();
    paint();
  };
  const paint = () => {
    for (const [lane, b] of items) b.classList.toggle("followed", view.following() === lane);
    tourBtn.classList.toggle("followed", tour !== null);
  };
  // (the bar is the agents, not their sub-agents' copies: a copy is drawn in the colony only)
  return { update: (m: Model) => sync(m.workers.filter((w) => !w.copy)) };
}
