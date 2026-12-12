// THE REPLAY CASES' LOGS, MADE UP (made-logs.ts): what each agent of a case calls, and when, in seconds from the
// case's zero. tests/replays.ts holds the rest of each case: its window, its fleet, who spoke when. Every time here comes from
// what a test needs: a clip that comes up on a climb, a brief its own clip cuts, calls queued before a long command.
import { bash, CB, Log, notice, receipt, text, type Rec } from "./made-log";

const DAY = "2020-03-01";
/** Each case's zero, a clock time of that day. */
export const ZERO = { teardown: "07:00:00", commands: "07:30:00", noon: "08:30:00", meetings: "09:00:00" };
/** The sessions the cases' logs hold. */
export const WHO = { lead: "00000000-0000-4000-8000-00000000000a", second: "00000000-0000-4000-8000-00000000000b",
  third: "00000000-0000-4000-8000-00000000000c", fourth: "00000000-0000-4000-8000-00000000000d" };

const TASKS = "C:\\work\\tasks\\out.output";
/** What one agent does, in any order: each record is written at its own moment. */
export class Timeline {
  private events: { s: number; write: (log: Log, clock: string) => void }[] = [];
  private n = 0;
  /** `subAgent`: the sub-agent of the session whose transcript this is; it has no name of its own. */
  constructor(private zero: string, private session: string, private lane: string, private prefix: string, private subAgent?: string) {}
  protected add(s: number, write: (log: Log, clock: string) => void): this { this.events.push({ s, write }); return this; }
  private id(): string { return `toolu_made_${this.prefix}${++this.n}`; }
  /** A call at second `s` that takes `secs`. */
  call(s: number, secs: number, name: string, input: Rec): this {
    const id = this.id();
    return this.add(s, (l, c) => l.call(c, id, name, input)).add(s + secs, (l, c) => l.result(c, id));
  }
  shell(s: number, secs: number, command: string): this { return this.call(s, secs, "PowerShell", bash(command)); }
  read(s: number, path: string): this { return this.call(s, 0.5, "Read", { file_path: path }); }
  edit(s: number, path: string): this { return this.call(s, 0.5, "Edit", { file_path: path, new_string: "x".repeat(40) }); }
  write(s: number, path: string): this { return this.call(s, 0.5, "Write", { file_path: path, content: "x".repeat(80) }); }
  grep(s: number): this { return this.call(s, 1, "Grep", { path: "D:/work/dev/shop", x: "x".repeat(20) }); }
  /** Command Bridge: the clip itself plays after this call, when the case's clips say. */
  say(s: number, secs = 2.5): this { return this.shell(s, secs, `${CB}.cmd say --lane ${this.lane} --now "q"`); }
  brief(s: number, to: string, secs = 2): this { return this.shell(s, secs, `${CB}.cmd brief --lane ${to} "q"`); }
  briefSay(s: number, to: string, secs = 3.5): this { return this.shell(s, secs, `$v='${CB}.cmd'; & $v brief --lane ${to} "q"; & $v say --lane ${this.lane} --now "q"`); }
  watch(s: number, until: number): this { return this.shell(s, until - s, `${CB}.cmd watch --lane ${this.lane} --since 12 --context`); }
  /** A call sent to the background at `s`, over at `until`; its notice then, and the file it wrote read after (or not, `readAfter` null). */
  background(s: number, until: number, command: string, readAfter: number | null = 3): this {
    const id = this.id(), job = `bmade${this.prefix}${this.n}`;
    this.add(s, (l, c) => l.call(c, id, "PowerShell", bash(command, true))).add(s + 1, (l, c) => l.result(c, id, receipt(job)))
      .add(until, (l, c) => l.queue(c, "enqueue", notice(job, id))).add(until, (l, c) => l.queue(c, "dequeue"))
      .add(until, (l, c) => l.user(c, notice(job, id)));
    return readAfter === null ? this : this.read(until + readAfter, TASKS);
  }
  watchBehind(s: number, until: number): this { return this.background(s, until, `${CB}.cmd watch --lane ${this.lane} --since 12 --context --background`); }
  /** A call that comes back an error. */
  fail(s: number, secs: number, command: string): this {
    const id = this.id();
    return this.add(s, (l, c) => l.call(c, id, "Bash", bash(command))).add(s + secs, (l, c) => l.result(c, id, "x".repeat(40), true));
  }
  /** A call that is never answered. */
  unanswered(s: number, command: string): this {
    const id = this.id();
    return this.add(s, (l, c) => l.call(c, id, "Bash", bash(command)));
  }
  /** A sub-agent sent off at `s`, its end handed over at `until`, in the middle of a turn. */
  agent(s: number, until: number): this {
    const id = this.id(), task = `a${this.session.slice(-4)}${String(this.n).padStart(12, "0")}`, end = notice(task, id);
    return this.add(s, (l, c) => l.call(c, id, "Agent", { subagent_type: "general-purpose", run_in_background: "true", x: "x".repeat(60) }))
      .add(s + 0.5, (l, c) => l.result(c, id, [text(`Async agent launched\nagentId: ${task}\nxxxx`)]))
      .add(until, (l, c) => l.queue(c, "enqueue", end)).add(until + 2, (l, c) => l.queue(c, "remove", end).attached(c, end));
  }
  send(s: number, to: string): this { return this.call(s, 0.5, "SendMessage", { to, x: "x".repeat(60) }); }
  browser(s: number): this { return this.call(s, 2, "mcp__browser__navigate", { x: "x".repeat(30) }); }
  search(s: number): this { return this.call(s, 0.5, "ToolSearch", { x: "x".repeat(20) }); }
  /** Its conversation compacted. */
  compact(s: number): this {
    return this.add(s, (l, c) => l.system(c, "compact_boundary", { content: "x", compactMetadata: { trigger: "auto", preTokens: 800000, postTokens: 12000 } })
      .user(c, "x".repeat(200), { isCompactSummary: true }));
  }
  prompt(s: number): this { return this.add(s, (l, c) => l.user(c, "x".repeat(120))); }
  think(s: number): this { return this.add(s, (l, c) => l.think(c)); }
  /** Its turn over: its words, and the harness's record of it. */
  over(s: number): this { return this.add(s, (l, c) => l.say(c)).add(s, (l, c) => l.system(c, "turn_duration")); }
  toString(): string {
    const log = new Log(DAY, this.session, this.subAgent);
    if (!this.subAgent && this.lane) log.name(this.lane);
    const zero = Date.parse(`${DAY}T${this.zero}Z`);
    // (those at one moment in the order they were added)
    [...this.events].map((e, i) => ({ ...e, i })).sort((a, b) => a.s - b.s || a.i - b.i)
      .forEach((e) => e.write(log, new Date(Math.round(zero + e.s * 1000)).toISOString().slice(11, 23)));
    return `${log}`;
  }
}

