// THE GATHERER'S SESSIONS, MADE UP (made-logs.ts), for tests/gatherer.test.ts, the slow tests and the builder's
// comparison: seven sessions and the sub-agents of three of them, in seconds from AGENTS_ZERO. Each says what comes after
// what; the moments are made-clock.ts's, drawn by a seed, and those a test names are in AT. The tests' expected values are
// worked out from AT by the rule each tests, never by the code under test.
import { bash, CB, notice, receipt, text, use, type Rec } from "./made-log";
import { clock } from "./made-clock";
import { busy, Timeline } from "./made-replays";

const ZERO = "02:00:00";
export const AGENTS_ZERO = Date.parse(`2020-03-01T${ZERO}Z`) / 1000;
/** The moment `s` seconds in. */
export const when = (s: number) => new Date(Math.round((AGENTS_ZERO + s) * 1000)).toISOString();
const session = (n: number) => `00000000-0000-4000-8000-0000000000${n}`;
/** The sessions, and the sub-agents of the first three. */
export const AGENTS = { lead: session(21), fg: session(22), stop: session(23), mail: session(24), notes: session(25), plans: session(26), commits: session(27),
  early: "a000000000000b001", outer: "a000000000000b002", inner: ["a000000000000b003", "a000000000000b004", "a000000000000b005"], second: "a000000000000b006",
  fetches: ["a000000000000b007", "a000000000000b008"], stopped: "a000000000000b009",
  // (launched before the window opens, so only their ends are in it; and two that only a note names)
  gone: ["a000000000000c001", "a000000000000c002"], noted: ["a000000000000c003", "a000000000000c004"] };
/** Where each session begins. */
export const BEGINS = { fg: 3600, stop: 7200, mail: 10800, notes: 14400, plans: 18000, commits: 21600 };

/** A session's doings, with the sub-agents' records and what a test names by its own id. */
class Agent extends Timeline {
  call_(s: number, secs: number, id: string, name: string, input: Rec, answer?: unknown): this {
    return this.add(s, (l, c) => l.call(c, id, name, input)).add(s + secs, (l, c) => l.result(c, id, answer));
  }
  open(s: number, id: string, name: string, input: Rec): this { return this.add(s, (l, c) => l.call(c, id, name, input)); }
  /** A sub-agent sent off, not waited for: its receipt half a second on. */
  launch(s: number, id: string, agent: string): this {
    return this.call_(s, 0.5, id, "Agent", LAUNCH, [text(`Async agent launched\nagentId: ${agent}\nxxxx`)]);
  }
  /** Its end handed over: a prompt of the harness's. */
  returned(s: number, id: string, agent: string): this { return this.add(s, (l, c) => l.user(c, notice(agent, id))); }
  /** Command Bridge's watch, over with the user's words in it. */
  heard(s: number, until: number, id: string): this {
    return this.call_(s, until - s, id, "PowerShell", bash(`${CB}.cmd watch --lane worker-a --since 12 --context`), HEARD);
  }
  behind(s: number, until: number, id: string, job: string): this {
    return this.call_(s, 1, id, "PowerShell", bash(`${CB}.cmd watch --lane worker-a --since 12 --context --background`, true), receipt(job))
      .add(until, (l, c) => l.queue(c, "enqueue", notice(job, id))).add(until, (l, c) => l.queue(c, "dequeue")).add(until, (l, c) => l.user(c, notice(job, id)));
  }
  task(s: number): this { return this.add(s, (l, c) => l.user(c, "x".repeat(500))); }
  says(s: number): this { return this.add(s, (l, c) => l.say(c)); }
  /** What the harness sent to the model: the call `id` said again, with no moment. */
  copied(s: number, id: string, name: string, input: Rec): this { return this.add(s, (l, c) => l.request(c).blob("assistant", use(id, name, input))); }
  compacted(s: number): this {
    return this.add(s, (l, c) => l.system(c, "compact_boundary", { content: "x", compactMetadata: { trigger: "manual", preTokens: 640000, postTokens: 9000 } }));
  }
}
const LAUNCH = { subagent_type: "general-purpose", run_in_background: "true", x: "x".repeat(60) };
const HEARD = '{"count": 1}' + " ".repeat(80);
const SHOP = "D:/work/dev/shop", LEDGER = "D:/work/dev/ledger", BOARD = "D:/work/dev/board";
/** The Write whose result a test holds back. */
export const DRAWING = { file_path: `${BOARD}/flow.mmd`, content: "x".repeat(300) };

