// PIN A NEW STATION FIELD INTO THE WORLD FIXTURES, PROVING IT IS THE ONLY CHANGE (to show that the only
// difference in each is the new working field, so a diff that ignores it must be empty; no blind snapshot update).
//
// web/fixtures/world/<name>.json is the transform's output for web/fixtures/agents/<name>.json, pinned and hand-formatted. When
// the transform adds a station field, each fixture needs it, and rewriting them whole would reformat every line. So, for each
// fixture: run the transform; check the stored world equals it with the new field taken out (else stop and name the fixture,
// since something else changed); insert the field after each station's `"touching": ...` (a key only stations have, in the
// same order as the worlds walk them); and check the new text parses to exactly the transform's output.
//
// A NEW AGENTS FIXTURE WITH NO WORLD FIXTURE YET: with --write, its world is written whole from the transform.
//
// A FIELD THAT ISN'T A STATION'S (`--values`, an agent's place's `pose` among them): every occurrence already in the text has
// its value replaced where it stands, in the order the worlds walk them (the text was written from the same objects, so
// the same key order); the edited text must still parse to exactly the transform's output.
//
//   npx esbuild scripts/pin_world_fixtures.ts --bundle --platform=node --format=esm --outfile=<tmp>.mjs
//   node <tmp>.mjs <field> [--values] [--write]     (without --write it only reports)
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { AgentState } from "../src/server/agents";
import { transform } from "../src/server/world";
import { repinValues } from "./repin_values";

const FIX = join(process.cwd(), "web", "fixtures");
const field = process.argv[2];
const write = process.argv.includes("--write");
if (!field) { console.error("usage: <field>[,<field>...] [--values] [--write]"); process.exit(2); }
// (with --values, several fields at once: a change that moves them together, each checked away before and pinned after)
const fields = field.split(",");
if (fields.length > 1 && !process.argv.includes("--values")) { console.error("several fields need --values"); process.exit(2); }

const without = (x: unknown): unknown => JSON.parse(JSON.stringify(x, (k, v) => (fields.includes(k) ? undefined : v)));
const TOUCHING = /"touching":\s*(null|"(?:[^"\\]|\\.)*")/g;

const report: Record<string, string> = {};
let bad = 0;
for (const f of readdirSync(join(FIX, "agents")).filter((n) => n.endsWith(".json")).sort()) {
  const name = f.replace(/\.json$/, ""), path = join(FIX, "world", f);
  const roster = existsSync(join(FIX, "roster", f)) ? JSON.parse(readFileSync(join(FIX, "roster", f), "utf8")) as string[] : [];
  const worlds = JSON.parse(JSON.stringify(transform(JSON.parse(readFileSync(join(FIX, "agents", f), "utf8")) as AgentState[], roster)));
  // A NEW AGENTS FIXTURE: its world is the transform's output, written whole (nothing hand-formatted to keep yet)
  if (!existsSync(path)) {
    if (write) writeFileSync(path, JSON.stringify(worlds, null, 2) + "\n");
    report[name] = `no world fixture${write ? ", written whole from the transform" : ""}`;
    continue;
  }
  const text = readFileSync(path, "utf8"), stored = JSON.parse(text);
  if (!isDeepStrictEqual(without(stored), without(worlds))) { report[name] = `DIFFERS beyond ${field}: not touched`; bad++; continue; }
  const values = (worlds as { floors: { stations: Record<string, unknown>[] }[] }[])
    .flatMap((w) => w.floors.flatMap((fl) => fl.stations.map((s) => s[field])));
  // (a fixture written whole by JSON.stringify, not hand-formatted, is written whole again: nothing to keep)
  for (const eol of ["\n", "\r\n"]) {
    if (text !== JSON.stringify(stored, null, 2).replace(/\n/g, eol) + eol) continue;
    const next = JSON.stringify(worlds, null, 2).replace(/\n/g, eol) + eol;
    if (write && next !== text) writeFileSync(path, next);
    report[name] = `written whole (JSON.stringify), only ${field} changed${write ? ", written" : ""}`;
  }
  if (report[name]) continue;
  if (process.argv.includes("--values")) {
    const r = repinValues(text, worlds, fields);
    if ("refused" in r) { report[name] = `${r.refused}: not touched`; bad++; continue; }
    if (write && r.next !== text) writeFileSync(path, r.next);
    report[name] = r.next === text ? "unchanged" : `only ${fields.join(", ")} re-pinned${write ? ", written" : ""}`;
    continue;
  }
  let i = 0;
  // (a field already pinned, whose values the change moves, is taken out first and pinned again: a value that is null, a
  // scalar, a flat object or a flat list, as every station field is; the clock's reading 2, `workedBy`'s lanes)
  const old = new RegExp(`, "${field}": (?:null|true|false|-?[\\d.e+-]+|"(?:[^"\\\\]|\\\\.)*"|\\{[^{}]*\\}|\\[[^[\\]{}]*\\])`, "g");
  const next = text.replace(old, "").replace(TOUCHING, (m) => `${m}, "${field}": ${JSON.stringify(values[i++])}`);
  if (i !== values.length) { report[name] = `station count ${i} in the text, ${values.length} in the worlds: not touched`; bad++; continue; }
  // (ONE KEY A STATION: a pinned value the strip above can't match stayed, and the field went in a second time; JSON.parse
  // keeps the last of two keys, so the check below passed it, and every fixture carried the field twice)
  const keys = next.split(`"${field}":`).length - 1;
  if (keys !== values.length) { report[name] = `${keys} "${field}" keys in the edited text for ${values.length} stations: not touched`; bad++; continue; }
  if (!isDeepStrictEqual(JSON.parse(next), worlds)) { report[name] = "the edited text is not the transform's output: not touched"; bad++; continue; }
  if (write && next !== text) writeFileSync(path, next);
  report[name] = `${i} stations, only ${field} ${text.match(old) ? "re-pinned" : "added"}${write ? ", written" : ""}`;
}
console.log(JSON.stringify(report, null, 1));
process.exit(bad ? 1 : 0);
