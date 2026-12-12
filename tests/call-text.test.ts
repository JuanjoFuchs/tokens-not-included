// WHAT AN AGENT IS WRITING OR READING, ASKED FOR AND NEVER STORED (src/server/text.ts; the owner: "If I zoom in to an agent
// working at a station. I would like to see what is being written. or read."): the text of its newest file call, read
// from the tail of its own log at the moment it is asked for. It is in no document, no event and no world (the planted-word
// tests of reader.test.ts and the slow tier hold that still); this is the one place a call's text is made, from a log's
// lines, and only the last lines of it.
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { CALLS_AGE_S, callText, FILE_CALLS, fileCalls, FIRST_TAIL_BYTES, namesOf, reaches, TAIL_BYTES, tailSizes, TEXT_LINES, textOf } from "../src/server/text";

const rec = (o: object) => JSON.stringify(o) + "\n";
const call = (id: string, name: string, input: object, t = "2020-03-21T07:00:00.000Z") =>
  rec({ type: "assistant", timestamp: t, message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } });
const result = (id: string, content: unknown) => rec({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] } });
const lines = (n: number, word = "line") => Array.from({ length: n }, (_, i) => `${word} ${i + 1}`).join("\n");

describe("the newest file call's text, from a log's tail", () => {
  it("a Write: what it writes, the file and that it is a write", () => {
    const got = callText(call("toolu_1", "Write", { file_path: "/shop/a.ts", content: "const a = 1;\nconst b = 2;\n" }));
    expect(got).toEqual({ call: "toolu_1", tool: "Write", op: "write", path: "/shop/a.ts", lines: ["const a = 1;", "const b = 2;"], more: 0 });
  });
  it("an Edit: the new text; a NotebookEdit: the new source", () => {
    expect(callText(call("toolu_1", "Edit", { file_path: "/shop/a.ts", old_string: "x", new_string: "y = 2" }))?.lines).toEqual(["y = 2"]);
    expect(callText(call("toolu_1", "NotebookEdit", { notebook_path: "/shop/n.ipynb", new_source: "plot(df)" }))).toMatchObject({ path: "/shop/n.ipynb", op: "write", lines: ["plot(df)"] });
  });
  it("a Read: nothing to show until its result comes, then the result's text, a string or text blocks", () => {
    const asked = call("toolu_2", "Read", { file_path: "/shop/b.ts" });
    expect(callText(asked)).toEqual({ call: "toolu_2", tool: "Read", op: "read", path: "/shop/b.ts", lines: [], more: 0 });
    expect(callText(asked + result("toolu_2", "one\ntwo"))?.lines).toEqual(["one", "two"]);
    expect(callText(asked + result("toolu_2", [{ type: "text", text: "one\ntwo" }, { type: "text", text: "three" }]))?.lines).toEqual(["one", "two", "three"]);
  });
  it("only the last lines of it, and how many came before", () => {
    const got = callText(call("toolu_1", "Write", { file_path: "/shop/a.ts", content: lines(TEXT_LINES + 25) }))!;
    expect(got.lines).toHaveLength(TEXT_LINES);
    expect([got.lines[0], got.lines.at(-1), got.more]).toEqual([`line 26`, `line ${TEXT_LINES + 25}`, 25]);
  });
  it("the newest file call is the one: an older one, and a command or a search after it, are passed over", () => {
    const log = call("toolu_1", "Write", { file_path: "/shop/old.ts", content: "old" }) + result("toolu_1", "ok")
      + call("toolu_2", "Edit", { file_path: "/shop/new.ts", old_string: "a", new_string: "new" }) + result("toolu_2", "ok")
      + call("toolu_3", "Bash", { command: "git commit -m secret" }) + call("toolu_4", "Grep", { pattern: "secret" });
    expect(callText(log)).toMatchObject({ call: "toolu_2", path: "/shop/new.ts", lines: ["new"] });
  });
  it("a result is its own call's only: another call's result is no read's text", () => {
    const log = call("toolu_5", "Read", { file_path: "/shop/b.ts" }) + result("toolu_9", "not this one");
    expect(callText(log)?.lines).toEqual([]);
    // (nor one that only names this call in its own text)
    expect(callText(call("toolu_5", "Read", { file_path: "/shop/b.ts" }) + result("toolu_9", "the output of toolu_5 was lost"))?.lines).toEqual([]);
  });
  it("nothing of a prompt, a reply or a command ever: a log with no file call gives none", () => {
    const log = rec({ type: "user", message: { role: "user", content: "please PLANTEDPROMPTWORDS" } })
      + rec({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "PLANTEDPROMPTWORDS reply" }] } })
      + call("toolu_1", "Bash", { command: "echo PLANTEDPROMPTWORDS" }) + result("toolu_1", "PLANTEDPROMPTWORDS");
    expect(callText(log)).toBeNull();
  });
  it("a tail that begins inside a line, or holds a line that is no record, reads the rest", () => {
    const whole = call("toolu_1", "Write", { file_path: "/shop/a.ts", content: "kept" });
    expect(callText(`"cut": "off"}]}}\n` + whole + "not json\n")).toMatchObject({ call: "toolu_1", lines: ["kept"] });
  });
});

