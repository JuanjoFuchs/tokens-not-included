// THE LOGS THE TESTS READ, MADE UP FOR THE TESTS: each is a short scenario, who calls what and when, in the shapes the
// harness writes; made-logs.test.ts holds the files under tests/fixtures to exactly what this file makes. To write them again
// after a change here:
//
//   npx esbuild tests/made-logs.ts --bundle --platform=node --format=esm --outfile=<tmp>.mjs
//   node <tmp>.mjs --write        (from the repository's root)
//
// Every moment is on a quarter second of the fixtures' own clock (fixture-times.test.ts) but those that end a duration a
// test checks, which is of no binary fraction: one rounded, or not rounded at all, is seen. Every id is made up.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { bash, CB, Log, notice, PREFACE, receipt, res, text, use } from "./made-log";
import { AGENT_LOGS } from "./made-agents";
import { PLAYS } from "./made-play";
import { REPLAYS } from "./made-replays";

/** The sessions and sub-agents the logs hold, for the tests that read them. */
export const ID = {
  jobs: "00000000-0000-4000-8000-000000000001", refused: "00000000-0000-4000-8000-000000000002", stopped: "00000000-0000-4000-8000-000000000003",
  resumed: "00000000-0000-4000-8000-000000000004", lead: "00000000-0000-4000-8000-000000000005",
  noticed: "a000000000000a001", failing: "a000000000000a002", launched: "a000000000000a003",
};
const sidecar = (task: number, call: string) => JSON.stringify({ agentType: "general-purpose", description: `task ${task}`, toolUseId: call });

/** Each call's duration and outcome: a background watch over in 8.613 s, a background job of 905.347 s, a 64.137 s foreground
 *  command (no binary fraction, so it comes out whole only when rounded), all in one session; a call its user refused after
 *  275.419 s in another; a sub-agent stopped after 640.283 s in a third. */
