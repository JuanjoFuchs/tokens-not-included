// A LABEL'S TEXTURE IS KEPT WHILE IT IS IN USE, NOT FOR GOOD: the colony cached every label plate it ever drew, by
// its text, colour and bar, and never let one go, so every distinct label, zoom fit and hover tip kept a canvas of at
// least 784x96 and its GPU texture for the page's whole life, and a tab left open grew until it crashed. Label plates
// now go through a cache that lets the least recently used go first, and disposes what it lets go.
// ...NEVER ONE ON SCREEN, AND SIZED BY WHAT IS: a plate a live label or the tip holds is never let go, however old (an
// agent's tag is made once and never asked for again), so a plate on screen is never disposed under it nor made twice.
// And the cap follows the view: twice the plates in use, never under LABEL_FLOOR, set after each rebuild. A fixed cap
// was either far too big for a small fleet (512 plates, each a canvas and a GPU texture, for about 100 in use) or, under
// a big one, would evict and make again every plate on screen each second.

/** The least the cache keeps: room for a small fleet's labels and their zoom refits. */
export const LABEL_FLOOR = 128;
/** The cap for a view showing `inUse` plates: twice them (each label's current fit and one refit), never under the floor. */
export const capFor = (inUse: number): number => Math.max(LABEL_FLOOR, 2 * inUse);

/** What the cache keeps: anything it can dispose. */
export interface Disposable { dispose(): void }

export interface LruCache<T extends Disposable> {
  /** The entry for `key`, made by `make` when absent, and now the most recently used. */
  get(key: string, make: () => T): T;
  readonly size: number;
  readonly cap: number;
  /** A new cap; a lower one lets the least recently used go down to it, never a held one. */
  setCap(cap: number): void;
  /** What it keeps now, least recently used first. */
  values(): IterableIterator<T>;
}

/** WHAT THE COLONY HOLDS, counts only (a soak's check and Command Bridge's page, every 30 s): the canvases its textures
 *  draw from, across every place it keeps one; the label cache's size against its cap; and the label plates on screen
 *  now, which the cap follows. A texture over the art (a room's slice, a crop) has no canvas of its own and is not counted. */
export interface Holds { liveCanvases: number; labelCache: { size: number; cap: number }; labelsInUse: number }
export function holds(kept: Iterable<Iterable<{ image?: unknown }>>, isCanvas: (image: unknown) => boolean,
                      labels: { size: number; cap: number }, labelsInUse: number): Holds {
  let n = 0;
  for (const group of kept) for (const t of group) if (isCanvas(t.image)) n++;
  return { liveCanvases: n, labelCache: { size: labels.size, cap: labels.cap }, labelsInUse };
}

/** A cache of about `cap` entries: past it, the least recently used entry not in `held()` is disposed and dropped. With
 *  every entry held it keeps them all, over the cap, until some are let go. */
export function lruCache<T extends Disposable>(cap: number, held: () => ReadonlySet<T> = () => new Set()): LruCache<T> {
  const entries = new Map<string, T>();   // (a Map keeps insertion order: the first key is the least recently used)
  // (`spare`: the entry just made, not held by anyone yet, never the one let go)
  const trim = (spare?: string) => {
    if (entries.size <= cap) return;
    const keep = held();
    for (const [key, t] of entries) {
      if (entries.size <= cap) break;
      if (key === spare || keep.has(t)) continue;
      entries.delete(key);
      t.dispose();
    }
  };
  return {
    get(key, make) {
      let t = entries.get(key);
      if (t !== undefined) { entries.delete(key); entries.set(key, t); return t; }
      t = make();
      entries.set(key, t);
      trim(key);
      return t;
    },
    get size() { return entries.size; },
    get cap() { return cap; },
    setCap(n) { cap = n; trim(); },
    values: () => entries.values(),
  };
}
