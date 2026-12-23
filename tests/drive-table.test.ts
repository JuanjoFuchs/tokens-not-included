// THE FAST TIERS GIVE THE READER ITS DRIVE TABLE (tests/drive-table.ts, TNI_DRIVE_TYPES): the live query can near its 15 s
// limit on a busy machine, and past it every drive reads remote, so a script's verbs vanish and unrelated tests fail. With the table given, the query is never asked, so a query that times out changes nothing.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, parse } from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// (the live query, stood in for as one that runs past its limit, and every call to it counted)
const asked = vi.hoisted(() => ({ n: 0 }));
vi.mock("node:child_process", async (orig) => {
  const cp = await orig<typeof import("node:child_process")>();
  return { ...cp, execFileSync: (file: string, ...rest: unknown[]) => {
    if (/powershell/i.test(String(file))) { asked.n++; throw Object.assign(new Error("spawnSync powershell.exe ETIMEDOUT"), { code: "ETIMEDOUT" }); }
    return (cp.execFileSync as any)(file, ...rest);
  } };
});
import { declaresIn, forgetDriveTypes, isRemoteDrive } from "../src/server/declared";
import { LOCAL_DRIVES } from "./drive-table";

const dir = mkdtempSync(join(tmpdir(), "tni-drives-"));
mkdirSync(join(dir, "tools"), { recursive: true });
const script = join(dir, "tools", "notes.py");
writeFileSync(script, 'sub.add_parser("search")\n');
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeEach(() => { asked.n = 0; forgetDriveTypes(); });

describe("the reader's drive table in the fast tiers", () => {
  it("the test configs give every letter local", () => {
    expect(process.env.TNI_DRIVE_TYPES).toBe(LOCAL_DRIVES);
  });
  it("a script's verb is read on a local drive while the live query times out, and the query is never asked", () => {
    expect(declaresIn(null)(script, "search")).toBe(true);
    if (process.platform === "win32") expect(isRemoteDrive(parse(script).root[0])).toBe(false);
    expect(asked.n).toBe(0);
  });
  it("a given table is read as the query's answer: a letter it calls a network drive is remote", () => {
    const was = process.env.TNI_DRIVE_TYPES;
    process.env.TNI_DRIVE_TYPES = "C:=3;Z:=4";
    try {
      if (process.platform === "win32") {
        expect(isRemoteDrive("Z")).toBe(true);
        expect(isRemoteDrive("C")).toBe(false);
      }
      expect(asked.n).toBe(0);
    } finally { process.env.TNI_DRIVE_TYPES = was; }
  });
});