function durations(): Record<string, string> {
  const JOB = "bjob00001", WATCH = "bwatch001", OTHER = "bother001", STOPPED = ID.launched;
  const watch = notice(WATCH, "toolu_made_watch"), job = notice(JOB, "toolu_made_job"), killed = notice(STOPPED, "toolu_made_launch", "killed");
  const out = "C:\\work\\tasks\\out.output";
  const jobs = new Log("2020-03-01", ID.jobs)
    .result("08:00:00", "toolu_made_before")
    .request("08:00:00")
    .call("08:00:12", "toolu_made_watch", "PowerShell", bash(`& ${CB}.cmd watch --lane worker-r --since 12 --context --background`, true))
    .result("08:00:13.500", "toolu_made_watch", receipt(WATCH))
    .request("08:00:14")
    .queue("08:00:20.613", "enqueue", watch)
    // (its turn ends before the notice is handed to it; the queue's record of that is written before the turn's last words)
    .queue("08:00:33", "dequeue")
    .say("08:00:31")
    .system("08:00:31.500", "turn_duration")
    .blob("user", text("<system-reminder>\nxxxx"))
    .request("08:00:34")
    .user("08:00:33.750", watch)
    .call("08:00:50", "toolu_made_read1", "Read", { file_path: out })
    .result("08:00:51", "toolu_made_read1")
    .think("08:01:20")
    .call("08:01:30.500", "toolu_made_job", "PowerShell", bash("do { Get-Content C:\\work\\run.log | Select-String 'q' } while ($v)", true))
    .result("08:01:32", "toolu_made_job", receipt(JOB))
    .request("08:01:32")
    .result("08:04:10", "toolu_made_earlier")
    .request("08:04:10")
    .call("08:06:00.250", "toolu_made_long", "PowerShell", bash("do { Get-Content C:\\work\\run.log | Select-String 'q' | Select-Object -Last 3 } while ($v)"))
    .result("08:07:04.387", "toolu_made_long")
    .request("08:07:05")
    // a notice of a job launched before this log opens, then this one's queued while the turn it woke goes on
    .user("08:16:25", notice(OTHER, "toolu_made_older"))
    .queue("08:16:35.847", "enqueue", job)
    .call("08:16:40", "toolu_made_read2", "Read", { file_path: out })
    .result("08:16:41", "toolu_made_read2")
    .call("08:16:44", "toolu_made_tail", "PowerShell", bash("Get-Content C:\\work\\run.log | Select-Object -Last 3"))
    .result("08:16:49", "toolu_made_tail")
    .queue("08:16:50", "remove", job)
    .blob("assistant", use("toolu_made_read2", "Read", { file_path: out }), use("toolu_made_tail", "PowerShell", bash("Get-Content C:\\work\\run.log | Select-Object -Last 3")))
    .blob("user", res("toolu_made_read2"), res("toolu_made_tail"))
    .request("08:16:50")
    .attached("08:16:35.847", job)
    .think("08:17:00");
  const refused = new Log("2020-02-29", ID.refused)
    .call("09:00:00", "toolu_made_read3", "Read", { file_path: out })
    .result("09:00:00.500", "toolu_made_read3")
    .call("09:00:30", "toolu_made_refused", "Bash", bash(`${CB} watch --lane worker-q --since 12`))
    .result("09:05:05.419", "toolu_made_refused", "The user doesn't want to proceed with this tool use\nxxxx", true)
    .user("09:05:05.419", [text("[Request interrupted by user for tool use]\n")])
    .user("09:05:40", "x".repeat(200));
  const stopped = new Log("2020-02-29", ID.stopped)
    .call("11:00:00", "toolu_made_launch", "Agent", { subagent_type: "general-purpose", run_in_background: "true", x: "x".repeat(200) })
    .result("11:00:01", "toolu_made_launch", [text(`Async agent launched\nagentId: ${STOPPED}\nxxxx`)])
    // the harness's own notice of the stop is queued, and written, before the call that stopped it
    .queue("11:10:40.500", "enqueue", killed)
    .call("11:10:40.283", "toolu_made_stop", "TaskStop", { task_id: STOPPED })
    .result("11:10:40.500", "toolu_made_stop")
    .call("11:10:52", "toolu_made_edit", "Edit", { file_path: "D:\\work\\dev\\shop\\web\\index.html", new_string: "x".repeat(40) })
    .result("11:10:53", "toolu_made_edit")
    .queue("11:11:05", "remove", killed)
    .blob("assistant", use("toolu_made_stop", "TaskStop", { task_id: STOPPED }))
    .blob("user", res("toolu_made_stop"), res("toolu_made_edit"))
    .request("11:11:05")
    .attached("11:10:40.500", killed)
    .name("worker-d", true);
  return { [`duration-logs/projects/p1/${ID.jobs}.jsonl`]: `${jobs}`, [`duration-logs/projects/p2/${ID.refused}.jsonl`]: `${refused}`, [`duration-logs/projects/p3/${ID.stopped}.jsonl`]: `${stopped}` };
}

/** A session that worked, whose harness exited with a call open and came back four minutes later, working on. */
function resume(): Record<string, string> {
  const log = new Log("2020-02-02", ID.resumed)
    .name("worker-r")
    .call("10:00:00.250", "toolu_made_grep", "Bash", bash("grep -o 'q' \"D:/work/notes.txt\""))
    .result("10:00:09", "toolu_made_grep")
    .call("10:00:21.750", "toolu_made_open", "Bash", bash(`${CB} brief --lane worker-b "q"`))
    .costs().costs()
    .name("worker-r", true).name("worker-r")
    .result("10:04:40.500", "toolu_made_open", "x".repeat(80), true)
    .assistant("10:04:40.500", "stop_sequence", text("x".repeat(20)))
    .system("10:04:58", "local_command", { content: "<command-name>\nxxxx" })
    .system("10:04:58", "local_command", { content: "<local-command-stdout>\nxxxx" })
    .user("10:04:58", "<system-reminder>\nxxxx", { isMeta: true })
    // (two records of one moment, the second stamped just before the first, as a command's are)
    .user("10:05:15.250", "<local-command-caveat>\nxxxx", { isMeta: true })
    .user("10:05:15", "<command-name>\nxxxx")
    .user("10:05:15", "<local-command-stdout>\nxxxx")
    .user("10:06:20", "x".repeat(200));
  return { [`resume-logs/projects/p1/${ID.resumed}.jsonl`]: `${log}` };
}