const SHOP = "D:/work/dev/shop", LEDGER = "D:/work/dev/ledger", BOARD = "D:/work/dev/board";

/** A lead's teardown report: three clips (from 25, 95 and 190), the second coming up while it climbs from a file's floor to the
 *  commands'. */
function teardown(): Record<string, string> {
  const lead = new Timeline(ZERO.teardown, WHO.lead, "worker-a", "t")
    .prompt(-150).read(-140, `${BOARD}/README.md`).edit(-75, `${BOARD}/notes.md`)
    .shell(5, 1, "herdr pane list").edit(12, `${BOARD}/status.md`)
    .say(21).watchBehind(26, 52)
    // (a call made while the first clip plays, and one that fails)
    .shell(30, 2, "herdr pane read w1").fail(60, 2, "herdr pane close w9")
    .read(75, `${BOARD}/plan.md`).say(83).edit(86, `${BOARD}/plan.md`)
    // (the climb the second clip comes up on)
    .shell(93.5, 1.5, "gh pr list")
    .send(120, "worker-d").edit(135, `${BOARD}/status.md`).shell(150, 5, `pwsh -NoProfile -File ${BOARD}/close.ps1`)
    // (its turn over at 158.5, it goes to the cafe half a minute on, and the third clip, at 190, comes up on that walk)
    .read(156, `${BOARD}/status.md`).over(158.5).watch(208, 218)
    .shell(225, 4, "python -c \"q\"").unanswered(235, "herdr pane close w3").watch(245, 264).over(268);
  return { [`talk-climb-logs/projects/lead/${WHO.lead}.jsonl`]: `${lead}` };
}

