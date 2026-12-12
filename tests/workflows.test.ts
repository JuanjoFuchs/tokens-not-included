// THE PUBLIC WORKFLOWS RUN THE RELEASE PROOF (spec 006; the ask: "plus a CI job that runs it"): scripts/clone_check.py
// with --demo --install ci --port 0 --browse, a fresh clone installed from its lockfile, built, the demo served and driven
// in a real browser, on every system, in CI on every push and in the release before anything is published. The workflows
// live in this repo's release folder, which the export puts in place as .github: so the public copy, with no release
// folder, reads its own .github.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");
const WF = [join(ROOT, "release", ".github", "workflows"), join(ROOT, ".github", "workflows")].find((d) => existsSync(join(d, "ci.yml")))!;
const read = (f: string) => readFileSync(join(WF, f), "utf8");
const PROOF = "python scripts/clone_check.py --ref HEAD --demo --install ci --port 0 --browse";
/** A job's lines, from its `  <name>:` to the next job. */
function job(text: string, name: string): string {
  const lines = text.split(/\r?\n/), at = lines.indexOf(`  ${name}:`);
  if (at < 0) return "";
  const end = lines.findIndex((l, i) => i > at && /^ {2}[a-z][\w-]*:\s*$/.test(l));
  return lines.slice(at, end < 0 ? undefined : end).join("\n");
}

describe("the release proof in the public workflows", () => {
  for (const f of ["ci.yml", "release.yml"]) {
    it(`${f}: a proof job runs it on Windows and Linux, with the browser it drives installed`, () => {
      const proof = job(read(f), "proof");
      expect(proof).toContain(PROOF);
      expect(proof).toContain("os: [windows-latest, ubuntu-latest]");
      expect(proof).toContain("-r requirements-browser.txt");
      expect(proof).toContain("python -m playwright install --with-deps chromium");
    });
    // (macOS is not supported yet, contributions welcome: no job of either workflow runs on it, so the publish never
    // waits on a macOS runner)
    it(`${f}: no job runs on macOS`, () => {
      expect(read(f)).not.toMatch(/macos-/i);   // (a runner label: macos-latest, macos-14 ...; the comments may name it)
    });
  }
  it("the README says which systems this version supports", () => {
    const { version } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    expect(readFileSync(join(ROOT, "README.md"), "utf8")).toContain(
      `Tokens Not Included ${version} runs on Windows and Linux. macOS is not supported yet; a contribution that adds it is welcome.`);
  });
  // (read off the test job's own list of systems, so a system added to CI, or dropped from it, turns this red until the
  // document says so)
  it("CONTRIBUTING says CI runs on the systems ci.yml's test job lists, and no other", () => {
    const NAMES: Record<string, string> = { windows: "Windows", ubuntu: "Linux", macos: "macOS" };
    const list = /os: \[([^\]]+)\]/.exec(job(read("ci.yml"), "test"));
    expect(list, "the test job's list of systems").not.toBeNull();
    const runs = list![1].split(",").map((l) => NAMES[l.trim().split("-")[0]] ?? l.trim()).sort();
    const said = /CI runs the same scan[^.]*\./.exec(readFileSync(join(ROOT, "CONTRIBUTING.md"), "utf8"));
    expect(said, "CONTRIBUTING's sentence on what CI runs").not.toBeNull();
    expect((said![0].match(/Windows|Linux|macOS/g) ?? []).sort()).toEqual(runs);
  });
  it("release.yml publishes only after the proof as well as the suite", () => {
    expect(job(read("release.yml"), "publish")).toMatch(/needs: \[test, proof\]/);
  });
});

// PUBLISHING WITH PROVENANCE (spec 006 FR8): npm refuses a --provenance publish unless package.json's repository names
// the GitHub repo the workflow runs in, and trusted publishing (OIDC) needs npm 11.5.1 or later, so the publish job puts
// that npm in place before it publishes, whichever npm the runner's Node shipped.
describe("the npm publish can carry provenance", () => {
  it("package.json's repository is the public GitHub repo", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    expect(pkg.repository).toEqual({ type: "git", url: "git+https://github.com/JuanjoFuchs/tokens-not-included.git" });
  });
  it("release.yml's publish job puts npm 11.5.1 or later in place before it publishes with --provenance", () => {
    const publish = job(read("release.yml"), "publish");
    const pin = publish.indexOf('npm install -g "npm@>=11.5.1"'), out = publish.indexOf("npm publish --provenance");
    expect(pin, "the npm pin").toBeGreaterThan(-1);
    expect(out, "the publish").toBeGreaterThan(pin);
    expect(publish).toContain("id-token: write");
  });
  // (the owner set the trusted publisher up for this repo, release.yml and the release environment: no token is needed,
  // so none is kept)
  it("no workflow names an npm token: the publish goes by trusted publishing alone", () => {
    for (const f of ["ci.yml", "release.yml"]) expect(read(f), f).not.toMatch(/NPM_TOKEN|NODE_AUTH_TOKEN|_authToken/);
    expect(job(read("release.yml"), "publish")).toContain("environment: release");
  });
});
