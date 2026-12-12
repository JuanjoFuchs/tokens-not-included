// A GATHERER A SERVER STARTED LEAVES WITH ITS LAST SERVER (src/server/servers.ts): a server is an open /events stream, the
// gatherer goes once none has been open for the grace, and only when a server started it. The count's rules here, on a
// clock the test sets; the gatherer's own wiring of them is tests/slow/gatherer-exit.test.ts, against a real process.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FLAG, gathererArgs, GRACE_S, graceOf, leavesWithServers, Servers, START_EVERY_S, startsAgain, startsItsOwn } from "../src/server/servers";

const T = 1_000;

describe("the gatherer leaves with its last server", () => {
  it("with no server ever, it goes when the grace is over, not before", () => {
    const s = new Servers(T, 60);
    expect(s.goneFor(T)).toBeNull();
    expect(s.goneFor(T + 59.9)).toBeNull();
    expect(s.goneFor(T + 60)).toBe(60);
  });

  it("it never goes while a server holds a stream, however long", () => {
    const s = new Servers(T, 60);
    s.opened();
    expect(s.goneFor(T + 100_000)).toBeNull();
  });

  it("the grace runs from when the last server left, not from the start", () => {
    const s = new Servers(T, 60);
    s.opened();
    s.closed(T + 500);
    expect(s.goneFor(T + 559)).toBeNull();
    expect(s.goneFor(T + 560)).toBe(60);
  });

  it("two servers on one gatherer: the second holds it after the first has gone", () => {
    const s = new Servers(T, 60);
    s.opened(); s.opened();
    s.closed(T + 10);
    expect(s.goneFor(T + 1_000)).toBeNull();
    s.closed(T + 2_000);
    expect(s.goneFor(T + 2_059)).toBeNull();
    expect(s.goneFor(T + 2_061)).toBe(61);
  });

  it("a server back inside the grace starts it again: a restart never costs the gatherer", () => {
    const s = new Servers(T, 60);
    s.opened();
    s.closed(T + 10);
    s.opened();                      // (the restarted server follows again, 20 s on)
    expect(s.goneFor(T + 200)).toBeNull();
    s.closed(T + 300);
    expect(s.goneFor(T + 340)).toBeNull();   // (40 s after it left: 330 s after the first one did)
    expect(s.goneFor(T + 360)).toBe(60);
  });

  it("a close with no stream open changes nothing", () => {
    const s = new Servers(T, 60);
    s.closed(T + 50);
    expect(s.goneFor(T + 60)).toBe(60);       // (still counted from the start, not from the stray close)
    s.opened();
    expect(s.goneFor(T + 500)).toBeNull();    // (and one open is still one: the stray close took nothing)
  });

  it("the grace is a minute unless the count is given another", () => {
    expect(GRACE_S).toBe(60);
    const s = new Servers(T);
    expect(s.goneFor(T + 59)).toBeNull();
    expect(s.goneFor(T + 60)).toBe(60);
  });
});

describe("only a gatherer a server started leaves", () => {
  it("started with the flag, it leaves with its servers; by hand or by another program, it stays", () => {
    expect(leavesWithServers(["node", "dist/agents.js", "--with-servers"])).toBe(true);
    expect(leavesWithServers(["node", "dist/agents.js", "--port", "8792", FLAG])).toBe(true);
    expect(leavesWithServers(["node", "dist/agents.js"])).toBe(false);
    expect(leavesWithServers(["node", "dist/agents.js", "--port", "8792"])).toBe(false);
  });

  it("a server starts its gatherer with the flag, unless told the gatherer stays", () => {
    expect(gathererArgs({})).toEqual(["--with-servers"]);
    expect(gathererArgs({ TNI_GATHERER_STAYS: "0" })).toEqual(["--with-servers"]);
    expect(gathererArgs({ TNI_GATHERER_STAYS: "1" })).toEqual([]);
  });

  it("the tests' grace is read from the environment; anything else is the minute", () => {
    expect(graceOf({})).toBe(60);
    expect(graceOf({ TNI_SERVERS_GRACE_S: "2" })).toBe(2);
    expect(graceOf({ TNI_SERVERS_GRACE_S: "0.5" })).toBe(0.5);
    for (const bad of ["", "0", "-3", "soon"]) expect(graceOf({ TNI_SERVERS_GRACE_S: bad }), bad).toBe(60);
  });
});

