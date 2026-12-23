// WHETHER THE GATHERER ASKS HERDR (src/server/herdr.ts): a rig on a made-up home, started with the user's PATH, read the
// machine's own herdr, and the real fleet's names walked into its world. herdr is asked only on the user's own home and
// logs, or when TNI_HERDR says so. The slow tier holds it end to end: a gatherer on a made-up home leaves a stand-in herdr
// on its PATH unrun (tests/slow/tick.test.ts).
import { readdirSync, readFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { herdrAsked, systemHome } from "../src/server/herdr";

const HOME = "C:\\Users\\someone", POSIX = "/home/someone";

describe("herdrAsked: herdr only on the user's own home and logs, or when told", () => {
  it("left to itself, asks on the user's own home with no other logs named", () => {
    expect(herdrAsked({ USERPROFILE: HOME }, HOME, "win32")).toBe(true);
    expect(herdrAsked({ HOME: POSIX }, POSIX, "linux")).toBe(true);
    expect(herdrAsked({}, POSIX, "linux")).toBe(true);
    expect(herdrAsked({ HOME: POSIX, TNI_HERDR: "auto" }, POSIX, "linux")).toBe(true);
  });
  it("never on a home that is not the user's own, by HOME or by USERPROFILE", () => {
    expect(herdrAsked({ USERPROFILE: "E:\\trees\\tni-rig-home" }, HOME, "win32")).toBe(false);
    expect(herdrAsked({ USERPROFILE: HOME, HOME: "E:/trees/tni-rig-home" }, HOME, "win32")).toBe(false);
    expect(herdrAsked({ HOME: "/tmp/rig" }, POSIX, "linux")).toBe(false);
  });
  it("never where TNI_CLAUDE_DIRS names other logs, on the user's own home too", () => {
    expect(herdrAsked({ USERPROFILE: HOME, TNI_CLAUDE_DIRS: "E:\\trees\\rig\\cfg" }, HOME, "win32")).toBe(false);
    expect(herdrAsked({ HOME: POSIX, TNI_CLAUDE_DIRS: "/tmp/cfg" }, POSIX, "linux")).toBe(false);
  });
  it("never where the system knows no home of the user's", () => {
    expect(herdrAsked({ HOME: POSIX }, null, "linux")).toBe(false);
  });
  it("the same home written another way is the same home on Windows: case, slashes, a trailing separator", () => {
    expect(herdrAsked({ USERPROFILE: "c:/users/SOMEONE/" }, HOME, "win32")).toBe(true);
    // (and not elsewhere, where case names another folder)
    expect(herdrAsked({ HOME: "/home/SOMEONE" }, POSIX, "linux")).toBe(false);
  });
  it("TNI_HERDR=on asks on any home, with any logs; TNI_HERDR=off never, whatever the case of either", () => {
    expect(herdrAsked({ HOME: "/tmp/rig", TNI_CLAUDE_DIRS: "/tmp/cfg", TNI_HERDR: "on" }, POSIX, "linux")).toBe(true);
    expect(herdrAsked({ HOME: "/tmp/rig", TNI_HERDR: " ON " }, null, "linux")).toBe(true);
    expect(herdrAsked({ HOME: POSIX, TNI_HERDR: "off" }, POSIX, "linux")).toBe(false);
    expect(herdrAsked({ USERPROFILE: HOME, TNI_HERDR: "Off" }, HOME, "win32")).toBe(false);
  });
  it("any other TNI_HERDR is refused, never guessed", () => {
    for (const v of ["yes", "1", "true", "no"]) expect(() => herdrAsked({ TNI_HERDR: v }, POSIX, "linux")).toThrow(`TNI_HERDR is "${v}": it takes auto, on or off`);
  });
});

describe("the user's home, from the system", () => {
  it("is the system's, which HOME and USERPROFILE do not move", () => {
    expect(systemHome()).toBe(userInfo().homedir);
  });
});

// (the server's /state read herdr too, through the Reader: a guard on the gatherer alone left a rig's server reading it)
describe("every reader of herdr asks herdrHere first", () => {
  const read = (f: string) => readFileSync(join(__dirname, "..", "src", "server", f), "utf8").replaceAll("\r\n", "\n");
  const herdr = read("herdr.ts");
  it("herdrHere is herdrAsked on this process's environment and the system's home, decided once", () => {
    expect(herdr).toContain("export const herdrHere = (): boolean => (here ??= herdrAsked(process.env, systemHome()));");
    expect(herdr).toContain('import { userInfo } from "node:os";');
    expect(herdr).toContain("try { return userInfo().homedir || null; } catch { return null; }");
  });
  it("the gatherer's reader", () => {
    const src = read("agents-main.ts");
    expect(src).toContain("const ASK_HERDR = herdrHere();");
    expect(src).toMatch(/async function readHerdr\(\): Promise<Record<string, string> \| null \| undefined> \{\n  if \(!ASK_HERDR\) return null;\n  try \{ return await screens\.words\(panesOf\(JSON\.parse\(\(await run\(installed\("herdr"\), \["pane", "list"\]/);
    // (a pane's screen is read only through the list's own ask, so the same guard covers it: src/server/dialog.ts)
    expect(src).toMatch(/const screens = new Screens\(async \(pane\) => \{\n  try \{ return \(await run\(installed\("herdr"\), \["pane", "read", pane,/);
    expect(src.match(/screens\.words\(/g)).toHaveLength(1);
  });
  it("the server's, through the Reader, and the server decides at start", () => {
    expect(read("reader.ts")).toMatch(/export async function herdrPanes\(\): Promise<Record<string, string>> \{\n  if \(!herdrHere\(\)\) return \{\};\n  try \{ return parseHerdr\(JSON\.parse\(\(await run\(installed\("herdr"\), \["pane", "list"\]/);
    expect(read("main.ts")).toMatch(/const reader = new Reader\(\);\nherdrHere\(\);/);
  });
  it("herdr is run in those two places only", () => {
    const runs = readdirSync(join(__dirname, "..", "src"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts"))
      .flatMap((f) => (readFileSync(join(__dirname, "..", "src", f), "utf8").match(/["']herdr["']\)?\s*,\s*\[/g) ?? []).map(() => f.replaceAll("\\", "/")));
    // (the gatherer's two: the pane list, and a quiet pane's screen)
    expect(runs.sort()).toEqual(["server/agents-main.ts", "server/agents-main.ts", "server/reader.ts"]);
  });
});
