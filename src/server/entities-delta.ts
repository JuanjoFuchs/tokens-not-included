// THE ENTITIES DOCUMENT, OR ONLY WHAT CHANGED IN IT SINCE A SEQ (`GET /entities?since=<seq>&run=<run>`). While agents work
// the gatherer publishes its whole entities document (about 1.2 MB, a thousand records) about once a second, and a reader
// polling it (Command Bridge's board) read and parsed all of it each time, though one or two records had changed. The
// stream loop keeps a book of what it published: each record's text, and the seq of the last snapshot in which that text
// changed or the record first appeared, and the seq at which each record left. From the book the serving thread answers a
// reader holding the snapshot at `since` with the records changed after it, whole, and the ids gone after it.
// CHANGED MEANS ITS PUBLISHED TEXT CHANGED, not that an event touched it: some of a record's fields come out of the fold
// when the snapshot is made and can move with time alone, so comparing what was published catches every change, and
// nothing in the fold has to remember to mark one.
// EACH RUN OF THE GATHERER NAMES ITSELF (`run`, in the document and in each delta), and a reader sends it back with its
// seq. The stream's seq goes on across a restart, so a seq alone can't tell this run's snapshot from the last run's: a
// reader holding the last run's final snapshot could name the seq of this run's first, made by another run, and be
// answered nothing changed. A `run` that isn't this one's, or none, gets the whole document.
// So does a seq the book can't answer (before this run's first snapshot, after the current one, not a whole number): a
// reader can always fall back.
import type { EntitiesDoc } from "./contract.js";

/** What the serving thread holds to answer: the current snapshot's head, each record's id, text and the seq it last changed
 *  at, in the snapshot's order, and each id gone since this run's first snapshot with the seq it left at. */
export interface DeltaIndex {
  run: string; from: number; seq: number; t: number;
  head: { schema: number; oldest: number | null; window_s: number; terminals: string[] | null; open_sessions?: string[] | null; held_rev: string };
  /** The document's text up to its `agents` list's opening bracket: its own keys as the fold wrote them, then `run`. */
  prefix: string;
  ids: string[]; records: string[]; changedAt: number[]; gone: [string, number][];
}

/** The stream loop's book of what it has published, in the run named `run` (the gatherer's pid and start time). */
export class EntityBook {
  private from: number | null = null;
  private texts = new Map<string, { text: string; at: number }>();
  private goneAt = new Map<string, number>();
  constructor(readonly run: string) {}

  /** Publish `doc`: its text, byte for byte `JSON.stringify` of the document with this run's name before its `agents`
   *  (`published`), and the index the serving thread answers from. */
  publish(doc: EntitiesDoc): { text: string; index: DeltaIndex } {
    this.from ??= doc.seq;
    const ids: string[] = [], records: string[] = [], changedAt: number[] = [], seen = new Set<string>();
    for (const a of doc.agents) {
      const text = JSON.stringify(a), was = this.texts.get(a.id);
      const at = was && was.text === text ? was.at : doc.seq;
      this.texts.set(a.id, { text, at });
      this.goneAt.delete(a.id);
      seen.add(a.id);
      ids.push(a.id); records.push(text); changedAt.push(at);
    }
    for (const id of [...this.texts.keys()]) if (!seen.has(id)) { this.texts.delete(id); this.goneAt.set(id, doc.seq); }
    const head = { schema: doc.schema, oldest: doc.oldest, window_s: doc.window_s, terminals: doc.terminals, ...(doc.open_sessions !== undefined ? { open_sessions: doc.open_sessions } : {}), held_rev: doc.held_rev };
    const prefix = JSON.stringify(published({ ...doc, agents: [] }, this.run)).slice(0, -"]}".length);
    const index = { run: this.run, from: this.from, seq: doc.seq, t: doc.t, head, prefix, ids, records, changedAt, gone: [...this.goneAt] };
    return { text: indexText(index), index };
  }
}

/** The document as published: the fold's own keys in its order, then `run`, then `agents` last. */
export function published(doc: EntitiesDoc, run: string): EntitiesDoc & { run: string } {
  const { agents, ...rest } = doc;
  return { ...rest, run, agents };
}

/** The whole document's text from an index: byte for byte `JSON.stringify(published(doc, run))`. */
export const indexText = (x: DeltaIndex): string => `${x.prefix}${x.records.join(",")}]}`;

/** `?since=<s>&run=<r>`: the records changed after `s`, whole, and the ids gone after it, as `{kind: "delta"}`, which no
 *  reader can take for a document (it has no `agents`); null for a run or a seq the book can't answer, whose answer is
 *  the whole document. */
export function deltaText(x: DeltaIndex, since: string | null, run: string | null): string | null {
  if (run !== x.run) return null;
  const s = Number(since);
  if (since === null || since === "" || !Number.isInteger(s) || s < x.from || s > x.seq) return null;
  const changed = x.records.filter((_, i) => x.changedAt[i] > s);
  const gone = x.gone.filter(([, at]) => at > s).map(([id]) => id);
  const head = JSON.stringify({ schema: x.head.schema, kind: "delta", run: x.run, since: s, t: x.t, seq: x.seq, oldest: x.head.oldest,
    window_s: x.head.window_s, terminals: x.head.terminals, ...(x.head.open_sessions !== undefined ? { open_sessions: x.head.open_sessions } : {}), held_rev: x.head.held_rev, gone, changed: [] });
  return `${head.slice(0, -2)}${changed.join(",")}]}`;
}