// A SERVER STARTING NEAR THE END OF ANOTHER'S GRACE: the gatherer it finds running leaves before it has followed, and the
// one it started itself exited at once on the held port. So a server starts its gatherer again whenever none holds the
// port, told by its follower's refused connect.
describe("a server starts its gatherer again when none holds the port", () => {
  it("refused, and its last start ten seconds or more ago: it starts one", () => {
    expect(START_EVERY_S).toBe(10);
    expect(startsAgain(true, 10)).toBe(true);
    expect(startsAgain(true, 3_600)).toBe(true);
  });
  it("refused within ten seconds of its last start: not yet, the one it started is still taking the port", () => {
    expect(startsAgain(true, 0)).toBe(false);
    expect(startsAgain(true, 9.9)).toBe(false);
  });
  it("never while the gatherer answers, a rebuild's refusal to serve included, however long since its start", () => {
    expect(startsAgain(false, 10)).toBe(false);
    expect(startsAgain(false, 3_600)).toBe(false);
  });
  it("only the gatherer it would start itself: not one TNI_GATHERER names elsewhere", () => {
    expect(startsItsOwn({})).toBe(true);
    expect(startsItsOwn({ TNI_AGENTS_PORT: "8793" })).toBe(true);
    expect(startsItsOwn({ TNI_GATHERER: "http://127.0.0.1:9000" })).toBe(false);
  });
});

// THE WIRING READS ITS ANSWERS FROM THE COUNT (the page-rules pattern: a decision made in the entry file would pass every
// test above). The server's start and the gatherer's entry are read as text; the real process is the slow tier's.
describe("the entry files only apply it", () => {
  const src = (f: string) => readFileSync(join(__dirname, "..", "src", "server", f), "utf8");
  const MAIN = src("main.ts"), AGENTS = src("agents-main.ts"), FOLLOW = src("follow.ts");

  it("the server starts one again on startsAgain's word, from its follower's refused connect and its own last start, and only its own", () => {
    expect(MAIN).toMatch(/if \(startsItsOwn\(process\.env\)\) setInterval\(\(\) => \{\r?\n\s*try \{ if \(startsAgain\(follower\.status\(\)\.refused !== null, \(Date\.now\(\) - startedAt\) \/ 1000\)\) startGatherer\(\); \}/);
    // (each start dated, the first and a successor's included: the ten seconds run from the newest)
    expect(MAIN).toMatch(/const startGatherer = \(succeeds = false\) => \{\r?\n\s*startedAt = Date\.now\(\);/);
  });

  it("the follower says refused only for a refused connect, and takes it back at any answer", () => {
    expect(FOLLOW).toMatch(/req\.on\("error", \(e: NodeJS\.ErrnoException\) => \{ if \(e\.code === "ECONNREFUSED"\) this\.st\.refused \?\?= Date\.now\(\); this\.retry\(\); \}\);/);
    expect(FOLLOW).toMatch(/private read\(r: IncomingMessage\): void \{\r?\n\s*this\.st\.refused = null;/);
  });

  it("the server starts its gatherer with gathererArgs' arguments, nothing of its own", () => {
    expect(MAIN).toMatch(/spawn\(process\.execPath, \[GATHERER, \.\.\.gathererArgs\(process\.env\)\]/);
  });

  it("the gatherer counts only when started with the flag, from when its stream can be followed, with the environment's grace", () => {
    expect(AGENTS).toMatch(/const leaves = leavesWithServers\(process\.argv\)/);
    expect(AGENTS).toMatch(/if \(leaves\) servers = new Servers\(Date\.now\(\) \/ 1000, graceOf\(process\.env\)\)/);
  });

  it("every /events stream is counted as it opens and as its response closes", () => {
    expect(AGENTS).toMatch(/servers\?\.opened\(\);\s*res\.on\("close", \(\) => servers\?\.closed\(Date\.now\(\) \/ 1000\)\);\s*serveEvents\(stream, req, res\)/);
  });

  it("it exits on the count's word alone, saying why", () => {
    expect(AGENTS).toMatch(/const gone = servers\?\.goneFor\(Date\.now\(\) \/ 1000\) \?\? null;\s*if \(gone === null\) return;/);
    expect(AGENTS).toMatch(/no server for \$\{gone\.toFixed\(0\)\} s[^\n]*\r?\n\s*process\.exit\(0\)/);
  });
});
