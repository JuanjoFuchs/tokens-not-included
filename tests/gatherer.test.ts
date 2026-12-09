// Spec 005 stage 1, the gatherer's generic layer, at its seams: the Claude Code adapter (AC1), the fold's entities (AC2),
// its totals against Command Bridge's fleet.py (AC3), the contract (AC1b), states over time (AC2b) and messages (AC2c).
// The input is tests/fixtures/agent-logs: real session logs and sub-agent transcripts, cut to a few
// windows and scrubbed (by the private fixture scrubber), so every text is `x`s and every name a stand-in. The expected values
// were worked out from those files by hand (and by reading them with Python), never by the code under test.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
// THE RECORDED LOGS' OWN TOOLS (tests/fixtures/tools/recorded.json): the commands in the fixtures name a CLI with
// subcommands and a commit tool, which AC3's golden knows; set before the modules load
vi.hoisted(() => { process.env.TNI_TOOLS = `${__dirname}/fixtures/tools/recorded.json`; });
import { adaptLine, DEFAULT_CHANNELS, newLogState, type ChannelTable } from "../src/server/claude-code";
import type { Draft, EntitiesDoc, FileTotal, GenericEvent } from "../src/server/contract";
import { DIALOG } from "../src/server/dialog";
import { Fold, mergeActivity } from "../src/server/fold";
import { Gatherer } from "../src/server/gatherer";
import { CLASSIFIER_SOURCES, classifierHash, codeHash, rulesHash } from "../src/server/rules";
import { newSession, readLine } from "../src/server/reader";
import { normalizeCommand } from "../src/server/shell";
import { check } from "./schema-check";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
// this file's homes and state dirs: under the ignored .vitest/, not %TEMP%, where Windows scans each new file (a home there
// cost 170-280 ms a test); one folder per run, removed after
mkdirSync(join(REPO, ".vitest", "tmp"), { recursive: true });
const SCRATCH = mkdtempSync(join(REPO, ".vitest", "tmp", "fast-"));
const tmpdir = () => SCRATCH;
afterAll(() => rmSync(SCRATCH, { recursive: true, force: true, maxRetries: 5 }));
const FIX = join(REPO, "tests", "fixtures", "agent-logs");
const SCHEMA = JSON.parse(readFileSync(join(REPO, "schema", "gatherer.schema.json"), "utf8"));
// a lead session (a window of its log, two days spliced), a lead with two foreground sub-agents, one that stops its own,
// a session with prompts and a mailbox send, and a session that sends notes
const LEAD = "67fa7153-ca67-4183-9858-23596d3cd348", FG = "99565016-8716-45aa-b48f-756900d576cf", STOP = "f30603e5-3565-4ece-830c-fec276278c78";
const MAIL = "22a05be2-202a-4b35-ad3b-5ff20a2b99f2", NOTES = "a2c5fad5-794c-46e8-836c-a0336fe7b814";
// a session that plans and describes a commit, and one that commits four times
const PLANS = "1d652663-3bcc-4dd3-aa87-455cf9fa656b", COMMITS = "a0d15a94-5198-4bea-988d-2cae08315ce7";
const OUTER = "a547f7847f442122a", INNER = ["aa3079ca1d33cb758", "a10fc56229e55c854", "ac9736d31945f5710"];
const END = Date.parse("2020-03-01T09:25:59Z") / 1000;
const at = (iso: string) => Date.parse(iso) / 1000;
const rel = { lead: `p1/${LEAD}.jsonl`, fg: `p2/${FG}.jsonl`, stop: `p3/${STOP}.jsonl`, mail: `p4/${MAIL}.jsonl`, notes: `p5/${NOTES}.jsonl` };
const linesOf = (r: string) => readFileSync(join(FIX, "projects", r), "utf8").split("\n").filter(Boolean);
const lineWith = (r: string, needle: string, nth = 0) => linesOf(r).filter((l) => l.includes(needle))[nth];

/** The whole fixture through a gatherer, in one step, with nothing kept from before. */
async function run(table?: ChannelTable, windowS = END): Promise<{ evs: GenericEvent[]; doc: EntitiesDoc }> {
  // (a window back to the epoch: AC3's golden is fleet.py read with `since` at the epoch)
  const g = new Gatherer({ configDirs: [FIX], stateDir: mkdtempSync(join(tmpdir(), "gatherer-")), since: 0, table, windowS, clock: () => new Date(END * 1000) });
  const evs = await g.step(END);
  return { evs, doc: g.entities(END) };
}
const fixture = run();
/** A line's events but its `usage` (G2) and its `spend`, and a call's `msg` (the overlays'): the exact-event tests
 * below are about calls, results and messages; usage and spend have their own. */
const noUsage = (st: ReturnType<typeof newLogState>, line: string) =>
  adaptLine(st, line).filter((e) => e.kind !== "usage" && e.kind !== "spend").map(({ msg: _m, ...e }) => e);
const named = (st: ReturnType<typeof newLogState>, name: string) => { adaptLine(st, JSON.stringify({ type: "agent-name", agentName: name })); return st; };
const head = (t: number, agent: string, name: string | null, parent: string | null) => ({ t, agent, name, parent });

describe("the Claude Code adapter: recorded log lines to generic events (AC1)", () => {
  it("a blocking watch: the call waits on a person, and its result with words in it is the person speaking", () => {
    const st = named(newLogState(LEAD), "worker-a"), t0 = at("2020-02-01T07:00:02.477Z"), t1 = at("2020-02-01T07:00:05.954Z");
    expect(noUsage(st, lineWith(rel.lead, "toolu_017yIF0lo5n50q6klH71Pxmq"))).toEqual([
      { ...head(t0, LEAD, "worker-a", null), kind: "agent_start", type: null, desc: null },
      { ...head(t0, LEAD, "worker-a", null), kind: "call", tool: "PowerShell", op: "run", path: null, cmd: "command-bridge", sub: "watch",
        runs: [["command-bridge", "watch"]], chars: 77, call: "toolu_017yIF0lo5n50q6klH71Pxmq", bg: false, waits: "person" },
    ]);
    expect(noUsage(st, lineWith(rel.lead, "toolu_017yIF0lo5n50q6klH71Pxmq", 1))).toEqual([
      { ...head(t1, LEAD, "worker-a", null), kind: "result", call: "toolu_017yIF0lo5n50q6klH71Pxmq", chars: 1083, duration_s: 3.477, outcome: "ok" },
      { ...head(t1, LEAD, "worker-a", null), kind: "message", from: "person", to: [LEAD], channel: "speech", chars: 1083 },
    ]);
  });

  it("an async sub-agent: its launch, the receipt that starts it, and its parent's notice that it is over", () => {
    const st = named(newLogState(LEAD), "worker-a");
    st.started = true;
    const t0 = at("2020-02-01T07:00:29.294Z"), t1 = at("2020-02-01T07:00:29.307Z"), t2 = at("2020-02-01T07:30:15.166Z");
    expect(noUsage(st, lineWith(rel.lead, "toolu_01UWS0AOkpq6HdQOjH2cCClC"))).toEqual([
      // (its input's size as fleet.py takes it, len(json.dumps), and its type: the agent box's, fleet.py's newer boxes)
      { ...head(t0, LEAD, "worker-a", null), kind: "call", tool: "Agent", op: "launch", path: null, cmd: null, sub: null, runs: [], chars: 705,
        call: "toolu_01UWS0AOkpq6HdQOjH2cCClC", bg: true, subagent_type: "general-purpose" },
    ]);
    expect(noUsage(st, lineWith(rel.lead, "toolu_01UWS0AOkpq6HdQOjH2cCClC", 1))).toEqual([
      { ...head(t1, LEAD, "worker-a", null), kind: "result", call: "toolu_01UWS0AOkpq6HdQOjH2cCClC", chars: 648, job: "started" },
    ]);
    const notice = linesOf(rel.lead).find((l) => l.includes(`<task-id>${OUTER}`) && l.includes('"type": "user"'))!;
    expect(noUsage(st, notice)).toEqual([
      { ...head(t2, OUTER, null, LEAD), kind: "agent_end" },
      { ...head(t2, LEAD, "worker-a", null), kind: "message", from: OUTER, to: [LEAD], channel: "return", chars: 309 },
      // its real end, 07:00:29.294 to 07:30:15.166, on the launch's own id; the receipt above carries no duration
      { ...head(t2, LEAD, "worker-a", null), kind: "result", call: "toolu_01UWS0AOkpq6HdQOjH2cCClC", chars: null, job: "ended", duration_s: 1785.872, outcome: "ok" },
    ]);
  });

  it("a sub-agent's own transcript starts it, with its parent's task as the spawn", () => {
    const st = newLogState("a663dee112fc068ce", { parent: LEAD, type: "general-purpose", desc: "task 20" }), t = at("2020-02-01T07:02:05.019Z");
    expect(noUsage(st, linesOf(`p1/${LEAD}/subagents/agent-a663dee112fc068ce.jsonl`)[0])).toEqual([
      { ...head(t, "a663dee112fc068ce", null, LEAD), kind: "agent_start", type: "general-purpose", desc: "task 20" },
      { ...head(t, "a663dee112fc068ce", null, LEAD), kind: "message", from: LEAD, to: ["a663dee112fc068ce"], channel: "spawn", chars: 600 },
    ]);
  });

  it("a sub-agent's whole transcript, line by line: its reads, runs and edits with their paths, and no reply of its own", () => {
    const A = "a663dee112fc068ce", st = newLogState(A, { parent: LEAD, type: "general-purpose", desc: "task 20" });
    const h = (iso: string) => head(at(iso), A, null, LEAD);
    // (its spend, and its calls' msg, are the "spend:" test's: a sub-agent's messages spend too)
    const got = linesOf(`p1/${LEAD}/subagents/agent-${A}.jsonl`).map((l) => noUsage(st, l));
    expect(got).toEqual([
      [{ ...h("2020-02-01T07:02:05.019Z"), kind: "agent_start", type: "general-purpose", desc: "task 20" },
       { ...h("2020-02-01T07:02:05.019Z"), kind: "message", from: LEAD, to: [A], channel: "spawn", chars: 600 }],
      [],                                                                    // thinking only
      [{ ...h("2020-02-01T07:02:06.564Z"), kind: "call", tool: "Read", op: "read", path: "D:\\d1\\dev\\d10\\f11.md", cmd: null, sub: null, runs: [], chars: null,
         call: "toolu_01ploy2Pev016a71OYvjs9gz", bg: false }],
      [{ ...h("2020-02-01T07:02:06.581Z"), kind: "result", call: "toolu_01ploy2Pev016a71OYvjs9gz", chars: 600, duration_s: 0.017, outcome: "ok" }],
      // `ls … | head`: looking around, no program fleet.py charts; its length still counts
      [{ ...h("2020-02-01T07:02:07.806Z"), kind: "call", tool: "Bash", op: "run", path: null, cmd: null, sub: null, runs: [], chars: 97,
         call: "toolu_01P4id4GgitKDzUn2OxSrM1e", bg: false }],
      [{ ...h("2020-02-01T07:04:17.168Z"), kind: "call", tool: "Edit", op: "edit", path: "D:\\d1\\dev\\d10\\d49\\d50\\d53\\f265.md", cmd: null, sub: null, runs: [],
         chars: 19, call: "toolu_013S8e3BIoaEvsr79QKqe0l3", bg: false }],
      [{ ...h("2020-02-01T07:04:17.213Z"), kind: "result", call: "toolu_013S8e3BIoaEvsr79QKqe0l3", chars: 178, duration_s: 0.045, outcome: "ok" }],
      [],                                                                    // its answer: its parent's `return`, never a `reply`
      [],
    ]);
  });

  it("a Write with its path and characters written, and a compaction", () => {
    const st = newLogState(FG);
    st.started = true;
    expect(noUsage(st, lineWith(rel.fg, "toolu_01MlQhIAVWFq084cMNPBbtNh"))).toEqual([
      // (never named: its project folder, scrubbed to f2, and the start of its id; unnamed.test.ts)
      { ...head(at("2020-02-22T07:01:09.386Z"), FG, "f2-9956", null), kind: "call", tool: "Write", op: "write", path: "D:\\d1\\dev\\d10\\d49\\d268\\d269\\f270.mmd",
        cmd: null, sub: null, runs: [], chars: 536, call: "toolu_01MlQhIAVWFq084cMNPBbtNh", bg: false }]);
    const lead = newLogState(LEAD);
    lead.started = true;
    expect(noUsage(lead, lineWith(rel.lead, "compact_boundary"))).toEqual([{ ...head(at("2020-02-01T14:03:30.705Z"), LEAD, "f2-67fa", null), kind: "compact", trigger: "manual", pre: 900000, post: 10000 }]);
  });

  it("a background job's end delivered twice (its notice as a prompt and as an attachment) is one end", () => {
    const st = named(newLogState(LEAD), "worker-a");
    st.started = true;
    const line = linesOf(rel.lead).find((l) => l.includes("<task-id>by06s59tr") && l.includes('"type": "user"'))!, o = JSON.parse(line);
    const twin = JSON.stringify({ type: "attachment", timestamp: new Date(Date.parse(o.timestamp) + 7).toISOString(), attachment: { type: "queued_command", prompt: o.message.content } });
    const first = adaptLine(st, line);
    // its end, then (the same notice handed over) its hand-over; the twin gives neither again
    expect(first.map((e) => [e.kind, e.job])).toEqual([["result", "ended"], ["result", "handed"]]);
    expect(noUsage(st, twin)).toEqual([]);
  });

  it("a stop of a sub-agent ends it, with no answer returned", () => {
    const st = named(newLogState(STOP), "worker-c");
    st.started = true;
    const t = at("2020-02-08T07:00:28.365Z");
    expect(noUsage(st, lineWith(rel.stop, '"name": "TaskStop"'))).toEqual([
      { ...head(t, STOP, "worker-c", null), kind: "call", tool: "TaskStop", op: null, path: null, cmd: null, sub: null, runs: [], chars: null,
        call: "toolu_01thAXy6FYv2jC10ZJ0rBvTD", bg: false },
      { ...head(t, "afa5c6dd8376edb38", null, STOP), kind: "agent_end" },
    ]);
  });

  it("a typed prompt, a mailbox send, a note to a sub-agent and a note to another lane", () => {
    const st = newLogState(MAIL), tp = at("2020-01-04T07:00:00.912Z"), tm = at("2020-01-04T07:31:59.955Z");
    expect(noUsage(st, linesOf(rel.mail).find((l) => l.includes("07:00:00.912"))!)).toEqual([
      { ...head(tp, MAIL, "f2-22a0", null), kind: "agent_start", type: null, desc: null },
      { ...head(tp, MAIL, "f2-22a0", null), kind: "message", from: "person", to: [MAIL], channel: "prompt", chars: 126 },
    ]);
    expect(noUsage(st, lineWith(rel.mail, "agent-mail send"))).toEqual([
      { ...head(tm, MAIL, "f2-22a0", null), kind: "call", tool: "PowerShell", op: "run", path: null, cmd: "agent-mail", sub: "send", runs: [["agent-mail", "send"]], chars: 177,
        call: "toolu_01AXwA3L0HghWaVaIrVhO7a3", bg: false },
      { ...head(tm, MAIL, "f2-22a0", null), kind: "message", from: MAIL, to: [{ kind: "address", value: "worker-j:worker-k", name: "worker-k" }], channel: "mail", chars: 177 },
    ]);
    const nt = named(newLogState(NOTES), "worker-d");
    nt.started = true;
    expect(noUsage(nt, lineWith(rel.notes, "SendMessage")).filter((e) => e.kind === "message")).toEqual([
      { ...head(at("2020-02-29T23:33:15.662Z"), NOTES, "worker-d", null), kind: "message", from: NOTES, to: [{ kind: "address", value: "ae4351962bf7435bf" }], channel: "note", chars: 825 }]);
    expect(noUsage(nt, lineWith(rel.notes, "command-bridge brief")).filter((e) => e.kind === "message")).toEqual([
      { ...head(at("2020-02-29T23:33:23.845Z"), NOTES, "worker-d", null), kind: "message", from: NOTES, to: [{ kind: "address", value: "worker-a" }], channel: "note", chars: 40 }]);
  });

  it("a harness's copy of a message (`api-request-blob`) is no new event: one call, one event", () => {
    const st = newLogState(FG);
    expect(linesOf(rel.fg).filter((l) => l.includes('"type": "api-request-blob"')).flatMap((l) => adaptLine(st, l))).toEqual([]);
    expect(st.started).toBe(false);
  });

  it("no prompt, reply, file content or command argument reaches any event of the whole fixture", async () => {
    const { evs } = await fixture;
    // every text in the fixture is `x`s, and every argument a flag, a stand-in word or a quoted `q`: no text, no flag, and
    // a program or subcommand is one word (fleet.py's own label for inline code, `-c (inline)`, aside)
    const words = evs.flatMap((e) => (e.runs ?? []).flat().filter((w): w is string => w !== null && w !== "-c (inline)"));
    expect(evs.map((e) => JSON.stringify(e)).filter((s) => /xxx|--/.test(s))).toEqual([]);
    expect(words.filter((w) => /\s|^-/.test(w))).toEqual([]);
    // a run's subcommand is the script's first word, `w`, never its flags (`Out-String` is one of fleet.py's looking-around
    // utilities, `Out-Null` isn't)
    expect(evs.find((e) => e.call === "toolu_01sQky5ZURErkVL8DjZeTE49")?.runs).toEqual([["s1.py", "w"], ["out-null", null], ["command-bridge", "say"]]);
  });

  it("a quoted word is never a program or subcommand (FR7; fleet.py reads `private` here as a program)", () => {
    const st = newLogState("s");
    const call = adaptLine(st, JSON.stringify({ type: "assistant", timestamp: "2020-02-01T07:00:02.477Z",
      message: { content: [{ type: "tool_use", id: "toolu_q", name: "Bash", input: { command: 'git commit -m "fix it; private words here"' } }] } })).find((e) => e.kind === "call");
    expect(call?.runs).toEqual([["git", "commit"]]);
    // a recorded line: a script, then quoted text (scrubbed to "q") that fleet.py's split made a program called `q`
    const rec = adaptLine(named(newLogState(NOTES), "worker-d"), lineWith(rel.notes, "toolu_01FFUUiTjuOlxrO0AGEcNmTB")).find((e) => e.kind === "call");
    expect(rec?.runs).toEqual([["s23.ps1", null], ["w", null]]);
    // a quoted program path is still the program
    const path = adaptLine(newLogState("s"), JSON.stringify({ type: "assistant", timestamp: "2020-02-01T07:00:02.477Z",
      message: { content: [{ type: "tool_use", id: "toolu_p", name: "PowerShell", input: { command: '& "C:\\Program Files\\Git\\bin\\git.exe" status "a; b"' } }] } })).find((e) => e.kind === "call");
    expect(path?.runs).toEqual([["git", "status"]]);
    // a quoted path glued to an assignment is its value, never a program named for its last folder
    const glued = adaptLine(newLogState("s"), JSON.stringify({ type: "assistant", timestamp: "2020-02-01T07:00:02.477Z",
      message: { content: [{ type: "tool_use", id: "toolu_v", name: "PowerShell", input: { command: "$v='C:\\Users\\me\\private-folder'; git status" } }] } })).find((e) => e.kind === "call");
    expect(glued?.runs).toEqual([["git", "status"]]);
  });

  // every way a commit message reaches a shell line: none of its words (`fix`, and a short word standing in for a person's
  // name) may be a program or a subcommand, in `runs` or as a key of the totals
  it.each([
    ["a double-quoted message spanning lines", 'git commit -m "fix the bar\njj said so; ok"\ngit push'],
    ["a single-quoted message spanning lines", "git commit -m 'fix the bar\njj said so | ok'\ngit push"],
    ["-m with newlines and a quote left open", 'git commit -m "fix the bar\njj said so'],
    ["a heredoc", "git commit -F - <<'EOF'\nfix the bar\njj said so\nEOF\ngit push"],
    ["a heredoc inside $(...)", 'git commit -m "$(cat <<\'EOF\'\nfix the bar\njj said so\nEOF\n)"\ngit push'],
    ["a PowerShell here-string, single", "git commit -m @'\nfix the bar\njj said so\n'@\ngit push"],
    ["a PowerShell here-string, double", 'git commit -m @"\nfix the bar\njj said so\n"@\ngit push'],
  ])("no word of a commit message is a program or subcommand: %s (FR7)", async (_, command) => {
    const evs = adaptLine(newLogState("s"), JSON.stringify({ type: "assistant", timestamp: "2020-02-01T07:00:02.477Z",
      message: { content: [{ type: "tool_use", id: "toolu_m", name: "Bash", input: { command } }] } }));
    const words = (evs.find((e) => e.kind === "call")?.runs ?? []).flat();
    expect(words.filter((w) => w === "fix" || w === "jj" || w === "the" || w === "bar" || w === "said" || w === "so" || w === "ok")).toEqual([]);
    expect(words.slice(0, 2)).toEqual(["git", "commit"]);
  });

  // a separator escaped is text: `\;` in bash, `` `; `` in PowerShell (the name stands in for a person's)
  it.each([
    ["bash, an escaped ;", "echo fix\\; mariela && git push"],
    ["bash, an escaped &", "echo fix \\& mariela; git push"],
    ["bash, an escaped |", "echo fix \\| mariela; git push"],
    ["PowerShell, a backtick-escaped ;", "echo fix`; mariela; git push"],
    ["PowerShell, a backtick-escaped |", "echo fix `| mariela; git push"],
  ])("an escaped separator is text, so the word after it is no program: %s (FR7)", (_, command) => {
    const evs = adaptLine(newLogState("s"), JSON.stringify({ type: "assistant", timestamp: "2020-02-01T07:00:02.477Z",
      message: { content: [{ type: "tool_use", id: "toolu_e", name: "Bash", input: { command } }] } }));
    expect(evs.find((e) => e.kind === "call")?.runs).toEqual([["git", "push"]]);
  });

  it("a call and its api-request-blob copy are one call: no call id is counted twice in the whole fixture", async () => {
    const { evs } = await fixture;
    const ids = evs.filter((e) => e.kind === "call").map((e) => e.call);
    expect(ids.length - new Set(ids).size).toBe(0);
    // the fixture holds such pairs: these calls are in a blob copy as well as in their own record
    const copied = linesOf(rel.fg).filter((l) => l.includes('"type": "api-request-blob"')).flatMap((l) => [...l.matchAll(/"id": "(toolu_\w+)"/g)].map((m) => m[1]));
    expect(copied.filter((id) => ids.includes(id)).length).toBeGreaterThan(0);
  });
});

