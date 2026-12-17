// THE ARTIFACT'S PAGE IS ONE FILE: the helper's source goes inside it, since an installed artifact has no files of its
// own beside the page. `node artifact/build.mjs` writes artifact/out/<page>.html from artifact/<page>.html.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const helper = readFileSync(join(here, "helper.cjs"), "utf8");
// (inside a <script> element only "</script" ends it, so the helper may never hold one)
if (/<\/script/i.test(helper)) throw new Error("helper.cjs holds </script, which would end the page's script early");

mkdirSync(join(here, "out"), { recursive: true });
for (const page of process.argv.slice(2).length ? process.argv.slice(2) : ["proof"]) {
  const src = readFileSync(join(here, `${page}.html`), "utf8");
  if (!src.includes("<!--HELPER-->")) throw new Error(`${page}.html has no <!--HELPER--> mark`);
  const html = src.replace("<!--HELPER-->", () => helper);
  writeFileSync(join(here, "out", `${page}.html`), html);
  console.log(`artifact/out/${page}.html ${html.length} bytes`);
}