describe("read from the log when asked", () => {
  const dir = mkdtempSync(join(tmpdir(), "tni-text-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  it("the log's end only: a call further back than the tail read gives none, and no log gives none", async () => {
    const log = join(dir, "s1.jsonl");
    const old = call("toolu_1", "Write", { file_path: "/shop/old.ts", content: "old" }), filler = rec({ type: "system", note: "x".repeat(4000) });
    writeFileSync(log, old + filler + call("toolu_2", "Write", { file_path: "/shop/new.ts", content: "new" }));
    expect(await textOf(log)).toMatchObject({ call: "toolu_2", lines: ["new"] });
    writeFileSync(log, old + filler);
    expect(await textOf(log)).toMatchObject({ call: "toolu_1" });
    expect(await textOf(log, undefined, 2000)).toBeNull();
    expect(await textOf(join(dir, "none.jsonl"))).toBeNull();
  });
  // THE CALL ASKED FOR BY ITS ID, AND THE LAST CALLS BY NAME (the page's server names a lane's last file calls, picks the
  // one at the station its agent stands at, and asks for that one's text: src/server/text-station.ts)
  it("a call named by its id: its text, though newer file calls came after it; an id the log has not: none", async () => {
    const log = join(dir, "s1.jsonl");
    writeFileSync(log, call("toolu_1", "Read", { file_path: "/shop/a.ts" }) + result("toolu_1", "text of a")
      + call("toolu_2", "Read", { file_path: "/shop/b.ts" }) + result("toolu_2", "text of b")
      + call("toolu_3", "Edit", { file_path: "/shop/c.ts", old_string: "x", new_string: "text of c" }));
    expect(await textOf(log, "toolu_1")).toMatchObject({ call: "toolu_1", path: "/shop/a.ts", lines: ["text of a"] });
    expect(await textOf(log, "toolu_2")).toMatchObject({ call: "toolu_2", lines: ["text of b"] });
    expect(await textOf(log)).toMatchObject({ call: "toolu_3", lines: ["text of c"] });
    expect(await textOf(log, "toolu_404")).toBeNull();
    // (a command's id is no file call: none, never its command or its output)
    writeFileSync(log, call("toolu_7", "Bash", { command: "echo PLANTEDPROMPTWORDS" }) + result("toolu_7", "PLANTEDPROMPTWORDS"));
    expect(await textOf(log, "toolu_7")).toBeNull();
  });
  it("the last file calls by name, newest first: tool, path and whether it writes; no text, and no command among them", async () => {
    const log = join(dir, "s1.jsonl");
    writeFileSync(log, call("toolu_1", "Read", { file_path: "/shop/a.ts" }) + result("toolu_1", "PLANTEDPROMPTWORDS")
      + call("toolu_2", "Bash", { command: "git commit -m PLANTEDPROMPTWORDS" }) + result("toolu_2", "PLANTEDPROMPTWORDS")
      + call("toolu_3", "Edit", { file_path: "/shop/c.ts", old_string: "x", new_string: "PLANTEDPROMPTWORDS" }));
    const names = await namesOf(log);
    expect(names).toEqual([{ call: "toolu_3", tool: "Edit", op: "write", path: "/shop/c.ts" }, { call: "toolu_1", tool: "Read", op: "read", path: "/shop/a.ts" }]);
    expect(JSON.stringify(names)).not.toContain("PLANTEDPROMPTWORDS");
    expect(await namesOf(join(dir, "none.jsonl"))).toEqual([]);
  });
  it("at most FILE_CALLS of them, the newest", () => {
    const many = Array.from({ length: FILE_CALLS + 5 }, (_, i) => call(`toolu_${i}`, "Read", { file_path: `/shop/f${i}.ts` })).join("");
    const got = fileCalls(many);
    expect(got).toHaveLength(FILE_CALLS);
    expect([got[0].call, got.at(-1)!.call]).toEqual([`toolu_${FILE_CALLS + 4}`, "toolu_5"]);
  });
  it("looked for as far back as two minutes of the log, and no further: a longer tail only while the shorter is younger and short of calls", async () => {
    const at = (s: number) => new Date(1.7e12 + s * 1000).toISOString();
    const filler = (s: number) => rec({ type: "system", timestamp: at(s), note: "x".repeat(FIRST_TAIL_BYTES) });
    const log = join(dir, "s1.jsonl");
    // (an old read, more than the first look back in bytes but 30 s back in time: still found)
    writeFileSync(log, call("toolu_old", "Read", { file_path: "/shop/old.ts" }, at(0)) + filler(10) + call("toolu_new", "Read", { file_path: "/shop/new.ts" }, at(30)));
    expect((await namesOf(log)).map((c) => c.call)).toEqual(["toolu_new", "toolu_old"]);
    // (the same bytes back, but the first look already spans over two minutes: not looked for)
    writeFileSync(log, call("toolu_old", "Read", { file_path: "/shop/old.ts" }, at(0)) + filler(10) + rec({ type: "system", timestamp: at(20) }) + call("toolu_new", "Read", { file_path: "/shop/new.ts" }, at(20 + CALLS_AGE_S)));
    expect((await namesOf(log)).map((c) => c.call)).toEqual(["toolu_new"]);
    expect(reaches(rec({ timestamp: at(0) }) + rec({ timestamp: at(CALLS_AGE_S) }), CALLS_AGE_S)).toBe(true);
    expect(reaches(rec({ timestamp: at(0) }) + rec({ timestamp: at(CALLS_AGE_S - 1) }), CALLS_AGE_S)).toBe(false);
    expect(reaches(rec({ timestamp: at(0) }), CALLS_AGE_S)).toBe(false);
  });
  // A SHORT LOOK FIRST, A LONGER ONE ONLY WHEN IT HELD NO FILE CALL: the gatherer answers on the thread that serves its
  // documents, and a call is nearly always in the log's last few KB
  it("the tails tried: the first look, then eight times as much each time, never past the most or the log", () => {
    expect(tailSizes(10 << 20)).toEqual([FIRST_TAIL_BYTES, FIRST_TAIL_BYTES * 8, TAIL_BYTES]);
    expect(tailSizes(100_000)).toEqual([FIRST_TAIL_BYTES, 100_000]);
    expect(tailSizes(5000)).toEqual([5000]);
    expect(tailSizes(0)).toEqual([]);
    expect(tailSizes(10 << 20, 2000)).toEqual([2000]);
  });
  it("a call behind more than the first look is still found, and the newest wins when the first look holds one", async () => {
    const log = join(dir, "s1.jsonl");
    const far = call("toolu_7", "Write", { file_path: "/shop/far.ts", content: "far" }), filler = rec({ type: "system", note: "x".repeat(FIRST_TAIL_BYTES * 2) });
    writeFileSync(log, far + filler);
    expect(await textOf(log)).toMatchObject({ call: "toolu_7", lines: ["far"] });
    writeFileSync(log, far + filler + call("toolu_8", "Edit", { file_path: "/shop/near.ts", old_string: "a", new_string: "near" }));
    expect(await textOf(log)).toMatchObject({ call: "toolu_8", lines: ["near"] });
  });
  it("a file written whole, one line longer than the first look, is read whole from the longer tail", async () => {
    const log = join(dir, "s1.jsonl");
    writeFileSync(log, call("toolu_9", "Write", { file_path: "/shop/big.ts", content: lines(9000) }));
    const got = (await textOf(log))!;
    expect([got.call, got.lines.at(-1), got.more]).toEqual(["toolu_9", "line 9000", 9000 - TEXT_LINES]);
  });
  it("writes nothing: the folder holds the log and nothing else after an ask", () => {
    expect(readdirSync(dir)).toEqual(["s1.jsonl"]);
  });
});