/** A lane whose commands run long, each alone: eight of 20 s or more, the longest 96.25 s, one a script of a repository's own,
 *  most with two or three calls in the seconds before, which play first. */
function commands(): Record<string, string> {
  const lane = new Timeline(ZERO.commands, WHO.fourth, "worker-d", "c").prompt(-260).read(-250, `${LEDGER}/README.md`)
    .read(20, `${LEDGER}/src/rates.cpp`).grep(24).edit(27, `${LEDGER}/src/rates.cpp`).shell(30, 33.25, "npm test")
    .think(80).say(90).watch(95, 130)
    .edit(150, `${LEDGER}/src/fees.cpp`).shell(153, 1, "git diff --stat").read(156, `${LEDGER}/src/fees.cpp`).shell(158, 74.25, `python ${LEDGER}/sync.py`)
    .fail(245, 3, "npm run lint").edit(255, `${LEDGER}/src/fees.cpp`).background(270, 372, "dotnet build")
    .read(294, `${LEDGER}/notes.md`).read(294, `${LEDGER}/README.md`).edit(297, `${LEDGER}/notes.md`).shell(300, 27.25, "git fetch --all")
    .agent(385, 430).browser(390).search(396).send(402, "worker-a")
    .grep(450).read(450, `${LEDGER}/src/table.cpp`).edit(454, `${LEDGER}/src/table.cpp`).write(457, `${LEDGER}/src/table.cpp`).shell(460, 96.25, "dotnet test")
    .watch(570, 620).brief(640, "worker-a").watchBehind(650, 700).over(655)
    .read(720, `${LEDGER}/src/table.cpp`).shell(724, 61.25, "npx vitest run")
    .compact(800).prompt(810)
    .edit(850, `${LEDGER}/tests/table.json`).grep(853).read(853, `${LEDGER}/tests/table.json`).shell(855, 1, "git status --short").shell(858, 41.25, "cargo build")
    .fail(930, 6, "npm test").read(950, TASKS).edit(960, `${LEDGER}/src/rates.cpp`).shell(965, 23.25, "npm run build")
    .shell(1010, 2, "git add -A").shell(1015, 4, "git commit -m q").say(1030).watch(1034, 1090)
    .edit(1120, `${LEDGER}/src/table.cpp`).read(1123, `${LEDGER}/src/table.cpp`).read(1123, `${LEDGER}/src/fees.cpp`).grep(1123).shell(1126, 52.25, "npm run e2e")
    .brief(1200, "worker-b").watch(1204, 1250).read(1270, `${LEDGER}/notes.md`).edit(1300, `${LEDGER}/notes.md`).shell(1340, 2, "git log --oneline")
    .say(1400).watch(1404, 1470).edit(1500, `${LEDGER}/notes.md`).fail(1530, 2, "git push origin q").unanswered(1550, "python -c \"q\"").over(1580);
  return { [`long-command-logs/projects/p1/${WHO.fourth}.jsonl`]: `${lane}` };
}

/** One agent's busy stretch, from `from` to `to`: edits, reads, searches and short commands, one of them failing, its gaps
 *  `gaps` over and over, nothing begun in a `quiet` span. */