/** A lead with sub-agents: one long over, one that runs long with three of its own, one that answers sooner. */
function lead() {
  // before the window the tests look at: a sub-agent sent off and back, an install, two ends of sub-agents sent off earlier
  const b = clock(1, -1200), log = new Agent(ZERO, AGENTS.lead, "worker-a", "l").prompt(b.now());
  const early = b.short(), sentOff = b.short(), e = clock(2, early), earlyTask = e.soon();
  const earlyLog = new Agent(ZERO, AGENTS.lead, "", "e", AGENTS.early).task(earlyTask).search(e.short()).call(e.short(), 2, "WebFetch", { x: "x".repeat(20) });
  const earlyLast = e.middle();
  earlyLog.call_(earlyLast, 2, "toolu_made_earlylast", "WebFetch", { x: "x".repeat(20) }).says(e.short());
  const earlyBack = b.after(e.now()).short();
  log.launch(early, "toolu_made_early", AGENTS.early).over(sentOff).returned(earlyBack, "toolu_made_early", AGENTS.early)
    .background(b.short(), b.middle(), "winget install --id w --silent").over(b.middle())
    .returned(b.short(), "toolu_made_gone1", AGENTS.gone[0]).returned(b.short(), "toolu_made_gone2", AGENTS.gone[1]).over(b.short());

  // its watch in the foreground, the user's words in it; a sub-agent sent off, a watch behind it, and its turn over
  const c = clock(3, 0.25), heard = c.short(), heardEnd = c.middle();
  log.prompt(0.25).heard(heard, heardEnd, "toolu_made_heard1").read(c.short(), `${BOARD}/plan.md`).edit(c.short(), `${BOARD}/plan.md`);
  const outer = c.short(), behind1 = c.short(), say1 = c.short(), over1 = c.short(), back1 = c.long();
  log.launch(outer, "toolu_made_outer", AGENTS.outer).behind(behind1, back1, "toolu_made_behind1", "bmadebehind1").say(say1).over(over1)
    // the user's words again
    .grep(c.short()).edit(c.short(), `${LEDGER}/src/part1.py`);
  const second = c.short(), heard2 = c.short(), heard2End = c.middle();
  log.launch(second, "toolu_made_second", AGENTS.second).heard(heard2, heard2End, "toolu_made_heard2").edit(c.short(), `${SHOP}/README.md`).fail(c.short(), 1, "npm run lint");
  const say2 = c.short(), over2 = c.short();
  log.say(say2).over(over2);
  const s = clock(4, second), secondTask = s.soon(), secondThink = s.soon(), look = s.short(), ls = s.short(), secondLast = s.middle();
  const secondLog = new Agent(ZERO, AGENTS.lead, "", "s", AGENTS.second).task(secondTask).think(secondThink)
    .call_(look, 0.75, "toolu_made_look", "Read", { file_path: `${SHOP}/README.md` }, "x".repeat(450)).open(ls, "toolu_made_ls", "Bash", bash("ls /work/dev/shop | head"))
    .call_(secondLast, 1.25, "toolu_made_secondlast", "Edit", { file_path: `${SHOP}/docs/guide.md`, new_string: "x".repeat(27) }, "x".repeat(90)).says(s.short()).says(s.short());
  const secondBack = c.after(s.now()).long();
  log.returned(secondBack, "toolu_made_second", AGENTS.second).read(c.short(), `${SHOP}/README.md`);
  const behind2 = c.short(), say3 = c.short(), over3 = c.short(), back2 = c.long();
  log.behind(behind2, back2, "toolu_made_behind2", "bmadebehind2").say(say3).over(over3).edit(c.short(), `${BOARD}/plan.md`).edit(c.short(), `${SHOP}/README.md`);
  const run = c.short(), runEnd = run + 2.75;
  log.shell(run, 2.75, `python ${SHOP}/s1.py w | Out-Null; & ${CB}.cmd say --lane worker-a --now "q"`).over(c.short());

  // the long one: busy, then three of its own sent off and back, then busy again, a line of two commits, and its last edit
  const o = clock(5, outer), outerTask = o.soon(), outerLog = new Agent(ZERO, AGENTS.lead, "", "o", AGENTS.outer).task(outerTask);
  busy(outerLog, LEDGER, o.short(), outerTask + 400, [5, 3, 7, 4]);
  o.after(outerTask + 420);
  const sent = [0, 1, 2].map(() => o.short());
  const inner = (["Grep", "Grep", "Bash"] as const).map((tool, k) => {
    const i = clock(6 + k, sent[k]), task = i.soon(), sub = new Agent(ZERO, AGENTS.lead, "", `i${k}`, AGENTS.inner[k]).task(task).think(i.soon())
      .call(i.short(), 3, tool === "Grep" ? "Bash" : "Grep", tool === "Grep" ? bash("wc -l notes.md") : { path: LEDGER, x: "x" });
    const last = i.middle();
    sub.call_(last, 4, `toolu_made_inner${k}last`, tool, tool === "Grep" ? { path: LEDGER, x: "x".repeat(20) } : bash("python -c \"q\"")).says(i.short());
    return { task, last, end: i.now(), log: `${sub}` };
  });
  const back = inner.map((i) => o.after(i.end).short());
  sent.forEach((t, k) => outerLog.launch(t, `toolu_made_inner${k}`, AGENTS.inner[k]).returned(back[k], `toolu_made_inner${k}`, AGENTS.inner[k]));
  outerLog.search(o.short()).call(o.short(), 3, "WebSearch", { x: "x".repeat(20) }).call(o.short(), 3, "Monitor", { x: "x".repeat(40) });
  // (a minute's quiet, so what came before is out of the last minute's calls)
  const on = o.long();
  busy(outerLog, LEDGER, on, on + 650, [2, 3, 1]);
  outerLog.call(o.after(on + 665).short(), 3, "Bash", bash("cd /work/dev/ledger; git -C w add -A; git -C w commit -q -F a.txt 2>&1 | tail w; git -C w commit -q -F b.txt 2>&1 | tail w; git -C w log --oneline w"));
  const outerLast = o.short();
  outerLog.call_(outerLast, 0.25, "toolu_made_outerlast", "Edit", { file_path: `${LEDGER}/src/part1.py`, new_string: "x".repeat(40) }).says(o.short());
  // its answer, and nothing after it
  const outerBack = c.after(o.now()).long();
  log.returned(outerBack, "toolu_made_outer", AGENTS.outer);
  const compacted = c.after(outerBack + 1000).middle();
  log.compacted(compacted);

  const sub = (id: string) => `agent-logs/projects/p1/${AGENTS.lead}/subagents/agent-${id}`;
  const meta = (task: number, call: string, parent?: string) => JSON.stringify({ agentType: "general-purpose", description: `task ${task}`, toolUseId: call, ...(parent ? { parentAgentId: parent } : {}) });
  const logs = { [`agent-logs/projects/p1/${AGENTS.lead}.jsonl`]: `${log}`,
    [`${sub(AGENTS.early)}.jsonl`]: `${earlyLog}`, [`${sub(AGENTS.early)}.meta.json`]: meta(1, "toolu_made_early"),
    [`${sub(AGENTS.outer)}.jsonl`]: `${outerLog}`, [`${sub(AGENTS.outer)}.meta.json`]: meta(2, "toolu_made_outer"),
    ...Object.fromEntries(inner.flatMap((i, k) => [[`${sub(AGENTS.inner[k])}.jsonl`, i.log], [`${sub(AGENTS.inner[k])}.meta.json`, meta(3 + k, `toolu_made_inner${k}`, AGENTS.outer)]])),
    [`${sub(AGENTS.second)}.jsonl`]: `${secondLog}`, [`${sub(AGENTS.second)}.meta.json`]: meta(6, "toolu_made_second") };
  return { logs, at: { early, earlyTask, earlyLast, earlyBack, heard, heardEnd, outer, outerTask, outerLast, outerBack, say1, back1, second, secondTask, look, ls, secondLast, secondBack,
    heard2, heard2End, say2, say3, back2, run, runEnd, compacted, inner: inner.map(({ task, last }, k) => ({ task, last, back: back[k] })) } };
}

