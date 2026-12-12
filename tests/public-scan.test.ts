// THE PUBLIC SCAN REFUSES, ON EVERY COMMIT AND IN CI (spec 006 NFR2a, AC12, AC13). Every category is read by the scan
// itself, in one Python start: in a file and in a message, each named by its check and never by what it matched. The
// wiring is then driven through a throwaway repo's hooks once each: a commit's file and its message, pre-push on a
// commit made with its hooks off, the CI step on a pull request, and the local extra check. Every category through a
// hook, one commit each, is tests/slow/public-scan-hooks.test.ts.
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { PYTHON } from "./python";
import { PLANT, PROSE, ROOT, check, png, publicHooks, publicRepo, type Repo } from "./public-scan-repo";

/** What the scan finds in each case, as [line, check] pairs: `files` through file_hits, `prose` through prose_hits. */
function scan(files: Record<string, string>, prose: Record<string, string>, images: Record<string, string>) {
  const code = `import base64, json, sys; sys.path.insert(0, sys.argv[1]); import public_scan as s
s.utf8_stdio()   # (as its main does first: the text piped in is UTF-8, whatever the system's code page)
a = json.loads(sys.stdin.read())
print(json.dumps({"files": {k: s.file_hits(k, v.encode()) for k, v in a["files"].items()},
  "prose": {k: s.prose_hits(v) for k, v in a["prose"].items()},
  "images": {k: s.file_hits(k, base64.b64decode(v)) for k, v in a["images"].items()}}))`;
  const r = spawnSync(PYTHON, ["-c", code, join(ROOT, "scripts")], { input: JSON.stringify({ files, prose, images }), encoding: "utf8", timeout: 30_000 });
  if (r.status !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout) as Record<string, Record<string, [number, string][]>>;
}

