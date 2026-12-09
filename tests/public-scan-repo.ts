// A THROWAWAY REPO WITH THE PUBLIC HOOKS (spec 006 NFR2a): the scan and its readers, the public hooks as its hooks, a
// bare remote to push to, and `npm` as a stand-in that passes, so only the scan decides. Used by the public scan's fast
// test (the wiring) and its slow one (every category through a hook). Every planted value is put together at run time,
// so no line of the tests holds one.
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { PYTHON } from "./python";

export const ROOT = join(__dirname, "..");
const at = "@", dot = ".";
// one value per category a file and a message are both held to
export const PLANT: Record<string, string> = {
  email: `ask someone${at}mail${dot}org`,
  path: ["C:", "Users", "someone", "repo"].join("\\"),
  host: `the box${dot}tail1234${dot}ts${dot}net`,
  ip: ["10", "1", "2", "3"].join(dot),
  key: "gh" + "p_" + "a1B2".repeat(9),
  session: "claude" + dot + "ai/code/" + "session_01abcdef",
  trailer: "Claude-" + "Session: x",
  vault: "see " + "[" + "[Some Note]]",
  note: "\u{1F4E6}" + " Some Project",
  profile: "the ." + "claude-" + "alt folder",
};
// (what only a message is held to: a prompt field, the owner quoted with a date, an agent named as the one who acted)
export const PROSE: Record<string, string> = {
  prompt: "Prompt" + ": do the thing",
  dated: "J" + "J 11-03" + ': "the words"',
  // (a name of the cast, which ships, in the shape of one who acted)
  who: "ve" + "la found it on the page",
};
/** The check each plant is named by. */
export const check = (kind: string) => ({ trailer: "session", note: "vault" } as Record<string, string>)[kind] ?? kind;

/** A PNG with one chunk of the given kind after its header, or none (the scan reads chunk kinds, never their CRCs). */
export function png(kind: string): Buffer {
  const chunk = (k: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    return Buffer.concat([len, Buffer.from(k, "latin1"), data, Buffer.alloc(4)]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr),
    ...(kind ? [chunk(kind, Buffer.from("Comment\0made here", "latin1"))] : []), chunk("IEND", Buffer.alloc(0))]);
}

export type Repo = {
  dir: string; env: NodeJS.ProcessEnv;
  git: (args: string[]) => { status: number | null; stdout: string; stderr: string };
  ok: (args: string[]) => string;
  /** A commit of one file through the hooks: its status and what the hooks said; a refused one is undone. */
  commit: (file: string, data: string | Buffer, message?: string) => { status: number | null; err: string };
  /** The CI step on a made-up pull request event over the repo's last commit, with this title and body. */
  ci: (title: string, body: string) => { status: number | null; err: string };
  /** The CI step on a made-up push event from `before` (all zeros: a new branch) to HEAD. */
  ciPush: (before: string) => { status: number | null; err: string };
  /** A commit of one file with its hooks off (what CI and pre-push are there to catch), undone by `drop`. */
  skip: (file: string, data: string | Buffer, message?: string) => void;
  drop: () => void;
};

/** Where a checkout keeps the public hooks: the release folder of the checkout the public repo was exported from, while
 *  it has one; the public repo's own .githooks everywhere else (the public repo, a fresh clone of it). */
export function publicHooks(src: string): string {
  const staged = join(src, "release", ".githooks");
  return existsSync(staged) ? staged : join(src, ".githooks");
}

/** The throwaway repo, built from the checkout `src` (this one by default). */
export function publicRepo(src = ROOT): Repo {
  // (a commit hook exports GIT_INDEX_FILE and the rest: the throwaway repo's git must not see them)
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_") && k !== "TNI_EXTRA_CHECK")) as NodeJS.ProcessEnv;
  const top = mkdtempSync(join(tmpdir(), "tni-public-scan-"));
  const dir = join(top, "repo"), remote = join(top, "remote.git"), bin = join(top, "bin");
  for (const d of [dir, join(dir, "scripts"), join(dir, ".githooks"), join(dir, "web", "cast"), bin]) mkdirSync(d, { recursive: true });
  for (const f of ["public_scan.py", "strip_quote_dates.py", "public-scan-allow.txt"]) copyFileSync(join(src, "scripts", f), join(dir, "scripts", f));
  copyFileSync(join(src, "web", "cast", "roster.json"), join(dir, "web", "cast", "roster.json"));
  const hooks = publicHooks(src);
  for (const f of readdirSync(hooks)) {
    copyFileSync(join(hooks, f), join(dir, ".githooks", f));
    chmodSync(join(dir, ".githooks", f), 0o755);
  }
  // (the hook's `npm run -s check` is the suite's own business: a stand-in that passes)
  writeFileSync(join(bin, "npm"), "#!/bin/sh\nexit 0\n"); chmodSync(join(bin, "npm"), 0o755);
  // (Windows names it Path: one key, so the child never sees two)
  const key = Object.keys(base).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  const env = { ...base, [key]: `${bin}${delimiter}${base[key] ?? ""}` };
  const git = (args: string[]) => spawnSync("git", ["-c", "user.name=t", "-c", `user.email=t${at}example${dot}com`, ...args],
    { cwd: dir, env, encoding: "utf8", input: "" });
  const ok = (args: string[]) => {
    const r = git(args);
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const commit = (file: string, data: string | Buffer, message = "a change") => {
    writeFileSync(join(dir, file), data);
    ok(["add", "--", file]);
    const r = git(["commit", "-q", "-m", message]);
    if (r.status !== 0) ok(["reset", "-q", "--hard", "HEAD"]);
    return { status: r.status, err: r.stderr };
  };
  const step = (payload: object) => {
    const event = join(top, "event.json");
    writeFileSync(event, JSON.stringify(payload));
    const p = spawnSync(PYTHON, [join(dir, "scripts", "public_scan.py"), "--ci"], { cwd: dir, env: { ...env, GITHUB_EVENT_PATH: event }, encoding: "utf8" });
    return { status: p.status, err: p.stderr };
  };
  const ci = (title: string, body: string) =>
    step({ pull_request: { title, body, base: { sha: ok(["rev-parse", "HEAD~1"]) }, head: { sha: ok(["rev-parse", "HEAD"]) } } });
  const ciPush = (before: string) => step({ before, after: ok(["rev-parse", "HEAD"]) });
  const skip = (file: string, data: string | Buffer, message = "Skipped its hooks") => {
    writeFileSync(join(dir, file), data);
    ok(["add", "--", file]);
    ok(["commit", "-q", "--no-verify", "-m", message]);
  };
  const drop = () => { ok(["reset", "-q", "--hard", "HEAD~1"]); };
  ok(["init", "-q", "-b", "main"]);
  ok(["config", "core.hooksPath", ".githooks"]);
  ok(["add", "-A"]);
  ok(["commit", "-q", "-m", "The scan and its hooks"]);
  execFileSync("git", ["init", "-q", "--bare", remote], { env: base });
  ok(["remote", "add", "origin", remote]);
  ok(["push", "-q", "origin", "main"]);
  return { dir, env, git, ok, commit, ci, ciPush, skip, drop };
}
