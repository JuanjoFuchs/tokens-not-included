// RE-PIN FIELDS WHERE THEY STAND (scripts/pin_world_fixtures.ts --values): a hand-formatted fixture keeps every line, and
// only the values of the named fields change. The text is scanned for where each value sits, and each named field is
// matched to the worlds by its path (keys and indexes), never by its order in the text: a hand-formatted object can hold
// its keys in another order than the worlds' (a station's clock before its `working`, an agent's `run` before its `since`).
// A named field's value is replaced whole, so one nested in it (a clock's own `since`) goes with it. Pure, so it is tested
// on its own.
import { isDeepStrictEqual } from "node:util";

/** A value in the text: where it starts and ends, and its members by key or index. */
interface Span { start: number; end: number; kids: Map<string, Span> | null }

/** Every value's span in a JSON text. Throws on text that isn't JSON. */
export function spansOf(text: string): Span {
  let i = 0;
  const ws = () => { while (i < text.length && /\s/.test(text[i])) i++; };
  const str = () => { const s = i++; while (text[i] !== '"') i += text[i] === "\\" ? 2 : 1; i++; return JSON.parse(text.slice(s, i)) as string; };
  const value = (): Span => {
    ws();
    const start = i, c = text[i];
    if (c === "{" || c === "[") {
      const kids = new Map<string, Span>(), close = c === "{" ? "}" : "]";
      i++; ws();
      for (let n = 0; text[i] !== close; n++) {
        let key = String(n);
        if (c === "{") { ws(); key = str(); ws(); if (text[i++] !== ":") throw new Error(`no colon at ${i}`); }
        kids.set(key, value());
        ws();
        if (text[i] === ",") { i++; ws(); }
      }
      i++;
      return { start, end: i, kids };
    }
    if (c === '"') { str(); return { start, end: i, kids: null }; }
    while (i < text.length && /[^\s,\]}]/.test(text[i])) i++;
    if (i === start) throw new Error(`no value at ${i}`);
    return { start, end: i, kids: null };
  };
  const root = value();
  ws();
  if (i !== text.length) throw new Error(`text after the value at ${i}`);
  return root;
}

/** The text with each named field's value replaced from `worlds` at its own path, or why it can't be: a field the text
 *  doesn't have where the worlds do, or a result that isn't exactly `worlds`. */
export function repinValues(text: string, worlds: unknown, fields: readonly string[]): { next: string } | { refused: string } {
  let root: Span;
  try { root = spansOf(text); } catch (e) { return { refused: `not JSON: ${(e as Error).message}` }; }
  const edits: { start: number; end: number; to: string }[] = [];
  let missing = "";
  const walk = (x: unknown, at: Span, path: string): void => {
    if (!x || typeof x !== "object" || !at.kids) return;
    for (const [k, v] of Object.entries(x)) {
      const there = at.kids.get(k);
      if (fields.includes(k)) {
        if (!there) { missing ||= `${path}.${k}: not in the text`; continue; }
        const was = JSON.parse(text.slice(there.start, there.end));
        if (!isDeepStrictEqual(was, v)) edits.push({ start: there.start, end: there.end, to: JSON.stringify(v) });
      } else if (there) walk(v, there, `${path}.${k}`);
    }
  };
  walk(worlds, root, "$");
  if (missing) return { refused: missing };
  let next = text;
  for (const e of edits.sort((a, b) => b.start - a.start)) next = next.slice(0, e.start) + e.to + next.slice(e.end);
  return isDeepStrictEqual(JSON.parse(next), worlds) ? { next } : { refused: "the edited text is not the worlds" };
}