describe("the fold: every sub-agent is an entry of its own (AC2)", () => {
  const sub = (doc: EntitiesDoc, id: string) => doc.agents.find((a) => a.id === id);
  // from each one's meta file, its transcript's first record and newest tool call, and the record that ended it
  const want: Record<string, { parent: string; type: string; desc: string; started: string; ended: string; last: [string, string, string] }> = {
    a3871706ca24e886e: { parent: LEAD, type: "general-purpose", desc: "task 4", started: "2020-01-26T21:49:24.750Z", ended: "2020-01-26T21:50:40.051Z",
      last: ["2020-01-26T21:50:01.187Z", "WebFetch", "toolu_01N935BB16LBqkUVE93GXDNN"] },
    [OUTER]: { parent: LEAD, type: "general-purpose", desc: "task 16", started: "2020-02-01T07:00:29.299Z", ended: "2020-02-01T07:30:15.166Z",
      last: ["2020-02-01T07:30:09.802Z", "Edit", "toolu_01RDr38gJqSNhnYZr6P9QeA8"] },
    a10fc56229e55c854: { parent: OUTER, type: "general-purpose", desc: "task 61", started: "2020-02-01T07:11:24.535Z", ended: "2020-02-01T07:12:41.445Z",
      last: ["2020-02-01T07:12:18.661Z", "Grep", "toolu_01YB0NcHsevzVDsNa8vaIRPu"] },
    aa3079ca1d33cb758: { parent: OUTER, type: "general-purpose", desc: "task 62", started: "2020-02-01T07:11:30.289Z", ended: "2020-02-01T07:12:55.087Z",
      last: ["2020-02-01T07:12:34.964Z", "Grep", "toolu_0130Sc9XjApZMSEolKNGXcrM"] },
    ac9736d31945f5710: { parent: OUTER, type: "general-purpose", desc: "task 63", started: "2020-02-01T07:11:39.994Z", ended: "2020-02-01T07:14:07.556Z",
      last: ["2020-02-01T07:13:50.229Z", "Bash", "toolu_01wsSfz6KFMUy0aGnvYvqqkr"] },
    a663dee112fc068ce: { parent: LEAD, type: "general-purpose", desc: "task 20", started: "2020-02-01T07:02:05.019Z", ended: "2020-02-01T07:04:20.990Z",
      last: ["2020-02-01T07:04:17.168Z", "Edit", "toolu_013S8e3BIoaEvsr79QKqe0l3"] },
    // foreground: its own meta says finished at its last record, a moment before its parent's call returns
    aa156e8bec84cb635: { parent: FG, type: "web-fetch", desc: "task 84", started: "2020-02-22T07:00:13.723Z", ended: "2020-02-22T07:01:04.673Z",
      last: ["2020-02-22T07:00:35.950Z", "WebFetch", "toolu_01iiaYF6Ms5aMaMMLpgyA5ma"] },
    a52df7c32af7415a5: { parent: FG, type: "web-fetch", desc: "task 87", started: "2020-02-22T07:01:24.111Z", ended: "2020-02-22T07:02:07.394Z",
      last: ["2020-02-22T07:01:45.486Z", "WebFetch", "toolu_013KSOBRa5KxRoPtnzIym7kn"] },
    // stopped by its parent's TaskStop; its transcript ran on half a second past the stop
    afa5c6dd8376edb38: { parent: STOP, type: "general-purpose", desc: "task 90", started: "2020-02-08T07:00:24.600Z", ended: "2020-02-08T07:00:28.365Z",
      last: ["2020-02-08T07:00:28.160Z", "Bash", "toolu_01PoB5jEbB0MA4yKKHCWc8Y2"] },
  };

  it("each sub-agent: its parent, type, description, start, end, open call and newest call; a nested one names its outer sub-agent", async () => {
    const { doc } = await fixture;
    const got = Object.fromEntries(Object.keys(want).map((id) => {
      const e = sub(doc, id);
      return [id, e && { parent: e.parent, type: e.type, desc: e.desc, started: e.started, ended: e.ended, open: e.open, last: e.last && [e.last.t, e.last.tool, e.last.call] }];
    }));
    expect(got).toEqual(Object.fromEntries(Object.entries(want).map(([id, w]) => [id, { parent: w.parent, type: w.type, desc: w.desc, started: at(w.started),
      ended: at(w.ended), open: false, last: [at(w.last[0]), w.last[1], w.last[2]] }])));
  });

  it("a nested sub-agent still running (no end has named its parent yet) already has the sub-agent that launched it as parent", async () => {
    // the lead's window with the outer sub-agent's transcript cut before its three sub-agents' notices (07:12:41 on)
    const home = mkdtempSync(join(tmpdir(), "nested-")), src = join(FIX, "projects", "p1"), dst = join(home, "projects", "p1");
    mkdirSync(join(dst, LEAD, "subagents"), { recursive: true });
    copyFileSync(join(src, `${LEAD}.jsonl`), join(dst, `${LEAD}.jsonl`));
    for (const n of readdirSync(join(src, LEAD, "subagents"))) {
      const text = readFileSync(join(src, LEAD, "subagents", n), "utf8");
      const keep = n === `agent-${OUTER}.jsonl` ? text.split("\n").filter((l) => l && !((JSON.parse(l).timestamp ?? "") >= "2020-02-01T07:12:33")).join("\n") + "\n" : text;
      writeFileSync(join(dst, LEAD, "subagents", n), keep);
    }
    const g = new Gatherer({ configDirs: [home], stateDir: mkdtempSync(join(tmpdir(), "gatherer-")), since: 0 });
    await g.step(at("2020-02-01T07:12:03Z"));
    const doc = g.entities(at("2020-02-01T07:12:03Z"));
    expect(INNER.map((i) => doc.agents.find((a) => a.id === i)).map((a) => [a?.parent, a?.ended])).toEqual(INNER.map(() => [OUTER, null]));
  });

  it("a main session has no parent, its name from its log, and is listed once beside its sub-agents", async () => {
    const { doc } = await fixture;
    expect(doc.agents.filter((a) => a.parent === null).map((a) => [a.id, a.name]).sort()).toEqual([
      [NOTES, "worker-d"], [STOP, "worker-c"], [MAIL, "worker-i"], [LEAD, "worker-a"], [FG, "worker-b"], [PLANS, "worker-q"], [COMMITS, "worker-p"]].sort());
    expect(new Set(doc.agents.map((a) => a.id)).size).toBe(doc.agents.length);
  });
});

/**
 * A home holding one fixture session with its times moved so its last record is `lastAgo` seconds before now, its log's last
 * write `rootAgo` ago and its sub-agents' `subAgo` ago: sessions idle when a gatherer starts, as on a real machine.
 */
function idleHome(project: string, session: string, lastAgo: number, rootAgo: number, subAgo: number): string {
  const home = mkdtempSync(join(tmpdir(), "idle-")), src = join(FIX, "projects", project), dst = join(home, "projects", project);
  const files = [`${session}.jsonl`, ...readdirSync(join(src, session, "subagents")).map((n) => join(session, "subagents", n))];
  const stamps = files.filter((f) => f.endsWith(".jsonl")).flatMap((f) => readFileSync(join(src, f), "utf8").split("\n").filter(Boolean))
    .map((l) => Date.parse(JSON.parse(l).timestamp ?? "")).filter(Number.isFinite);
  const shift = Date.now() - lastAgo * 1000 - Math.max(...stamps);
  mkdirSync(join(dst, session, "subagents"), { recursive: true });
  for (const f of files) {
    const text = readFileSync(join(src, f), "utf8");
    writeFileSync(join(dst, f), f.endsWith(".jsonl") ? text.replace(/"timestamp": "([^"]+)"/g, (_, ts) => `"timestamp": "${new Date(Date.parse(ts) + shift).toISOString()}"`) : text);
    const ago = (f.includes("subagents") ? subAgo : rootAgo) * 1000;
    utimesSync(join(dst, f), new Date(Date.now() - ago), new Date(Date.now() - ago));
  }
  return home;
}
/** Totals without their times (moved with the logs): counts, characters and last ops. */
const untimed = (x: object) => JSON.parse(JSON.stringify(x, (k, v) => (k === "t" || k === "last_in_t" || k === "last_out_t" || k === "last_commit" ? undefined : v)));

