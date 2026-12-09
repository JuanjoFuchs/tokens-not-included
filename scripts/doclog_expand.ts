// THE DOC LOG READ WHOLE (TNI_DOC_LOG, src/server/doclog.ts): its lines carry only what changed since their side's last
// line, so a trace reads them through this, one whole line per line out, as the log was written before it was compacted.
//   npx tsx scripts/doclog_expand.ts <tni-docs.jsonl> [--side <side>]          whole lines, JSON per line, to stdout
//   npx tsx scripts/doclog_expand.ts <whole lines.jsonl> --measure             what compacting would write, and its MB/h
import { readFileSync } from "node:fs";
import { DocLogCompactor, expandDocLog, listsOf } from "../src/server/doclog.js";

const args = process.argv.slice(2), file = args[0];
if (!file) { console.error("usage: doclog_expand.ts <file> [--side <side>] [--measure]"); process.exit(2); }
const lines = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);

if (args.includes("--measure")) {
  // (lines already whole, as a log before compacting: what the compactor would have written for them, and back again)
  const c = new DocLogCompactor();
  let whole = 0, compact = 0;
  const written: Record<string, unknown>[] = [];
  for (const l of lines) {
    const out = c.line(l as { side: string; wall: number }, listsOf(String(l.side)));
    whole += Buffer.byteLength(JSON.stringify(l)) + 1;
    compact += Buffer.byteLength(JSON.stringify(out)) + 1;
    written.push(JSON.parse(JSON.stringify(out)));
  }
  const back = expandDocLog(written, listsOf);
  const same = back.length === lines.length && back.every((b, i) => JSON.stringify(b) === JSON.stringify(lines[i]));
  const walls = lines.map((l) => Number(l.wall)).filter(Number.isFinite), hours = (Math.max(...walls) - Math.min(...walls)) / 3600;
  console.log(JSON.stringify({ lines: lines.length, hours: +hours.toFixed(3), whole_mb: +(whole / 2 ** 20).toFixed(1),
    compact_mb: +(compact / 2 ** 20).toFixed(2), whole_mb_h: +(whole / 2 ** 20 / hours).toFixed(1),
    compact_mb_h: +(compact / 2 ** 20 / hours).toFixed(1), hours_in_400mb: +(400 / (compact / 2 ** 20 / hours)).toFixed(1),
    round_trip_same: same }));
} else {
  const side = args.includes("--side") ? args[args.indexOf("--side") + 1] : null;
  for (const l of expandDocLog(lines, listsOf)) if (!side || l.side === side) process.stdout.write(JSON.stringify(l) + "\n");
}
