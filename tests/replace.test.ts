// A SERVER REPLACES A GATHERER OLDER THAN ITSELF (replace.ts): a new server found the old gatherer on the port and followed
// it, so a route it needs answered 404 and its stations showed nothing with nothing said, and a restart that stops only the
// server never stopped the gatherer. The decisions are pure here; the machine they act on is a stand-in, which records what
// was asked, stopped and said.
import { describe, expect, it } from "vitest";
import { gathererAction, oldGatherers, replaceOld, samePath, type Build, type Machine } from "../src/server/replace";

const MINE = "D:\\dev\\tni\\dist\\agents.js";
const build = (o: Partial<Build> = {}): Build => ({ pid: 41, file: MINE, builtMs: 1000, ...o });

describe("which gatherer file is this server's own", () => {
  it("the same path however it was typed: forward or back slashes, any case", () => {
    expect(samePath("d:/dev/TNI/dist/agents.js", MINE)).toBe(true);
    expect(samePath("D:\\dev\\tni-other\\dist\\agents.js", MINE)).toBe(false);
  });
});

describe("what a server does with the gatherer on its port", () => {
  const mine = { file: MINE, mtimeMs: 2000 };
  it("none running: start its own", () => expect(gathererAction(null, mine)).toBe("start"));
  it("this file, started before its last build: ask it to leave", () => expect(gathererAction(build({ builtMs: 1000 }), mine)).toBe("leave"));
  it("this file, this build: keep it", () => expect(gathererAction(build({ builtMs: 2000 }), mine)).toBe("keep"));
  it("another checkout's file, older or not: leave it running", () => expect(gathererAction(build({ file: "E:\\wt\\x\\dist\\agents.js", builtMs: 1 }), mine)).toBe("other"));
  it("one from before /build (a 404): find its process", () => expect(gathererAction("missing", mine)).toBe("stop-old"));
});

describe("the one process a server may stop for a gatherer that can't be asked", () => {
  const procs = [
    { pid: 10, cmd: `"C:\\Program Files\\nodejs\\node.exe" "${MINE}"` },
    { pid: 11, cmd: "node d:/dev/tni/dist/agents.js --port 8792" },
    { pid: 12, cmd: "node D:\\dev\\tni-other\\dist\\agents.js" },
    { pid: 13, cmd: `node ${MINE}.bak` },
    { pid: 14, cmd: `node ${MINE}` },
  ];
  it("one that holds the port and runs this file, quoted or not, slashes and case alike", () => {
    expect(oldGatherers(procs, [10], MINE)).toEqual([10]);
    expect(oldGatherers(procs, [11], MINE)).toEqual([11]);
  });
  it("never another checkout's, nor a file whose name only starts the same, nor one that doesn't hold the port", () => {
    expect(oldGatherers(procs, [12, 13], MINE)).toEqual([]);
    expect(oldGatherers(procs, [10], MINE)).not.toContain(14);
  });
});

/** A stand-in machine: `build` is /build's answer (null: nothing answers), `procs` and `holders` the process list, and the
 *  port held until something leaves or is stopped. */
function machine(o: { build: { status: number; text: string } | null; procs?: { pid: number; cmd: string }[]; holders?: number[]; leaves?: boolean }) {
  const did: string[] = [], said: string[] = [];
  let procs = o.procs ?? [], held = o.build !== null;
  const m: Machine = {
    ask: async (path, method = "GET") => {
      did.push(`${method} ${path}`);
      if (path === "/leave") { if (o.leaves !== false) held = false; return { status: 202, text: "" }; }
      return o.build;
    },
    processes: async () => (o.procs ? { holders: o.holders ?? [], procs } : null),
    stop: (pid) => { did.push(`stop ${pid}`); procs = procs.filter((p) => p.pid !== pid); held = false; },
    held: async () => held,
    log: (s) => said.push(s),
    sleep: async () => {},
  };
  return { m, did, said };
}

describe("before a server starts its gatherer", () => {
  const mine = { file: MINE, mtimeMs: 2000 };
  it("none running: asks /build only, and starts as before", async () => {
    const { m, did } = machine({ build: null });
    expect(await replaceOld(mine, m)).toBe("start");
    expect(did).toEqual(["GET /build"]);
  });
  it("an older build of its own file: asks it to leave and waits for the port", async () => {
    const { m, did, said } = machine({ build: { status: 200, text: JSON.stringify(build({ builtMs: 1000 })) } });
    expect(await replaceOld(mine, m)).toBe("leave");
    expect(did).toEqual(["GET /build", "POST /leave"]);
    expect(said.join("\n")).toMatch(/asking it to leave[\s\S]*port is free/);
  });
  it("one that won't leave: says the port is still held", async () => {
    const { m, said } = machine({ build: { status: 200, text: JSON.stringify(build({ builtMs: 1000 })) }, leaves: false });
    await replaceOld(mine, m);
    expect(said.at(-1)).toMatch(/still held/);
  });
  it("its own build, or another checkout's: nothing asked, nothing stopped", async () => {
    for (const b of [build({ builtMs: 2000 }), build({ file: "E:\\wt\\x\\dist\\agents.js" })]) {
      const { m, did } = machine({ build: { status: 200, text: JSON.stringify(b) } });
      await replaceOld(mine, m);
      expect(did).toEqual(["GET /build"]);
    }
  });
  it("from before /build: stops only the holder running its own file, says its pid and command line first, and checks after", async () => {
    const procs = [{ pid: 10, cmd: `node ${MINE}` }, { pid: 12, cmd: "node D:\\dev\\tni-other\\dist\\agents.js" }, { pid: 14, cmd: `node ${MINE}` }];
    const { m, did, said } = machine({ build: { status: 404, text: "" }, procs, holders: [10, 12] });
    expect(await replaceOld(mine, m)).toBe("stopped");
    expect(did).toEqual(["GET /build", "stop 10"]);
    const stopLine = said.findIndex((s) => s.includes(`pid 10, node ${MINE}`));
    expect(stopLine).toBeGreaterThanOrEqual(0);
    expect(said.at(-1)).toMatch(/no longer running: pid 10/);
  });
  it("from before /build, but no holder runs its own file, or the system can't say: stops nothing, and says so", async () => {
    const other = machine({ build: { status: 404, text: "" }, procs: [{ pid: 12, cmd: "node D:\\dev\\tni-other\\dist\\agents.js" }], holders: [12] });
    expect(await replaceOld(mine, other.m)).toBe("not-found");
    expect(other.did).toEqual(["GET /build"]);
    const blind = machine({ build: { status: 404, text: "" } });
    expect(await replaceOld(mine, blind.m)).toBe("not-found");
    expect(blind.said.at(-1)).toMatch(/can't name its process/);
  });
});