describe("every category, read by the scan", () => {
  const sid = "a" + "1b2c3d4-0000-4000-8000-00000000000" + "1";
  const files = { ...Object.fromEntries(Object.entries(PLANT).map(([k, v]) => [`f-${k}.md`, `one line\n${v}\n`])),
    "clean.md": "a plain note, 127.0.0.1 and you" + "@example" + ".com\n",
    "t.jsonl": JSON.stringify({ ["session" + "Id"]: "x", type: "user" }) + "\n",
    "turns.jsonl": JSON.stringify({ lane: "a", text: "hi" }) + "\n", [`${sid}.txt`]: "x\n",
    // (what a line says about people is read in every text: a data file, a string, a note)
    "said.json": JSON.stringify({ note: PROSE.dated }) + "\n", "said.ts": `const s = ${JSON.stringify(PROSE.dated)};\n`,
    "said.txt": `${PROSE.who}\n`, "lanes.json": JSON.stringify({ name: "vela", lane: "orion" }) + "\n",
    // (apt's setup log: a package version ends in four dotted numbers glued to the distribution's name, no address)
    "apt.txt": "libgbm1 is already the newest version (25.2.8-0ubuntu0.24.04.5).\n"
      + "fonts-noto-color-emoji is already the newest version (2.047-0ubuntu0.24.04.1).\n",
    // (an address after punctuation, or glued to a word, is still one)
    "addr.txt": `host=${PLANT.ip} (${PLANT.ip}) :${PLANT.ip}\n`, "glued.txt": `server_${PLANT.ip}\n`, "glued2.txt": `x${PLANT.ip}\n`,
    // (a distribution's name not in a version's tail is any other word)
    "ubuntu.txt": `ubuntu${PLANT.ip}\n`,
    // (the exemption is for a tail right before the address: an address later on a line that holds a version is still one)
    "after.txt": `pkg (1.2-0ubuntu0.24.04.5) from ${PLANT.ip}\n`,
    // (a home network's addresses are addresses too; and a bare dotted quad, no distribution's name before it, can't be told
    // from one, so it is one; written in parts, so this file holds none)
    "lan.txt": `${["192", "168", "1", "20"].join(".")}\n${["10", "0", "0", "5"].join(".")}\n`,
    "bare.txt": `version ${["24", "4", "0", "5"].join(".")}\n`,
    // (a sentence's full stop after an address leaves it an address)
    "sentence.txt": `My laptop is ${["192", "168", "1", "169"].join(".")}.\n` };
  const prose = { ...Object.fromEntries(Object.entries({ ...PLANT, ...PROSE }).map(([k, v]) => [k, `A change\n\n${v}\n`])),
    clean: "A change\n\nWhat it does, and why.\n",
    // (a `#` line is read too: a pull request's heading, or a message `git commit -m` kept whole)
    headed: `A change\n\n# ${PROSE.dated}\n## ${PROSE.prompt}\n` };
  const images = { "exif.png": png("eXIf").toString("base64"), "text.png": png("tEXt").toString("base64"), "clean.png": png("").toString("base64") };
  let got: ReturnType<typeof scan>;
  beforeAll(() => { got = scan(files, prose, images); });

  it.each(Object.keys(PLANT))("%s in a file: its line, named by its check", (kind) => {
    expect(got.files[`f-${kind}.md`]).toEqual([[2, check(kind)]]);
  });
  it.each(Object.keys({ ...PLANT, ...PROSE }))("%s in a message: its line, named by its check", (kind) => {
    expect(got.prose[kind]).toEqual([[3, check(kind)]]);
  });
  it("a recorded transcript, a turn log and a file named by a session id are fixtures", () => {
    expect([got.files["t.jsonl"], got.files["turns.jsonl"], got.files[`${sid}.txt`]]).toEqual([[[0, "fixture"]], [[0, "fixture"]], [[0, "fixture"]]]);
  });
  it("an image with EXIF or a PNG text chunk is metadata; a clean one passes", () => {
    expect([got.images["exif.png"], got.images["text.png"], got.images["clean.png"]]).toEqual([[[0, "metadata"]], [[0, "metadata"]], []]);
  });
  it("a dated quote of the owner in a .json or a TS string, and an agent named as the one who acted in a note, are hits", () => {
    expect([got.files["said.json"], got.files["said.ts"], got.files["said.txt"]]).toEqual([[[1, "dated"]], [[1, "dated"]], [[1, "who"]]]);
  });
  it("a package version in apt's log is no address; an address after punctuation, or glued to a word, is", () => {
    expect([got.files["apt.txt"], got.files["addr.txt"]]).toEqual([[], [[1, "ip"]]]);
    expect([got.files["glued.txt"], got.files["glued2.txt"], got.files["ubuntu.txt"]]).toEqual([[[1, "ip"]], [[1, "ip"]], [[1, "ip"]]]);
    expect(got.files["after.txt"]).toEqual([[1, "ip"]]);
    expect([got.files["lan.txt"], got.files["bare.txt"], got.files["sentence.txt"]]).toEqual([[[1, "ip"], [2, "ip"]], [[1, "ip"]], [[1, "ip"]]]);
  });  it("a lane's name in a file's data is no hit", () => {
    expect(got.files["lanes.json"]).toEqual([]);
  });
  // (the team's names are private, kept in the release folder the public copy leaves out: the case reads one from there,
  // never writes it, and a public clone, which has no team list, skips it)
  const team = existsSync(join(ROOT, "release", "team-names.txt"))
    ? readFileSync(join(ROOT, "release", "team-names.txt"), "utf8").split(/\r?\n/).map((w) => w.trim()).filter((w) => w && !w.startsWith("#")) : [];
  it.skipIf(!team.length)("a team agent's bare name is refused in a message", () => {
    expect(scan({}, { m: `A change\n\nThe ${team[0]} lane\n` }, {}).prose.m).toEqual([[3, "who"]]);
  });
  it("a line that opens with # is read like any other: a heading's dated quote and prompt field are hits", () => {
    expect(got.prose.headed).toEqual([[3, "dated"], [4, "prompt"]]);
  });
  it("a clean file and a clean message pass, loopback and the example domain included", () => {
    expect([got.files["clean.md"], got.prose.clean]).toEqual([[], []]);
  });
});

