// A SESSION NOBODY NAMED (JJ, the standalone proof: a stranger's plain Claude Code sessions are never
// `/rename`d, so each showed as its 36-character session id): it is called by its project folder and the first four of
// its id, until a name of its own comes, which wins.
import { describe, expect, it } from "vitest";
import { adaptLine, newLogState } from "../src/server/claude-code";
import { newSession, readLine } from "../src/server/reader";

const ID = "c0ffee11-0000-4000-8000-000000000001";
const NOW = 1_795_468_000;
const iso = (t: number) => new Date(t * 1000).toISOString();
const say = (t: number) => JSON.stringify({ type: "assistant", timestamp: iso(t), cwd: "D:\\work\\shopping-list",
  message: { id: `m${t}`, content: [{ type: "text", text: "hi" }] } });
const title = (name: string) => JSON.stringify({ type: "custom-title", customTitle: name });

describe("a session nobody named", () => {
  it("the gatherer's events call it by its project and the start of its id", () => {
    const st = newLogState(ID);
    const evs = adaptLine(st, say(NOW - 10));
    expect(evs.map((e) => e.name)).toContain("shopping-list-c0ff");
  });

  it("a name it is given later replaces that, and says so", () => {
    const st = newLogState(ID);
    adaptLine(st, say(NOW - 10));
    const evs = adaptLine(st, title("shopkeeper"));
    expect(evs.map((e) => [e.kind, e.name])).toEqual([["name", "shopkeeper"]]);
  });

  it("the page's reader calls it the same, and gives way to a name the same way", () => {
    const s = newSession(`/logs/${ID}.jsonl`);
    readLine(s, say(NOW - 10), NOW);
    expect(s.name).toBe("shopping-list-c0ff");
    readLine(s, title("shopkeeper"), NOW);
    expect(s.name).toBe("shopkeeper");
  });
});