describe("sessions idle when the gatherer starts, and their sub-agents (spec 005 gaps)", () => {
  const golden = JSON.parse(readFileSync(join(FIX, "fleet-totals.json"), "utf8")) as Record<string, { files: object; commands: object }>;

  it("a session last written 5 h before the start is read, its totals as fleet.py's", async () => {
    const g = new Gatherer({ configDirs: [idleHome("p2", FG, 5 * 3600, 5 * 3600, 5 * 3600)], stateDir: mkdtempSync(join(tmpdir(), "gatherer-")) });
    await g.step(Date.now() / 1000);
    const e = g.entities(Date.now() / 1000).agents.find((a) => a.id === FG);
    expect(e && untimed({ files: e.files, commands: e.commands, commits: e.commits, last_commit: e.last_commit, commit_dirs: e.commit_dirs })).toEqual(untimed(golden[FG]));
  });

  it("a session written recently whose sub-agents last wrote hours before the start: their work is in its totals", async () => {
    const home = idleHome("p1", LEAD, 3600, 3600, 6 * 3600);
    const g = new Gatherer({ configDirs: [home], stateDir: mkdtempSync(join(tmpdir(), "gatherer-")), windowS: 30 * 86400 });
    await g.step(Date.now() / 1000);
    const doc = g.entities(Date.now() / 1000), of = (id: string) => { const e = doc.agents.find((a) => a.id === id); return e && untimed({ files: e.files, commands: e.commands, commits: e.commits, last_commit: e.last_commit, commit_dirs: e.commit_dirs }); };
    expect([of(LEAD), of(OUTER)]).toEqual([untimed(golden[LEAD]), untimed(golden[OUTER])]);
  });

  it("at a start, a session already read whose sub-agents never were (and won't grow, nor write again) has them read", async () => {
    // the first gatherer saw the session before its sub-agents' transcripts were there; the next start must look for them,
    // though the session's own log neither grows nor is recent (5 h)
    const home = idleHome("p1", LEAD, 5 * 3600, 5 * 3600, 5 * 3600), subs = join(home, "projects", "p1", LEAD, "subagents"), away = subs + "-away";
    const state = mkdtempSync(join(tmpdir(), "gatherer-")), opts = { configDirs: [home], stateDir: state, windowS: 30 * 86400 };
    renameSync(subs, away);
    await new Gatherer(opts).step(Date.now() / 1000);
    renameSync(away, subs);
    const g = new Gatherer(opts);
    await g.step(Date.now() / 1000);
    const e = g.entities(Date.now() / 1000).agents.find((a) => a.id === OUTER);
    expect(e && untimed({ files: e.files, commands: e.commands, commits: e.commits, last_commit: e.last_commit, commit_dirs: e.commit_dirs })).toEqual(untimed(golden[OUTER]));
  });

  it("a start's catch-up reads at most its budget a step, and in the end the same events as one pass", async () => {
    // (an end by its agent alone: read in pieces, a foreground sub-agent's end can come from its parent's result, read a step
    // before its own last record, and the stream keeps the first; 160 ms apart in the fixture. A call its end leaves open ends
    // abandoned at that end, so its time is held to END_SLACK_S below, as the abandoned-results test holds it)
    const abandonedAtEnd = (e: GenericEvent) => e.kind === "result" && e.outcome === "abandoned";
    const key = (e: GenericEvent) => (e.kind === "agent_end" ? `agent_end ${e.agent}` : abandonedAtEnd(e) ? `abandoned ${e.agent} ${e.call}`
      : `${e.kind} ${e.agent} ${e.call ?? ""} ${e.job ?? ""} ${e.t} ${e.channel ?? ""}`);
    const one = new Gatherer({ configDirs: [FIX], stateDir: mkdtempSync(join(tmpdir(), "gatherer-")), since: 0 });
    const oneEvents = (await one.step(END)).filter((e) => e.kind !== "state"), all = oneEvents.map(key).sort();
    const g = new Gatherer({ configDirs: [FIX], stateDir: mkdtempSync(join(tmpdir(), "gatherer-")), since: 0, readBudget: 100_000 });
    const pieced: GenericEvent[] = [];
    let steps = 0;
    for (; !g.caughtUp && steps < 100; steps++) pieced.push(...(await g.step(END)).filter((e) => e.kind !== "state"));
    expect(steps).toBeGreaterThan(5);         // 1.2 MB of logs, 100 KB a step
    expect(pieced.map(key).sort()).toEqual(all);
    // (in each run, a call its agent's end left open ends exactly at that run's end of the agent; only the two runs' ends may
    // differ, and by END_SLACK_S at most)
    for (const run of [oneEvents, pieced]) {
      const endOf = new Map(run.filter((e) => e.kind === "agent_end").map((e) => [e.agent, e.t]));
      expect(run.filter(abandonedAtEnd).filter((e) => endOf.has(e.agent) && e.t !== endOf.get(e.agent)).map(key)).toEqual([]);
    }
    const oneEnd = new Map(oneEvents.filter((e) => e.kind === "agent_end").map((e) => [e.agent, e.t]));
    expect(pieced.filter((e) => e.kind === "agent_end" && Math.abs(e.t - oneEnd.get(e.agent)!) > END_SLACK_S).map(key)).toEqual([]);
  });

  // AN ENDED SUB-AGENT'S OPEN CALLS END ABANDONED WHATEVER THE READ ORDER: its own log read before or after the notice
  // that ends it, in one step or another, the same calls end, each exactly at its agent's end in that run's stream. Which
  // of two ends 160 ms apart the stream keeps can differ read in pieces (as above), so a pieced end is held to within
  // END_SLACK_S of the one-pass end, never further
  const END_SLACK_S = 0.2;
  it.each([20_000, 60_000, 250_000, 600_000])("read %i bytes a step: the same abandoned results as one pass", async (budget) => {
    const ends = (es: GenericEvent[]) => new Map(es.filter((e) => e.kind === "agent_end").map((e) => [e.agent, e.t]));
    // (each abandoned result of an ended agent is at that end, in each run: one stamped off it fails here, even when both
    // runs stamp it alike)
    const abandoned = (es: GenericEvent[]) => {
      const end = ends(es);
      const res = es.filter((e) => e.kind === "result" && e.outcome === "abandoned");
      for (const e of res) if (end.has(e.agent)) expect(e.t, `${e.agent} ${e.call}`).toBe(end.get(e.agent));
      return res.map((e) => `${e.agent} ${e.call} ${end.has(e.agent) ? "at its end" : e.t}`).sort();
    };
    const one = new Gatherer({ configDirs: [FIX], stateDir: mkdtempSync(join(tmpdir(), "gatherer-")), since: 0 });
    const oneEvents = await one.step(END);
    const all = abandoned(oneEvents);
    expect(all.filter((x) => x.endsWith("at its end")).length).toBeGreaterThan(0);
    const g = new Gatherer({ configDirs: [FIX], stateDir: mkdtempSync(join(tmpdir(), "gatherer-")), since: 0, readBudget: budget });
    const got: GenericEvent[] = [];
    for (let steps = 0; !g.caughtUp && steps < 200; steps++) got.push(...await g.step(END));
    expect(g.caughtUp).toBe(true);
    expect(abandoned(got)).toEqual(all);
    // (the same agents end, each within END_SLACK_S of its one-pass end)
    const [oneEnds, gotEnds] = [ends(oneEvents), ends(got)];
    expect([...gotEnds.keys()].sort()).toEqual([...oneEnds.keys()].sort());
    for (const [agent, t] of gotEnds) expect(Math.abs(t - oneEnds.get(agent)!), agent).toBeLessThanOrEqual(END_SLACK_S);
  });

  it("started again, or with its cursor lost, or after a gatherer that left idle logs at their end: nothing appended twice", async () => {
    const home = idleHome("p2", FG, 5 * 3600, 5 * 3600, 5 * 3600), state = mkdtempSync(join(tmpdir(), "gatherer-"));
    const calls = () => readdirSync(join(state, "events")).flatMap((n) => readFileSync(join(state, "events", n), "utf8").split("\n").filter(Boolean))
      .map((l) => JSON.parse(l) as GenericEvent).filter((e) => e.kind === "call" || e.kind === "result").map((e) => `${e.kind} ${e.call} ${e.job ?? ""}`);
    // a gatherer with a 1 h window leaves the idle session at its end, as the gatherer before this fix did with 3 h
    await new Gatherer({ configDirs: [home], stateDir: state, windowS: 3600 }).step(Date.now() / 1000);
    expect(existsSync(join(state, "events")) ? calls() : []).toEqual([]);
    // started with the 24 h window: that session's history is read once
    await new Gatherer({ configDirs: [home], stateDir: state }).step(Date.now() / 1000);
    const once = calls();
    expect(once.length).toBeGreaterThan(0);
    expect(new Set(once).size).toBe(once.length);
    await new Gatherer({ configDirs: [home], stateDir: state }).step(Date.now() / 1000);
    expect(calls()).toEqual(once);
    rmSync(join(state, "gatherer-cursor.jsonl"));
    await new Gatherer({ configDirs: [home], stateDir: state }).step(Date.now() / 1000);
    expect(calls()).toEqual(once);
  });
});

describe("commits (spec 005 gaps-2): a run's commit flag and each entity's count and last, by the shipped table", () => {
  const runs = (r: string) => linesOf(r).flatMap((l) => adaptLine(Object.assign(newLogState("s"), { started: true }), l)).filter((e) => e.kind === "call" && (e.tool === "Bash" || e.tool === "PowerShell")).map((e) => [e.cmd, e.sub, e.op, e.commit ?? false]);

  it("`qx put-several apply` is a run that commits; `plan` and `describe` are plain runs; schema 1's op stays `run`", () => {
    expect(runs(`p7/${COMMITS}.jsonl`).filter(([c]) => c === "qx")).toEqual(Array(4).fill(["qx", "put-several", "run", true]));
    expect(runs(`p6/${PLANS}.jsonl`).filter(([c]) => c === "qx")).toEqual([["qx", "put-several", "run", false], ["qx", "put-several", "run", false]]);
    // and `git commit` the same way (a recorded-shape line: no literal `git commit` in the recorded logs)
    const git = adaptLine(Object.assign(newLogState("s"), { started: true }), JSON.stringify({ type: "assistant", timestamp: "2020-02-01T07:00:02.477Z",
      message: { content: [{ type: "tool_use", id: "toolu_g", name: "Bash", input: { command: 'git add a.ts && git commit -m "q"' } }] } })).find((e) => e.kind === "call");
    expect([git?.op, git?.commit]).toEqual(["run", true]);
    // a plain run carries no commit field at all, as schema 1 had it
    expect(runs(`p6/${PLANS}.jsonl`).length).toBeGreaterThan(0);
    expect(linesOf(`p6/${PLANS}.jsonl`).flatMap((l) => adaptLine(Object.assign(newLogState("s"), { started: true }), l)).filter((e) => e.kind === "call" && "commit" in e)).toEqual([]);
  });

  // the fold's rules, by hand: a lane P and its sub-agent C, each committing
  const commitsOf = (calls: [agent: string, t: number][]) => {
    const fold = new Fold(1e12);
    fold.apply({ t: 1, agent: "P", name: "lane", parent: null, kind: "agent_start", type: null, desc: null });
    fold.apply({ t: 2, agent: "C", name: null, parent: "P", kind: "agent_start", type: "general-purpose", desc: "task" });
    calls.forEach(([agent, t], i) => fold.apply({ t, agent, name: null, parent: agent === "C" ? "P" : null, kind: "call", tool: "Bash", op: "run", path: null,
      cmd: "git", sub: "commit", runs: [["git", "commit"]], chars: 20, call: `toolu_${i}`, bg: false, commit: true }));
    const doc = fold.doc(0, 1000, null), of = (id: string) => { const e = doc.agents.find((a) => a.id === id)!; return [e.commits, e.last_commit]; };
    return { P: of("P"), C: of("C") };
  };

  it("a sub-agent's commit is on its own entry and summed into its lane's, which keeps its own last commit (fleet.py)", () => {
    expect(commitsOf([["C", 30]])).toEqual({ C: [1, 30], P: [1, null] });
    expect(commitsOf([["P", 5], ["C", 30]])).toEqual({ C: [1, 30], P: [2, 5] });
  });

  it("commits arriving out of time order: the last commit is the newest by time", () => {
    expect(commitsOf([["P", 20], ["P", 10]])).toEqual({ C: [0, null], P: [2, 20] });
  });

  it("each entity's commits and its own last commit equal fleet.py's (in AC3's golden), and the table's rows are what make them", async () => {
    const golden = JSON.parse(readFileSync(join(FIX, "fleet-totals.json"), "utf8"));
    const e = (await fixture).doc.agents.find((a) => a.id === COMMITS)!;
    expect([e.commits, e.last_commit]).toEqual([golden[COMMITS].commits, golden[COMMITS].last_commit]);
    expect(e.commits).toBe(4);
    // the patterns are data: without the rows, nothing is a commit
    const none = (await run({ ...DEFAULT_CHANNELS, marks: [] })).doc.agents.find((a) => a.id === COMMITS)!;
    expect([none.commits, none.last_commit]).toEqual([0, null]);
  });
});

