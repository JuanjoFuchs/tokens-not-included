// THE ENTITIES DOCUMENT ANSWERS "UNCHANGED" TO A READER THAT HOLDS IT (src/server/entities-answer.ts): the gatherer
// republishes the snapshot only when its stream moves, and a reader polling every couple of seconds read and parsed the
// whole document each time. The tag is made from the document's own seq and time, so the reader builds it from what it
// holds; Command Bridge's own tests hold its side to the same strings.
import { describe, expect, it } from "vitest";
import { entitiesAnswer, entitiesTag } from "../src/server/entities-answer";

describe("the entities document's tag", () => {
  it("is its seq and its time as JSON writes them", () => {
    expect(entitiesTag({ seq: 7, t: 1584774000.616 })).toBe('"7-1584774000.616"');
    expect(entitiesTag({ seq: 7, t: 1584774000 })).toBe('"7-1584774000"');
  });
  it("is none for a document without both (the rebuilding marker)", () => {
    for (const doc of [{}, { seq: 7 }, { t: 1 }, { seq: "7", t: 1 }, { seq: 7.5, t: 1 }, { seq: 7, t: Number.NaN }])
      expect(entitiesTag(doc)).toBeNull();
  });
});

describe("how /entities answers", () => {
  const text = JSON.stringify({ schema: 1, seq: 7, t: 1584774000.616, agents: [] });
  const tag = '"7-1584774000.616"';

  it("names its tag on a whole answer", () => {
    const a = entitiesAnswer(text, true, tag, undefined);
    expect([a.status, a.headers.ETag, a.body]).toEqual([200, tag, text]);
    expect(a.headers["Content-Type"]).toBe("application/json");
  });
  it("answers 304 with no body to a reader naming the current tag, weak or in a list", () => {
    for (const asked of [tag, `W/${tag}`, `"6-1", ${tag}`]) {
      const a = entitiesAnswer(text, true, tag, asked);
      expect([a.status, a.body, a.headers.ETag]).toEqual([304, "", tag]);
    }
  });
  it("answers whole to a reader naming an older tag, or none", () => {
    expect(entitiesAnswer(text, true, tag, '"6-1584773999.1"').status).toBe(200);
    expect(entitiesAnswer(text, true, tag, undefined).body).toBe(text);
  });
  it("never answers 304 before the snapshot is ready, nor for a document with no tag", () => {
    const marker = JSON.stringify({ schema: 1, rebuilding: true });
    expect(entitiesAnswer(marker, false, null, tag)).toMatchObject({ status: 503, body: marker });
    expect(entitiesAnswer(marker, false, tag, tag).status).toBe(503);
    expect(entitiesAnswer(text, true, null, "*").status).toBe(200);
  });
});
