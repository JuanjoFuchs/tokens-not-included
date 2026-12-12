// A USER'S OWN TOOLS COME FROM A FILE OUTSIDE THE REPO (spec 006: public tables hold only
// public tools; an optional private tools file outside the repo adds a user's own rows back, with a test that their colony
// keeps its meeting tool's watch parking and its commit tool counting, and the same for a notes vault's note types). Without the file the
// tables know only public tools; with it, a user's own behave as they did before the split. Each case loads the modules
// fresh under its own TNI_TOOLS, so one case's tools never leak into another's.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { codexHomes } from "../src/server/codex.js";
import { NO_TOOLS, parseTools, toolsFile } from "../src/server/tools.js";

const dir = mkdtempSync(join(tmpdir(), "tni-tools-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

// (a made-up user's own tools, one of each kind the file can describe: a CLI with subcommands and a script alias, a tool
// whose watch waits on people, a commit made by a tool rather than git, and a notes folder typed by its tags)
const OWN = {
  subcommands: ["notes", "meet"], families: { notes: "search" }, aliases: { "notes.py": "notes" }, park: { meet: "^watch$" },
  channels: [{ cmd: "meet", sub: "watch", waits: "person" }], marks: [{ contains: "notes-commit apply", mark: "commit" }],
  notes: { tags: { guide: "guide", crm: "person" }, daily: "inbox", otherwise: "reference" },
};
const ownFile = join(dir, "own.json");
writeFileSync(ownFile, JSON.stringify(OWN));

async function load(tools: string) {
  vi.stubEnv("TNI_TOOLS", tools);
  vi.resetModules();
  const reader = await import("../src/server/reader.js");
  const cc = await import("../src/server/claude-code.js");
  const shell = await import("../src/server/shell.js");
  return { reader, cc, shell };
}

describe("the tools file", () => {
  it("parses every field, and an empty file adds nothing", () => {
    const t = parseTools(JSON.stringify(OWN));
    expect(t.subcommands).toEqual(["notes", "meet"]);
    expect(t.park).toEqual({ meet: "^watch$" });
    expect(t.notes?.daily).toBe("inbox");
    expect(parseTools("{}")).toEqual(NO_TOOLS);
  });

  it.each([
    ['{"subcommands": "notes"}', "subcommands"], ['{"families": {"notes": 3}}', "families"], ['{"park": {"meet": "("}}', "park"],
    ['{"notes": [1]}', "notes"], ['{"notes": {"daily": 1}}', "notes"],
  ])("refuses a field of the wrong shape, naming it: %s", (text, field) => {
    expect(() => parseTools(text)).toThrow(field);
  });

  it("is TNI_TOOLS, none for `none`, else ~/.tni-tools.json only when it's there", () => {
    expect(toolsFile("D:/x/t.json", dir)).toBe("D:/x/t.json");
    expect(toolsFile("none", dir)).toBeUndefined();
    expect(toolsFile(undefined, dir)).toBeUndefined();
    writeFileSync(join(dir, ".tni-tools.json"), "{}");
    expect(toolsFile(undefined, dir)).toBe(join(dir, ".tni-tools.json"));
  });

  // (each case read under both systems' path rules, named, so a run on either system sees what the other one would)
  const quiet = () => {};
  it("names the Codex homes, so the gatherer watches the same homes whoever starts it", () => {
    expect(parseTools('{"codexDirs": ["D:/x/.codex", "//wsl/u/.codex"]}', "win32", quiet).codexDirs).toEqual(["D:/x/.codex", "//wsl/u/.codex"]);
    expect(parseTools('{"codexDirs": ["/home/u/.codex"]}', "posix", quiet).codexDirs).toEqual(["/home/u/.codex"]);
    expect(() => parseTools('{"codexDirs": "D:/x/.codex"}', "posix", quiet)).toThrow("codexDirs");
  });

  it("skips a home that is whole only on the other system, that one alone and saying so, so one file serves both", () => {
    const said: string[] = [];
    const text = '{"codexDirs": ["D:/x/.codex", "/home/u/.codex", "//wsl/u/.codex"]}';
    expect(parseTools(text, "posix", (l) => said.push(l)).codexDirs).toEqual(["/home/u/.codex", "//wsl/u/.codex"]);
    expect(said).toEqual(['TNI_TOOLS: "codexDirs" skips D:/x/.codex: a whole path only on Windows, not on this system']);
    // (on Windows a path from the root takes the current drive, so every entry here is whole and none is skipped)
    expect(parseTools(text, "win32", (l) => said.push(l)).codexDirs).toEqual(["D:/x/.codex", "/home/u/.codex", "//wsl/u/.codex"]);
    expect(said).toHaveLength(1);
  });

  it("refuses a Codex home named relative to wherever the launcher started, on either system", () => {
    for (const sys of ["win32", "posix"] as const) {
      expect(() => parseTools('{"codexDirs": ["/home/u/.codex", ".codex"]}', sys, quiet), sys).toThrow("relative path (.codex)");
      expect(() => parseTools('{"codexDirs": ["../x/.codex"]}', sys, quiet), sys).toThrow("codexDirs");
    }
  });

  it("the Codex homes are the environment's, else the tools file's, else the home's own .codex folders", () => {
    const home = mkdtempSync(join(dir, "home-")), own = join(home, ".codex"), named = join(dir, "named-codex");
    mkdirSync(join(own, "sessions"), { recursive: true });
    expect(codexHomes({}, home, [])).toEqual([own]);
    expect(codexHomes({}, home, [named])).toEqual([resolve(named)]);
    expect(codexHomes({ TNI_CODEX_DIRS: own }, home, [named])).toEqual([resolve(own)]);
    // (an isolated replay that names its Claude logs reads no Codex home it wasn't given, the tools file's included)
    expect(codexHomes({ TNI_CLAUDE_DIRS: join(dir, "logs") }, home, [named])).toEqual([]);
  });

  it("the gatherer reads its Codex homes with the tools file's, at both of its reads", () => {
    const src = readFileSync(join(__dirname, "..", "src", "server", "agents-main.ts"), "utf8");
    expect(src.split("codexHomes(process.env, homedir(), TOOLS.codexDirs)").length - 1).toBe(2);
    expect(src).not.toMatch(/codexHomes\(\)/);
  });

  it("a file that doesn't parse adds nothing, and the colony still starts", async () => {
    const bad = join(dir, "bad.json");
    writeFileSync(bad, "{ not json");
    const { reader } = await load(bad);
    expect(reader.parseCommand("notes hot")).toMatchObject({ cmd: "notes", sub: null });
  });
});

describe("without a tools file, only public tools", () => {
  it("a user's notes CLI is one plain station, its watch doesn't park, its commit isn't one, and a note is a note", async () => {
    const { reader, cc } = await load("none");
    expect(reader.parseCommand("notes hot")).toMatchObject({ cmd: "notes", family: "other", sub: null });
    expect(reader.parseCommand("python scripts/notes.py hot")).toMatchObject({ cmd: "notes.py" });
    expect(reader.parksBy([["meet", "watch"]])).toBe(false);
    expect(cc.commitDirs(cc.DEFAULT_CHANNELS.marks ?? [], "python scripts/notes.py notes-commit apply p.json", "D:/w")).toEqual([]);
    const note = join(dir, "Idea.md");
    writeFileSync(note, "---\ntags: [guide]\n---\n");
    expect(reader.noteKind(note, "Idea.md")).toBe("note");
    expect(reader.noteKind(note, "2026-11-03.md")).toBe("note");
  });

  it("the public tables still know the public tools", async () => {
    const { reader, cc } = await load("none");
    expect(reader.parseCommand("git commit -m x")).toMatchObject({ cmd: "git", sub: "commit", family: "git" });
    expect(reader.parseCommand("jira issue list")).toMatchObject({ cmd: "jira", sub: "issue", family: "telegraph" });
    expect(reader.parksBy([["command-bridge", "watch"]])).toBe(true);
    expect(cc.commitDirs(cc.DEFAULT_CHANNELS.marks ?? [], "git -C D:/w commit -m x", "D:/w")).toEqual(["D:/w"]);
  });
});

describe("with a user's tools file, their own colony is as it was", () => {
  it("the notes CLI has its subcommands, its family and its script alias", async () => {
    const { reader } = await load(ownFile);
    expect(reader.parseCommand("notes hot")).toMatchObject({ cmd: "notes", family: "search", sub: "hot" });
    expect(reader.parseCommand("python scripts/notes.py hot")).toMatchObject({ cmd: "notes", sub: "hot" });
  });

  it("the gatherer's runs read the notes CLI the same way: its subcommand, and its script by the tool's name", async () => {
    const { shell } = await load(ownFile);
    expect(shell.normalizeCommand("notes hot --limit 3")).toEqual([["notes", "hot"]]);
    expect(shell.normalizeCommand("python scripts/notes.py hot")).toEqual([["notes", "hot"]]);
    const plain = (await load("none")).shell;
    expect(plain.normalizeCommand("notes hot --limit 3")).toEqual([["notes", null]]);
  });

  it("the meeting tool's watch parks, and waits on people in the gatherer's table", async () => {
    const { reader, cc } = await load(ownFile);
    expect(reader.parksBy([["meet", "watch"]])).toBe(true);
    expect(reader.parksBy([["meet", "send"]])).toBe(false);
    expect(cc.DEFAULT_CHANNELS.rows).toContainEqual({ cmd: "meet", sub: "watch", waits: "person" });
  });

  it("its commit tool's apply counts as a commit, in the call's own folder", async () => {
    const { cc } = await load(ownFile);
    expect(cc.commitDirs(cc.DEFAULT_CHANNELS.marks ?? [], "python scripts/notes.py notes-commit apply p.json", "D:/w")).toEqual(["D:/w"]);
    expect(cc.commitDirs(cc.DEFAULT_CHANNELS.marks ?? [], "python scripts/notes.py notes-commit plan", "D:/w")).toEqual([]);
  });

  it("a vault note is typed by its first known tag, a dated file as the daily type, else the default", async () => {
    const { reader } = await load(ownFile);
    const tagged = join(dir, "Guide.md"), person = join(dir, "Sam.md"), plain = join(dir, "Plain.md");
    writeFileSync(tagged, "---\ntags: [area/x, guide]\n---\n");
    writeFileSync(person, "---\ntags:\n  - crm\n---\n");
    writeFileSync(plain, "no front matter\n");
    expect(reader.noteKind(tagged, "Guide.md")).toBe("guide");
    expect(reader.noteKind(person, "Sam.md")).toBe("person");
    expect(reader.noteKind(plain, "Plain.md")).toBe("reference");
    expect(reader.noteKind(plain, "2026-11-03.md")).toBe("inbox");
  });
});
