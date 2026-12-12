// A LOG RECORDED ON macOS OR LINUX READS AS ONE FROM WINDOWS DOES: the recorded-log fixtures carry Windows drive paths with
// backslashes; here the same records carry POSIX paths (/Users/…, /home/…), and the project
// a session is named by, the file a call touches and the command it runs come out the same.
import { describe, expect, it } from "vitest";
import { adaptLine, newLogState } from "../src/server/claude-code";
import { newSession, readLine } from "../src/server/reader";
import { lookedPaths } from "../src/server/shell";

const ID = "c0ffee22-0000-4000-8000-000000000002";
const NOW = 1_584_774_000;
const iso = (t: number) => new Date(t * 1000).toISOString();
const record = (cwd: string, content: object[]) => JSON.stringify({ type: "assistant", timestamp: iso(NOW - 10), cwd,
  message: { id: "m1", content } });
const use = (name: string, input: object) => ({ type: "tool_use", id: `toolu_${name}`, name, input });

describe("a log with POSIX paths", () => {
  for (const home of ["/Users/someone", "/home/someone"]) {
    const repo = `${home}/work/shopping-list`;
    it(`${home}: the session is named by its project folder`, () => {
      expect(adaptLine(newLogState(ID), record(repo, [{ type: "text", text: "hi" }])).map((e) => e.name)).toContain("shopping-list-c0ff");
      const s = newSession(`${home}/.claude/projects/p/${ID}.jsonl`);
      readLine(s, record(repo, [{ type: "text", text: "hi" }]), NOW);
      expect(s.name).toBe("shopping-list-c0ff");
    });
    it(`${home}: an edit touches its file, by the same path, and a shell call names its command`, () => {
      const evs = adaptLine(newLogState(ID), record(repo, [use("Edit", { file_path: `${repo}/src/app.ts`, old_string: "a", new_string: "b" }),
        use("Bash", { command: `cd ${repo} && npm test` })]));
      const calls = evs.filter((e) => e.kind === "call");
      expect(calls.find((e) => e.tool === "Edit")).toMatchObject({ path: `${repo}/src/app.ts` });
      expect(calls.find((e) => e.tool === "Bash")).toMatchObject({ cmd: "npm", sub: "test" });
    });
    // (a shell look at a file after a cd, by its name alone: the folder's own separator, never a backslash, which names no
    // file on Linux or macOS; a Windows folder keeps the backslash. The words are candidates, the pattern among them: the
    // caller keeps those that are files)
    it(`${home}: a shell look after a cd names the file under that folder`, () => {
      expect(lookedPaths(`cd ${repo}; grep -n "x" src/app.ts`, null)).toContain(`${repo}/src/app.ts`);
      expect(lookedPaths(`grep -n "x" app.ts`, repo)).toContain(`${repo}/app.ts`);
      expect(lookedPaths(`cd ${home}; cd work/shopping-list; cat app.ts`, null)).toContain(`${repo}/app.ts`);
    });
  }
  it("a Windows folder still joins with a backslash", () => {
    expect(lookedPaths(`cd D:\\w\\shop; grep -n "x" app.ts`, null)).toContain("D:\\w\\shop\\app.ts");
  });
});
