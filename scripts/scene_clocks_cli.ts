// Which clocks clash in each named scene (scene_clocks.ts), as one JSON line {scene: Clash[]}: what the scene generator
// (scripts/overlay_world.py) reads to place the clashing agents' breaks again. Reads web/fixtures/demo/<scene>/ from the
// current directory, the repo, through the same transform /world?contract= plays.
//
//   npx esbuild scripts/scene_clocks_cli.ts --bundle --platform=node --format=esm --outfile=<tmp>.mjs
//   node <tmp>.mjs <scene> [<scene> ...]
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readContract } from "../src/server/contract-fixture";
import { transform } from "../src/server/world";
import { clockClashes } from "./scene_clocks";

// (a scene's second 0, overlay_world.py T0)
const T0 = 1_584_806_400;
const DEMO = join(process.cwd(), "web", "fixtures", "demo");
const out: Record<string, unknown> = {};
for (const name of process.argv.slice(2)) {
  const fx = readContract(DEMO, name);
  if (!fx) { console.error(`no scene ${name} in ${DEMO}`); process.exit(2); }
  const roster = JSON.parse(readFileSync(join(DEMO, name, "roster.json"), "utf8"));
  out[name] = clockClashes(transform(fx.docs, roster, undefined, fx.workShare), T0);
}
console.log(JSON.stringify(out));
