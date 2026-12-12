// A CALL THAT WAITED ON A PERSON IS A WAIT, NOT A RUN (src/server/permission.ts): its log says on the result that a person
// decided its permission, never when; a live stretch of the session pending a permission says when. Made-up logs only.
import { describe, expect, it } from "vitest";
import { adaptLine, newLogState } from "../src/server/claude-code";
import { personDecided, splitWait } from "../src/server/permission";

const T = 1_584_774_000;

describe("a call's time, split into the wait on a person and the run", () => {
  it("no person decided: all of it ran, whatever stretches the session was pending", () => {
    expect(splitWait({ t: T, duration_s: 90 }, [{ t0: T + 10, t1: T + 60 }])).toEqual({ wait_s: 0, run_s: 90 });
  });
  it("a person decided and no stretch is seen (the log alone): all of it ran, a wait being only what was measured", () => {
    expect(splitWait({ t: T, duration_s: 1603, permission: "person" }, [])).toEqual({ wait_s: 0, run_s: 1603 });
    // (a stretch elsewhere in the session, not inside this call, tells nothing about it)
    expect(splitWait({ t: T, duration_s: 30, permission: "person" }, [{ t0: T - 500, t1: T - 400 }])).toEqual({ wait_s: 0, run_s: 30 });
  });
  it("a stretch seen over the whole call: all of it waited", () => {
    expect(splitWait({ t: T, duration_s: 100, permission: "person" }, [{ t0: T - 5, t1: T + 200 }])).toEqual({ wait_s: 100, run_s: 0 });
  });
  it("a person decided and a stretch covers part of the call: that part waited, the rest ran", () => {
    expect(splitWait({ t: T, duration_s: 1603, permission: "person" }, [{ t0: T + 1, t1: T + 1600 }])).toEqual({ wait_s: 1599, run_s: 4 });
  });
  it("a stretch reaching past either end counts only inside the call; one still open reaches its end", () => {
    expect(splitWait({ t: T, duration_s: 100, permission: "person" }, [{ t0: T - 50, t1: T + 40 }])).toEqual({ wait_s: 40, run_s: 60 });
    expect(splitWait({ t: T, duration_s: 100, permission: "person" }, [{ t0: T + 70, t1: null }])).toEqual({ wait_s: 30, run_s: 70 });
  });
  it("two stretches that overlap are counted once", () => {
    expect(splitWait({ t: T, duration_s: 100, permission: "person" }, [{ t0: T + 10, t1: T + 50 }, { t0: T + 30, t1: T + 70 }])).toEqual({ wait_s: 60, run_s: 40 });
  });
});

describe("which decisions are a person's", () => {
  it("the harness's user sources are; a rule's or the mode's are not", () => {
    for (const s of ["user_temporary", "user_permanent", "user"]) expect(personDecided(s), s).toBe(true);
    for (const s of ["config", "hook", "classifier", "", undefined, null, 3]) expect(personDecided(s), String(s)).toBe(false);
  });
  it("a source only named like a person's is not one until it is on the list", () => {
    for (const s of ["user_rule_import", "userland", "users", "user "]) expect(personDecided(s), s).toBe(false);
  });
});

describe("the adapter marks a result a person decided", () => {
  const call = (id: string, at: number) => JSON.stringify({ type: "assistant", timestamp: new Date(at * 1000).toISOString(), cwd: "/work",
    message: { content: [{ type: "tool_use", id, name: "Bash", input: { command: "rm -r build" } }] } });
  const result = (id: string, at: number, source: string) => JSON.stringify({ type: "user", timestamp: new Date(at * 1000).toISOString(),
    message: { content: [{ type: "tool_result", tool_use_id: id, content: "done" }] }, toolUseResult: { stdout: "done", interrupted: false },
    permissionDecision: { decision: "accept", source, ...(source === "config" ? { reasonType: "mode" } : { grantScope: "once" }) } });
  const results = (source: string) => {
    const st = Object.assign(newLogState("s-worker"), { started: true, name: "worker" });
    adaptLine(st, call("toolu_1", T));
    return adaptLine(st, result("toolu_1", T + 1603, source)).filter((e) => e.kind === "result");
  };
  it("a person's decision: the completing result says permission person, beside its duration", () => {
    const [r] = results("user_temporary");
    expect(r).toMatchObject({ kind: "result", call: "toolu_1", duration_s: 1603, outcome: "ok", permission: "person" });
  });
  it("the mode's: no permission field, as before", () => {
    const [r] = results("config");
    expect(r).toMatchObject({ kind: "result", call: "toolu_1", duration_s: 1603, outcome: "ok" });
    expect(r).not.toHaveProperty("permission");
  });
});