/** A lead that waits on each sub-agent it sends off, two of them, the first ended with its last call unanswered. */
function foreground() {
  const WATCH = bash(`& ${CB}.cmd watch --lane worker-b --since 12 --context`), AGENT = { subagent_type: "web-fetch", x: "x".repeat(60) };
  const page = { x: "x".repeat(20) };
  // (a background job's end, from before the window, handed over)
  const handed = BEGINS.fg + 0.25, c = clock(11, handed), log = new Agent(ZERO, AGENTS.fg, "worker-b", "f").returned(handed, "toolu_made_before", "bmadebefore").read(c.short(), `${BOARD}/plan.md`);
  const fetch = (k: number, answered: boolean) => {
    const call = c.short(), f = clock(42 + k, call), task = f.soon(), sub = new Agent(ZERO, AGENTS.fg, "", k ? "h" : "g", AGENTS.fetches[k]).task(task)
      .call(f.short(), 3, "WebFetch", page).call(f.short(), 3, "WebFetch", page);
    const last = f.short();
    if (answered) sub.call_(last, 4, `toolu_made_fetch${k}last`, "WebFetch", page); else sub.open(last, `toolu_made_fetch${k}last`, "WebFetch", page);
    const end = f.middle(), back = end + 0.06;      // (its call returns a moment after its own last record)
    sub.says(end);
    log.call_(call, back - call, `toolu_made_fetch${k}`, "Agent", AGENT, [text(`${"x".repeat(300)}\nagentId: ${AGENTS.fetches[k]}`)]);
    c.after(back);
    return { call, task, last, end, back, log: `${sub}` };
  };
  const first = fetch(0, false);
  log.shell(c.short(), 2.25, `& ${CB}.cmd say --lane worker-b --now "q"`);
  const drawing = c.short();
  log.call_(drawing, 0.25, "toolu_made_drawing", "Write", DRAWING).copied(c.short(), "toolu_made_drawing", "Write", DRAWING);
  const watch = c.short(), watchEnd = c.middle();
  log.call_(watch, watchEnd - watch, "toolu_made_waited", "PowerShell", WATCH, "x".repeat(30)).copied(c.short(), "toolu_made_waited", "PowerShell", WATCH);
  const next = fetch(1, true), read = c.short();
  log.read(read, `${BOARD}/flow.mmd`);
  const sub = (k: number) => `agent-logs/projects/p2/${AGENTS.fg}/subagents/agent-${AGENTS.fetches[k]}`;
  const meta = (k: number) => JSON.stringify({ agentType: "web-fetch", description: `task ${7 + k}`, toolUseId: `toolu_made_fetch${k}`, finished: true });
  const logs = { [`agent-logs/projects/p2/${AGENTS.fg}.jsonl`]: `${log}`, [`${sub(0)}.jsonl`]: first.log, [`${sub(0)}.meta.json`]: meta(0), [`${sub(1)}.jsonl`]: next.log, [`${sub(1)}.meta.json`]: meta(1) };
  return { logs, at: { handed, first, next, drawing, watch, watchEnd, readEnd: read + 0.5 } };
}