/** A sub-agent whose background job's notice the harness handed it after its own preface, its session's queue holding a copy. */
function notices(): Record<string, string> {
  const A = ID.noticed, b1 = notice("bsub00001", "toolu_made_subjob1"), b2 = notice("bsub00002", "toolu_made_subjob2"), own = notice(A, null);
  const lead = new Log("2020-03-01", ID.lead)
    .user("06:20:41", own)
    .say("06:20:44")
    .system("06:20:44.500", "turn_duration")
    .queue("06:23:00.691", "enqueue", b1)
    .queue("06:23:03", "remove", b1)
    .queue("06:23:20", "enqueue", b2)
    .queue("06:24:45", "remove", b2)
    .queue("06:26:00", "enqueue", own)
    .queue("06:26:00", "dequeue");
  const edit = use("toolu_made_subedit", "Edit", { file_path: "D:/work/dev/shop/src/server/cart.ts", new_string: "x".repeat(40) });
  const run = use("toolu_made_subrun", "Bash", bash("cd D:/work/dev/shop && npx vitest run 2>&1 | grep -E \"q\" && npx tsc --noEmit"));
  const sub = new Log("2020-03-01", ID.lead, A)
    .result("06:20:00", "toolu_made_subrun")
    .blob("assistant", text("xxxx"), edit, run)
    .blob("user", res("toolu_made_subedit"), res("toolu_made_subrun"))
    .request("06:20:00")
    .say("06:20:15", "tool_use")
    .call("06:20:30", "toolu_made_subjob1", "Bash", bash("python check.py D:/work/dev/shop", true))
    .result("06:20:31", "toolu_made_subjob1", receipt("bsub00001"))
    .request("06:20:31")
    .call("06:20:36", "toolu_made_subjob2", "Bash", bash("until grep -qE \"q\" D:/work/tasks/out.output; do sleep 2; done; echo done", true))
    .result("06:20:37", "toolu_made_subjob2", receipt("bsub00002"))
    .request("06:20:37")
    .say("06:20:40")
    .user("06:23:02.500", PREFACE + b1, { isMeta: true })
    .system("06:24:30.250", "compact_boundary", { content: "x", compactMetadata: { trigger: "auto", preTokens: 730000, postTokens: 16000 } })
    .user("06:24:30", "x".repeat(200), { isCompactSummary: true })
    .shape("06:24:31")
    .blob("user", text("<system-reminder>\nxxxx"), text("xxxx"))
    .request("06:24:31")
    .call("06:24:38", "toolu_made_subtail", "Bash", bash("tail -c 400 \"D:/work/tasks/out.output\""))
    .result("06:24:44", "toolu_made_subtail")
    .attached("06:23:20", b2)
    .blob("user", text(PREFACE + b2))
    .request("06:24:45")
    .think("06:24:52")
    .say("06:24:52", "tool_use");
  return { [`notice-logs/projects/p1/${ID.lead}.jsonl`]: `${lead}`, [`notice-logs/projects/p1/${ID.lead}/subagents/agent-${A}.jsonl`]: `${sub}`,
    [`notice-logs/projects/p1/${ID.lead}/subagents/agent-${A}.meta.json`]: sidecar(2, "toolu_made_spawn") };
}

