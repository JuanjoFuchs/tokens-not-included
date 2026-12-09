// THE NPM PACKAGE AS A STRANGER GETS IT (spec 006 AC7, scripts/pack_check.py): the tarball's facts read from npm's own
// listing (its count, its sizes, nothing outside what FR3 allows, dist/ built in), what the installed server must answer,
// and the refusals that stop a run before it copies, packs or starts anything. The run itself is heavy (two installs, a
// build, a server) and runs on a slot, never in a tier.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

const SCRIPTS = join(import.meta.dirname, "..", "scripts");
const py = (expr: string, ...args: string[]) => {
  const code = `import sys, json; sys.path.insert(0, ${JSON.stringify(SCRIPTS)}); import pack_check as p; print(json.dumps(${expr}))`;
  const r = spawnSync(PYTHON, ["-c", code, ...args], { encoding: "utf8", timeout: 20_000 });
  if (r.status !== 0) throw new Error(`python exit ${r.status}: ${r.stderr || r.error}`);
  return JSON.parse(r.stdout.trim().split("\n").at(-1)!);
};
const check = (...args: string[]) => spawnSync(PYTHON, [join(SCRIPTS, "pack_check.py"), ...args], { encoding: "utf8", timeout: 20_000 });

const entry = (paths: string[], extra = {}) => JSON.stringify({ filename: "tokens-not-included-0.0.1.tgz", size: 3 * 2 ** 20, unpackedSize: 7 * 2 ** 20,
  entryCount: paths.length, files: paths.map((path) => ({ path })), ...extra });

describe("the tarball's facts", () => {
  it("its file count and sizes in MiB, built, and nothing outside the allowed files", () => {
    const f = py("p.tarball_facts(json.loads(sys.argv[1]))", entry(["package.json", "README.md", "LICENSE", "ASSETS-LICENSE", "dist/main.js", "web/app.js", "schema/a.json"]));
    expect(f).toMatchObject({ files: 7, packed_mib: 3, unpacked_mib: 7, built: true, stray: [], stray_count: 0 });
  });
  it("names every file outside FR3's list, and a tarball without dist/ as not built", () => {
    const f = py("p.tarball_facts(json.loads(sys.argv[1]))", entry(["package.json", "web/app.js", "scripts/start.ps1", "specs/006.md"]));
    expect(f).toMatchObject({ built: false, stray: ["scripts/start.ps1", "specs/006.md"], stray_count: 2 });
  });
});

describe("the built size in the report the owner reads", () => {
  const run = { ok: true, tarball: { files: 367, tarball_mib: 47.9, packed_mib: 47.9, unpacked_mib: 55.5, stray_count: 0 } };
  const report = "# Public copy scan\n\n- gitleaks: ran\n- npm pack: ran: 363 files, 46.9 MiB packed (not built)\n\n## Checks\n";
  it("the export's unbuilt npm pack line becomes this run's built one, the rest untouched", () => {
    const out: string = py("p.with_built(sys.argv[1], p.built_line(json.loads(sys.argv[2])))", report, JSON.stringify(run));
    expect(out.split("\n")).toEqual(["# Public copy scan", "", "- gitleaks: ran",
      "- npm pack: built, 367 files, 47.9 MiB tarball (47.9 MiB packed, 55.5 MiB unpacked), 0 stray; installed and started as a stranger: passed",
      "", "## Checks", ""]);
  });
  it("a failed run says so in the line, and one that never made a tarball says why", () => {
    expect(py("p.built_line(json.loads(sys.argv[1]))", JSON.stringify({ ...run, ok: false, error: "npm install failed" }))).toContain("FAILED (npm install failed)");
    expect(py("p.built_line(json.loads(sys.argv[1]))", JSON.stringify({ ok: false, error: "npm ci failed" }))).toBe("- npm pack: failed before the tarball was made: npm ci failed");
  });
  it("a report with no npm pack line is refused before anything runs", () => {
    const dir = mkdtempSync(join(tmpdir(), "tni-pack-report-"));
    mkdirSync(join(dir, "copy"));
    writeFileSync(join(dir, "copy", "package.json"), "{}");
    writeFileSync(join(dir, "report.md"), "# no pack line\n");
    const r = check("--tree", join(dir, "copy"), "--report", join(dir, "report.md"), "--dry-run");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("0 lines starting '- npm pack:'");
  });
  it("a report with two npm pack lines is refused too: which one is the size would be a guess", () => {
    const dir = mkdtempSync(join(tmpdir(), "tni-pack-report-"));
    mkdirSync(join(dir, "copy"));
    writeFileSync(join(dir, "copy", "package.json"), "{}");
    writeFileSync(join(dir, "report.md"), "- npm pack: ran: 1 files\n- npm pack: ran: 2 files\n");
    const r = check("--tree", join(dir, "copy"), "--report", join(dir, "report.md"), "--dry-run");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("2 lines starting '- npm pack:'");
  });
});