// A MADE-UP PATH IS CLEARED BY ITS EXACT TEXT, NEVER A WHOLE FILE (`<glob><TAB>path=<text>`): a real home written into a
// test beside the made-up ones still stops the commit. A Windows home is read with its user's folder, so clearing one
// made-up home never clears every home on that drive. Every planted home is put together at run time.
describe("a made-up path, cleared by its text", () => {
  const home = (...p: string[]) => ["", ...p].join("/"), win = (...p: string[]) => ["C:", ...p].join("/");
  const rows = [["tests/*", `path=${home("home", "someone")}`], ["tests/*", `path=${win("Users", "someone")}`]];
  const files = {
    "tests/made-up.test.ts": `const a = "${home("home", "someone")}", b = "${win("Users", "someone")}";\n`,
    "tests/real.test.ts": `const a = "${home("home", "alice")}";\n`,
    "tests/both.test.ts": `const a = "${home("home", "someone")}", b = "${home("home", "alice")}";\n`,
    "tests/real-win.test.ts": `const a = "${win("Users", "alice")}";\n`,
    "src/made-up.ts": `// ${home("home", "someone")}\n`,
  };
  let got: Record<string, [number, string][]>;
  beforeAll(() => {
    const dir = mkdtempSync(join(tmpdir(), "tni-scan-allow-"));
    writeFileSync(join(dir, "allow.txt"), rows.map(([g, c]) => `${g}\t${c}\ta made-up home\n`).join(""));
    const code = `import json, pathlib, sys; sys.path.insert(0, sys.argv[1]); import public_scan as s
s.ALLOW = pathlib.Path(sys.argv[2]); a = json.loads(sys.stdin.read())
print(json.dumps({k: s.file_hits(k, v.encode()) for k, v in a.items()}))`;
    const r = spawnSync(PYTHON, ["-c", code, join(ROOT, "scripts"), join(dir, "allow.txt")], { input: JSON.stringify(files), encoding: "utf8", timeout: 30_000 });
    if (r.status !== 0) throw new Error(r.stderr);
    got = JSON.parse(r.stdout);
  });

  // (the Windows one only because it is read with its user: as the drive's Users folder alone no row could name it but one that clears
  // every user's home)
  it("the made-up homes the list names pass in the files its glob names", () => {
    expect(got["tests/made-up.test.ts"]).toEqual([]);
  });
  it("a real home in a test stops it, alone or beside a made-up one", () => {
    expect(got["tests/real.test.ts"]).toEqual([[1, "path"]]);
    expect(got["tests/both.test.ts"]).toEqual([[1, "path"]]);
  });
  it("a Windows home is read with its user: clearing one made-up home doesn't clear another user's", () => {
    expect(got["tests/real-win.test.ts"]).toEqual([[1, "path"]]);
  });
  it("outside the glob, the made-up text is a hit like any path", () => {
    expect(got["src/made-up.ts"]).toEqual([[1, "path"]]);
  });
  it("the repo's own list clears the tests' paths by their text, never every path in every test", () => {
    const allow = readFileSync(join(ROOT, "scripts", "public-scan-allow.txt"), "utf8");
    expect(allow).not.toMatch(/^tests\/\*\tpath\t/m);
    expect(allow).toMatch(/^tests\/\*\tpath=/m);
  });
  it("the spike test's template root is cleared in that test alone: the same text in another test is a hit", () => {
    // (put together at run time, as every planted value here is, so this file holds no path of its own)
    const line = "const ROOT = `" + ["D:", "$"].join("/") + "{PLANTED}/shop/`;\n";
    const code = `import json, sys; sys.path.insert(0, sys.argv[1]); import public_scan as s
a = json.loads(sys.stdin.read())
print(json.dumps({k: s.file_hits(k, v.encode()) for k, v in a.items()}))`;
    const r = spawnSync(PYTHON, ["-c", code, join(ROOT, "scripts")], { input: JSON.stringify({ "tests/spike.test.ts": line, "tests/other.test.ts": line }), encoding: "utf8", timeout: 30_000 });
    if (r.status !== 0) throw new Error(r.stderr);
    const hits = JSON.parse(r.stdout);
    expect(hits["tests/spike.test.ts"]).toEqual([]);
    expect(hits["tests/other.test.ts"]).toEqual([[1, "path"]]);
  });
});

