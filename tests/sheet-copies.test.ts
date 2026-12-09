// A SPRITE SHEET'S COPY ON THE PAGE ONLY WHILE SOMETHING READS IT (src/web/sheet-copies.ts): let go once uploaded and
// unread for a while, fetched back by the read that finds it gone, and after a lost GPU context a blank stand-in, then the
// copy back and uploaded again.
import { describe, expect, it } from "vitest";
import { RELEASE_AFTER_MS, SheetCopies, type SheetTexture } from "../src/web/sheet-copies";

type Img = { id: string; width: number; height: number; freed: boolean };
const img = (id: string): Img => ({ id, width: 64, height: 32, freed: false });

function setup() {
  let t = 0;
  const ops = {
    size: (i: unknown) => { const m = i as Img | null; return m && m.width ? { width: m.width, height: m.height } : null; },
    free: (i: unknown) => { const m = i as Img; m.freed = true; m.width = 0; m.height = 0; },
    blank: () => ({ id: "blank", width: 1, height: 1, freed: false }),
  };
  const copies = new SheetCopies(() => t, ops);
  const reloads: ((v: unknown) => void)[] = [];
  // (what happened to the texture, in order: a dispose, an upload asked for)
  const events: string[] = [];
  let asked = false;
  const tex: SheetTexture = {
    image: img("first"), onUpdate: null, dispose: () => { events.push("dispose"); },
    get needsUpdate() { return asked; },
    set needsUpdate(v: boolean) { asked = v; if (v) events.push("upload"); },
  };
  copies.add(tex, () => new Promise((ok) => reloads.push(ok)));
  return { copies, tex, reloads, events, at: (ms: number) => { t = ms; }, settle: () => new Promise((r) => setTimeout(r, 0)) };
}

const plain = (image: unknown, onUpdate: SheetTexture["onUpdate"] = null): SheetTexture =>
  ({ image, needsUpdate: false, onUpdate, dispose: () => {} });

describe("a sheet's copy on the page", () => {
  it("stays until the sheet is uploaded, however long", () => {
    const { copies, tex, at } = setup();
    at(10 * RELEASE_AFTER_MS);
    expect(copies.tick()).toBe(0);
    expect((tex.image as Img).freed).toBe(false);
    expect(copies.counts()).toEqual({ sheets: 1, uploaded: 0, released: 0, loading: 0 });
  });

  it("is let go once uploaded and unread for RELEASE_AFTER_MS, and its size is still known", () => {
    const { copies, tex, at } = setup();
    tex.onUpdate!(tex);                               // three.js: uploaded
    at(RELEASE_AFTER_MS - 1);
    expect(copies.tick()).toBe(0);
    at(RELEASE_AFTER_MS);
    expect(copies.tick()).toBe(1);
    expect((tex.image as Img).freed).toBe(true);
    expect(copies.size(tex)).toEqual({ width: 64, height: 32 });
    expect(copies.counts()).toEqual({ sheets: 1, uploaded: 1, released: 1, loading: 0 });
  });

  it("a read keeps it: the wait starts again from the last read", () => {
    const { copies, tex, at } = setup();
    tex.onUpdate!(tex);
    at(RELEASE_AFTER_MS - 5);
    expect(copies.read(tex)).toBe(tex.image);
    at(RELEASE_AFTER_MS + 5);
    expect(copies.tick()).toBe(0);
    at(2 * RELEASE_AFTER_MS);
    expect(copies.tick()).toBe(1);
  });

  it("a read of a let-go copy answers null and fetches it back once, without uploading it again", async () => {
    const { copies, tex, at, reloads, settle, events } = setup();
    tex.onUpdate!(tex);
    at(RELEASE_AFTER_MS);
    copies.tick();
    expect(copies.read(tex)).toBeNull();
    expect(copies.read(tex)).toBeNull();
    expect(reloads.length).toBe(1);
    const back = img("back");
    reloads[0](back);
    await settle();
    expect(copies.read(tex)).toBe(back);
    expect(tex.needsUpdate).toBe(false);              // the GPU already has it
    expect(events).toEqual([]);                       // nor is its GPU texture touched
    expect(copies.counts().released).toBe(0);
  });

  it("after a lost context a let-go sheet uploads a blank stand-in, then its copy fetched back", async () => {
    const { copies, tex, at, reloads, settle, events } = setup();
    tex.onUpdate!(tex);
    at(RELEASE_AFTER_MS);
    copies.tick();
    copies.restored();
    expect((tex.image as Img).id).toBe("blank");
    expect(reloads.length).toBe(1);
    const back = img("back");
    reloads[0](back);
    await settle();
    expect(tex.image).toBe(back);
    expect(tex.needsUpdate).toBe(true);               // uploaded again from the copy
    // ...into a GPU texture allocated anew: three keeps a texture's storage at its first upload's size, the 1x1 stand-in
    expect(events).toEqual(["dispose", "upload"]);
    at(10 * RELEASE_AFTER_MS);
    expect(copies.tick()).toBe(0);                    // not let go again before that upload
    tex.onUpdate!(tex);
    at(11 * RELEASE_AFTER_MS);
    expect(copies.tick()).toBe(1);
  });

  it("after a lost context a sheet still holding its copy keeps it and is uploaded from it", () => {
    const { copies, tex } = setup();
    tex.onUpdate!(tex);
    const kept = tex.image;
    copies.restored();
    expect(tex.image).toBe(kept);
  });

  it("after a lost context a sheet still holding its copy is not let go before it is uploaded again", () => {
    const { copies, tex, at } = setup();
    tex.onUpdate!(tex);
    copies.restored();
    at(10 * RELEASE_AFTER_MS);
    expect(copies.tick()).toBe(0);                    // three.js uploads from this copy on its next draw
    expect((tex.image as Img).freed).toBe(false);
    tex.onUpdate!(tex);
    at(11 * RELEASE_AFTER_MS);
    expect(copies.tick()).toBe(1);
  });

  it("a texture's own upload handler still runs", () => {
    const copies = new SheetCopies(() => 0, { size: () => null, free: () => {}, blank: () => null });
    const seen: SheetTexture[] = [];
    const tex = plain(img("x"), (x) => { seen.push(x); });
    copies.add(tex, () => Promise.resolve(img("y")));
    tex.onUpdate!(tex);
    expect(seen).toEqual([tex]);
  });

  it("a texture it doesn't keep reads as itself", () => {
    const { copies } = setup();
    const other = plain(img("other"));
    expect(copies.read(other)).toBe(other.image);
    expect(copies.read(null)).toBeNull();
  });

  it("a fetch that fails leaves it let go, and the next read asks again", async () => {
    let t = 0, asked = 0;
    const copies = new SheetCopies(() => t, { size: () => ({ width: 1, height: 1 }), free: () => {}, blank: () => null });
    const tex = plain({});
    copies.add(tex, () => { asked++; return Promise.reject(new Error("gone")); });
    tex.onUpdate!(tex);
    t = RELEASE_AFTER_MS;
    copies.tick();
    expect(copies.read(tex)).toBeNull();
    await new Promise((r) => setTimeout(r, 0));
    expect(copies.read(tex)).toBeNull();
    expect(asked).toBe(2);
  });
});
