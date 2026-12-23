// The JSON Schema keywords schema/gatherer.schema.json uses, checked: enough to hold the gatherer's output to the shipped
// file in the fast tier with no new dependency. The slow tier also checks it with Python's jsonschema, a validator
// written by someone else (tests/slow/gatherer.test.ts).
type Schema = Record<string, any> | boolean;

const typeOf = (v: unknown): string => (v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v);

/** The ways `value` breaks `schema`, as paths; empty when it holds. */
export function check(root: Record<string, any>, schema: Schema, value: unknown, at = "$"): string[] {
  if (schema === true) return [];
  if (schema === false) return [`${at}: not allowed`];
  const s = schema as Record<string, any>;
  if (s.$ref) return check(root, root.$defs[String(s.$ref).replace("#/$defs/", "")], value, at);
  const errs: string[] = [];
  if (s.type !== undefined) {
    const types: string[] = Array.isArray(s.type) ? s.type : [s.type], t = typeOf(value);
    if (!types.some((x) => x === t || (x === "number" && t === "integer"))) return [`${at}: ${t}, not ${types.join("|")}`];
  }
  if ("const" in s && JSON.stringify(s.const) !== JSON.stringify(value)) errs.push(`${at}: not ${JSON.stringify(s.const)}`);
  if (s.enum && !s.enum.some((x: unknown) => JSON.stringify(x) === JSON.stringify(value))) errs.push(`${at}: ${JSON.stringify(value)} not in ${JSON.stringify(s.enum)}`);
  if (typeof s.minimum === "number" && typeof value === "number" && value < s.minimum) errs.push(`${at}: under ${s.minimum}`);
  if (typeof s.maximum === "number" && typeof value === "number" && value > s.maximum) errs.push(`${at}: over ${s.maximum}`);
  if (s.oneOf) {
    const ok = s.oneOf.filter((x: Schema) => !check(root, x, value, at).length).length;
    if (ok !== 1) errs.push(`${at}: matches ${ok} of oneOf, not 1`);
  }
  if (Array.isArray(value)) {
    if (typeof s.minItems === "number" && value.length < s.minItems) errs.push(`${at}: fewer than ${s.minItems} items`);
    if (s.uniqueItems === true && new Set(value.map((v) => JSON.stringify(v))).size !== value.length) errs.push(`${at}: items repeat`);
    const pre: Schema[] = s.prefixItems ?? [];
    value.forEach((v, i) => {
      const sub = i < pre.length ? pre[i] : s.items;
      if (sub !== undefined) errs.push(...check(root, sub, v, `${at}[${i}]`));
    });
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const o = value as Record<string, unknown>;
    for (const k of s.required ?? []) if (!(k in o)) errs.push(`${at}: no ${k}`);
    for (const [k, v] of Object.entries(o)) {
      if (s.properties?.[k] !== undefined) errs.push(...check(root, s.properties[k], v, `${at}.${k}`));
      else if (s.additionalProperties !== undefined) errs.push(...check(root, s.additionalProperties, v, `${at}.${k}`));
    }
  }
  return errs;
}
