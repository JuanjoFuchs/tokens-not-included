// `npm run build`'s server half: dist/main.js and dist/agents.js, each carrying the hash of the classifier's sources it was
// built from (spec 005 rebuild: an event's `rules` name covers the code, and the sources aren't shipped beside the bundle).
// The server's bundle carries the package's version too, which it prints on its start line: read here, once, so the built
// server reads no package.json and starts wherever its bundle stands.
// `node scripts/build.mjs [--outdir <dir>]`: the slow tests build into a throwaway folder the same way.
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const server = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "server");
const version = JSON.parse(readFileSync(join(server, "..", "..", "package.json"), "utf8")).version;
const at = process.argv.indexOf("--outdir"), outdir = at > 0 ? process.argv[at + 1] : join(server, "..", "..", "dist");

// the hash by src/server/rules.ts itself (bundled in memory and loaded), so it is computed in one place
const r = await build({ entryPoints: [join(server, "rules.ts")], bundle: true, platform: "node", format: "esm", write: false, logLevel: "silent" });
const rules = await import(`data:text/javascript;base64,${Buffer.from(r.outputFiles[0].text).toString("base64")}`);
await build({ entryPoints: { main: join(server, "main.ts"), agents: join(server, "agents-main.ts") }, bundle: true, platform: "node", format: "esm",
              outdir, define: { __CLASSIFIER_HASH__: JSON.stringify(rules.classifierHash(server)), __VERSION__: JSON.stringify(version) } });