// ONE WAY OUT, AND IT IS ASKED FOR: text.ts is the only module that makes a call's text, the gatherer's /text the only
// answer that carries it, for the one lane asked, from that lane's own newest session (the document's rule), and the
// page's server only passes that answer on. No document, event, entities or world is built from it: nothing else imports it.
describe("the one way a call's text leaves", () => {
  const server = join(__dirname, "..", "src", "server");
  const src = (name: string) => readFileSync(join(server, name), "utf8").replaceAll("\r\n", "\n");
  it("only the gatherer's main imports text.ts; the page's server's station rule takes its type alone", () => {
    const users = readdirSync(server).filter((n) => n.endsWith(".ts") && n !== "text.ts" && /from "\.\/text\.js"/.test(src(n)));
    expect(users).toEqual(["agents-main.ts", "text-station.ts"]);
    expect(src("text-station.ts")).toContain(`import type { CallName, CallText } from "./text.js";`);
    expect(src("text-station.ts").match(/from "\.\/text\.js"/g)).toHaveLength(1);
  });
  it("the gatherer answers /text for one lane, from the log its documents take that lane from, kept in memory only", () => {
    const main = src("agents-main.ts");
    expect(main).toContain(`const lane = url.searchParams.get("lane"), log = logs[lane ?? ""], call = url.searchParams.get("call");`);
    // (read off the serving thread's turn: the answer is sent when the read comes back, and nothing of it is kept.
    // With no call named, the lane's last file calls by name; text only for the one call asked for by its id)
    expect(main).toContain(`else if (call === null) void namesOf(log).then((calls) => res.writeHead(200, json).end(JSON.stringify({ lane, calls })));`);
    expect(main).toContain(`else void textOf(log, call).then((text) => res.writeHead(200, json).end(JSON.stringify({ lane, text })));`);
    expect(main).toContain("logs: Object.fromEntries([...newestByName(reader.sessions.values())].map(([lane, s]) => [lane, s.log])) });");
    expect(main.match(/textOf\(/g)).toHaveLength(1);
    expect(src("agents.ts")).toContain("const best = newestByName(sessions);");
  });
  it("the page's server asks the gatherer for one lane, answers, and keeps nothing of it", () => {
    const main = src("main.ts"), at = main.indexOf(`} else if (path === "/text") {`), route = main.slice(at, main.indexOf("} else if (path ===", at + 10));
    expect(at).toBeGreaterThan(-1);
    expect(route).toContain("const gatherer = (more: string) => getText(`${GATHERER_URL}/text?lane=${encodeURIComponent(who ?? \"\")}${more}`, 2000).catch(() => null);");
    // (the only things it sets are its own seven names for this one answer, none of them a name the module has: nothing
    // of the server's is written to)
    const code = route.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n").replace(/`[^`]*`/g, "``");
    const set = [...code.matchAll(/(\w+) = /g)].map((m) => m[1]);
    expect(code.match(/(?<![=!<>])=(?![=>])/g)).toHaveLength(7);
    expect(set).toEqual(["who", "drawnAt", "gatherer", "json", "names", "picked", "got"]);
    for (const n of set) expect(main, `a top-level ${n}`).not.toMatch(new RegExp(`^(?:export )?(?:const|let|var|function|async function) ${n}\\b`, "m"));
    expect(main.match(/\/text\?lane=/g)).toHaveLength(1);
  });
});
