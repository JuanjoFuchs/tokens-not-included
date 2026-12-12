// THE LOGS OF A LEAD'S OWN CALLS, MADE UP (made-logs.ts), for tests/min-play.test.ts and the builder's comparison
// (tests/builder.test.ts): what a lead and the coordinator it briefs call. Each says what comes after what; the moments are
// made-clock.ts's, drawn by a seed, and those a test names are in PLAYED.
import { CB } from "./made-log";
import { clock, type Clock } from "./made-clock";
import { busy, Timeline, WHO } from "./made-replays";

const ZERO = "10:00:00";
/** The zero, in clock seconds; every moment below is seconds from it. */
export const PLAY = Date.parse(`2020-03-01T${ZERO}Z`) / 1000;
const BOARD = "D:/work/dev/board", SHOP = "D:/work/dev/shop", LEDGER = "D:/work/dev/ledger";

/** Calls one after another, each to another place, so each is a thing to draw. */
const round = (line: Timeline, c: Clock, calls: readonly ["read" | "edit" | "write", string][]) => { for (const [k, path] of calls) line[k](c.short(), path); };
/** Its words to the user, and its watch again until they answer. */
const saysAndWatches = (line: Timeline, c: Clock) => line.say(c.short()).watch(c.short(), c.middle());

/** More of the same: rounds of calls between words and watches. */
const more = (line: Timeline, c: Clock) => {
  for (let k = 0; k < 4; k++) {
    round(line, c, [["read", `${SHOP}/src/part${k}.ts`], ["edit", `${SHOP}/src/part${k}.ts`], [k % 2 ? "write" : "edit", `${BOARD}/status.md`]]);
    saysAndWatches(line, c);
  }
};

function lead() {
  const line = new Timeline(ZERO, WHO.lead, "worker-a", "p"), c = clock(31, 0);
  // works between its watches
  line.prompt(c.short()).read(c.short(), `${BOARD}/README.md`).watch(c.short(), c.middle());
  const works = c.now();
  round(line, c, [["edit", `${BOARD}/status.md`], ["read", `${SHOP}/src/fees.ts`], ["edit", `${SHOP}/src/fees.ts`]]);
  saysAndWatches(line, c);
  round(line, c, [["read", `${BOARD}/plan.md`], ["edit", `${BOARD}/plan.md`]]);
  line.grep(c.short());
  round(line, c, [["write", `${BOARD}/notes.md`]]);
  line.fail(c.short(), 2, "npm run lint");
  round(line, c, [["read", `${SHOP}/src/rates.ts`], ["edit", `${SHOP}/src/rates.ts`]]);
  // (a second edit of it, one thing drawn with the first)
  line.edit(c.now() + 2, `${SHOP}/src/rates.ts`).shell(c.short(), 3, "npm test");
  saysAndWatches(line, c);
  line.brief(c.short(), "worker-c");
  c.middle();
  round(line, c, [["write", `${BOARD}/status.md`], ["read", `${LEDGER}/notes.md`], ["edit", `${LEDGER}/notes.md`]]);
  line.fail(c.short(), 1, "git push origin q");
  round(line, c, [["read", `${BOARD}/status.md`], ["edit", `${SHOP}/README.md`], ["write", `${SHOP}/docs/guide.md`], ["read", `${BOARD}/notes.md`]]);
  saysAndWatches(line, c);
  more(line, c);
  line.over(c.short());
  const worked = c.now();

  // its watch and its words in the background, its turn over; then a search, a page read, and soon after edited five times
  c.long();
  line.prompt(c.short());
  c.long();
  const page = c.now(), behind = c.short();
  line.watchBehind(behind, behind + 160).background(c.short(), c.now() + 3, `${CB}.cmd say --lane worker-a --now "q"`, null).over(c.short());
  const over = c.now(), read = c.middle() + 4;
  line.grep(read - 4).read(read, `${BOARD}/page.html`);
  // (the read held to the first edit: past a short gap, inside the 20 s an agent is at work after a call)
  const first = read + 12.5, edits = [0, 2.5, 5.25, 7.5, 10.25].map((s) => first + s);
  for (const t of edits) line.edit(t, `${BOARD}/page.html`);
  c.after(edits[4]);
  saysAndWatches(line, c);
  const paged = c.now();

  // a brief to the coordinator, a Write before the two have met, and its watch again
  c.long(); c.long();
  line.prompt(c.short()).read(c.short(), `${BOARD}/status.md`).watch(c.short(), c.middle());
  const briefs = c.now(), briefed = c.short(), wrote = c.short();
  line.brief(briefed, "worker-b", 1).write(wrote, `${BOARD}/status.md`).watch(c.short(), c.long());
  // (the program is a variable's: a brief and a watch in one call)
  line.shell(c.short(), 4, `$v='${CB}.cmd'; & $v brief --lane worker-c "q"; & $v watch --lane worker-a --since 12 --context`);
  c.middle();
  round(line, c, [["read", `${LEDGER}/notes.md`], ["edit", `${LEDGER}/notes.md`], ["read", `${SHOP}/src/rates.ts`]]);
  saysAndWatches(line, c);
  round(line, c, [["write", `${BOARD}/page.html`], ["edit", `${SHOP}/src/rates.ts`]]);
  line.call(c.short(), 0.5, "Glob", { path: BOARD, x: "x".repeat(20) });
  round(line, c, [["read", `${BOARD}/page.html`], ["edit", `${BOARD}/page.html`], ["read", `${LEDGER}/out.md`]]);
  line.compact(c.short()).prompt(c.short());
  round(line, c, [["read", `${BOARD}/plan.md`], ["edit", `${BOARD}/plan.md`], ["edit", `${BOARD}/status.md`]]);
  saysAndWatches(line, c);
  round(line, c, [["read", `${SHOP}/README.md`], ["edit", `${SHOP}/README.md`], ["write", `${LEDGER}/out.md`], ["read", `${BOARD}/status.md`]]);
  line.watch(c.short(), c.middle());
  more(line, c);
  return { log: `${line}`, at: { works, worked, page, over, read, edits, paged, briefs, briefed, wrote, done: c.now() } };
}
const made = lead();
/** The moments the tests name: each stretch's start and end, and the calls they ask about. */
export const PLAYED = made.at;

/** The coordinator: at work through every stretch, quiet when a brief reaches it, with a sub-agent of its own and words back. */
function coordinator(): string {
  const line = new Timeline(ZERO, WHO.second, "worker-b", "q"), at = PLAYED, c = clock(32, at.works);
  busy(line.prompt(at.works - 1), LEDGER, at.works, at.worked, [6, 11, 4, 9]);
  line.brief(c.after(at.worked + 10).short(), "worker-a").watchBehind(c.short(), c.middle()).over(c.short());
  busy(line.prompt(at.page - 40), LEDGER, at.page - 30, at.paged, [8, 5, 12], [[at.over, at.edits[4]]]);
  line.brief(c.after(at.paged + 10).short(), "worker-a").agent(c.short(), c.middle()).send(c.short(), "worker-a").over(c.short());
  busy(line.prompt(at.briefs - 50), LEDGER, at.briefs - 40, at.done, [7, 4, 10], [[at.briefed - 12, at.wrote + 25]]);
  c.after(at.done + 10);
  return `${line.compact(c.short()).prompt(c.short()).read(c.short(), `${LEDGER}/README.md`).brief(c.short(), "worker-a").over(c.short())}`;
}

export const PLAYS: Record<string, string> = { [`min-play-logs/projects/lead/${WHO.lead}.jsonl`]: made.log,
  [`min-play-logs/projects/coordinator/${WHO.second}.jsonl`]: coordinator() };
