// AFTER A PUBLISH, THE RELEASE WAITS FOR THE TARBALL ITSELF (scripts/registry_served.py). On v0.1.0 the publish step
// succeeded ("+ tokens-not-included@0.1.0") and the next step, six `npm view` tries ten seconds apart, failed the job a
// minute later; npm served the version three minutes after that. The check now asks for the version's own document,
// downloads its tarball, and requires the tarball's sha512 to equal the integrity the registry lists, for up to ten
// minutes; past that it says the version is published and not yet served, and does not fail the job. A tarball whose
// sha512 disagrees with its listed integrity does fail it. Here the registry is a table of answers, so nothing leaves
// the machine.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

interface Out { status: string; tries: number; waited: number; exit: number }
/** One try's answer: 404 for the version document; "network" for a network error on it that is not a 404; or the
 *  document and the tarball's bytes, where the tarball may answer 404 on its own. */
type Answer = { doc: object; tgz: string | 404 } | 404 | "network";
/** Runs registry_served.wait over `answers`, one per try. */
function run(answers: Answer[], limit = 600, every = 30): Out {
  const code = `import json,sys,base64,hashlib,urllib.error; sys.path.insert(0, ${JSON.stringify(join(__dirname, "..", "scripts"))}); import registry_served as rs
a = json.loads(sys.stdin.read()); i = {"n": 0}; clock = {"t": 0.0}
def get(url):
    if url.endswith(".tgz"):
        # (the tarball belongs to the try whose document was just read)
        ans = a[min(i["n"] - 1, len(a) - 1)]
        if ans["tgz"] == 404: raise rs.NotFound(url)
        return ans["tgz"].encode()
    ans = a[min(i["n"], len(a) - 1)]
    i["n"] += 1
    if ans == 404: raise rs.NotFound(url)
    if ans == "network": raise urllib.error.URLError("connection reset")
    return json.dumps(ans["doc"]).encode()
status = rs.wait("tokens-not-included", "0.1.0", get=get, sleep=lambda s: clock.__setitem__("t", clock["t"] + s), now=lambda: clock["t"], limit=${limit}, every=${every})
print(json.dumps({"status": status, "tries": i["n"], "waited": clock["t"], "exit": rs.EXIT[status]}))`;
  const r = spawnSync(PYTHON, ["-c", code], { input: JSON.stringify(answers), encoding: "utf8", timeout: 20_000 });
  if (r.status !== 0) throw new Error(r.stderr);
  // (the check's own report comes first; the run's result is the last line)
  return JSON.parse(r.stdout.trim().split(/\r?\n/).at(-1)!);
}
const sri = (s: string) => {
  const py = spawnSync(PYTHON, ["-c", "import sys,hashlib,base64; print('sha512-' + base64.b64encode(hashlib.sha512(sys.stdin.read().encode()).digest()).decode())"], { input: s, encoding: "utf8" });
  return py.stdout.trim();
};
const served = (tgz: string, integrity = sri(tgz)) => ({ doc: { version: "0.1.0", dist: { tarball: "https://registry.npmjs.org/tokens-not-included/-/tokens-not-included-0.1.0.tgz", integrity } }, tgz });

describe("registry_served.wait: the published tarball, served and whole", () => {
  it("served at once, its sha512 equal to its listed integrity: served, exit 0", () => {
    expect(run([served("the package")])).toEqual({ status: "served", tries: 1, waited: 0, exit: 0 });
  });
  it("404 for a while then served: it keeps asking, and is served (v0.1.0 took about four minutes)", () => {
    const out = run([404, 404, 404, 404, 404, 404, 404, 404, served("the package")]);
    expect(out).toEqual({ status: "served", tries: 9, waited: 240, exit: 0 });
  });
  it("never served within the limit: published, not yet served, and the job does not fail", () => {
    const out = run([404], 600, 30);
    expect(out.status).toBe("not-yet-served");
    expect(out.exit).toBe(0);
    expect(out.waited).toBeGreaterThanOrEqual(600);
  });
  it("a tarball whose sha512 is not its listed integrity fails the job", () => {
    expect(run([served("the package", sri("another package"))])).toMatchObject({ status: "integrity-mismatch", exit: 1 });
  });
  it("(edge) npm listed the version while the tarball answered 404: it keeps asking until the tarball is served", () => {
    const listed = { ...served("the package"), tgz: 404 as const };
    const out = run([listed, listed, listed, listed, listed, listed, listed, listed, served("the package")]);
    expect(out).toEqual({ status: "served", tries: 9, waited: 240, exit: 0 });
  });
  it("(edge) a network error other than 404 is waited through like a 404", () => {
    expect(run(["network", served("the package")])).toEqual({ status: "served", tries: 2, waited: 30, exit: 0 });
  });
});

describe("release.yml checks the registry with it", () => {
  it("the publish job's last step runs registry_served.py for the tag's version, and no npm view loop is left", async () => {
    const { existsSync, readFileSync } = await import("node:fs");
    const ROOT = join(__dirname, "..");
    const wf = [join(ROOT, "release", ".github", "workflows", "release.yml"), join(ROOT, ".github", "workflows", "release.yml")].find((p) => existsSync(p))!;
    const text = readFileSync(wf, "utf8");
    expect(text).toContain('python3 scripts/registry_served.py tokens-not-included "$VERSION"');
    expect(text).not.toContain("npm view never returned");
  });
});
