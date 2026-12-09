// A START SAYS WHEN IT BEGAN AND WHEN IT LISTENED (the listen-first change): once CB's companion watch read
// a restarted TNI's port as refused and restarted it again, and no log said how long the start had taken or where the time
// went, so whether TNI binds late (and needs a 503-first start) couldn't be told. The server's log now carries both moments,
// on the wall clock, with the process's own age at each, so a slow node start and a slow module load read apart.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listenLine, startLine } from "../src/server/startlog";

const T0 = Date.parse("2020-03-21T07:00:00.000Z");

describe("the server's start lines", () => {
  it("start: the wall time, the pid, the port, how long the process had been up before this module ran, and last the version", () => {
    expect(startLine(T0, 4321, 8790, 0.412, "1.2.3"))
      .toBe("tni: start 2020-03-21T07:00:00.000Z pid 4321 port 8790, node up 412 ms, version 1.2.3");
  });
  // (a bug report asks for the version the server printed, CONTRIBUTING.md: the server names its own package's. The build
  // writes it into the bundle, and the server reads no package.json at its start: one that did died before its first line
  // wherever its bundle stood without the package beside it, as in every test that builds into a folder of its own)
  it("the server prints the version its build wrote into the bundle, and reads no package.json for it", () => {
    const main = readFileSync(join(__dirname, "..", "src", "server", "main.ts"), "utf8");
    const build = readFileSync(join(__dirname, "..", "scripts", "build.mjs"), "utf8");
    expect(main).toContain("console.error(startLine(T0, process.pid, port, process.uptime(), __VERSION__));");
    expect(main).not.toContain("package.json\")");
    expect(build).toContain(`const version = JSON.parse(readFileSync(join(server, "..", "..", "package.json"), "utf8")).version;`);
    expect(build).toContain("__VERSION__: JSON.stringify(version)");
  });
  it("listening: the wall time, and the time since the module started, so a late bind shows as a number", () => {
    expect(listenLine(T0, T0 + 1834, 8790)).toBe("tni: listening on 8790 at 2020-03-21T07:00:01.834Z, 1834 ms after start");
  });
});