export function busy(line: Timeline, repo: string, from: number, to: number, gaps: number[], quiet: [number, number][] = []): Timeline {
  const steps: ((s: number, k: number) => number)[] = [
    (s, k) => { line.edit(s, `${repo}/src/part${k % 4}.py`); return 0.5; },
    (s) => { line.shell(s, 3, `python ${repo}/tools/check.py`); return 3; },
    (s) => { line.grep(s); return 1; },
    // (two calls at once, as an agent often makes them)
    (s, k) => { line.read(s, `${repo}/src/part${k % 3}.py`).read(s, `${repo}/tests/part${k % 3}_test.py`); return 0.5; },
    (s) => { line.call(s, 4, "Bash", bash("python -c \"q\"")); return 4; },
    (s, k) => { line.edit(s, `${repo}/tests/part${k % 3}_test.py`); return 0.5; },
    (s) => { line.fail(s, 2, "npx tsc --noEmit"); return 2; },
    (s) => { line.shell(s, 2, "git status --short"); return 2; },
    (s, k) => { line.write(s, `${repo}/src/new${k % 2}.py`); return 0.5; },
  ];
  for (let s = from, k = 0; s < to; k++) {
    const span = quiet.find(([a, b]) => s >= a - 5 && s < b);
    if (span) { s = span[1]; continue; }
    s += steps[k % steps.length](s, k) + gaps[k % gaps.length];
  }
  return line;
}

/** Four agents at work: a lead that talks (from 15, 60, 110, 150, 200, 255 and 310) and watches between its own short calls, and
 *  three that work. */
function noon(): Record<string, string> {
  const lead = new Timeline(ZERO.noon, WHO.lead, "worker-a", "a")
    .prompt(-200).read(-80, `${SHOP}/README.md`).watch(-60, -30).edit(4, `${SHOP}/plan.md`).say(11).watch(16, 40)
    .say(50).read(54, `${SHOP}/plan.md`).shell(58.5, 1, "gh pr list").watch(64, 75).shell(84, 2, "gh pr list").edit(92, `${SHOP}/plan.md`)
    // (clips that come up on a climb: from its file's floor to the commands' at 60 and 110, and back up at 200)
    .say(101).edit(104, `${SHOP}/plan.md`).shell(108.5, 1, "gh pr list").watch(114, 125)
    // (a brief, and its own work after it: when the pair has met it goes from beside the other straight to that)
    .brief(132, "worker-b").edit(134, `${SHOP}/plan.md`).shell(137, 1, "git status --short").say(146).watchBehind(151, 185).over(160)
    .say(190).shell(194, 1, "gh pr list").read(198.5, `${SHOP}/plan.md`).watch(204, 225)
    .read(232, `${SHOP}/plan.md`).edit(236, `${SHOP}/plan.md`).say(251).watch(256, 270)
    // (a brief to one with nothing to do, met until it is over, at 309: the clip at 310 comes up on its walk home)
    .brief(279, "worker-f")
    .say(306).watch(311, 340).edit(350, `${SHOP}/plan.md`);
  const b = busy(new Timeline(ZERO.noon, WHO.second, "worker-b", "b").prompt(-100), LEDGER, -95, 420, [5, 2, 8, 4, 6], [[238, 256]])
    .brief(248, "worker-a").edit(256, `${LEDGER}/src/part1.py`);   // (the lead's clip, at 255, cuts it: it goes home, and to its next call)
  const c = busy(new Timeline(ZERO.noon, WHO.third, "worker-c", "c").prompt(-100), BOARD, -70, 420, [9, 3, 6], [[95, 150], [172, 205], [308, 338]])
    .shell(95, 48.25, "npm run build").agent(170, 235).send(270, "worker-b").watch(285, 300)
    // (two briefs to one with nothing to do, up at the cafe: the walk there, 4.8 s together, and the walk home; and its own
    // next call in the middle of that walk, at a place nearer home than it is yet, which waits until it is there)
    .edit(177, `${BOARD}/src/part1.py`).brief(184, "worker-f").edit(193.5, `${BOARD}/src/part2.py`)
    .edit(312, `${BOARD}/src/part2.py`).brief(318, "worker-f").edit(327.5, `${BOARD}/src/part1.py`);
  const e = busy(new Timeline(ZERO.noon, WHO.fourth, "worker-e", "e").prompt(-100), SHOP, -40, 420, [2, 7, 4, 10])
    .browser(65).brief(106, "worker-a").compact(180)
    // (a climb to the commands' floor, its next calls there made before it can have arrived)
    .edit(200, `${SHOP}/src/part0.py`).shell(205, 1, "git status --short").shell(205.25, 1, "gh pr list").shell(205.5, 1, "npm ls").call(205.75, 1, "Bash", bash("python -c \"q\"")).unanswered(330, "python -c \"q\"");
  return { [`noon-logs/projects/p1/${WHO.lead}.jsonl`]: `${lead}`, [`noon-logs/projects/p2/${WHO.second}.jsonl`]: `${b}`,
    [`noon-logs/projects/p3/${WHO.third}.jsonl`]: `${c}`, [`noon-logs/projects/p4/${WHO.fourth}.jsonl`]: `${e}` };
}