describe("the public hooks, the CI step and the extra check, driven once each", () => {
  let r: Repo;
  beforeAll(() => { r = publicRepo(); }, 60_000);

  it("pre-commit refuses a file, commit-msg a message, naming the check and never the text; clean passes", () => {
    const f = r.commit("f.md", `${PLANT.email}\n`);
    expect([f.status, f.err.includes("f.md:1: email"), f.err.includes(PLANT.email)]).toEqual([1, true, false]);
    const m = r.commit("m.md", "clean\n", `A change\n\n${PROSE.dated}\n`);
    expect([m.status, m.err.includes("commit message line 3: dated")]).toEqual([1, true]);
    expect(r.commit("fine.md", "fine\n", "A plain change").status).toBe(0);
  }, 60_000);

  it("a message given by -m keeps its # lines, and commit-msg reads them", () => {
    const m = r.commit("h.md", "clean\n", `A change\n\n# ${PROSE.dated}\n`);
    expect([m.status, m.err.includes("commit message line 3: dated")]).toEqual([1, true]);
  }, 60_000);

  it("pre-push refuses a commit made with its hooks off; a clean push passes", () => {
    r.skip("late.md", `${PLANT.key}\n`);
    const p = r.git(["push", "-q", "origin", "main"]);
    expect([p.status, /late\.md:1: key/.test(p.stderr)]).toEqual([1, true]);
    r.drop();
    expect(r.git(["push", "-q", "origin", "main"]).status).toBe(0);
  }, 60_000);

  it("pre-push refuses a new branch's commit too (the remote has no such ref yet: every commit no remote has)", () => {
    r.ok(["checkout", "-q", "-b", "side"]);
    r.skip("side.md", `${PLANT.ip}\n`);
    const p = r.git(["push", "-q", "origin", "side"]);
    r.drop();
    r.ok(["checkout", "-q", "main"]);
    r.ok(["branch", "-q", "-D", "side"]);
    expect([p.status, /side\.md:1: ip/.test(p.stderr)]).toEqual([1, true]);
  }, 60_000);

  it("CI on a push reads each commit from before to after, and a new branch's whole history", () => {
    const before = r.ok(["rev-parse", "HEAD"]);
    r.skip("pushed.md", `${PLANT.host}\n`);
    const ranged = r.ciPush(before), fresh = r.ciPush("0".repeat(40));
    r.drop();
    expect([ranged.status, /pushed\.md:1: host/.test(ranged.err), fresh.status, /pushed\.md:1: host/.test(fresh.err)]).toEqual([1, true, 1, true]);
    expect(r.ciPush(r.ok(["rev-parse", "HEAD~1"])).status).toBe(0);
  }, 60_000);

  it("CI refuses a pull request whose title, body, commit message or file holds a hit; a clean one passes", () => {
    expect(r.ci("A clean change", "What it does.").status).toBe(0);
    expect(r.ci(`Fix ${PLANT.key}`, "").err).toMatch(/pull request text line 1: key/);
    expect(r.ci("A change", PROSE.who).err).toMatch(/pull request text line 2: who/);
    // (a markdown heading in the body is read like any line)
    expect(r.ci("A change", `## ${PROSE.prompt}`).err).toMatch(/pull request text line 2: prompt/);
    r.skip("skipped.md", `${PLANT.vault}\n`, `Skipped\n\n${PROSE.prompt}`);
    const c = r.ci("A change", "");
    expect([/skipped\.md:1: vault/.test(c.err), /message line 3: prompt/.test(c.err)]).toEqual([true, true]);
    r.drop();
  }, 60_000);

  it("the whole tree passes as it stands", () => {
    const p = spawnSync(PYTHON, [join(r.dir, "scripts", "public_scan.py"), "--tree"], { cwd: r.dir, env: r.env, encoding: "utf8" });
    expect([p.status, p.stderr]).toEqual([0, ""]);
  }, 60_000);

  it("a local extra check, named by a setting the repo never holds, refuses the commit and the push when it fails (AC13)", () => {
    const fail = join(r.dir, "..", "fail.sh");
    writeFileSync(fail, "#!/bin/sh\necho \"extra: $1\" >&2\nexit 1\n"); chmodSync(fail, 0o755);
    r.ok(["config", "tni.extraCheck", `sh ${fail.replace(/\\/g, "/")}`]);
    const c = r.commit("extra.md", "fine\n");
    expect([c.status, /extra: pre-commit/.test(c.err)]).toEqual([1, true]);
    r.ok(["commit", "-q", "--allow-empty", "--no-verify", "-m", "Empty"]);
    const p = r.git(["push", "-q", "origin", "main"]);
    expect([p.status, /extra: pre-push/.test(p.stderr)]).toEqual([1, true]);
    r.ok(["config", "--unset", "tni.extraCheck"]);
    expect(r.git(["push", "-q", "origin", "main"]).status).toBe(0);
    expect(r.commit("extra.md", "fine\n").status).toBe(0);
  }, 60_000);
});

