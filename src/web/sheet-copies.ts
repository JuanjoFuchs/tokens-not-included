// A SPRITE SHEET'S PIXELS LIVE ON THE GPU; ITS COPY ON THE PAGE ONLY WHILE SOMETHING READS IT. Every sheet the colony
// loaded was kept twice for the page's whole life: its texture on the GPU and the decoded image (a bitmap, or the canvas
// the fringe was cleaned on) in the page's own memory. The whole cast's sheets decode to hundreds of megabytes, and only a
// few reads ever need the page's copy: a body's width and standing frame, a sleeper's blanket, the overlay's hover, a
// check's ink. So a sheet's copy is let go once it has been uploaded and nothing has read it for RELEASE_AFTER_MS; a read
// of a let-go sheet answers "not loaded yet", as before its first load, and fetches it back (the browser's cache has the
// file). And when the GPU loses its context, the textures are uploaded again from their copies, so a let-go sheet first
// gets a blank stand-in (nothing to upload from) and then its copy back, uploaded once it lands into a texture allocated
// anew at its own size.

/** How long a sheet's copy stays after its last read (or its upload), before it is let go. */
export const RELEASE_AFTER_MS = 20_000;

/** What a sheet is to this: a texture whose `image` is its copy, uploaded when `needsUpdate` is set, telling `onUpdate`;
 *  `dispose` frees its GPU side, so the next upload allocates anew. */
export interface SheetTexture {
  image: unknown;
  needsUpdate: boolean;
  onUpdate: ((t: SheetTexture) => void) | null;
  dispose(): void;
}

interface Sheet {
  tex: SheetTexture;
  reload: () => Promise<unknown>;
  uploaded: boolean;
  lastRead: number;
  released: boolean;
  loading: boolean;
  size: { width: number; height: number } | null;
}

/** What the page does with an image: its size, freeing it, and a blank stand-in to upload while a copy comes back. */
export interface ImageOps {
  size(img: unknown): { width: number; height: number } | null;
  free(img: unknown): void;
  blank(): unknown;
}

export class SheetCopies {
  private sheets = new Map<SheetTexture, Sheet>();

  constructor(private now: () => number, private ops: ImageOps) {}

  /** Keep `tex` under this: its copy let go after its upload and RELEASE_AFTER_MS without a read; `reload` fetches the
   *  image again (the same file, through the browser's cache). */
  add(tex: SheetTexture, reload: () => Promise<unknown>): void {
    const s: Sheet = { tex, reload, uploaded: false, lastRead: this.now(), released: false, loading: false, size: null };
    this.sheets.set(tex, s);
    const before = tex.onUpdate;
    tex.onUpdate = (t) => { s.uploaded = true; s.lastRead = this.now(); before?.(t); };
  }

  /** The copy to read `tex`'s pixels from, or null while it is let go (and then it is fetched back). A texture this
   *  doesn't keep answers its image as it is. */
  read(tex: SheetTexture | null | undefined): unknown {
    if (!tex) return null;
    const s = this.sheets.get(tex);
    if (!s) return tex.image;
    s.lastRead = this.now();
    if (!s.released) return tex.image;
    this.fetch(s, false);
    return null;
  }

  /** The sheet's size in pixels, whether or not its copy is here (a check's "is its art in"). */
  size(tex: SheetTexture | null | undefined): { width: number; height: number } | null {
    if (!tex) return null;
    const s = this.sheets.get(tex);
    return s?.released ? s.size : this.ops.size(tex.image);
  }

  /** Let go every copy uploaded and unread for RELEASE_AFTER_MS. Returns how many it let go. */
  tick(): number {
    let n = 0;
    const now = this.now();
    for (const s of this.sheets.values()) {
      if (s.released || s.loading || !s.uploaded || now - s.lastRead < RELEASE_AFTER_MS) continue;
      s.size = this.ops.size(s.tex.image);
      this.ops.free(s.tex.image);
      s.released = true;
      n++;
    }
    return n;
  }

  /** The GPU's context is back and every texture uploads again from its image: a let-go sheet uploads a blank stand-in
   *  now, and its copy, fetched back, once it lands. */
  restored(): void {
    for (const s of this.sheets.values()) {
      s.uploaded = false;
      if (s.released) {
        s.tex.image = this.ops.blank();
        this.fetch(s, true);
      }
    }
  }

  /** How many sheets it keeps, how many are on the GPU (only those can be let go: one never drawn keeps its copy to
   *  upload from), how many copies are let go now, and how many are being fetched back (a check's count). */
  counts(): { sheets: number; uploaded: number; released: number; loading: number } {
    let released = 0, uploaded = 0, loading = 0;
    for (const s of this.sheets.values()) {
      if (s.released) released++;
      if (s.uploaded) uploaded++;
      if (s.loading) loading++;
    }
    return { sheets: this.sheets.size, uploaded, released, loading };
  }

  private fetch(s: Sheet, upload: boolean): void {
    if (s.loading) return;
    s.loading = true;
    s.reload().then((img) => {
      s.tex.image = img;
      s.released = false;
      s.lastRead = this.now();
      // THE COPY BACK AFTER A LOST CONTEXT REPLACES THE STAND-IN'S GPU TEXTURE, NEVER WRITES INTO IT: three allocates a
      // texture's storage once, at its first upload's size, and later uploads only write into it; the first upload after
      // the loss was the 1x1 stand-in, so the sheet would land in 1x1 and draw nothing. Disposed, it is allocated anew.
      if (upload) { s.tex.dispose(); s.uploaded = false; s.tex.needsUpdate = true; }
    }, () => { /* not fetched: still let go, the next read asks again */ }).finally(() => { s.loading = false; });
  }
}
