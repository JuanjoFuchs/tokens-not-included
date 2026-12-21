// A SERVER ANSWERS AT NORMAL PRIORITY, HOWEVER IT WAS STARTED (src/server/priority.ts): started from a shell lowered for a
// build, the server ran below normal and, on a machine with every core busy, stopped answering for seconds at a time with
// its own CPU idle. It and the gatherer put themselves at normal when they start; one started above normal is left alone,
// and a system that refuses the change stops nothing.
import { readFileSync } from "node:fs";
import { constants } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ownPriority, raisedFrom } from "../src/server/priority";

const P = constants.priority;

describe("a server's own priority at its start", () => {
  it("started below normal, or at the lowest: normal", () => {
    expect(raisedFrom(P.PRIORITY_BELOW_NORMAL)).toBe(P.PRIORITY_NORMAL);
    expect(raisedFrom(P.PRIORITY_LOW)).toBe(P.PRIORITY_NORMAL);
  });
  it("started at normal or above it: left as it is", () => {
    expect(raisedFrom(P.PRIORITY_NORMAL)).toBeNull();
    expect(raisedFrom(P.PRIORITY_ABOVE_NORMAL)).toBeNull();
    expect(raisedFrom(P.PRIORITY_HIGH)).toBeNull();
  });
  it("sets it once, to normal, and says so; at normal it sets nothing", () => {
    const set: number[] = [];
    expect(ownPriority(() => P.PRIORITY_BELOW_NORMAL, (p) => set.push(p))).toBe("raised");
    expect(set).toEqual([P.PRIORITY_NORMAL]);
    expect(ownPriority(() => P.PRIORITY_NORMAL, (p) => set.push(p))).toBe("kept");
    expect(set).toEqual([P.PRIORITY_NORMAL]);
  });
  it("a system that refuses, to read it or to set it, stops nothing", () => {
    expect(ownPriority(() => P.PRIORITY_LOW, () => { throw new Error("EACCES"); })).toBe("refused");
    expect(ownPriority(() => { throw new Error("ENOSYS"); }, () => {})).toBe("refused");
  });
  it("the server and the gatherer each do it as they start, the gatherer on its main thread only", () => {
    const read = (f: string) => readFileSync(join(__dirname, "..", "src", "server", f), "utf8");
    expect(read("main.ts")).toMatch(/\r?\nownPriority\(\);\r?\n/);
    expect(read("main.ts").indexOf("ownPriority();")).toBeLessThan(read("main.ts").indexOf("server.listen("));
    expect(read("agents-main.ts")).toMatch(/if \(isMainThread\) \{\r?\n[^\n]*\r?\n {2}ownPriority\(\);/);
    expect([...read("agents-main.ts").matchAll(/ownPriority\(\)/g)]).toHaveLength(1);
  });
});