describe("a start rebuilds the totals by the rules it runs with (spec 005 rebuild)", () => {
  it("a rule added between two runs (the commit rows): after the restart the totals follow it, and nothing is appended twice", async () => {
    const state = mkdtempSync(join(tmpdir(), "gatherer-")), opts = { configDirs: [FIX], stateDir: state, since: 0, windowS: END };
    const before = new Gatherer({ ...opts, table: { ...DEFAULT_CHANNELS, marks: [] } });
    await before.step(END);
    const old = before.entities(END).agents.find((a) => a.id === COMMITS)!;
    expect([old.commits, old.last_commit]).toEqual([0, null]);
    const calls = () => readdirSync(join(state, "events")).flatMap((n) => readFileSync(join(state, "events", n), "utf8").split("\n").filter(Boolean))
      .map((l) => JSON.parse(l) as GenericEvent).filter((e) => e.kind === "call").map((e) => e.call);
    const n = calls().length;
    // the same logs, the same state dir, the shipped rules; a small budget, so the rebuild spans steps as on a real machine
    const after = new Gatherer({ ...opts, readBudget: 50_000 });
    for (let i = 0; !after.caughtUp && i < 500; i++) await after.step(END);
    expect(after.caughtUp).toBe(true);
    const golden = JSON.parse(readFileSync(join(FIX, "fleet-totals.json"), "utf8"));
    const now = after.entities(END).agents.find((a) => a.id === COMMITS)!;
    expect([now.commits, now.last_commit]).toEqual([golden[COMMITS].commits, golden[COMMITS].last_commit]);
    expect(now.commands).toEqual(golden[COMMITS].commands);
    // the stream is append-only: no call twice, and the old events keep the old rules' mark (none)
    expect(calls().length).toBe(n);
    expect(new Set(calls()).size).toBe(n);
  });

  it("every event names the rules that classified it, and a rule change changes the name", async () => {
    const a = await run(), b = await run({ ...DEFAULT_CHANNELS, marks: [] });
    const rules = (evs: GenericEvent[]) => [...new Set(evs.map((e) => e.rules))];
    expect(rules(a.evs)).toHaveLength(1);
    expect(rules(b.evs)).toHaveLength(1);
    expect(rules(a.evs)[0]).toMatch(/^[0-9a-f]{12}$/);
    expect(rules(a.evs)[0]).not.toBe(rules(b.evs)[0]);
    expect(rules(a.evs)[0]).toBe(rulesHash(DEFAULT_CHANNELS));
  });

  it("the name hashes the rules only: the table's prose changes nothing, a pattern row or the classifier's code does", () => {
    const base = rulesHash(DEFAULT_CHANNELS);
    // the prose, and the same rows written with their keys in another order
    const reworded = { ...DEFAULT_CHANNELS, about: "reworded", aboutMarks: "reworded too" } as ChannelTable;
    const reordered = { marks: DEFAULT_CHANNELS.marks, rows: DEFAULT_CHANNELS.rows.map((r) => Object.fromEntries(Object.entries(r).reverse())) } as ChannelTable;
    expect(rulesHash(reworded)).toBe(base);
    expect(rulesHash(reordered)).toBe(base);
    // a row's pattern, and a mark's
    const rows = DEFAULT_CHANNELS.rows.map((r) => r.message?.when ? { ...r, message: { ...r.message, when: r.message.when + "|x" } } : r);
    expect(rulesHash({ ...DEFAULT_CHANNELS, rows })).not.toBe(base);
    expect(rulesHash({ ...DEFAULT_CHANNELS, marks: [{ contains: "git commit", mark: "commit" }] })).not.toBe(base);
    // the classifier's code: a copy of its sources, one of them changed by a line
    const src = join(REPO, "src", "server"), copy = mkdtempSync(join(tmpdir(), "classifier-"));
    for (const f of CLASSIFIER_SOURCES) copyFileSync(join(src, f), join(copy, f));
    expect(classifierHash(copy)).toBe(codeHash());
    // (a checkout's line endings are not a change)
    writeFileSync(join(copy, "shell.ts"), readFileSync(join(src, "shell.ts"), "utf8").replace(/\r?\n/g, "\r\n"));
    expect(classifierHash(copy)).toBe(codeHash());
    writeFileSync(join(copy, "shell.ts"), readFileSync(join(src, "shell.ts"), "utf8") + "\nexport const changed = 1;\n");
    expect(classifierHash(copy)).not.toBe(codeHash());
    expect(rulesHash(DEFAULT_CHANNELS, classifierHash(copy))).not.toBe(base);
    copyFileSync(join(src, "shell.ts"), join(copy, "shell.ts"));
    writeFileSync(join(copy, "claude-code.ts"), readFileSync(join(src, "claude-code.ts"), "utf8").replace("tool_use", "tool-use"));
    expect(classifierHash(copy)).not.toBe(codeHash());
    // the reader: its `listens()` decides a call's `waits`
    copyFileSync(join(src, "claude-code.ts"), join(copy, "claude-code.ts"));
    const reader = readFileSync(join(src, "reader.ts"), "utf8");
    expect(reader).toMatch(/export function listens\(/);
    writeFileSync(join(copy, "reader.ts"), reader.replace(/export function listens\(/, "export function listens(/* changed */"));
    expect(classifierHash(copy)).not.toBe(codeHash());
  });

  it("until the rebuild is done the entities document is the rebuilding marker, never a snapshot with partial totals", async () => {
    const state = mkdtempSync(join(tmpdir(), "gatherer-")), opts = { configDirs: [FIX], stateDir: state, since: 0, windowS: END };
    await new Gatherer(opts).step(END);
    // the next start, with a small budget: the rebuild spans many steps
    const g = new Gatherer({ ...opts, readBudget: 50_000 });
    const seen: number[] = [];
    let steps = 0;
    for (; !g.caughtUp && steps < 500; steps++) {
      await g.step(END + steps);
      const p = g.publication(END + steps);
      if (g.caughtUp) break;
      expect(p.ready).toBe(false);
      expect(p.doc).not.toHaveProperty("agents");
      expect(check(SCHEMA, SCHEMA, p.doc)).toEqual([]);
      expect(check(SCHEMA, SCHEMA.$defs.rebuilding, p.doc)).toEqual([]);
      expect(p.doc).toMatchObject({ status: "rebuilding", since: END });
      seen.push((p.doc as { progress: number }).progress);
    }
    expect(steps).toBeGreaterThan(3);          // it was rebuilding across steps, and said so at each
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen.at(-1)).toBeGreaterThan(0);
    const done = g.publication(END + steps);
    expect(done.ready).toBe(true);
    expect(check(SCHEMA, SCHEMA.$defs.entities, done.doc)).toEqual([]);
  });
});

describe("two gatherer bugs TNI's stage 4 live smoke found (spec 005 tick-apart)", () => {
  // a session that worked, whose harness exited (`cost-state`) and came back six minutes later, working on: a lane's log,
  // a seven-minute window (tests/fixtures/resume-logs)
  const RES = join(REPO, "tests", "fixtures", "resume-logs"), SESSION_A = "99565016-8716-45aa-b48f-756900d576cf";
  const resumeLines = readFileSync(join(RES, "projects", "p1", `${SESSION_A}.jsonl`), "utf8").split("\n").filter(Boolean);

  it("a resumed session is not left ended when a start reads its history after the stream had its first part", async () => {
    const home = mkdtempSync(join(tmpdir(), "resume-")), state = mkdtempSync(join(tmpdir(), "gatherer-")), log = join(home, "projects", "p1", `${SESSION_A}.jsonl`);
    mkdirSync(dirname(log), { recursive: true });
    const exit = resumeLines.findIndex((l) => l.includes('"cost-state"'));
    // the first gatherer saw it at work, before it exited
    writeFileSync(log, resumeLines.slice(0, exit).join("\n") + "\n");
    const opts = { configDirs: [home], stateDir: state, since: 0, windowS: END };
    await new Gatherer(opts).step(END);
    // it exits and comes back while no gatherer runs; the next start reads its history
    writeFileSync(log, resumeLines.join("\n") + "\n");
    const g = new Gatherer(opts);
    for (let i = 0; !g.caughtUp && i < 50; i++) await g.step(END);
    const kept = readdirSync(join(state, "events")).flatMap((n) => readFileSync(join(state, "events", n), "utf8").split("\n").filter(Boolean))
      .map((l) => JSON.parse(l) as GenericEvent).filter((e) => e.agent === SESSION_A && (e.kind === "agent_start" || e.kind === "agent_end"));
    // started, ended at its exit, started again when it came back: in that order, each once
    expect(kept.map((e) => [e.kind, e.t])).toEqual([["agent_start", at("2020-02-02T06:30:25.745Z")], ["agent_end", at("2020-02-02T06:30:31.551Z")],
                                                    ["agent_start", at("2020-02-02T06:36:36.054Z")]]);
    expect(g.entities(END).agents.find((a) => a.id === SESSION_A)!.ended).toBeNull();
  });

  it("the fold reads a session's lives by time: an end older than its latest start is a past life's (a stream already out of order)", () => {
    // a live stream as the old rule left one: started (seq 10827), then an end stamped hours earlier appended after it
    // (seq 26841); in time the end comes first, so it is working, not ended
    const life = (evs: [kind: "agent_start" | "agent_end", t: number][]) => {
      const fold = new Fold(1e12);
      for (const [kind, t] of evs) fold.apply({ t, agent: "S", name: "lane", parent: null, kind, ...(kind === "agent_start" ? { type: null, desc: null } : {}) } as Draft);
      fold.apply({ t: 200, agent: "S", name: "lane", parent: null, kind: "call", tool: "Read", op: "read", path: "a.ts", cmd: null, sub: null, runs: [], chars: 0, call: "toolu_x", bg: false });
      return fold.doc(0, 205, null).agents[0].ended;
    };
    expect(life([["agent_start", 100], ["agent_end", 50]])).toBeNull();
    // and the right order still ends it, and comes back
    expect(life([["agent_start", 10], ["agent_end", 50]])).toBe(50);
    expect(life([["agent_start", 10], ["agent_end", 50], ["agent_start", 100]])).toBeNull();
    // a past life's start, arriving after an end of a later one, doesn't bring it back
    expect(life([["agent_start", 100], ["agent_end", 150], ["agent_start", 10]])).toBe(150);
    // and the state the kept stream gave it then (`ended`), replayed at a start, is stated again from today's reading
    const fold = new Fold(1e12), head = { agent: "S", name: "lane", parent: null };
    fold.apply({ ...head, t: 100, kind: "agent_start", type: null, desc: null }, false);
    fold.apply({ ...head, t: 120, kind: "call", tool: "Read", op: "read", path: "a.ts", cmd: null, sub: null, runs: [], chars: 0, call: "toolu_x", bg: false }, false);
    fold.apply({ ...head, t: 50, kind: "agent_end" }, false);
    fold.apply({ ...head, t: 130, kind: "state", state: "ended" } as Draft, false);
    // (replayed long after, as a start is: every expiry of its own already past, so nothing else states it again)
    fold.replayed(5000);
    fold.advance(5005);
    expect(fold.doc(0, 5005, null).agents[0]).toMatchObject({ ended: null });
    expect(fold.doc(0, 5005, null).agents[0].state).not.toBe("ended");
  });

  it("a program run through the call operator on a variable keeps its program, and the brief its note", () => {
    // min-play-logs' lead session: `$v='<path>/command-bridge.cmd'; & $v brief --lane worker-c "q"; & $v watch ...`
    const line = readFileSync(join(REPO, "tests", "fixtures", "min-play-logs", "projects", "lead", `${LEAD}.jsonl`), "utf8").split("\n")
      .find((l) => l.includes("toolu_01XwnZauweGseyri3vf5NeJZ") && l.includes('"tool_use"'))!;
    const evs = adaptLine(named(newLogState(LEAD), "worker-a"), line);
    const call = evs.find((e) => e.kind === "call")!;
    expect([call.cmd, call.sub, call.runs]).toEqual(["command-bridge", "brief", [["command-bridge", "brief"], ["command-bridge", "watch"]]]);
    expect(evs.filter((e) => e.kind === "message").map((e) => [e.channel, e.to])).toEqual([["note", [{ kind: "address", value: "worker-c" }]]]);
    // the variable's path is never in an event (FR7): only the program's name
    expect(JSON.stringify(evs)).not.toMatch(/d7|d8|D:/);
  });

  it("the call operator: a variable holding a literal in the same command, or a quoted path; nothing else of the literal", () => {
    // an assignment runs what it assigns (stage 4's paired run, a recorded line, `runs: []`); a value runs nothing
    expect(normalizeCommand("$u='x y'; $t=Get-Date; $r=Invoke-WebRequest -Uri a; Get-ChildItem b | ForEach-Object {c}")).toEqual([["get-date", null], ["invoke-webrequest", null]]);
    expect(normalizeCommand("$r = git status --short; $r | Out-Host")).toEqual([["git", "status"], ["out-host", null]]);
    expect(normalizeCommand("$n=5; $m=$n; $o = 'x'; $p = (1+2)")).toEqual([]);
    expect(normalizeCommand("git $x=y log")).toEqual([["git", "log"]]);
    expect(normalizeCommand("$v='C:\\x\\command-bridge.cmd'; & $v brief --lane a")).toEqual([["command-bridge", "brief"]]);
    expect(normalizeCommand("$v = \"C:\\Program Files\\x\\command-bridge.cmd\"; & $v say --lane a")).toEqual([["command-bridge", "say"]]);
    expect(normalizeCommand("& 'C:\\x\\command-bridge.cmd' brief --lane a")).toEqual([["command-bridge", "brief"]]);
    expect(normalizeCommand("& \"C:\\Program Files\\x\\command-bridge.cmd\" say --lane a")).toEqual([["command-bridge", "say"]]);
    expect(normalizeCommand("$v = 'x'; & $v")).toEqual([["x", null]]);
    expect(normalizeCommand("$V='C:\\x\\git.exe'; & $v status")).toEqual([["git", "status"]]);
    // not a literal of this command: no program
    expect(normalizeCommand("& $u brief")).toEqual([]);
    expect(normalizeCommand("$v=\"C:\\$d\\cb.cmd\"; & $v brief")).toEqual([]);
    // a literal that isn't a single word or path is text (FR7)
    expect(normalizeCommand("$v='private words; here'; & $v")).toEqual([]);
    expect(JSON.stringify(normalizeCommand("$v='C:\\secretfolder\\command-bridge.cmd'; & $v brief"))).not.toContain("secretfolder");
  });
});

describe("each call's duration and outcome, and the calls running now (spec 005, JJ)", () => {
  // a lane's log, a 19-minute window: a background watch, a background job, a 94.5 s foreground command; and another
  // session's call, refused by a person (tests/fixtures/duration-logs, cut by the fixture scrubber). Every number
  // below is worked from the fixture's timestamps by hand
  const DUR = join(REPO, "tests", "fixtures", "duration-logs"), SESSION_A = "99565016-8716-45aa-b48f-756900d576cf", SESSION_B = "1d652663-3bcc-4dd3-aa87-455cf9fa656b";
  const durRun = (async () => {
    const g = new Gatherer({ configDirs: [DUR], stateDir: mkdtempSync(join(tmpdir(), "gatherer-")), since: 0, windowS: END, clock: () => new Date(END * 1000) });
    return { evs: await g.step(END), g };
  })();
  const resultsOf = (evs: GenericEvent[], call: string) => evs.filter((e) => e.kind === "result" && e.call === call);
  const ends = (evs: GenericEvent[], call: string) => resultsOf(evs, call).filter((e) => e.job !== "started" && e.job !== "handed");

  it("a long foreground command: its result carries 94.503 s, ok", async () => {
    const { evs } = await durRun;
    expect(ends(evs, "toolu_01emZ8tgDG45sllKCNvwmT2G").map((e) => [e.t, e.duration_s, e.outcome])).toEqual([[at("2020-03-01T07:04:00.457Z"), 94.503, "ok"]]);
  });

  it("a background job: its receipt carries no duration; its one end, on the call's own id, runs to its real end (1069.817 s)", async () => {
    const { evs } = await durRun;
    const rs = resultsOf(evs, "toolu_01f67PrwMY9vkhUA5hXO6vff");
    expect(rs.map((e) => [e.job, "duration_s" in e, "outcome" in e])).toEqual([["started", false, false], ["ended", true, true], ["handed", false, false]]);
    expect([rs[1].duration_s, rs[1].outcome]).toEqual([1069.817, "ok"]);
  });

  it("a watch in the background: one end, at the harness's queue record (2.72 s); it leaves open_calls there, not at the hand-over", async () => {
    const { evs } = await durRun;
    // queued 06:57:45.753, handed to the model at 06:57:49.875 once its turn was over
    expect(ends(evs, "toolu_012RnBrAvTCHiCn29HMm4wHv").map((e) => [e.t, e.duration_s, e.outcome])).toEqual([[at("2020-03-01T06:57:45.753Z"), 2.72, "ok"]]);
    // read up to its queue record and no further: no longer running
    const lines = readFileSync(join(DUR, "projects", "p1", `${SESSION_A}.jsonl`), "utf8").split("\n").filter(Boolean);
    const home = mkdtempSync(join(tmpdir(), "queued-")), log = join(home, "projects", "p1", `${SESSION_A}.jsonl`);
    mkdirSync(dirname(log), { recursive: true });
    writeFileSync(log, lines.slice(0, lines.findIndex((l) => l.includes('"operation": "enqueue"') && l.includes("bla1qq3ll")) + 1).join("\n") + "\n");
    const g = new Gatherer({ configDirs: [home], stateDir: mkdtempSync(join(tmpdir(), "gatherer-")), since: 0, windowS: END });
    await g.step(END);
    expect(g.entities(END).agents.find((a) => a.id === SESSION_A)!.open_calls.map((c) => c.call)).not.toContain("toolu_012RnBrAvTCHiCn29HMm4wHv");
  });

  it("a call a person refused: interrupted, after 351.55 s", async () => {
    const { evs } = await durRun;
    expect(ends(evs, "toolu_01JEuONTlGbaKZgrm6Etmq6x").map((e) => [e.agent, e.duration_s, e.outcome])).toEqual([[SESSION_B, 351.55, "interrupted"]]);
  });

  it("an async sub-agent stopped: one end, the stop's, with its duration; the harness's `killed` notice after it is none", async () => {
    // a lead's launch, its TaskStop at 12:48:35.544, the `killed` notice queued 12:48:35.620 (session a2c5fad5, which
    // once read as two ends, the second with duration_s null)
    const { evs } = await durRun;
    expect(ends(evs, "toolu_012qaW7wl7qJvat3yq8Bw7yk").map((e) => [e.t, e.duration_s, e.outcome])).toEqual([[at("2020-02-29T12:48:35.544Z"), 786.957, "interrupted"]]);
  });

  it("a call its session's exit left open: abandoned at its last record, and the harness's result on its return is no second end", async () => {
    const home = join(REPO, "tests", "fixtures", "resume-logs");
    const evs = await new Gatherer({ configDirs: [home], stateDir: mkdtempSync(join(tmpdir(), "gatherer-")), since: 0, windowS: END }).step(END);
    expect(resultsOf(evs, "toolu_01u2RJwMunmBowQkZu8s8Yeg").map((e) => [e.t, e.duration_s, e.outcome, e.chars])).toEqual([[at("2020-02-02T06:30:31.551Z"), 0, "abandoned", null]]);
  });

  it("every call read has exactly one end, with its duration and outcome; nothing else carries them", async () => {
    const { evs } = await durRun;
    const calls = evs.filter((e) => e.kind === "call").map((e) => e.call);
    for (const c of calls) {
      const n = ends(evs, c!).length;
      expect(n, String(c)).toBeLessThanOrEqual(1);
    }
    const completing = (e: GenericEvent) => e.kind === "result" && e.job !== "started" && e.job !== "handed";
    expect(evs.filter(completing).every((e) => typeof e.outcome === "string" && "duration_s" in e)).toBe(true);
    expect(evs.filter((e) => !completing(e)).some((e) => "duration_s" in e || "outcome" in e)).toBe(false);
  });

  it("a job's notice handed over hands the turn back: a `handed` result then, after its one end at the queue record", async () => {
    const { evs } = await durRun;
    // the watch: ended at its queue record 06:57:45.753, handed to the model 06:57:49.875
    expect(resultsOf(evs, "toolu_012RnBrAvTCHiCn29HMm4wHv").map((e) => [e.job, e.t])).toEqual([
      ["started", at("2020-03-01T06:57:44.224Z")], ["ended", at("2020-03-01T06:57:45.753Z")], ["handed", at("2020-03-01T06:57:49.875Z")]]);
    // and the fold reads the hand-over as input to the agent: working then
    const fold = new Fold(1e12);
    for (const e of evs.filter((e) => e.agent === SESSION_A && e.t <= at("2020-03-01T06:57:49.875Z"))) fold.apply(e);
    fold.advance(at("2020-03-01T06:57:49.875Z") + 25);
    const lastIn = (fold as unknown as { nodes: Map<string, { lastIn: number }> }).nodes.get(SESSION_A)!.lastIn;
    expect(lastIn).toBe(at("2020-03-01T06:57:49.875Z"));
  });

  it("the entities document lists each entity's calls running now, with when each began", async () => {
    const lines = readFileSync(join(DUR, "projects", "p1", `${SESSION_A}.jsonl`), "utf8").split("\n").filter(Boolean);
    const upTo = (needle: string) => {
      const home = mkdtempSync(join(tmpdir(), "running-")), log = join(home, "projects", "p1", `${SESSION_A}.jsonl`);
      mkdirSync(dirname(log), { recursive: true });
      writeFileSync(log, lines.slice(0, lines.findIndex((l) => l.includes(needle)) + 1).join("\n") + "\n");
      return home;
    };
    const running = async (home: string) => {
      const g = new Gatherer({ configDirs: [home], stateDir: mkdtempSync(join(tmpdir(), "gatherer-")), since: 0, windowS: END });
      await g.step(END);
      return g.entities(END).agents.find((a) => a.id === SESSION_A)!.open_calls;
    };
    // the background job just started (its receipt read), and nothing more
    expect((await running(upTo("Command running in background with ID: bip9pqdo8"))).map((c) => [c.call, c.bg, c.t]))
      .toEqual([["toolu_01f67PrwMY9vkhUA5hXO6vff", true, at("2020-03-01T06:58:27.305Z")]]);
    // the long command under way, the job still running
    expect((await running(upTo('"id": "toolu_01emZ8tgDG45sllKCNvwmT2G"'))).map((c) => [c.call, c.tool, c.bg, c.t])).toEqual([
      ["toolu_01f67PrwMY9vkhUA5hXO6vff", "PowerShell", true, at("2020-03-01T06:58:27.305Z")],
      ["toolu_01emZ8tgDG45sllKCNvwmT2G", "PowerShell", false, at("2020-03-01T07:02:25.954Z")]]);
    // all of it read: the job's end handed over, nothing running
    expect((await durRun).g.entities(END).agents.find((a) => a.id === SESSION_A)!.open_calls).toEqual([]);
  });
});

describe("ended sub-agents' calls, and notices handed to a sub-agent", () => {
  // a sub-agent's log (a background run whose notice the harness handed it after its
  // `[SYSTEM NOTIFICATION ...]` preface), and its parent's log, whose queue holds a copy (tests/fixtures/notice-logs)
  const NOTE = join(REPO, "tests", "fixtures", "notice-logs"), SUB = "a691cbcc124fa0da4", PARENT = "a2c5fad5-794c-46e8-836c-a0336fe7b814";
  const noteRun = (async () => new Gatherer({ configDirs: [NOTE], stateDir: mkdtempSync(join(tmpdir(), "gatherer-")), since: 0, windowS: END }).step(END))();

  it("a notice after the harness's preface is read: handed to the sub-agent at 05:18:28.749; its job ended at the queue record (219.814 s)", async () => {
    // (the end was 220.139 s, at the hand-over, before this fix: the session's queue record, 05:18:28.424, is the job's real end,
    // as for a main session's own job; the prefaced notice is its hand-over)
    const evs = await noteRun;
    const ends = evs.filter((e) => e.kind === "result" && e.call === "toolu_0126MDp0rYpr9BcvYeT0pJSH" && e.job !== "started");
    expect(ends.map((e) => [e.agent, e.job, e.t, e.duration_s ?? null, e.outcome ?? null])).toEqual([
      [SUB, "ended", at("2020-03-01T05:18:28.424Z"), 219.814, "ok"], [SUB, "handed", at("2020-03-01T05:18:28.749Z"), null, null]]);
  });

  it("the parent's queued copy of it ends nothing on the parent", async () => {
    const evs = await noteRun;
    expect(evs.filter((e) => e.kind === "result" && e.agent === PARENT && e.call === "toolu_0126MDp0rYpr9BcvYeT0pJSH")).toEqual([]);
  });

  it("a foreground command whose output quotes a background receipt is no receipt: its result ends it (receipt-logs)", async () => {
    // a sub-agent's python call, which printed another session's log, a receipt among its lines; read as a
    // receipt, its call stayed open for a notice that never came (the contract's "jobs" open for hours)
    const home = join(REPO, "tests", "fixtures", "receipt-logs");
    const g = new Gatherer({ configDirs: [home], stateDir: mkdtempSync(join(tmpdir(), "gatherer-")), since: 0, windowS: END });
    const evs = await g.step(END);
    expect(evs.filter((e) => e.call === "toolu_01hbfCE0rIJbGCQN1grylXsX" && e.kind === "result").map((e) => [e.job ?? null, e.outcome, e.duration_s]))
      .toEqual([[null, "ok", 1.783]]);
    expect(g.entities(END).agents.find((a) => a.id === SUB)!.open_calls).toEqual([]);
  });

  it("a foreground command whose output begins with the receipt's words is still no receipt: only a background call has one", () => {
    // a `cat` of a saved receipt, say: its output begins as the harness's receipt does, but the call wasn't launched in
    // the background (every receipt in a busy week of real logs is on one that was)
    const st = named(newLogState("S"), "lead");
    st.started = true;
    const t = (s: number) => new Date((END - 100 + s) * 1000).toISOString();
    noUsage(st, JSON.stringify({ type: "assistant", timestamp: t(0), message: { content: [{ type: "tool_use", id: "toolu_fg", name: "Bash", input: { command: "cat receipt.txt" } }] } }));
    const evs = noUsage(st, JSON.stringify({ type: "user", timestamp: t(2), message: { content: [{ type: "tool_result", tool_use_id: "toolu_fg", content: "Command running in background with ID: bx1. Output is being written to: f" }] } }));
    expect(evs.map((e) => [e.kind, e.job ?? null, e.outcome, e.duration_s])).toEqual([["result", null, "ok", 2]]);
  });

  it("a sub-agent resumed after its end is not ended; a call from before its end is not running", () => {
    const life = (evs: Partial<Draft>[]) => {
      const fold = new Fold(1e12);
      for (const e of evs) fold.apply({ agent: "a0000000000000001", name: null, parent: "P", ...e } as Draft);
      return fold.doc(0, 1000, null).agents.find((a) => a.id === "a0000000000000001")!;
    };
    const call = (t: number, id: string) => ({ t, kind: "call" as const, tool: "Bash", op: "run" as const, path: null, cmd: "git", sub: "status", runs: [["git", "status"]] as [string, string | null][], chars: 10, call: id, bg: false });
    // its parent's notice ended it at 20; continued, it calls at 30: running, not ended
    const resumed = life([{ t: 10, kind: "agent_start", type: null, desc: null }, { t: 20, kind: "agent_end" }, call(30, "c2")]);
    expect([resumed.ended, resumed.open_calls.map((c) => c.call)]).toEqual([null, ["c2"]]);
    // a call from before its end, read after the end: not running
    const late = life([{ t: 10, kind: "agent_start", type: null, desc: null }, { t: 20, kind: "agent_end" }, call(15, "c1")]);
    expect([late.ended, late.open_calls]).toEqual([20, []]);
  });

  it("a sub-agent resumed after its end starts again on the stream, keeps its id and parent, and its next end is one too", async () => {
    const home = mkdtempSync(join(tmpdir(), "resumed-")), proj = join(home, "projects", "p"), S = "11111111-2222-3333-4444-666666666666", A = "a0000000000000003";
    mkdirSync(join(proj, S, "subagents"), { recursive: true });
    const iso = (s: number) => new Date((END - 3600 + s) * 1000).toISOString();
    const notice = (s: number) => ({ type: "user", timestamp: iso(s), message: { content: `<task-notification>\n<task-id>${A}</task-id>\n<tool-use-id>toolu_launch</tool-use-id>\n<status>completed</status>\n<summary>x</summary>\n</task-notification>` } });
    const parent = join(proj, `${S}.jsonl`), sub = join(proj, S, "subagents", `agent-${A}.jsonl`);
    const write = (f: string, recs: object[]) => writeFileSync(f, recs.map((o) => JSON.stringify(o) + "\n").join(""));
    const launch = [{ type: "agent-name", agentName: "worker-a" },
      { type: "assistant", timestamp: iso(0), message: { content: [{ type: "tool_use", id: "toolu_launch", name: "Agent", input: { description: "d", prompt: "x", run_in_background: true } }] } },
      { type: "user", timestamp: iso(1), message: { content: [{ type: "tool_result", tool_use_id: "toolu_launch", content: `Async agent launched successfully.\nagentId: ${A}` }] } }];
    const work = (s: number, id: string) => [{ type: "assistant", timestamp: iso(s), message: { content: [{ type: "tool_use", id, name: "Bash", input: { command: "git status" } }] } },
      { type: "user", timestamp: iso(s + 1), message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } }];
    writeFileSync(join(proj, S, "subagents", `agent-${A}.meta.json`), JSON.stringify({ agentType: "general-purpose", description: "d", toolUseId: "toolu_launch" }));
    write(parent, [...launch, notice(60)]);
    write(sub, [{ type: "user", timestamp: iso(2), message: { content: "x" } }, ...work(10, "toolu_w1")]);
    const g = new Gatherer({ configDirs: [home], stateDir: mkdtempSync(join(tmpdir(), "gatherer-")), since: 0, windowS: END });
    const evs = [...await g.step(END)];
    expect(g.entities(END).agents.find((a) => a.id === A)!.ended).toBe(END - 3600 + 60);
    // continued (a SendMessage): its own log goes on; then it answers again
    write(sub, [{ type: "user", timestamp: iso(2), message: { content: "x" } }, ...work(10, "toolu_w1"), { type: "user", timestamp: iso(90), message: { content: "more" } }, ...work(100, "toolu_w2")]);
    evs.push(...await g.step(END + 1));
    const mine = (k: string) => evs.filter((e) => e.agent === A && e.kind === k).map((e) => [e.t - (END - 3600), e.parent]);
    expect(mine("agent_start").at(-1)).toEqual([100, S]);
    const now = g.entities(END + 1).agents.find((a) => a.id === A)!;
    expect([now.ended, now.parent]).toEqual([null, S]);
    write(parent, [...launch, notice(60), notice(150)]);
    evs.push(...await g.step(END + 2));
    expect(mine("agent_end").map(([t]) => t)).toEqual([60, 150]);
    expect(g.entities(END + 2).agents.find((a) => a.id === A)!.ended).toBe(END - 3600 + 150);
  });

  it("an ended sub-agent's calls still open from before its end get their abandoned result there", async () => {
    // a parent that launches an async sub-agent and gets its `completed` notice; the sub-agent's own log has a call it never
    // got the result of (real-shaped records, as the harness writes them)
    const home = mkdtempSync(join(tmpdir(), "ended-")), proj = join(home, "projects", "p"), S = "11111111-2222-3333-4444-555555555555", A = "a0000000000000002";
    mkdirSync(join(proj, S, "subagents"), { recursive: true });
    const iso = (s: number) => new Date((END - 3600 + s) * 1000).toISOString();
    writeFileSync(join(proj, `${S}.jsonl`), [
      { type: "agent-name", agentName: "worker-a" },
      { type: "assistant", timestamp: iso(0), message: { content: [{ type: "tool_use", id: "toolu_launch", name: "Agent", input: { description: "d", prompt: "x", run_in_background: true } }] } },
      { type: "user", timestamp: iso(1), message: { content: [{ type: "tool_result", tool_use_id: "toolu_launch", content: `Async agent launched successfully.\nagentId: ${A}` }] } },
      { type: "user", timestamp: iso(60), message: { content: `<task-notification>\n<task-id>${A}</task-id>\n<tool-use-id>toolu_launch</tool-use-id>\n<status>completed</status>\n<summary>x</summary>\n</task-notification>` } },
    ].map((o) => JSON.stringify(o) + "\n").join(""));
    writeFileSync(join(proj, S, "subagents", `agent-${A}.jsonl`), [
      { type: "user", timestamp: iso(2), message: { content: "x" } },
      { type: "assistant", timestamp: iso(10), message: { content: [{ type: "tool_use", id: "toolu_open", name: "Bash", input: { command: "git status" } }] } },
    ].map((o) => JSON.stringify(o) + "\n").join(""));
    writeFileSync(join(proj, S, "subagents", `agent-${A}.meta.json`), JSON.stringify({ agentType: "general-purpose", description: "d", toolUseId: "toolu_launch" }));
    const g = new Gatherer({ configDirs: [home], stateDir: mkdtempSync(join(tmpdir(), "gatherer-")), since: 0, windowS: END });
    const evs = [...await g.step(END), ...await g.step(END + 1)];
    expect(evs.filter((e) => e.call === "toolu_open" && e.kind === "result").map((e) => [e.t, e.duration_s, e.outcome])).toEqual([[END - 3600 + 60, 50, "abandoned"]]);
    expect(g.entities(END + 1).agents.find((a) => a.id === A)!.open_calls).toEqual([]);
  });

  // A CALL READ AT THE END OF ONE STEP KEEPS ITS OPEN STATE TILL ITS RESULT (a release review: the cursor's prune, run at
  // each step's end, forgets an idle log's open calls, and at a catch-up of old logs every one is "idle" by its last
  // record, so a call read in one step had gone by its result in the next, and the result's message never came)
  it("a call read at the end of one step of a catch-up still gets its result's message in the next", async () => {
    const home = mkdtempSync(join(tmpdir(), "prune-")), proj = join(home, "projects", "p"), S = "11111111-2222-3333-4444-888888888888";
    mkdirSync(proj, { recursive: true });
    const iso = (s: number) => new Date((END - 30 * 24 * 3600 + s) * 1000).toISOString();   // (a month before the step's now)
    const line = (o: object) => JSON.stringify(o) + "\n";
    const head = line({ type: "agent-name", agentName: "worker-a" })
      + line({ type: "assistant", timestamp: iso(0), message: { content: [{ type: "tool_use", id: "toolu_watch", name: "Bash", input: { command: "command-bridge watch --lane worker-a" } }] } });
    const tail = line({ type: "user", timestamp: iso(5), message: { content: [{ type: "tool_result", tool_use_id: "toolu_watch", content: '{"count": 1, "turns": []}' }] } });
    writeFileSync(join(proj, `${S}.jsonl`), head + tail);
    // (the first step reads up to the call's line and stops: the result is the next step's)
    const g = new Gatherer({ configDirs: [home], stateDir: mkdtempSync(join(tmpdir(), "gatherer-")), since: 0, windowS: 60 * 24 * 3600, readBudget: Buffer.byteLength(head) });
    const evs = [...await g.step(END)];
    expect(g.caughtUp).toBe(false);
    for (let i = 0; !g.caughtUp && i < 5; i++) evs.push(...await g.step(END));
    expect(evs.filter((e) => e.kind === "result" && e.call === "toolu_watch").length).toBe(1);
    expect(evs.filter((e) => e.kind === "message" && e.agent === S).map((e) => [e.channel, e.t - (END - 30 * 24 * 3600)])).toEqual([["speech", 5]]);
  });

  // ...AND SO WHEN ITS END WAITED A STEP FOR ITS OWN LOG (a release review: read in pieces, the end drafted while the
  // sub-agent's log was half read is held back to the next step, and folded in only after that step's scan; the scan that
  // read the log through, the catch-up's last, never saw the end, and the call stayed open with no step left to close it)
  it("an end held back a step while its sub-agent's log is half read still closes the call it read through in the catch-up's last step", async () => {
    const home = mkdtempSync(join(tmpdir(), "held-")), proj = join(home, "projects", "p"), S = "11111111-2222-3333-4444-777777777777", A = "a0000000000000004";
    mkdirSync(join(proj, S, "subagents"), { recursive: true });
    const iso = (s: number) => new Date((END - 3600 + s) * 1000).toISOString();
    const lines = (recs: object[]) => recs.map((o) => JSON.stringify(o) + "\n").join("");
    const parent = lines([
      { type: "agent-name", agentName: "worker-a" },
      { type: "assistant", timestamp: iso(0), message: { content: [{ type: "tool_use", id: "toolu_launch", name: "Agent", input: { description: "d", prompt: "x", run_in_background: true } }] } },
      { type: "user", timestamp: iso(1), message: { content: [{ type: "tool_result", tool_use_id: "toolu_launch", content: `Async agent launched successfully.\nagentId: ${A}` }] } },
      { type: "user", timestamp: iso(60), message: { content: `<task-notification>\n<task-id>${A}</task-id>\n<tool-use-id>toolu_launch</tool-use-id>\n<status>completed</status>\n<summary>x</summary>\n</task-notification>` } },
    ]);
    writeFileSync(join(proj, `${S}.jsonl`), parent);
    // (the sub-agent's log: about 4 KB of its own turns, then the call it never got the result of)
    const filler = Array.from({ length: 40 }, (_, i) => ({ type: "user", timestamp: iso(2 + i), message: { content: "x".repeat(60) } }));
    const sub = lines([...filler, { type: "assistant", timestamp: iso(50), message: { content: [{ type: "tool_use", id: "toolu_open", name: "Bash", input: { command: "git status" } }] } }]);
    writeFileSync(join(proj, S, "subagents", `agent-${A}.jsonl`), sub);
    writeFileSync(join(proj, S, "subagents", `agent-${A}.meta.json`), JSON.stringify({ agentType: "general-purpose", description: "d", toolUseId: "toolu_launch" }));
    // (each step reads the parent whole and about half the sub-agent's log)
    const readBudget = Buffer.byteLength(parent) + Math.ceil(Buffer.byteLength(sub) / 2);
    const g = new Gatherer({ configDirs: [home], stateDir: mkdtempSync(join(tmpdir(), "gatherer-")), since: 0, windowS: END, readBudget });
    const first = await g.step(END);
    // (the end is held: the sub-agent's log half read, its end not yet on the stream)
    expect([g.caughtUp, first.some((e) => e.agent === A && e.kind === "agent_end")]).toEqual([false, false]);
    const second = await g.step(END);
    expect(g.caughtUp).toBe(true);
    expect([...first, ...second].filter((e) => e.call === "toolu_open" && e.kind === "result").map((e) => [e.t, e.outcome])).toEqual([[END - 3600 + 60, "abandoned"]]);
    expect(g.entities(END).agents.find((a) => a.id === A)!.open_calls).toEqual([]);
  });
});