describe("as the public repo has it: no release folder, the hooks in .githooks", () => {
  it("the throwaway repo is built from the public layout, and its hooks refuse as they do here", () => {
    const pub = mkdtempSync(join(tmpdir(), "tni-public-layout-"));
    for (const d of ["scripts", join("web", "cast"), ".githooks"]) mkdirSync(join(pub, d), { recursive: true });
    for (const f of ["public_scan.py", "strip_quote_dates.py", "public-scan-allow.txt"]) copyFileSync(join(ROOT, "scripts", f), join(pub, "scripts", f));
    copyFileSync(join(ROOT, "web", "cast", "roster.json"), join(pub, "web", "cast", "roster.json"));
    for (const f of readdirSync(publicHooks(ROOT))) copyFileSync(join(publicHooks(ROOT), f), join(pub, ".githooks", f));
    expect(publicHooks(pub)).toBe(join(pub, ".githooks"));
    const r = publicRepo(pub);
    const c = r.commit("f.md", `${PLANT.email}\n`);
    rmSync(pub, { recursive: true, force: true });
    expect([c.status, c.err.includes("f.md:1: email")]).toEqual([1, true]);
  }, 60_000);
});

describe("the scan's list of team agents is the comment rule's", () => {
  // (both read the one list in the release folder, which the public copy leaves out; neither writes a name of it)
  const teamOf = (root: string) => {
    const p = spawnSync(PYTHON, ["-c", "import json, sys; sys.path.insert(0, sys.argv[1]); import public_scan; print(json.dumps(public_scan.TEAM_ONLY))",
      join(root, "scripts")], { encoding: "utf8" });
    expect(p.status, p.stderr).toBe(0);
    return JSON.parse(p.stdout) as string[];
  };
  it("names the agents of the list tests/comment-who-when.test.ts reads, and no character of the cast", () => {
    const file = join(ROOT, "release", "team-names.txt");
    const listed = existsSync(file)
      ? readFileSync(file, "utf8").split(/\r?\n/).map((w) => w.trim().toLowerCase()).filter((w) => w && !w.startsWith("#")) : [];
    expect(teamOf(ROOT)).toEqual(listed);
    const cast = Object.keys(JSON.parse(readFileSync(join(ROOT, "web", "cast", "roster.json"), "utf8")));
    expect(listed.filter((n) => cast.includes(n))).toEqual([]);
  });
  it("is empty where there is no release folder, as in the public repo, and a message of plain words still passes", () => {
    const pub = mkdtempSync(join(tmpdir(), "tni-public-team-"));
    mkdirSync(join(pub, "scripts"));
    for (const f of ["public_scan.py", "strip_quote_dates.py", "public-scan-allow.txt"]) copyFileSync(join(ROOT, "scripts", f), join(pub, "scripts", f));
    writeFileSync(join(pub, "msg.txt"), "Fix the walk when an agent stops\n");
    const team = teamOf(pub);
    const scan = spawnSync(PYTHON, [join(pub, "scripts", "public_scan.py"), "--message", join(pub, "msg.txt")], { encoding: "utf8" });
    rmSync(pub, { recursive: true, force: true });
    expect(team).toEqual([]);
    expect(scan.status, scan.stderr).toBe(0);
  });
});
