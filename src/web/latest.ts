// THE NEWEST PUSHED WORLD, HANDED TO ONE WAITER: the live world arrives on a stream (/world/stream) at the server's pace,
// and the page's loop takes one at a time. Only the newest is kept: a world the page had no time to draw is replaced by a
// newer one, never queued behind it. Stopped (the page resting), the waiter is let go, so the loop is free to start again.

/** Raised to a waiter the stream was stopped under: no world came, and that is no error. */
export class Stopped extends Error {}

export class Latest<T> {
  private value: { v: T } | null = null;
  private waiter: { ok: (v: T) => void; no: (e: Error) => void } | null = null;
  /** A pushed value: to the waiter if one waits, else kept in place of any older one. */
  push(v: T): void {
    if (this.waiter) { const w = this.waiter; this.waiter = null; w.ok(v); }
    else this.value = { v };
  }
  /** The newest value not yet taken, or the next one pushed. */
  next(): Promise<T> {
    if (this.value) { const { v } = this.value; this.value = null; return Promise.resolve(v); }
    return new Promise((ok, no) => { this.waiter = { ok, no }; });
  }
  /** Drops what is kept and lets the waiter go (Stopped): the stream is closed. */
  stop(): void {
    this.value = null;
    if (this.waiter) { const w = this.waiter; this.waiter = null; w.no(new Stopped("stopped")); }
  }
}