describe("a shell call's file (`ran`, for TNI's contract path: JJ, a repo's commands on its floor)", () => {
  const dir = mkdtempSync(join(tmpdir(), "ran-")).replaceAll("\\", "/");
  mkdirSync(join(dir, "scripts"));
  writeFileSync(join(dir, "scripts", "sync.py"), "");
  const callOf = (command: string, cwd: string | undefined = dir) => {
    const st = named(newLogState("S"), "lead");
    st.started = true;
    const t = new Date((END - 100) * 1000).toISOString();
    return noUsage(st, JSON.stringify({ type: "assistant", timestamp: t, cwd, message: { content: [{ type: "tool_use", id: "toolu_r", name: "Bash", input: { command } }] } })).find((e) => e.kind === "call")!;
  };
  it("a script by its whole path, and from the record's own folder", () => {
    expect(callOf(`python ${dir}/scripts/sync.py run`).ran).toBe(`${dir}/scripts/sync.py`);
    expect(callOf("python scripts/sync.py run").ran).toBe(`${dir}/scripts/sync.py`);
  });
  it("none for a script that isn't there, or a command on the path", () => {
    expect(callOf("python scripts/missing.py").ran).toBeUndefined();
    expect(callOf("git status").ran).toBeUndefined();
  });
  it("none for Command Bridge's shim, whose watch station is where a lead listens", () => {
    writeFileSync(join(dir, "command-bridge.cmd"), "");
    expect(callOf(`${dir}/command-bridge.cmd watch`).ran).toBeUndefined();
  });
});