/** A session that stops the sub-agent it sent off, a moment before that one's last call comes back. */
function stopping() {
  const c = clock(15, BEGINS.stop), log = new Agent(ZERO, AGENTS.stop, "worker-c", "s").read(c.short(), `${SHOP}/README.md`).shell(c.short(), 2, `python ${SHOP}/scripts/s22.py w`);
  const launch = c.short(), s = clock(16, launch), task = s.soon(), sub = new Agent(ZERO, AGENTS.stop, "", "t", AGENTS.stopped).task(task).grep(s.short());
  const last = s.short(), stop = last + 0.25;
  sub.call_(last, 0.5, "toolu_made_stoppedlast", "Bash", bash("ls docs"));
  c.after(stop);
  log.launch(launch, "toolu_made_stopped", AGENTS.stopped).call_(stop, 0.5, "toolu_made_stop", "TaskStop", { task_id: AGENTS.stopped })
    .background(c.short(), c.middle(), `& ${CB}.cmd watch --lane worker-c --since 12 --context --background`);
  const path = `agent-logs/projects/p3/${AGENTS.stop}`;
  const logs = { [`${path}.jsonl`]: `${log}`, [`${path}/subagents/agent-${AGENTS.stopped}.jsonl`]: `${sub}`,
    [`${path}/subagents/agent-${AGENTS.stopped}.meta.json`]: JSON.stringify({ agentType: "general-purpose", description: "task 9", toolUseId: "toolu_made_stopped" }) };
  return { logs, at: { task, last, stop } };
}

