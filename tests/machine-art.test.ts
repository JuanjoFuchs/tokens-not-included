// WHICH ART A COMMAND'S STATION IS (model.ts machineArt): the steam engine and the mixing desk have working loops, and only a
// station drawn with their art can play one. A command of no family we know is the steam engine (it was the plain
// station:other); Command Bridge's voice calls, watch and say, are the mixing desk (each was a station of its own); its
// other subcommands keep their stations, every other family its machine.
import { describe, expect, it } from "vitest";
import { machineArt } from "../src/server/model";

describe("a command's station art", () => {
  it("a command of no family we know is the steam engine", () => {
    expect(machineArt("other", "make")).toBe("machine:other");
    expect(machineArt("some-family-never-seen", "x")).toBe("machine:other");
  });
  it("Command Bridge's voice calls are the mixing desk; its other subcommands keep their own stations", () => {
    expect([machineArt("bridge", "watch"), machineArt("bridge", "say")]).toEqual(["machine:bridge", "machine:bridge"]);
    expect([machineArt("bridge", "status"), machineArt("bridge", "brief"), machineArt("bridge", "serve")]).toEqual(["station:status", "station:brief", "station:power"]);
  });
  it("every other family keeps its machine or station", () => {
    expect(["git", "search", "script", "web", "deploy", "herdr", "delegate", "telegraph", "files"].map((k) => machineArt(k, "x")))
      .toEqual(["machine:git", "machine:search", "machine:script", "machine:web", "machine:deploy", "machine:herdr", "station:delegate", "station:telegraph", "station:files"]);
  });
});