describe("a message isn't a wait for what it says (spec 005, stage 4's paired run, 'the contract wrong' 3)", () => {
  // Seq 97930: a `command-bridge brief` whose text had the word in it was `waits: other`, so the stream said idle
  // five seconds later with that call open, working when its result came
  const callOf = (command: string) => {
    const st = named(newLogState("S"), "lead");
    st.started = true;
    const t = new Date((END - 100) * 1000).toISOString();
    return noUsage(st, JSON.stringify({ type: "assistant", timestamp: t, message: { content: [{ type: "tool_use", id: "toolu_b", name: "Bash", input: { command } }] } })).find((e) => e.kind === "call")!;
  };
  it("a brief or a mailbox send saying wait or watch doesn't only wait", () => {
    expect(callOf('command-bridge brief --lane magnus "[from a] I will wait for the watch to end"').waits).toBeUndefined();
    expect(callOf('agent-mail send --to a:b --body "please wait"').waits).toBeUndefined();
  });
  it("what does only wait still does", () => {
    expect(callOf("command-bridge watch --lane a").waits).toBe("person");
    expect(callOf("python feed_watch.py watch").waits).toBe("other");
    expect(callOf("agent-mail watch").waits).toBe("agent");
  });
});

describe("a sub-agent's end is not its background job's (spec 005, stage 4's paired run, 'the contract wrong' 1)", () => {
  // two sub-agents each ended their turn with a job running; the stream ended each job
  // `abandoned` at the sub-agent's end, and both were still running when checked. FR3: a job's end is its real end
  const JOB = "toolu_job", OPEN = "toolu_plain";
  const build = (finished: boolean) => {
    const home = mkdtempSync(join(tmpdir(), "subjob-end-")), proj = join(home, "projects", "p"), S = "11111111-2222-3333-4444-777777777777", A = "a0000000000000004";
    mkdirSync(join(proj, S, "subagents"), { recursive: true });
    const iso = (s: number) => new Date((END - 3600 + s) * 1000).toISOString();
    const notice = { type: "user", timestamp: iso(60), message: { content: `<task-notification>\n<task-id>${A}</task-id>\n<tool-use-id>toolu_launch</tool-use-id>\n<status>completed</status>\n<summary>x</summary>\n</task-notification>` } };
    const parent = (more: object[] = []) => writeFileSync(join(proj, `${S}.jsonl`), [
      { type: "agent-name", agentName: "worker-a" },
      { type: "assistant", timestamp: iso(0), message: { content: [{ type: "tool_use", id: "toolu_launch", name: "Agent", input: { description: "d", prompt: "x", run_in_background: true } }] } },
      { type: "user", timestamp: iso(1), message: { content: [{ type: "tool_result", tool_use_id: "toolu_launch", content: `Async agent launched successfully.\nagentId: ${A}` }] } },
      ...(finished ? [] : [notice]), ...more,
    ].map((o) => JSON.stringify(o) + "\n").join(""));
    parent();
    writeFileSync(join(proj, S, "subagents", `agent-${A}.jsonl`), [
      { type: "user", timestamp: iso(2), message: { content: "x" } },
      { type: "assistant", timestamp: iso(10), message: { content: [{ type: "tool_use", id: JOB, name: "Bash", input: { command: "python long.py", run_in_background: true } }] } },
      { type: "user", timestamp: iso(11), message: { content: [{ type: "tool_result", tool_use_id: JOB, content: "Command running in background with ID: bjob1. Output is being written to: f" }] } },
      { type: "assistant", timestamp: iso(20), message: { content: [{ type: "tool_use", id: OPEN, name: "Bash", input: { command: "git status" } }] } },
    ].map((o) => JSON.stringify(o) + "\n").join(""));
    writeFileSync(join(proj, S, "subagents", `agent-${A}.meta.json`), JSON.stringify({ agentType: "general-purpose", description: "d", toolUseId: "toolu_launch", ...(finished ? { finished: true } : {}) }));
    const queued = (s: number) => ({ type: "queue-operation", operation: "enqueue", timestamp: iso(s), sessionId: S, content: `<task-notification>\n<task-id>bjob1</task-id>\n<tool-use-id>${JOB}</tool-use-id>\n<status>completed</status>\n<summary>x</summary>\n</task-notification>` });
    return { home, A, parent, queued, base: END - 3600 };
  };
  for (const [how, finished] of [["its parent's notice", false], ["its meta's `finished`", true]] as const) {
    it(`ended by ${how}: the running job isn't abandoned, a plain open call still is, and the job ends at its own record`, async () => {
      const { home, parent, queued, base } = build(finished);
      const g = new Gatherer({ configDirs: [home], stateDir: mkdtempSync(join(tmpdir(), "gatherer-")), since: 0, windowS: END });
      const evs = [...await g.step(END), ...await g.step(END + 1)];
      const of = (call: string) => evs.filter((e) => e.kind === "result" && e.call === call && e.job !== "started").map((e) => [e.job ?? null, e.outcome ?? null]);
      expect(of(JOB)).toEqual([]);
      expect(of(OPEN).map(([, o]) => o)).toEqual(["abandoned"]);
      parent([queued(300)]);
      evs.push(...await g.step(END + 2));
      expect(of(JOB)).toEqual([["ended", "ok"]]);
      expect(evs.find((e) => e.kind === "result" && e.call === JOB && e.job === "ended")!.t).toBe(base + 300);
    });
  }
});

describe("a sub-agent's background job ends at its session's queue record (TNI's stage 4 live)", () => {
  // the parent's log and its sub-agent's (tests/fixtures/subjob-logs). The sub-agent's
  // `git archive` job, br05ibl6h, failed at 12:50:53.083. The harness recorded that only in the session's queue then; the
  // sub-agent's own copy, an attachment stamped 12:50:53.083, was written at the hand-over, after its 12:53:38.919 record.
  // Live, the gatherer kept the job running those 165 s (the stream appended its end after a later call)
  const SRC = join(REPO, "tests", "fixtures", "subjob-logs", "projects", "p1"), PARENT = "a2c5fad5-794c-46e8-836c-a0336fe7b814";
  const SJ = "a361e4178d4b3e552", CALL = "toolu_01W2DG5fATyjo2Td7O4diqjr", ENDED = at("2020-03-01T12:50:53.083Z");
  const parentLines = readFileSync(join(SRC, `${PARENT}.jsonl`), "utf8").split("\n").filter(Boolean);
  const subLines = readFileSync(join(SRC, PARENT, "subagents", `agent-${SJ}.jsonl`), "utf8").split("\n").filter(Boolean);
  const upTo = (lines: string[], needle: string) => lines.slice(0, lines.findIndex((l) => l.includes(needle)) + 1);
  const home = () => {
    const h = mkdtempSync(join(tmpdir(), "subjob-")), sub = join(h, "projects", "p1", PARENT, "subagents");
    mkdirSync(sub, { recursive: true });
    copyFileSync(join(SRC, PARENT, "subagents", `agent-${SJ}.meta.json`), join(sub, `agent-${SJ}.meta.json`));
    const write = (parent: string[], own: string[]) => {
      writeFileSync(join(h, "projects", "p1", `${PARENT}.jsonl`), parent.join("\n") + "\n");
      writeFileSync(join(sub, `agent-${SJ}.jsonl`), own.join("\n") + "\n");
    };
    return { h, write };
  };
  const ends = (evs: GenericEvent[]) => evs.filter((e) => e.kind === "result" && e.call === CALL && e.job !== "started").map((e) => [e.agent, e.job, e.t, e.duration_s ?? null, e.outcome ?? null]);

  it("written in the order the harness wrote it: the job ends when the queue record is read, and its hand-over is no second end", async () => {
    const { h, write } = home(), stateDir = mkdtempSync(join(tmpdir(), "gatherer-"));
    // first, the job's receipt read, nine minutes before its end
    write(parentLines.slice(0, parentLines.findIndex((l) => l.includes("br05ibl6h"))), upTo(subLines, "12:41:57.634Z"));
    const g = new Gatherer({ configDirs: [h], stateDir, since: 0, windowS: END });
    const evs = [...await g.step(at("2020-03-01T12:41:59Z"))];
    expect(ends(evs)).toEqual([]);
    // then the queue record is in the session's log; the sub-agent's log has its 12:50:51.785 result and nothing after
    write(upTo(parentLines, "br05ibl6h"), upTo(subLines, "12:50:51.785Z"));
    evs.push(...await g.step(at("2020-03-01T12:50:54Z")));
    // 536.721 s from the call at 12:41:56.362; `failed`, so `error`
    expect(ends(evs)).toEqual([[SJ, "ended", ENDED, 536.721, "error"]]);
    expect(g.entities(at("2020-03-01T12:50:54Z")).agents.find((a) => a.id === SJ)!.open_calls.map((c) => c.call)).toEqual(["toolu_010GM207NN6rL1HUDFfH3ubF"]);
    // last, the rest, the hand-over among it
    write(parentLines, subLines);
    evs.push(...await g.step(at("2020-03-01T12:53:40Z")));
    expect(ends(evs)).toEqual([[SJ, "ended", ENDED, 536.721, "error"], [SJ, "handed", ENDED, null, null]]);
    expect(evs.filter((e) => e.agent === PARENT && e.call === CALL)).toEqual([]);
    // a start reads it all again: nothing appended twice
    const again = await new Gatherer({ configDirs: [h], stateDir, since: 0, windowS: END }).step(at("2020-03-01T12:53:41Z"));
    expect(again.filter((e) => e.call === CALL)).toEqual([]);
  });

  it("a restart between the queue record and the hand-over: still one end, then the hand-over", async () => {
    // a start reads the session's log again before its sub-agents': the queue record went to the sub-agent's pre-restart
    // state, already ended, so its fresh state ended the job a second time at the hand-over (seq 29, then 31)
    const { h, write } = home(), stateDir = mkdtempSync(join(tmpdir(), "gatherer-"));
    write(parentLines.slice(0, parentLines.findIndex((l) => l.includes("br05ibl6h"))), upTo(subLines, "12:41:57.634Z"));
    const evs = [...await new Gatherer({ configDirs: [h], stateDir, since: 0, windowS: END }).step(at("2020-03-01T12:41:59Z"))];
    write(upTo(parentLines, "br05ibl6h"), upTo(subLines, "12:50:51.785Z"));
    const g = new Gatherer({ configDirs: [h], stateDir, since: 0, windowS: END });
    evs.push(...await g.step(at("2020-03-01T12:50:54Z")));
    const again = new Gatherer({ configDirs: [h], stateDir, since: 0, windowS: END });
    evs.push(...await again.step(at("2020-03-01T12:50:55Z")));
    write(parentLines, subLines);
    evs.push(...await again.step(at("2020-03-01T12:53:40Z")));
    expect(ends(evs)).toEqual([[SJ, "ended", ENDED, 536.721, "error"], [SJ, "handed", ENDED, null, null]]);
  });

  it("a restart whose window starts between the receipt and the queue record: one end", async () => {
    // the sub-agent's log padded past 64 KB, so the start's read of it begins after the receipt: its fresh state never has
    // the call. The queued end, already in the stream, waited for that receipt for good, and the hand-over ended the job a
    // second time (duration null)
    const i = subLines.findIndex((l) => l.includes("12:41:57.724Z"));
    const pad = Array.from({ length: 300 }, (_, k) => JSON.stringify({ type: "system", subtype: "verifier-pad", timestamp: new Date(at("2020-03-01T12:45:09Z") * 1000 + k * 200).toISOString(), pad: "x".repeat(1000) }));
    const padded = [...subLines.slice(0, i + 1), ...pad, ...subLines.slice(i + 1)];
    const { h, write } = home(), stateDir = mkdtempSync(join(tmpdir(), "gatherer-"));
    const before = parentLines.slice(0, parentLines.findIndex((l) => l.includes("br05ibl6h")));
    write(before, upTo(padded, "12:41:57.634Z"));
    const g = new Gatherer({ configDirs: [h], stateDir, since: 0, windowS: END });
    const evs = [...await g.step(at("2020-03-01T12:41:59Z"))];
    write(upTo(parentLines, "br05ibl6h"), upTo(padded, "12:50:51.785Z"));
    evs.push(...await g.step(at("2020-03-01T12:50:54Z")));
    const g2 = new Gatherer({ configDirs: [h], stateDir, since: at("2020-03-01T12:45:59Z"), windowS: END });
    for (let k = 0; k < 5; k++) evs.push(...await g2.step(at("2020-03-01T12:50:55Z") + k));
    expect(g2.caughtUp).toBe(true);
    // nothing left waiting for a receipt the fresh state will never read
    expect((g2 as unknown as { queued: Map<string, unknown> }).queued.size).toBe(0);
    write(parentLines, padded);
    evs.push(...await g2.step(at("2020-03-01T12:53:40Z")));
    expect(ends(evs)).toEqual([[SJ, "ended", ENDED, 536.721, "error"], [SJ, "handed", ENDED, null, null]]);
  });

  it("a queue record read after the sub-agent's log has passed its hand-over is dropped: the hand-over's end stands, once", async () => {
    const { h, write } = home(), before = parentLines.slice(0, parentLines.findIndex((l) => l.includes("br05ibl6h")));
    write(before, subLines);
    const g = new Gatherer({ configDirs: [h], stateDir: mkdtempSync(join(tmpdir(), "gatherer-")), since: 0, windowS: END });
    const evs = [...await g.step(at("2020-03-01T12:53:40Z"))];
    write(parentLines, subLines);
    evs.push(...await g.step(at("2020-03-01T12:53:41Z")));
    expect(ends(evs)).toEqual([[SJ, "ended", ENDED, 536.721, "error"], [SJ, "handed", ENDED, null, null]]);
    expect(evs.filter((e) => e.agent === PARENT && e.call === CALL)).toEqual([]);
  });

  it("read in one pass, the session's log before its sub-agent's: the same one end, then the hand-over", async () => {
    const { h, write } = home();
    write(parentLines, subLines);
    const evs = await new Gatherer({ configDirs: [h], stateDir: mkdtempSync(join(tmpdir(), "gatherer-")), since: 0, windowS: END }).step(END);
    expect(ends(evs)).toEqual([[SJ, "ended", ENDED, 536.721, "error"], [SJ, "handed", ENDED, null, null]]);
  });
});

// A DIALOG READ OFF A QUIET PANE'S SCREEN (src/server/dialog.ts) reaches the stream through the step's herdr word: a state
// event, waiting for a person, though no call of its own is open; and back when the dialog is gone
describe("a dialog on a pane, through the gatherer's step", () => {
  it("herdr's idle leaves it as it was; the dialog's word makes it wait for a person; idle again undoes it", async () => {
    const g = new Gatherer({ configDirs: [FIX], stateDir: mkdtempSync(join(tmpdir(), "gatherer-")), since: 0, windowS: END });
    const waits = (evs: GenericEvent[]) => evs.filter((e) => e.kind === "state" && e.state === "waiting_person").length;
    const back = (evs: GenericEvent[]) => evs.filter((e) => e.kind === "state" && e.state !== "waiting_person").length;
    await g.step(END, { "worker-a": "idle" });   // (the fixture's own history, its own waits among it)
    expect(waits(await g.step(END + 1, { "worker-a": "idle" }))).toBe(0);
    expect(waits(await g.step(END + 1.5, { "worker-a": DIALOG }))).toBe(1);
    expect(back(await g.step(END + 2, { "worker-a": "idle" }))).toBe(1);
  });
});

