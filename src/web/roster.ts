// THE ROSTER BAR (JJ: "a bar on the bottom ... where I see in circles the agents' faces, so that
// I can select them there"): a round portrait per agent, those up first. Click one to follow it; click again to let go.
import { artBlob } from "./art";
import type { Model, ModelWorker } from "./model";
import { characterOf } from "./world";

const FACE = 96, HEAD = 0.5;   // the portrait's size, and how much of a cell's top is the head
const IDLE_ROW = 7;            // the atlases' row holding the idle stand
const ROWS = 8, COLS = 4;

// (the file is the colony's own sheet, downloaded once for both: `artBlob`; asked for first, and ahead of the rest, since an
// empty ring says nothing; decoded off the page's thread)
function face(lane: string, look: string, own: boolean): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = FACE;
  artBlob(own ? `./cast/char-${lane}.webp` : `./art/workers-${look}.webp`, "high").then((b) => createImageBitmap(b)).then((img) => {
    const cw = img.width / COLS, ch = img.height / ROWS, side = ch * HEAD;
    c.getContext("2d")!.drawImage(img, (cw - side) / 2, IDLE_ROW * ch + ch * 0.06, side, side, 0, 0, FACE, FACE);
    img.close();
  }, () => {});
  return c;
}

export function mountRoster(view: { follow(lane: string | null): void; following(): string | null }, own: Set<string>) {
  const bar = document.createElement("div");
  bar.id = "roster";
  bar.setAttribute("aria-label", "Agents");
  // ITS NAME ON HOVER (JJ: "in the agent row that shows all their faces below in circles, I would like to
  // see their names on hover"): a plate over the face, at once. The bar scrolls, so a plate inside it would be cut
  // off; this one is the page's, placed over the face it names.
  const name = document.createElement("div");
  name.id = "roster-name";
  name.hidden = true;
  document.body.append(bar, name);
  const show = (b: HTMLButtonElement, lane: string) => {
    const r = b.getBoundingClientRect();
    name.textContent = lane;
    name.hidden = false;
    name.style.left = `${r.left + r.width / 2}px`;
    name.style.bottom = `${window.innerHeight - r.top + 8}px`;
  };
  const hide = () => { name.hidden = true; };
  const items = new Map<string, HTMLButtonElement>();
  const sync = (workers: ModelWorker[]) => {
    const order = [...workers].sort((a, b) => Number(a.at.room === "sleep") - Number(b.at.room === "sleep") || a.lane.localeCompare(b.lane));
    for (const w of order) {
      let b = items.get(w.lane);
      // (its portrait is the character it is drawn as, ./world.ts characterOf; a face that changed is another portrait)
      const art = characterOf(w);
      if (b && b.dataset.art !== art) { b.dataset.art = art; b.replaceChildren(face(art, w.look, own.has(art))); }
      if (!b) {
        const btn = (b = document.createElement("button"));
        b.setAttribute("aria-label", `Follow ${w.lane}`);
        b.onpointerenter = b.onfocus = () => show(btn, w.lane);
        b.onpointerleave = b.onblur = hide;
        b.style.setProperty("--ring", w.color);
        b.dataset.art = art;
        b.append(face(art, w.look, own.has(art)));
        b.onclick = () => { view.follow(view.following() === w.lane ? null : w.lane); paint(); };
        items.set(w.lane, b);
      }
      b.classList.toggle("asleep", w.at.room === "sleep");
      b.classList.toggle("waiting", w.waiting);
      bar.append(b);
    }
    for (const [lane, b] of items) if (!workers.some((w) => w.lane === lane)) { if (b.matches(":hover")) hide(); b.remove(); items.delete(lane); }
    paint();
  };
  const paint = () => { for (const [lane, b] of items) b.classList.toggle("followed", view.following() === lane); };
  // (the bar is the agents, not their sub-agents' copies: a copy is drawn in the colony only)
  return { update: (m: Model) => sync(m.workers.filter((w) => !w.copy)) };
}
