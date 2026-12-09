// WHICH CLAUDE CODE FOLDERS ARE READ (src/server/reader.ts defaultConfigDirs): TNI_CLAUDE_DIRS when set; else every
// ~/.claude* that has a projects/ in it, and the folder Claude Code's own CLAUDE_CONFIG_DIR names, wherever it is, since
// a user who moved Claude Code's config there would otherwise see an empty building.
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultConfigDirs } from "../src/server/reader";

describe("the Claude Code folders read", () => {
  const home = mkdtempSync(join(tmpdir(), "tni-home-")), elsewhere = mkdtempSync(join(tmpdir(), "tni-cfg-"));
  for (const d of [".claude", ".claude-other", ".claude-empty"]) mkdirSync(join(home, d), { recursive: true });
  for (const d of [join(home, ".claude", "projects"), join(home, ".claude-other", "projects"), join(elsewhere, "projects")]) mkdirSync(d, { recursive: true });

  it("every ~/.claude* with a projects/ folder", () => {
    expect(defaultConfigDirs({}, home)).toEqual([resolve(home, ".claude"), resolve(home, ".claude-other")]);
  });
  it("and CLAUDE_CONFIG_DIR's folder, wherever it is, once", () => {
    expect(defaultConfigDirs({ CLAUDE_CONFIG_DIR: elsewhere }, home)).toEqual([resolve(home, ".claude"), resolve(home, ".claude-other"), resolve(elsewhere)]);
    expect(defaultConfigDirs({ CLAUDE_CONFIG_DIR: join(home, ".claude-other") }, home)).toEqual([resolve(home, ".claude"), resolve(home, ".claude-other")]);
  });
  it("TNI_CLAUDE_DIRS alone when set", () => {
    expect(defaultConfigDirs({ TNI_CLAUDE_DIRS: [elsewhere, "x"].join(delimiter), CLAUDE_CONFIG_DIR: home }, home)).toEqual([elsewhere, "x"]);
  });
});