/** A sub-agent's foreground command that printed another session's log, a background receipt among its lines. */
function receipts(): Record<string, string> {
  const A = ID.noticed;
  const lead = new Log("2020-03-01", ID.lead).user("06:20:41", notice(A, null)).say("06:20:44");
  const sub = new Log("2020-03-01", ID.lead, A)
    .call("08:30:00", "toolu_made_quoting", "Bash", bash("python - \"D:/work/projects/p9/session.jsonl\" <<q\nq\nq"))
    .result("08:30:04.379", "toolu_made_quoting", `x\n${receipt("bquoted01")}\n${"x".repeat(60)}`);
  return { [`receipt-logs/projects/p1/${ID.lead}.jsonl`]: `${lead}`, [`receipt-logs/projects/p1/${ID.lead}/subagents/agent-${A}.jsonl`]: `${sub}`,
    [`receipt-logs/projects/p1/${ID.lead}/subagents/agent-${A}.meta.json`]: sidecar(2, "toolu_made_spawn") };
}

/** A sub-agent's background job that failed while a command of its own held it: only its session's queue says so then, and
 *  the sub-agent's copy, stamped with that moment, is written once its command is over. */
function subjob(): Record<string, string> {
  const A = ID.failing, failed = notice("bfail0001", "toolu_made_failing", "failed"), poll = bash("python -c \"q\"; cat \"D:/work/tasks/out.output\"");
  const other = notice("a000000000000a009", "toolu_made_sibling");
  const lead = new Log("2020-03-01", ID.lead)
    .request("12:44:20")
    .user("12:44:20", notice("a000000000000a008", "toolu_made_sibling0"))
    .say("12:44:32")
    .system("12:44:32", "turn_duration")
    .queue("12:49:00.173", "enqueue", failed)
    .queue("12:52:00", "remove", failed)
    .queue("12:56:10", "enqueue", other)
    .queue("12:56:10", "dequeue");
  const sub = new Log("2020-03-01", ID.lead, A)
    .user("11:30:00", "x".repeat(200))
    .call("12:41:20", "toolu_made_log", "Bash", bash("cd D:/work/dev/shop; git log --oneline -3; git status --short | head -5"))
    .result("12:41:32", "toolu_made_log")
    .request("12:41:32")
    .think("12:41:40")
    .call("12:42:00", "toolu_made_failing", "Bash", bash("rm -rf out; mkdir -p out; cd D:/work/dev/shop && git archive HEAD | tar -x -C out", true))
    .result("12:42:01", "toolu_made_failing", receipt("bfail0001"))
    .request("12:42:01.500")
    .call("12:42:20", "toolu_made_poll1", "Bash", poll)
    .result("12:43:30", "toolu_made_poll1")
    .request("12:43:30")
    .call("12:43:50", "toolu_made_poll2", "Bash", poll)
    .result("12:45:10", "toolu_made_poll2")
    .request("12:45:10")
    .think("12:45:40")
    // two calls at once: the first's result is in before the job fails, the second's after
    .call("12:46:00", "toolu_made_poll3", "Bash", poll)
    .call("12:46:04", "toolu_made_poll4", "Bash", poll)
    .result("12:48:30", "toolu_made_poll3")
    .result("12:52:00", "toolu_made_poll4")
    .attached("12:49:00.173", failed)
    .blob("user", text(PREFACE + failed))
    .request("12:52:00")
    .think("12:52:30")
    .call("12:52:41", "toolu_made_after", "Bash", bash("python \"D:/work/check.py\" | grep -E 'q'"))
    .result("12:53:20", "toolu_made_after")
    .request("12:53:20")
    .say("12:53:33", "tool_use");
  return { [`subjob-logs/projects/p1/${ID.lead}.jsonl`]: `${lead}`, [`subjob-logs/projects/p1/${ID.lead}/subagents/agent-${A}.jsonl`]: `${sub}`,
    [`subjob-logs/projects/p1/${ID.lead}/subagents/agent-${A}.meta.json`]: sidecar(1, "toolu_made_spawn2") };
}

/** Every made log, by its path under tests/fixtures. */
export const MADE: Record<string, string> = { ...durations(), ...resume(), ...notices(), ...receipts(), ...subjob(), ...REPLAYS, ...PLAYS, ...AGENT_LOGS };

if (process.argv.includes("--write") && import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  for (const [path, text] of Object.entries(MADE)) {
    const to = join(process.cwd(), "tests", "fixtures", path);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, text);
  }
  console.log(`${Object.keys(MADE).length} files written`);
}
