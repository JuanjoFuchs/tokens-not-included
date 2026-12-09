// WHAT THE README TELLS A STRANGER IS WHAT THE CODE DOES (spec 006 FR13): what it leaves running and for how long, what
// the demo touches, the commands it names, and the Python steps, which AGENTS.md gives too. Each sentence here is held
// to the code or the file it speaks of, so a change to either side shows as a difference, not as a README that has
// quietly stopped being true (the gatherer's "stops by itself about a minute after" once had no code behind it).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GRACE_S } from "../src/server/servers";

const ROOT = join(__dirname, "..");
const read = (f: string) => readFileSync(join(ROOT, f), "utf8");
const README = read("README.md"), PKG = JSON.parse(read("package.json"));
/** One section's text, from its heading to the next of its level. */
const section = (title: string) => new RegExp(`## ${title}\\r?\\n([\\s\\S]*?)(?:\\r?\\n## |$)`).exec(README)?.[1] ?? "";
const RUNNING = section("What it reads, writes and leaves running");

describe("the README on what is left running", () => {
  it("says the gatherer stops about a minute after the last server, and the grace is a minute", () => {
    expect(RUNNING).toContain("it stops by itself about a minute after the last TNI server has gone");
    expect(GRACE_S).toBe(60);
    expect(RUNNING).toMatch(/stop the server, wait a minute, and delete `~\/\.agent-state\/`/);
  });
  it("says any start of the server starts it, and names the port the gatherer takes by default", () => {
    expect(RUNNING).toMatch(/Starting the server, with `npx tokens-not-included` or any other way, starts a second process, the gatherer, on `127\.0\.0\.1:8792`/);
    expect(read("src/server/agents-main.ts")).toMatch(/Number\(envPort\) : 8792;/);
  });
  it("names the gatherer's own command, the one that runs until stopped, as the package's", () => {
    expect(RUNNING).toContain("If you start the gatherer yourself (`tni-agents`), it runs until you stop it.");
    expect(Object.keys(PKG.bin).sort()).toEqual(["tni", "tni-agents", "tokens-not-included"]);
  });
  it("says the demo reads no log, writes nothing and starts no gatherer, as the server's demo gate holds", () => {
    expect(RUNNING).toContain("**The demo** (`--demo`) does none of this: it reads no log, writes nothing and starts no gatherer.");
    const main = read("src/server/main.ts");
    // (no gatherer, no saved layout, no live tick: each behind the gate; tests/demo-guard.test.ts holds every live read)
    expect(main).toMatch(/^if \(!DEMO && existsSync\(GATHERER\)\) \{/m);
    expect(main).toMatch(/const saveTick = snapshotSaver\(DEMO,/);
  });
  it("says how to remove an install, by the package's name", () => {
    expect(RUNNING).toContain(`\`npm uninstall -g ${PKG.name}\``);
    expect(README).toContain(`\`npm install -g ${PKG.name}\``);
  });
});

describe("the README's opening", () => {
  it("says nothing is simulated only of a run on the reader's logs, and that its clips are the demo", () => {
    const top = README.slice(0, README.indexOf("## Run it"));
    expect(top).toContain("Nothing is simulated when it runs on your logs");
    expect(top).toMatch(/The clips on this page are the demo, a made-up team/);
    expect(top).not.toMatch(/Nothing is simulated:/);
  });
  it("speaks of the process that reads the logs, never of `the reader`, which a stranger reads as themselves", () => {
    expect(README).not.toMatch(/never leave the reader\b/);
    expect(README).toContain("never leave the process that reads the logs");
  });
});

describe("one set of Python steps", () => {
  // the steps of the README's Develop blocks that AGENTS.md repeats: the same words in each
  const STEPS = ["python3 -m venv .venv", ".venv/bin/pip install -r requirements-dev.txt", "export TNI_PYTHON=.venv/bin/python",
    "python -m venv .venv", "$env:TNI_PYTHON = \".venv\\Scripts\\python.exe\"", "requirements-browser.txt", "--with-deps"];
  const line = (f: string) => read(f).split(/\r?\n/).find((l) => l.startsWith("- Python, for the tests")) ?? "";
  it("the README's Develop section has each step", () => {
    const develop = section("Develop");
    for (const s of STEPS) expect(develop, s).toContain(s);
  });
  // EVERY AGENTS.md THIS COPY HAS: a copy may keep a second one beside its own, the one a copy made from it for others gets
  // as its AGENTS.md, and that copy then has the one alone. Read by a fixed name, the second was a file such a copy does
  // not have, and its `npm run check` failed there with nothing wrong in it.
  // (a copy that keeps the list of what it leaves out of the other is the one with two: there, both must be here)
  const AGENTS = ["AGENTS.md", "release/AGENTS.md"].filter((f) => existsSync(join(ROOT, f)));
  it("this copy has its AGENTS.md, and where it is developed, the published one beside it", () => {
    expect(AGENTS).toEqual(existsSync(join(ROOT, "release", "exclude.txt")) ? ["AGENTS.md", "release/AGENTS.md"] : ["AGENTS.md"]);
  });
  it.each(AGENTS)("%s gives the same steps, and no install outside a venv", (f) => {
    for (const s of STEPS) expect(line(f), s).toContain(s);
    expect(line(f)).not.toMatch(/`python -m pip install/);
  });
  it("every AGENTS.md here says it in the same words", () => {
    expect(new Set(AGENTS.map(line)).size).toBe(1);
    expect(line("AGENTS.md").length).toBeGreaterThan(100);
  });
});
