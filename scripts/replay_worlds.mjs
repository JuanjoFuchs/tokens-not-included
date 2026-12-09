// The worlds a recorded case gives, as the live `/world` would have answered four times a second (tests/replays.ts: the
// gatherer a document a second, the transform, the live fold), printed as one world fixture for a page to play.
// `node scripts/replay_worlds.mjs <teardown|long|noon|meetings> [from-iso to-iso [restart-iso]]`; a page check runs it.
// Each world is answered half a second after its document, as on the machine (`lag`). `restart-iso`: the server restarts then.
import { build } from "esbuild";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const r = await build({ entryPoints: [join(repo, "tests", "replays.ts")], bundle: true, platform: "node", format: "esm", write: false, logLevel: "silent",
  // (the bundle is loaded from memory, so the fixtures' folder is named for it)
  define: { __dirname: JSON.stringify(join(repo, "tests")) } });
const m = await import(`data:text/javascript;base64,${Buffer.from(r.outputFiles[0].text).toString("base64")}`);
const [which, from, to, restart] = process.argv.slice(2);
if (which === "extremes") process.stdout.write(JSON.stringify(m.extremes()));
else {
  const base = which === "long" ? m.LONG_COMMANDS : which === "noon" ? m.NOON : which === "meetings" ? m.MEETINGS : m.TEARDOWN;
  const c = { ...base, ...(from ? { from: Date.parse(from) / 1000 } : {}), ...(to ? { to: Date.parse(to) / 1000 } : {}), ...(restart ? { restart: Date.parse(restart) / 1000 } : {}) };
  process.stdout.write(JSON.stringify(m.replay(c, 0, 4, c.to, 0.5).frames.map((f) => f.w)));
}
