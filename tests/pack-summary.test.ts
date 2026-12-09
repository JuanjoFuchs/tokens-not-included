// WHAT THE TARBALL WEIGHS, IN THE REPORT (spec 006 AC7, NFR3): the release scan's npm pack line says the file count and the
// packed and unpacked size, the owner's to rule on (scripts/pack_check.py pack_summary), and that the tree is not built, so
// the number is never mistaken for the shipped one (pack_check.py's own run packs the built tree).
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

const SCRIPTS = join(import.meta.dirname, "..", "scripts");
const summary = (entry: object) => {
  const code = `import sys, json; sys.path.insert(0, ${JSON.stringify(SCRIPTS)}); import pack_check; print(pack_check.pack_summary(json.loads(sys.argv[1])))`;
  const r = spawnSync(PYTHON, ["-c", code, JSON.stringify(entry)], { encoding: "utf8", timeout: 20_000 });
  if (r.status !== 0) throw new Error(`python exit ${r.status}: ${r.stderr || r.error}`);
  return r.stdout.trim();
};

describe("the report's npm pack line", () => {
  it("names the file count, the packed and the unpacked size in MiB, and that the copy is not built", () => {
    expect(summary({ entryCount: 412, size: 31_457_280, unpackedSize: 52_428_800, files: [] }))
      .toBe("ran: 412 files, 30.0 MiB packed, 50.0 MiB unpacked (not built: dist/ not counted; pack_check.py packs it built)");
  });
  it("counts the files listed when npm gives no entry count", () => {
    expect(summary({ size: 1024, unpackedSize: 2048, files: [{ path: "a" }, { path: "b" }] })).toMatch(/^ran: 2 files, 0\.0 MiB packed/);
  });
});