describe("the contract additions stage 4 needs (spec 005 AC14: G1 terminals, G2 usage, G3 ?totals=0)", () => {
  it("G1: the terminals holding a running agent, from a herdr stand-in: in the snapshot, and an event when the set changes", async () => {
    const state = mkdtempSync(join(tmpdir(), "gatherer-")), opts = { configDirs: [FIX], stateDir: state, since: 0, windowS: END };
    const g = new Gatherer(opts);
    const terminals = (evs: GenericEvent[]) => evs.filter((e) => e.kind === "terminals").map((e) => e.names);
    // a pane whose agent is off holds none running; the names sorted
    expect(terminals(await g.step(END, { "worker-b": "working", "worker-a": "idle", "worker-z": "off" }))).toEqual([["worker-a", "worker-b"]]);
    expect(g.entities(END).terminals).toEqual(["worker-a", "worker-b"]);
    expect(terminals(await g.step(END + 1, { "worker-a": "blocked", "worker-b": "done" }))).toEqual([]);         // the same set: no event
    expect(terminals(await g.step(END + 2, { "worker-a": "idle" }))).toEqual([["worker-a"]]);
    expect(terminals(await g.step(END + 3, null))).toEqual([null]);                                                  // herdr unread
    expect(g.entities(END + 3).terminals).toBeNull();
    // the event carries no agent, and validates
    const ev = readdirSync(join(state, "events")).flatMap((n) => readFileSync(join(state, "events", n), "utf8").split("\n").filter(Boolean)).map((l) => JSON.parse(l))
      .find((e) => e.kind === "terminals");
    expect(Object.keys(ev).sort()).toEqual(["harness", "kind", "names", "rules", "schema", "seq", "t"]);
    expect(check(SCHEMA, SCHEMA, ev)).toEqual([]);
    // a restart keeps the last word the stream gave
    expect((await (async () => { const h = new Gatherer(opts); return h.entities(END + 4).terminals; })())).toBeNull();
    const h = new Gatherer(opts);
    await h.step(END + 5, { "worker-c": "working" });
    expect(new Gatherer(opts).entities(END + 6).terminals).toEqual(["worker-c"]);
  });

  // spec 004's recorded-line shapes (tests/life-bars.test.ts): an assistant message's usage, a compaction's metadata
  const NOW4 = 1582957959, iso = (t: number) => new Date(t * 1000).toISOString();
  const said = (t: number, model: string, input: number, read: number, created: number) => JSON.stringify({ type: "assistant", timestamp: iso(t),
    message: { model, role: "assistant", content: [{ type: "text", text: "ok" }], usage: { input_tokens: input, cache_creation_input_tokens: created, cache_read_input_tokens: read, output_tokens: 700 } } });
  const compacted = (t: number, trigger: "auto" | "manual", pre: number, post: number) => JSON.stringify({ type: "system", subtype: "compact_boundary", timestamp: iso(t),
    compactMetadata: { trigger, preTokens: pre, postTokens: post, cumulativeDroppedTokens: pre - post, durationMs: 60000 } });

  it("G2: a main session's usage once per change, never a sub-agent's or the harness's own; a compaction's tokens", () => {
    const st = named(newLogState("S"), "vega");
    const usage = (l: string) => adaptLine(st, l).filter((e) => e.kind === "usage").map((e) => [e.used, e.model]);
    expect(usage(said(NOW4 - 30, "claude-opus-5-5", 3, 120000, 2000))).toEqual([[122003, "claude-opus-5-5"]]);   // 3 + 120000 + 2000, by hand
    expect(usage(said(NOW4 - 29, "claude-opus-5-5", 3, 120000, 2000))).toEqual([]);                             // a second record of it
    expect(usage(said(NOW4 - 28, "<synthetic>", 0, 0, 0))).toEqual([]);
    expect(usage(said(NOW4 - 10, "claude-opus-5-5", 1, 130000, 450))).toEqual([[130451, "claude-opus-5-5"]]);
    expect(adaptLine(st, compacted(NOW4 - 5, "auto", 901002, 15399)).filter((e) => e.kind === "compact").map((e) => [e.trigger, e.pre, e.post])).toEqual([["auto", 901002, 15399]]);
    const sub = newLogState("a0000000000000001", { parent: "S" });
    expect(adaptLine(sub, said(NOW4 - 3, "claude-opus-5-5", 1, 2, 3)).filter((e) => e.kind === "usage")).toEqual([]);
  });

  // EVERY MESSAGE'S SPEND, ONCE, FOR THE OVERLAYS' ONE ATTRIBUTION (JJ, the overlay Decision:
  // "let us begin implementation of eight"): each assistant message's token split and model, by its message id, the first
  // time it is read (a streamed message repeats its usage on every record), a sub-agent's too; and each call names the
  // message it was made in, so a message's cost can land on its calls. Counts and ids only, never text
  const spoke = (t: number, msg: string, model: string, u: Record<string, unknown>, calls: string[] = []) => JSON.stringify({ type: "assistant", timestamp: iso(t),
    message: { id: msg, model, role: "assistant", usage: u,
               content: calls.length ? calls.map((id) => ({ type: "tool_use", id, name: "Read", input: { file_path: "D:/x/a.ts" } })) : [{ type: "text", text: "ok" }] } });
  const U = { input_tokens: 3, output_tokens: 700, cache_read_input_tokens: 120000, cache_creation_input_tokens: 2000, cache_creation: { ephemeral_1h_input_tokens: 1500, ephemeral_5m_input_tokens: 500 } };
  const spends = (es: ReturnType<typeof adaptLine>) => es.filter((e) => e.kind === "spend").map((e) => [e.msg, e.model, e.tokens]);
  it("spend: a message's tokens once by its id, its calls naming it, a no-tool message's and a sub-agent's too", () => {
    const st = named(newLogState("S"), "vega");
    const tokens = { input: 3, output: 700, cache_read: 120000, cache_write_5m: 500, cache_write_1h: 1500 };
    const first = adaptLine(st, spoke(NOW4 - 30, "msg_1", "claude-opus-5-5", U, ["toolu_a"]));
    expect(spends(first)).toEqual([["msg_1", "claude-opus-5-5", tokens]]);
    expect(first.filter((e) => e.kind === "call").map((e) => [e.call, e.msg])).toEqual([["toolu_a", "msg_1"]]);
    // (the same message's next record, carrying its second call: no second spend, and the call names it)
    const second = adaptLine(st, spoke(NOW4 - 29, "msg_1", "claude-opus-5-5", U, ["toolu_b"]));
    expect(spends(second)).toEqual([]);
    expect(second.filter((e) => e.kind === "call").map((e) => [e.call, e.msg])).toEqual([["toolu_b", "msg_1"]]);
    // a message with no tool call still spends (its cost is carried to the agent's next call by the attribution)
    expect(spends(adaptLine(st, spoke(NOW4 - 20, "msg_2", "claude-opus-5-5", U)))).toEqual([["msg_2", "claude-opus-5-5", tokens]]);
    // a sub-agent's message spends too (its own entity's; the context reading leaves sub-agents out, the bill doesn't)
    const sub = newLogState("a0000000000000001", { parent: "S" });
    expect(spends(adaptLine(sub, spoke(NOW4 - 10, "msg_3", "claude-sonnet-5-5", U)))).toEqual([["msg_3", "claude-sonnet-5-5", tokens]]);
    // the harness's own synthetic messages cost nothing; a 5 min write with no split in the log is all 5 min
    expect(spends(adaptLine(st, spoke(NOW4 - 5, "msg_4", "<synthetic>", U)))).toEqual([]);
    const flat = { input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 4 };
    expect(spends(adaptLine(st, spoke(NOW4 - 4, "msg_5", "claude-opus-5-5", flat))))
      .toEqual([["msg_5", "claude-opus-5-5", { input: 1, output: 2, cache_read: 3, cache_write_5m: 4, cache_write_1h: 0 }]]);
  });

  // WHERE A LOOK LANDS (the overlay-8 placement gaps: reads of a job's output, shell looks at a repo's file, a
  // Grep of one file, all with no station)
  it("placement: a look at a job's output is its launch's; a shell look or a Grep at a file reads it; a folder or a pattern doesn't", () => {
    const dir = mkdtempSync(join(tmpdir(), "looks-")), file = join(dir, "a.ts").replaceAll("\\", "/");
    writeFileSync(file, "x");
    const st = named(newLogState("S"), "lead");
    st.started = true;
    const t = (s: number) => new Date((END - 100 + s) * 1000).toISOString();
    const use = (s: number, id: string, name: string, input: Record<string, unknown>) =>
      noUsage(st, JSON.stringify({ type: "assistant", timestamp: t(s), cwd: dir, message: { content: [{ type: "tool_use", id, name, input }] } })).filter((e) => e.kind === "call")[0];
    use(0, "toolu_w", "Bash", { command: "command-bridge watch --lane x", run_in_background: true });
    noUsage(st, JSON.stringify({ type: "user", timestamp: t(1), message: { content: [{ type: "tool_result", tool_use_id: "toolu_w", content: "Command running in background with ID: bw1. Output is being written to: f" }] } }));
    // (its output read, with the Read tool or a cat, after the job ended too)
    expect(use(30, "toolu_r", "Read", { file_path: "C:\\tmp\\S\\tasks\\bw1.output" }).output_of).toBe("toolu_w");
    expect(use(31, "toolu_c", "Bash", { command: 'cat "C:/tmp/S/tasks/bw1.output" | cut -c1-400' }).output_of).toBe("toolu_w");
    // (another job's, one this log never launched: none)
    expect(use(32, "toolu_o", "Read", { file_path: "C:/tmp/S/tasks/bzz.output" }).output_of).toBeUndefined();
    // a shell look at a file, after a cd, or by its whole path: a read of it
    const g = use(33, "toolu_g", "Bash", { command: `cd ${dir}; grep -n "pattern" a.ts | head` });
    expect([g.path?.replaceAll("\\", "/"), g.op]).toEqual([file, "read"]);
    expect(use(34, "toolu_s", "PowerShell", { command: `sed -n 1,30p ${file}` }).path?.replaceAll("\\", "/")).toBe(file);
    expect(use(35, "toolu_gr", "Grep", { pattern: "x", path: file }).path?.replaceAll("\\", "/")).toBe(file);
    // a folder, a missing file, a command that runs something: as before
    expect(use(36, "toolu_d", "Grep", { pattern: "x", path: dir }).path).toBeNull();
    expect(use(37, "toolu_m", "Bash", { command: "grep x nothere.ts" }).path).toBeNull();
    const run = use(38, "toolu_x", "Bash", { command: `git status; cat ${file}` });
    expect([run.path, run.cmd]).toEqual([null, "git"]);
  });

  it("G2: each entity's context equals spec 004's reading (the reader's) on the same lines", () => {
    const cases: string[][] = [
      [said(NOW4 - 30, "claude-opus-5-5", 3, 120000, 2000), said(NOW4 - 10, "claude-opus-5-5", 1, 130000, 450)],
      [said(NOW4 - 30, "claude-opus-5-5", 2, 900000, 1000), compacted(NOW4 - 5, "manual", 901002, 15399)],
      [said(NOW4 - 30, "claude-opus-5-5", 2, 900000, 1000), compacted(NOW4 - 5, "manual", 901002, 15399), said(NOW4 - 2, "claude-opus-5-5", 2, 0, 18000)],
      [said(NOW4 - 30, "claude-sonnet-5", 5, 50000, 100), said(NOW4 - 20, "<synthetic>", 0, 0, 0)],
    ];
    for (const lines of cases) {
      const s = newSession("/logs/vega.jsonl");
      readLine(s, JSON.stringify({ type: "agent-name", agentName: "vega" }), NOW4);
      for (const l of lines) readLine(s, l, NOW4);
      const fold = new Fold(1e12), st = named(newLogState("S"), "vega");
      for (const l of lines) for (const d of adaptLine(st, l)) fold.apply(d);
      const e = fold.doc(0, NOW4, null).agents.find((a) => a.id === "S")!;
      expect([e.context?.used, e.context?.model]).toEqual([s.context?.used, s.context?.model]);
    }
  });

  it("G3: during a start's rebuild the snapshot without totals answers at once, while the full one is still the marker", async () => {
    const state = mkdtempSync(join(tmpdir(), "gatherer-")), opts = { configDirs: [FIX], stateDir: state, since: 0, windowS: END };
    await new Gatherer(opts).step(END);
    const g = new Gatherer({ ...opts, readBudget: 50_000 });
    await g.step(END);
    expect(g.caughtUp).toBe(false);
    expect(g.publication(END).ready).toBe(false);
    const lite = g.entitiesNoTotals(END);
    expect(check(SCHEMA, SCHEMA.$defs.entitiesNoTotals, lite)).toEqual([]);
    expect(check(SCHEMA, SCHEMA, lite)).toEqual([]);
    expect(lite.agents.length).toBe(g.entities(END).agents.length);     // every entity the kept stream gives, at once
    expect(lite.agents.some((a) => "files" in a || "commands" in a || "commits" in a || "last_commit" in a)).toBe(false);
    expect(lite.agents.find((a) => a.id === LEAD)).toMatchObject({ name: "worker-a", parent: null });
  });
});

describe("the latest run's fields when the stream's order isn't time order (spec 005 gaps-2)", () => {
  it("history read after newer events (a start with the cursor lost) leaves every command's last_in/out_* the newest run's", async () => {
    // a gatherer that began mid-window holds the lead's newer events; the next start, its cursor lost, reads the history
    // before them and appends it after: older runs come later in the stream than newer ones
    const state = mkdtempSync(join(tmpdir(), "gatherer-")), mid = at("2020-02-01T07:05:33Z");
    await new Gatherer({ configDirs: [FIX], stateDir: state, since: mid, windowS: END }).step(END);
    rmSync(join(state, "gatherer-cursor.jsonl"));
    const g = new Gatherer({ configDirs: [FIX], stateDir: state, since: 0, windowS: END });
    await g.step(END);
    const golden = JSON.parse(readFileSync(join(FIX, "fleet-totals.json"), "utf8"));
    const doc = g.entities(END), lead = doc.agents.find((a) => a.id === LEAD)!;
    expect(lead.commands).toEqual(golden[LEAD].commands);
    // and folded again from that stream at the next start, the same
    // (a start rebuilds the totals from the logs in its first steps)
    const restarted = new Gatherer({ configDirs: [FIX], stateDir: state, since: 0, windowS: END });
    for (let i = 0; !restarted.caughtUp && i < 20; i++) await restarted.step(END);
    const again = restarted.entities(END).agents.find((a) => a.id === LEAD)!;
    expect(again.commands).toEqual(golden[LEAD].commands);
  });
});