/** Four that run alone: prompts and a letter; notes; a commit planned and described; four commits. */
function alone() {
  const m = clock(17, BEGINS.mail + 0.25), prompt = m.now();
  const mail = new Agent(ZERO, AGENTS.mail, "worker-i", "m").prompt(prompt).read(m.short(), `${BOARD}/README.md`).shell(m.short(), 2, "agent-mail describe").grep(m.short())
    .fail(m.short(), 2, "npm ls -g").shell(m.short(), 3, "gh run view w -R a/b --json w").over(m.short()).prompt(m.long()).write(m.short(), `${BOARD}/letter.md`);
  const letter = m.short();
  mail.shell(letter, 2, `agent-mail send --from worker-j:worker-i --to worker-j:worker-k --subject "q" --body-file ${BOARD}/letter.md --reply-to w`)
    .send(m.short(), AGENTS.noted[0]).background(m.short(), m.middle(), "agent-mail watch w --timeout 60").over(m.short());
  const n = clock(18, BEGINS.notes), told = n.short(), briefed = n.short();
  const notes = new Agent(ZERO, AGENTS.notes, "worker-d", "n").send(told, AGENTS.noted[1]).shell(briefed, 2, `command-bridge brief --lane worker-a "qqqq"`)
    .shell(n.short(), 1, `& D:/work/dev/shop/scripts/s23.ps1; $v; w -lt w "q; q"`).background(n.short(), n.middle(), "dotnet build").over(n.short());
  const p = clock(19, BEGINS.plans);
  const plans = new Agent(ZERO, AGENTS.plans, "worker-q", "q").call(p.short(), 2, "Bash", bash("python qx.py put-several plan 2>&1 | python -c \"q\" 2>&1 | head w"))
    .call(p.short(), 2, "Bash", bash("python qx.py put-several describe 2>&1 | head w")).read(p.short(), `${SHOP}/README.md`).call(p.short(), 1, "Bash", bash("git -C D:/work/dev/shop status --short --branch | head w"));
  const c = clock(20, BEGINS.commits), commits = new Agent(ZERO, AGENTS.commits, "worker-p", "c").shell(c.short(), 1, "git status --short w \"q\"");
  for (let k = 0; k < 4; k++) commits.shell(c.short(), 2, `python qx.py put-several apply -m "notes\\f${k}.md" --file "q" --human`);
  const logs = { [`agent-logs/projects/p4/${AGENTS.mail}.jsonl`]: `${mail}`, [`agent-logs/projects/p5/${AGENTS.notes}.jsonl`]: `${notes}`,
    [`agent-logs/projects/p6/${AGENTS.plans}.jsonl`]: `${plans}`, [`agent-logs/projects/p7/${AGENTS.commits}.jsonl`]: `${commits}` };
  return { logs, at: { prompt, letter, told, briefed } };
}

const made = { lead: lead(), fg: foreground(), stop: stopping(), alone: alone() };
/** The moments a test names, in seconds from AGENTS_ZERO, as the clocks laid them out. */
export const AT = { lead: made.lead.at, fg: made.fg.at, stop: made.stop.at, alone: made.alone.at };
export const AGENT_LOGS: Record<string, string> = { ...made.lead.logs, ...made.fg.logs, ...made.stop.logs, ...made.alone.logs };
