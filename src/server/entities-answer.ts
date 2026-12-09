// THE ENTITIES DOCUMENT ANSWERS "UNCHANGED" TO A READER THAT ALREADY HAS IT. The gatherer publishes the snapshot again only
// when its stream moves, while a reader polling every couple of seconds (Command Bridge's board) used to read and parse
// the whole document each time. Each published snapshot carries a tag made from its own stream seq and the time it was
// made, both inside the document, so a reader holding a document can name its tag without having kept a header; a
// request naming the current tag gets a 304 and no body. A reader that sends no tag gets the document as before.
import { holds } from "./static.js";

/** The tag of a published snapshot: `"<seq>-<t>"`, its seq and its time as JSON writes them. Null for a document without
 *  both (the rebuilding marker), which is never answered 304. */
export function entitiesTag(doc: { seq?: unknown; t?: unknown }): string | null {
  const { seq, t } = doc;
  if (typeof seq !== "number" || !Number.isInteger(seq) || typeof t !== "number" || !Number.isFinite(t)) return null;
  return `"${seq}-${JSON.stringify(t)}"`;
}

type Answer = { status: number; headers: Record<string, string>; body: string };

/** How `/entities` answers: 503 with the marker until the snapshot is ready; 304 when the request names the current
 *  snapshot's tag; else 200 with the document and its tag. */
export function entitiesAnswer(text: string, ready: boolean, tag: string | null, ifNoneMatch: string | undefined): Answer {
  const json = { "Content-Type": "application/json", "Cache-Control": "no-store" };
  if (!ready) return { status: 503, headers: json, body: text };
  if (tag && holds(ifNoneMatch, tag)) return { status: 304, headers: { "Cache-Control": "no-store", ETag: tag }, body: "" };
  return { status: 200, headers: tag ? { ...json, ETag: tag } : json, body: text };
}
