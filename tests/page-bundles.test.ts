// THE PAGE BUNDLES ON EVERY COMMIT: the typecheck reads every file but src/web/colony.ts, which is `@ts-nocheck`, so a
// mistake only the bundler sees (a second `const` of a name already declared in the same scope, a syntax slip) passed the
// commit hook and was found only by `npm run build`. Here the page's own entry is bundled in memory, as the build does it,
// nothing written: whatever esbuild refuses fails the fast tier, and so the commit.
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");
const PAGE = join(ROOT, "src", "web", "main.ts");

describe("the page bundles", () => {
  it("src/web/main.ts bundles as `npm run build` bundles it, with no error", async () => {
    const r = await build({ entryPoints: [PAGE], bundle: true, format: "esm", target: "es2022", write: false, logLevel: "silent" })
      .catch((e: { errors?: { text: string; location?: { file: string; line: number } }[] }) => ({ errors: e.errors ?? [{ text: String(e) }] }));
    const errors = (r.errors ?? []).map((e) => `${e.location ? `${e.location.file}:${e.location.line} ` : ""}${e.text}`);
    expect(errors).toEqual([]);
  }, 30_000);
  it("the bundle here is the build's: the same entry and the same target", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    expect(pkg.scripts.build).toContain("esbuild src/web/main.ts --bundle --format=esm --target=es2022");
  });
});
