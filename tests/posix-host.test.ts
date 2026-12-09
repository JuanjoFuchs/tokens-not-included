// A LOG WRITTEN ON ONE SYSTEM, READ ON ANOTHER: the reader run with node's path module as Linux and macOS have it (its
// POSIX half), on any host, so a Windows run catches what only a Linux one would otherwise. A drive path is absolute by its
// own text, never joined onto the folder a `cd` went to; a POSIX path is absolute after a drive-letter `cd` too.
import { describe, expect, it, vi } from "vitest";

vi.mock("node:path", async () => {
  const real = await vi.importActual<typeof import("node:path")>("node:path");
  return { ...real.posix, default: real.posix };
});
const { parseCommand } = await import("../src/server/reader");

describe("a script's path after a cd, read as a POSIX host reads it", () => {
  it("a drive-letter script after a POSIX cd stays as written", () => {
    expect(parseCommand("cd /home/someone/work && python D:/other/b.py")?.ran).toBe("D:/other/b.py");
  });
  it("a drive-letter script after a drive-letter cd stays as written", () => {
    expect(parseCommand("cd D:/work/shop && python D:/other/b.py")?.ran).toBe("D:/other/b.py");
  });
  it("a POSIX script after a drive-letter cd stays as written", () => {
    expect(parseCommand("cd D:/work/shop && python /opt/tools/b.py")?.ran).toBe("/opt/tools/b.py");
  });
  it("a relative script still joins the cd", () => {
    expect(parseCommand("cd /home/someone/work && python scripts/b.py")?.ran).toBe("/home/someone/work/scripts/b.py");
  });
});
