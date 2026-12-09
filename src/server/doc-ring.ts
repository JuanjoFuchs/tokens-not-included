// THE FILE SIDE'S LAST DOCUMENTS, KEPT FOR A TNI THAT STARTS (the switch frame; AC11 chunk 2):
// TNI's server steps the contract's world through the follower's warm-up, a document a second over the stream's last
// 10 minutes, and the file's world only from what it reads after it starts. The gatherer already makes the file side's
// documents a second at a time, its own warm-up's included; it keeps the newest only in agents.json. Here it keeps the
// last RING_MAX of them too, so a TNI started on it steps the file's world through the same 10 minutes.

/** 10 minutes of documents a second, and a minute over (a TNI asks for its warm-up's window: WARM_S). */
export const RING_MAX = 660;
/** And never more than this, whatever the documents weigh: live ~9 KB each, ~6 MB for RING_MAX. */
export const RING_MAX_BYTES = 16 * 2 ** 20;

export class DocRing {
  private docs: { t: number; body: string; bytes: number }[] = [];
  private total = 0;

  constructor(private maxCount = RING_MAX, private maxBytes = RING_MAX_BYTES) {}

  /** A document dated `t`, its JSON `body`; one no newer than the newest kept is dropped (the same document again). The
   * oldest go once there are more than `maxCount`, or they weigh more than `maxBytes` (the newest always stays). */
  push(t: number, body: string): void {
    const last = this.docs[this.docs.length - 1];
    if (last && t <= last.t) return;
    const bytes = Buffer.byteLength(body);
    this.docs.push({ t, body, bytes });
    this.total += bytes;
    while (this.docs.length > this.maxCount || (this.total > this.maxBytes && this.docs.length > 1)) this.total -= this.docs.shift()!.bytes;
  }

  /** The documents dated after `t`, oldest first, as one JSON array. */
  since(t: number): string {
    return `[${this.docs.filter((d) => d.t > t).map((d) => d.body).join(",")}]`;
  }

  get size(): { count: number; bytes: number } { return { count: this.docs.length, bytes: this.total }; }
}