/** A lead's briefs to an agent at work, each with a clip of the lead's own five seconds after it, and the agent's calls after
 *  it: one at 125 (its clip from 130) and one at 240 (its clip from 245). */
function meetings(): Record<string, string> {
  const lead = new Timeline(ZERO.meetings, WHO.lead, "worker-a", "a")
    .prompt(-150).read(-120, `${BOARD}/README.md`).watchBehind(-70, -40).over(-62).shell(-15, 1, "git status --short")
    .say(16).watch(21, 48).edit(70, `${BOARD}/plan.md`).shell(85, 2, "gh pr list").watch(100, 118)
    .briefSay(125, "worker-b").watch(129, 149).edit(155.5, `${BOARD}/plan.md`).read(168, `${BOARD}/plan.md`).brief(180, "worker-c").edit(183, `${BOARD}/plan.md`)
    .watch(190, 225).briefSay(240, "worker-b").watch(244, 268).edit(270.5, `${BOARD}/plan.md`).say(296).watchBehind(301, 345).over(306)
    .edit(360, `${BOARD}/plan.md`).shell(370, 2, "herdr pane list").say(396).watch(401, 410).say(411.5).watch(416, 470).over(480);
  // (nothing of its own running when either brief comes, so they meet at once; and it works on after)
  const b = busy(new Timeline(ZERO.meetings, WHO.second, "worker-b", "b").prompt(-100), LEDGER, -60, 520, [4, 7, 3, 6], [[112, 131], [140, 158], [185, 246], [378, 391]])
    .shell(190, 30.25, `python ${LEDGER}/tools/check.py`).edit(147, `${LEDGER}/src/part0.py`).grep(147.5).read(148, `${LEDGER}/notes.md`)   // (work that comes while the first brief is met)
    .brief(386, "worker-a");   // (the user's words cut that one: it goes home, and to its next call)
  const c = new Timeline(ZERO.meetings, WHO.third, "worker-c", "c").prompt(10).shell(22, 2, "git merge main").read(22, `${BOARD}/README.md`).send(50, "worker-b").read(75, `${BOARD}/plan.md`)
    .agent(90, 160).edit(165, `${BOARD}/plan.md`).shell(200, 9, "npm test").fail(215, 2, "npm run lint").watch(260, 310).edit(330, `${BOARD}/notes.md`)
    .brief(355, "worker-a").shell(385, 3, "git push origin q").read(385, `${BOARD}/notes.md`).unanswered(410, "python -c \"q\"").over(430);
  return { [`meeting-logs/projects/lead/${WHO.lead}.jsonl`]: `${lead}`, [`meeting-logs/projects/briefed/${WHO.second}.jsonl`]: `${b}`,
    [`meeting-logs/projects/coordinator/${WHO.third}.jsonl`]: `${c}` };
}

export const REPLAYS: Record<string, string> = { ...teardown(), ...commands(), ...noon(), ...meetings() };