describe("FR3's fixed list and package.json's files", () => {
  // (the list is fixed in pack_check.py so a widened `files` is caught, not trusted; so the two must move together: every
  // entry `files` includes lies inside the fixed list, and every folder and file of the fixed list, less the top files npm
  // always ships, is named in `files`. An entry inside an allowed folder, put back after an exclusion, widens nothing)
  const files = (): string[] => JSON.parse(readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8")).files;
  it("every entry files includes lies inside the fixed list", () => {
    // (an entry is inside when it is an allowed file, or a file in it would be: a folder entry of an allowed folder)
    const outside: string[] = py("[e for e in json.loads(sys.argv[1]) if p.stray_files([e]) and p.stray_files([e + '/x'])]",
      JSON.stringify(files().filter((f) => !f.startsWith("!"))));
    expect(outside).toEqual([]);
  });
  it("every folder and file of the fixed list is named in files", () => {
    const fixed: string[] = py('sorted(list(p.PACK_DIRS) + [f for f in p.PACK_FILES if f not in ("package.json", "README.md", "LICENSE")])');
    expect(fixed.filter((f) => !files().includes(f))).toEqual([]);
  });
});

describe("what the installed server must answer", () => {
  // (a stub fetch: the URLs it was asked for, answered by path)
  const answers = (world: string, page = 200, script = 200) =>
    `p.world_checks("http://h", lambda u: {"http://h/world": (200, ${JSON.stringify(world)}), "http://h/": (${page}, ""), "http://h/app.js": (${script}, "")}[u])`;
  it("an empty building, the page and its script", () => {
    expect(py(answers(JSON.stringify({ agents: [] })))).toEqual({ world: 200, world_empty: true, page: 200, script: 200 });
  });
  it("a world with an agent in it is not the empty building a fresh home must give", () => {
    expect(py(answers(JSON.stringify({ agents: [{ lane: "vega" }] }))).world_empty).toBe(false);
  });
  it("passes only with every part: built, nothing stray, the answers, the gatherer up, a clean log", () => {
    const facts = '{"built": True, "stray_count": 0}', ok = '{"world": 200, "world_empty": True, "page": 200, "script": 200}';
    expect(py(`p.pack_ok(${facts}, ${ok}, True, [])`)).toBe(true);
    expect(py(`p.pack_ok(${facts}, ${ok}, False, [])`)).toBe(false);
    expect(py(`p.pack_ok({"built": False, "stray_count": 0}, ${ok}, True, [])`)).toBe(false);
    expect(py(`p.pack_ok({"built": True, "stray_count": 1}, ${ok}, True, [])`)).toBe(false);
    expect(py(`p.pack_ok(${facts}, ${ok}, True, ["tni: error"])`)).toBe(false);
  });
});

describe("the README's --demo line, from the same installed package", () => {
  // (the demo's answers themselves are clone_check's demo_checks and demo_ok, tested there; here what this leg adds: the
  // bare page sent on to the shipped scene, and the whole verdict)
  it("the bare page is sent on to the shipped scene, by a redirect that is not followed", () => {
    expect(py('p.sent_to_scene(302, "./?agents=" + p.DEMO_SCENE)')).toBe(true);
    expect(py('p.sent_to_scene(200, "")')).toBe(false);                    // (served in place: no scene, an empty building)
    expect(py('p.sent_to_scene(302, "./?agents=demo-cafe")')).toBe(false); // (another scene than the one the repo ships)
  });
  it("passes only with the redirect, every demo answer, no gatherer started and a clean log", () => {
    const ok = '{"world_empty": True, "scene_agents": 3, "page": 200, "script": 200, "live_refused": True}';
    const sent = '(302, "./?agents=" + p.DEMO_SCENE)';
    expect(py(`p.demo_leg_ok(${ok}, ${sent}, False, [])`)).toBe(true);
    expect(py(`p.demo_leg_ok(${ok}, (200, ""), False, [])`)).toBe(false);
    expect(py(`p.demo_leg_ok(${ok}, ${sent}, True, [])`)).toBe(false);
    expect(py(`p.demo_leg_ok(${ok}, ${sent}, False, ["tni: error"])`)).toBe(false);
    expect(py(`p.demo_leg_ok({**${ok}, "scene_agents": 0}, ${sent}, False, [])`)).toBe(false);
    expect(py(`p.demo_leg_ok({**${ok}, "live_refused": False}, ${sent}, False, [])`)).toBe(false);
  });
});

describe("the live server is gone before the demo starts", () => {
  // (once the demo starts, the run's stop tracks only the demo's server: a live server or gatherer the stop missed must
  // fail the run here, or it would be left running and pass unseen)
  it("passes only with both legs and nothing of the live leg still answering", () => {
    expect(py("p.run_ok(True, [], True, True)")).toBe(true);
    expect(py("p.run_ok(True, [40981], True, True)")).toBe(false);   // (its gatherer still on its port)
    expect(py("p.run_ok(False, [], True, True)")).toBe(false);
    expect(py("p.run_ok(True, [], False, True)")).toBe(false);
    expect(py("p.run_ok(True, [], True, False)")).toBe(false);
  });
  it("names the ports still answered after the stop, and none once nothing answers", () => {
    expect(py("p.still_answering([8001, 8002], lambda p: p == 8002, 0)")).toEqual([8002]);
    expect(py("p.still_answering([8001, 8002], lambda p: False, 0)")).toEqual([]);
  });
  // (a stopped server leaves its port in TIME_WAIT once a client's connection closed server-side first; on Linux that
  // outlasts the wait, and a bind test read it as a server the stop missed)
  it("a port is held while something listens, and free once it stops, its closed connection's TIME_WAIT included", () => {
    const code = `import json, socket, sys; sys.path.insert(0, ${JSON.stringify(SCRIPTS)}); import pack_check as p
srv = socket.socket(); srv.bind(("127.0.0.1", 0)); srv.listen(); port = srv.getsockname()[1]
c = socket.create_connection(("127.0.0.1", port)); conn, _ = srv.accept()
held = p.still_answering([port], wait_s=0)
conn.close(); c.close(); srv.close()
print(json.dumps({"held": held, "after": p.still_answering([port], wait_s=0), "port": port}))`;
    const r = spawnSync(PYTHON, ["-c", code], { encoding: "utf8", timeout: 20_000 });
    expect(r.status, r.stderr).toBe(0);
    const out = JSON.parse(r.stdout.trim().split("\n").at(-1)!);
    expect(out.held).toEqual([out.port]);
    expect(out.after).toEqual([]);
  });
});

describe("pack_check's refusals start nothing", () => {
  const tree = () => { const d = mkdtempSync(join(tmpdir(), "tni-packtree-")); writeFileSync(join(d, "package.json"), "{}"); return d; };
  it("a folder with no package.json", () => {
    const r = check("--tree", mkdtempSync(join(tmpdir(), "tni-empty-")), "--dry-run");
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/has no package\.json/);
  });
  it("a checkout instead of the public copy", () => {
    const d = tree();
    mkdirSync(join(d, ".git")); mkdirSync(join(d, "release"));
    const r = check("--tree", d, "--dry-run");
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/is a checkout, not the public copy/);
  });
  it("a default port of TNI or Command Bridge", () => {
    const r = check("--tree", tree(), "--port", "8790", "--dry-run");
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/default port/);
  });
  it("a dry run of a good tree says so and starts nothing", () => {
    const r = check("--tree", tree(), "--dry-run");
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ ok: true, dry_run: true, port: 0 });
  });
});