describe("the totals: what Command Bridge's fleet.py counts, per agent and sub-agent (AC3)", () => {
  const golden = JSON.parse(readFileSync(join(FIX, "fleet-totals.json"), "utf8")) as Record<string, { files: object; commands: object }>;

  it("every file and command record equals fleet.py's _read_claude_session on the same logs, a parent's with its sub-agents'", async () => {
    const { doc } = await fixture;
    const got = Object.fromEntries(Object.keys(golden).map((id) => {
      const e = doc.agents.find((a) => a.id === id);
      return [id, e && { files: e.files, commands: e.commands, commits: e.commits, last_commit: e.last_commit, commit_dirs: e.commit_dirs }];
    }));
    expect(got).toEqual(golden);
    // the fixture exercises it: the lead's totals hold its sub-agents' files and commands, nested ones included
    expect(Object.keys(golden[LEAD].files).length).toBeGreaterThan(Object.keys(golden[OUTER].files).length);
    expect(Object.keys(golden[OUTER].commands).length).toBeGreaterThan(0);
  });

  it("over a window: totals count only the calls of the last window_s, as fleet.py read with `since` at its start (FR2)", async () => {
    const cut = JSON.parse(readFileSync(join(FIX, "fleet-totals-window.json"), "utf8")) as { since: string; totals: Record<string, { files: object; commands: object }> };
    const { doc } = await run(undefined, END - at(cut.since));
    expect(doc.window_s).toBe(END - at(cut.since));
    const got = Object.fromEntries(Object.keys(cut.totals).map((id) => { const e = doc.agents.find((a) => a.id === id); return [id, e && { files: e.files, commands: e.commands, commits: e.commits, last_commit: e.last_commit, commit_dirs: e.commit_dirs }]; }));
    expect(got).toEqual(cut.totals);
    // the cut falls inside the lead's window: some of its calls are in, some out
    expect(Object.keys(cut.totals[LEAD].files).length).toBeLessThan(Object.keys(JSON.parse(readFileSync(join(FIX, "fleet-totals.json"), "utf8"))[LEAD].files).length);
    expect(Object.keys(cut.totals[LEAD].files).length).toBeGreaterThan(0);
  });

  it("fleet.py's merge ties: a sub-agent's touch at the same moment owns the file's last op, and its run the command's last fields", () => {
    const f = (o: Partial<FileTotal>): FileTotal => ({ read: 0, edit: 0, write: 0, t: 0, chars: 0, last_op: null, ...o });
    const merged = mergeActivity(
      { files: { a: f({ read: 1, t: 100, last_op: "read" }), b: f({ read: 1, t: 100, last_op: "read" }), c: f({ read: 1, t: 100, last_op: "read" }) },
        commands: { "git status": { cmd: "git", sub: "status", n: 1, t: 100, in_chars: 10, out_chars: 5, last_in_t: 100, last_in_chars: 10, last_out_t: 101, last_out_chars: 5 } } },
      { files: { a: f({ edit: 1, t: 100, chars: 7, last_op: "edit" }), b: f({ edit: 1, t: 99, last_op: "edit" }), c: f({ write: 1, t: 100, last_op: null }) },
        commands: { "git status": { cmd: "git", sub: "status", n: 2, t: 100, in_chars: 20, out_chars: 0, last_in_t: 100, last_in_chars: 9, last_out_chars: 0 } } });
    // worked by fleet.py's rules: `r.t >= mine.t` takes the sub-agent's last op (or keeps its own when the sub-agent has none);
    // `last_in_t >= ` copies the sub-agent's last fields, only those it has
    expect(merged).toEqual({
      files: { a: f({ read: 1, edit: 1, t: 100, chars: 7, last_op: "edit" }), b: f({ read: 1, edit: 1, t: 100, last_op: "read" }),
               c: f({ read: 1, write: 1, t: 100, last_op: "read" }) },
      commands: { "git status": { cmd: "git", sub: "status", n: 3, t: 100, in_chars: 30, out_chars: 5, last_in_t: 100, last_in_chars: 9, last_out_t: 101, last_out_chars: 0 } },
    });
  });

  it("characters are counted as Python counts them: an emoji is one", () => {
    const st = newLogState("s");
    const call = adaptLine(st, JSON.stringify({ type: "assistant", timestamp: "2020-02-01T07:00:02.477Z",
      message: { content: [{ type: "tool_use", id: "toolu_e", name: "Write", input: { file_path: "D:/a/b.md", content: "ok 👍" } }] } })).find((e) => e.kind === "call");
    expect([call?.chars, call?.path]).toEqual([4, "D:\\a\\b.md"]);
  });
});

/** Every key in a value, but the keys of the totals' maps (a path or a command is data, not a field). */
function keysOf(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) for (const x of v) keysOf(x, out);
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { out.push(k); if (k !== "files" && k !== "commands") keysOf(x, out); }
  return out;
}
/** The fixed values the contract defines: every const and enum in the schema. */
function fixedValues(s: unknown, out: unknown[] = []): unknown[] {
  if (Array.isArray(s)) for (const x of s) fixedValues(x, out);
  else if (s && typeof s === "object") for (const [k, x] of Object.entries(s)) { if (k === "const") out.push(x); else if (k === "enum") out.push(...(x as unknown[])); else fixedValues(x, out); }
  return out;
}
/** Every description and title in the schema: the contract's own words. */
function descriptions(s: unknown, out: string[] = []): string[] {
  if (Array.isArray(s)) for (const x of s) descriptions(x, out);
  else if (s && typeof s === "object") for (const [k, x] of Object.entries(s)) { if ((k === "description" || k === "title") && typeof x === "string") out.push(x); else descriptions(x, out); }
  return out;
}
const CONSUMER = /lane|lead|liaison|voice|station|floor|world|fleet|bridge/i;

describe("the contract: neutral, versioned, described by the shipped schema (AC1b)", () => {
  it("every event and the entities document validate against schema/gatherer.schema.json and carry `schema`", async () => {
    const { evs, doc } = await fixture;
    const bad = [...evs.map((e) => check(SCHEMA, SCHEMA.$defs.event, e, `seq ${e.seq}`)), check(SCHEMA, SCHEMA.$defs.entities, doc, "entities")].flat();
    expect(bad).toEqual([]);
    expect([...new Set(evs.map((e) => e.schema)), doc.schema]).toEqual([1, 1]);
  });

  it("every event has the first eight fields but `terminals`, the one stated exception, which has none of agent, name, parent", async () => {
    const g = new Gatherer({ configDirs: [FIX], stateDir: mkdtempSync(join(tmpdir(), "gatherer-")), since: 0, windowS: END });
    const evs = [...await g.step(END, { "worker-a": "working" }), ...await g.step(END + 1, { "worker-a": "working", "worker-b": "idle" })];
    const EIGHT = ["seq", "t", "harness", "schema", "agent", "name", "parent", "kind"];
    expect(evs.filter((e) => e.kind !== "terminals").every((e) => EIGHT.every((k) => k in e))).toBe(true);
    const terms = evs.filter((e) => e.kind === "terminals");
    expect(terms.length).toBe(2);
    expect(terms.every((e) => Object.keys(e).sort().join() === "harness,kind,names,rules,schema,seq,t")).toBe(true);
    // the schema says the same: every other kind requires agent, name and parent; `terminals` has none of them
    for (const b of SCHEMA.$defs.event.oneOf as { required: string[]; properties: Record<string, { const?: string; enum?: string[] }> }[]) {
      const kinds = b.properties.kind.const !== undefined ? [b.properties.kind.const] : b.properties.kind.enum ?? [];
      if (kinds.includes("terminals")) expect(["agent", "name", "parent"].some((k) => k in b.properties)).toBe(false);
      else expect(["agent", "name", "parent"].every((k) => b.required.includes(k)), kinds.join()).toBe(true);
    }
  });

  it("no consumer's word is a key, a fixed value or a description's word, in the schema, the events or the document", async () => {
    const { evs, doc } = await fixture;
    const words = [...keysOf(evs), ...keysOf(doc), ...keysOf(SCHEMA.$defs), ...fixedValues(SCHEMA).map(String), ...descriptions(SCHEMA)].filter((k) => CONSUMER.test(k));
    expect([...new Set(words)]).toEqual([]);
  });

  it("schema 1 means what it did: `op`'s values are the first release's, and a commit is an additive field on a run", async () => {
    expect(SCHEMA.$defs.op.enum).toEqual(["read", "edit", "write", "run", "search", "fetch", "launch", null]);
    const { evs } = await fixture;
    const commits = evs.filter((e) => e.commit);
    // four runs of a commit tool's apply, and one line with two `git -C w commit` (a sub-agent's: the old text rule missed it)
    expect(commits.length).toBe(5);
    expect(commits.map((e) => e.commit_dirs?.length).sort()).toEqual([1, 1, 1, 1, 2]);
    expect(commits.every((e) => e.kind === "call" && e.op === "run" && check(SCHEMA, SCHEMA.$defs.event, e).length === 0)).toBe(true);
  });

  it("a document with a consumer's field fails both checks", async () => {
    const { doc } = await fixture;
    const planted = { ...doc, agents: doc.agents.map((a, i) => (i ? a : { ...a, lane: "worker-a" })) };
    expect(check(SCHEMA, SCHEMA.$defs.entities, planted).some((e) => e.includes(".lane"))).toBe(true);
    expect(keysOf(planted).filter((k) => CONSUMER.test(k))).toEqual(["lane"]);
  });
});

describe("states over time (AC2b)", () => {
  const timeline = (evs: GenericEvent[], id: string, from = 0) =>
    evs.filter((e) => e.kind === "state" && e.agent === id && e.t >= from).map((e) => [new Date(e.t * 1000).toISOString(), e.state]);

  it("the lead: working, waiting on the user in a blocking watch, waiting on its async sub-agent, and idle once its turn lapses", async () => {
    const { evs } = await fixture;
    // worked by hand from a 30-minute window of the lead's log, against FR9's rule
    expect(timeline(evs, LEAD, at("2020-02-01T06:05:33Z"))).toEqual([
      ["2020-02-01T07:00:00.847Z", "working"],          // a result: its turn moving again
      ["2020-02-01T07:00:02.477Z", "waiting_person"],   // its own foreground `watch` is its only open call
      ["2020-02-01T07:00:05.954Z", "working"],          // the watch returns the user's words
      ["2020-02-01T07:00:58.911Z", "waiting_agent"],    // 20 s after its last work (a say's result, 07:00:38.911), turn answered, the outer sub-agent at work
      ["2020-02-01T07:01:47.744Z", "working"],          // its background watch ends: the user's words again
      ["2020-02-01T07:02:10.962Z", "waiting_person"],   // a foreground watch
      ["2020-02-01T07:02:13.639Z", "working"],
      ["2020-02-01T07:02:54.706Z", "waiting_agent"],    // 20 s after its last result (07:02:34.706), its turn answered at 07:02:36
      ["2020-02-01T07:04:20.990Z", "working"],          // the second sub-agent's answer comes back
      ["2020-02-01T07:04:50.010Z", "waiting_agent"],    // 20 s after its say's result (07:04:30.010)
      ["2020-02-01T07:05:42.057Z", "working"],          // a background watch's end
      ["2020-02-01T07:06:09.569Z", "waiting_agent"],    // 20 s after its last edit's result (07:05:49.569); a background watch is no work
      ["2020-02-01T07:30:15.166Z", "working"],          // the outer sub-agent's answer
      ["2020-02-01T07:40:15.166Z", "idle"],             // that turn unanswered in the window: 600 s, and no sub-agent at work
    ]);
  });

  it("each sub-agent: working from its spawn, then ended; and the entities document's state is the last event's", async () => {
    const { evs, doc } = await fixture;
    expect(timeline(evs, "a663dee112fc068ce")).toEqual([["2020-02-01T07:02:05.019Z", "working"], ["2020-02-01T07:04:20.990Z", "ended"]]);
    expect(timeline(evs, "afa5c6dd8376edb38")).toEqual([["2020-02-08T07:00:24.600Z", "working"], ["2020-02-08T07:00:28.365Z", "ended"]]);
    for (const a of doc.agents) {
      const last = evs.filter((e) => e.kind === "state" && e.agent === a.id).at(-1);
      expect([a.id, a.state, a.since], a.id).toEqual([a.id, last?.state, last?.t]);
    }
  });

  it("a permission prompt (herdr's `blocked` on a call of its own) is waiting on a person; blocked with nothing open is not", async () => {
    // the foreground lead's log up to its Write call, its result not yet written: the call waits for the user's yes
    const home = mkdtempSync(join(tmpdir(), "prompt-")), dst = join(home, "projects", "p2");
    mkdirSync(dst, { recursive: true });
    const lines = linesOf(rel.fg), cut = lines.findIndex((l) => l.includes("toolu_01MlQhIAVWFq084cMNPBbtNh")) + 1;
    writeFileSync(join(dst, `${FG}.jsonl`), lines.slice(0, cut).join("\n") + "\n");
    const g = new Gatherer({ configDirs: [home], stateDir: mkdtempSync(join(tmpdir(), "gatherer-")), since: 0 });
    const t = at("2020-02-22T07:01:09.386Z");
    const state = (evs: GenericEvent[]) => evs.filter((e) => e.kind === "state" && e.agent === FG).map((e) => [e.t - t, e.state]);
    expect(state(await g.step(t + 1, { "worker-b": "blocked" })).at(-1)).toEqual([1, "waiting_person"]);
    expect(state(await g.step(t + 2, { "worker-b": "working" }))).toEqual([[2, "working"]]);
    // the whole window, every call answered: a blocked pane then is the harness's own dialog, not a question to the user
    const done = new Gatherer({ configDirs: [FIX], stateDir: mkdtempSync(join(tmpdir(), "gatherer-")), since: 0 });
    await done.step(END);
    expect((await done.step(END + 1, { "worker-b": "blocked" })).filter((e) => e.kind === "state" && e.agent === FG)).toEqual([]);
  });

  it("a lead whose only open work is a foreground sub-agent waits on it", async () => {
    const { evs } = await fixture;
    expect(timeline(evs, FG)).toEqual([
      // a background job's end handed over at the window's start: its notice hands the turn back (a `handed` result), so
      // working from there, as before a job ended at its queue record (which read it idle for 1.93 s, and TNI's stage 4
      // saw it live)
      ["2020-02-22T07:00:00.338Z", "working"],
      ["2020-02-22T07:00:13.707Z", "waiting_agent"],    // its foreground Agent call
      ["2020-02-22T07:01:04.836Z", "working"],          // returned
      ["2020-02-22T07:01:10.366Z", "waiting_person"],   // a foreground watch
      ["2020-02-22T07:01:16.697Z", "working"],
      ["2020-02-22T07:01:24.102Z", "waiting_agent"],    // the second foreground sub-agent
      ["2020-02-22T07:02:07.455Z", "working"],
      ["2020-02-22T07:12:18.138Z", "idle"],             // its last result (07:02:18.138) and a turn left open in the window: 600 s
    ]);
  });
});

describe("messages between agents and with a person (AC2c)", () => {
  const msgs = (evs: GenericEvent[]) => evs.filter((e) => e.kind === "message")
    .map((e) => `${e.channel} ${e.from} > ${e.to!.map((p) => (typeof p === "string" ? p : JSON.stringify(p))).join(",")}`);
  const addr = (value: string) => JSON.stringify({ kind: "address", value });
  const count = (xs: string[]) => xs.reduce<Record<string, number>>((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});
  // counted by hand in the fixture's logs: each Agent launch whose transcript is there (spawn), each answer reaching a
  // parent, each `say` (to the user) and each watch that returned the user's turns (from the user), each typed prompt, each turn-ending reply,
  // each `command-bridge brief` or SendMessage (note), each `agent-mail send` (mail)
  const WANT = {
    [`spawn ${LEAD} > a3871706ca24e886e`]: 1, [`spawn ${LEAD} > ${OUTER}`]: 1, [`spawn ${LEAD} > a663dee112fc068ce`]: 1,
    ...Object.fromEntries(INNER.map((i) => [`spawn ${OUTER} > ${i}`, 1])), [`spawn ${FG} > aa156e8bec84cb635`]: 1, [`spawn ${FG} > a52df7c32af7415a5`]: 1,
    [`spawn ${STOP} > afa5c6dd8376edb38`]: 1,
    [`return a3871706ca24e886e > ${LEAD}`]: 1, [`return ${OUTER} > ${LEAD}`]: 1, [`return a663dee112fc068ce > ${LEAD}`]: 1,
    [`return af29f685671d7afcc > ${LEAD}`]: 1, [`return ab68282a45a890e02 > ${LEAD}`]: 1,           // launched before the window, ended in it
    ...Object.fromEntries(INNER.map((i) => [`return ${i} > ${OUTER}`, 1])), [`return aa156e8bec84cb635 > ${FG}`]: 1, [`return a52df7c32af7415a5 > ${FG}`]: 1,
    [`speech ${LEAD} > person`]: 9, [`speech person > ${LEAD}`]: 5, [`speech ${FG} > person`]: 1,
    [`reply ${LEAD} > person`]: 6, [`reply ${MAIL} > person`]: 2, [`reply ${NOTES} > person`]: 1,
    [`prompt person > ${MAIL}`]: 2,
    // a mailbox address no session in the stream is named by stays an address; `--lane worker-a` is the lead, by its name
    [`mail ${MAIL} > ${addr("worker-j:worker-k")}`]: 1,
    [`note ${MAIL} > ad37ab2b37b60f873`]: 1, [`note ${NOTES} > ae4351962bf7435bf`]: 1, [`note ${NOTES} > ${LEAD}`]: 1,
  };

  it("each spawn, return, note, mailbox send, spoken line, typed prompt and turn-ending reply is exactly one message, with no text", async () => {
    const { evs } = await fixture;
    expect(count(msgs(evs))).toEqual(WANT);
    expect(evs.filter((e) => e.kind === "message").every((e) => Object.keys(e).sort().join() === "agent,channel,chars,from,harness,kind,name,parent,rules,schema,seq,t,to")).toBe(true);
  });

  it("a new tool's row in the pattern table makes its sends messages, with no code change; without the brief's row its notes are gone", async () => {
    // winget is no messenger; as a table row it is one: each `winget install --id <x>` a note to <x>
    const table: ChannelTable = { rows: [...DEFAULT_CHANNELS.rows, { cmd: "winget", sub: "install", message: { on: "call", channel: "note", toFlag: "--id" } }] };
    expect(msgs((await run(table)).evs).filter((m) => m.startsWith("note ") && m.endsWith(`> ${addr("w")}`))).toEqual([`note ${LEAD} > ${addr("w")}`]);
    const without: ChannelTable = { rows: DEFAULT_CHANNELS.rows.filter((r) => r.sub !== "brief") };
    expect(count(msgs((await run(without)).evs))[`note ${NOTES} > ${LEAD}`]).toBeUndefined();
  });
});
