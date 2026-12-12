// What a file or a command is, and the sizes of the building: shared by the reader (from the logs) and the transform (from
// the agent-state documents). Node-free, so the transform also runs in the page on a fixture (spec 002 FR7).

export const ACTIVE_S = 3 * 3600;   // a session with no log write for this long is not in the building
// A STATION'S TOUCHES COUNT FOR A WEEK, AND THE GATHERER'S STREAM KEEPS AT LEAST THAT (E2): the touches are
// counted from the stream (counts.ts), so it keeps every day file that could hold an event from the last WEEK_S
// (stream.ts), and a restart that counts again from it loses none.
export const WEEK_S = 7 * 24 * 3600;
// WHAT'S LIT EXPIRES SOONER (JJ: "I think we need to, I don't know, expire sooner"). A few hours
// lights many more stations and floors than 15 minutes does; 10 or 30 minutes light about as many. What someone stands at always stays.
export const RETAIN_S = 900;
export const MAX_OBJECTS = 12;      // a floor stays readable however many files the repo has (the reader's /state)
// A FLOOR'S STATIONS FOLLOW ITS AGENTS (the project owner: "that cap should be dynamic. It should have a minimum" · "it should
// be computed by how many agents are live currently" · "I wouldn't want it to flicker if I have more than eight agents ... and
// for some reason they all work on the same repo. Or even sub-agents"): the world shows at least MIN_STATIONS on a floor and
// STATIONS_PER_AGENT for each agent or sub-agent on it, the room kept until the floor empties. Measured on a generated fleet,
// this takes the stations shown from about 106 to 71 and the fullest floor from 17 to 11, where a fixed cap of 8 held a
// crowded floor to 8 and the floors' 15-minute window, kept, is what holds their flicker down.
export const MIN_STATIONS = 8;
export const STATIONS_PER_AGENT = 3;
export const CMD_BOXES = 6;         // the commands that get their own floor: the busiest few, plus any in use
// A COMMAND EARNS A FLOOR BY WHAT IT SHOWS (JJ: "We shouldn't have a command floor that just has one command in it." ·
// "we shouldn't have a floor with just one machine in it unless that floor is a repo."): a command has its own floor only
// while more than this many of its own subcommands are showing, lit in RETAIN_S or stood at now; with this many or fewer
// it's one station, named for it, on the shared floor. Earned and shown are the same set, so a command floor never stands
// with one station. A repo's floor may hold one.
export const SHARED_MAX_SUBS = 1;
export const SHARED_FLOOR = "$ commands";
/** PYTHON AND NODE ARE FLOORS OF THEIR OWN (JJ: "I like three. That was my idea. We should do three."): every run of
 * their canonical tools (shell.ts ecoTool) stands on one, the tool it started its station; a script in a repository stays
 * on that repository's floor. Its tools are its subcommands, read through the launcher (`python -m pytest` is pytest), and
 * it earns its floor as any command does, by SHARED_MAX_SUBS (JJ: "if we notice that so far the usage of Python
 * subcommands is just one subcommand. Of course it's on a shared floor."). The key is a command floor's; the name is the
 * one the owner gave them. */
export const ECO_FLOORS = { python: { key: "$ python", name: "Python" }, node: { key: "$ node", name: "Node" } } as const;
/** An ecosystem floor's name by its key, else the key. */
export const floorName = (key: string): string => Object.values(ECO_FLOORS).find((f) => f.key === key)?.name ?? key;
export const MAX_SUBS = 12;
// THE SCRATCH FLOOR: WORK OUTSIDE EVERY REPOSITORY HAS A PLACE (the project owner: "I think we should have like a floor that
// is like trash ... that represents that scratch pad slash no-repo. You know, it is a floor that is disorganized, it does not
// have stations per se." · "there must be some piling or stacking, you know, because the scratch pads had a lot of files" ·
// "I would not want the scratch pad floor to cause the colony to grow." · "that floor should accommodate to whatever size
// the colony is at and the boxes should pile up, as necessary"). One floor, with no stations of its own: a file someone
// stands at is a loose box with its name, and every other file of the window is on the pile, a box a file. THE PILE USES
// THE FLOOR'S WHOLE WIDTH BEFORE ITS HEIGHT IS CAPPED: it lies along every place the floor has left, a row of boxes across
// them all before the next row begins above, and only past what that holds does its count alone carry the rest. The floor
// has as many places as the widest other floor has stations, never more, so it never widens the colony.
export const SCRATCH_FLOOR = "~ scratch";
/** The pile's id among the floor's things, its first place's: no file's, since a scratch file's id has a `/` in it
 * (`scratchId`). Its further places are `pileId(1)`, `pileId(2)`, ...; the first carries its shares and its spend,
 * and is where an agent with no box of its own stands. */
export const SCRATCH_PILE = "pile";
export const pileId = (i: number) => (i === 0 ? SCRATCH_PILE : `${SCRATCH_PILE}-${i + 1}`);
/** The rows one place of the pile holds, from the floor up: three boxes, two and one, inside one station's room and under
 * the ceiling. The page draws them so (src/web/layout.ts `boxPile`). */
export const PILE_ROWS = [3, 2, 1] as const;
/** The most boxes one place of the pile holds. */
export const SCRATCH_STACK_MAX = PILE_ROWS.reduce((a: number, b) => a + b, 0);
/** How many places a pile of `files` takes of the `room` the floor has for it: as many as its first row needs, a box a file,
 * so it is one row wide across the floor before any place has a second; one at least, and never more than there is room. */
export const pilePlaces = (files: number, room: number) => Math.max(1, Math.min(room, Math.ceil(files / PILE_ROWS[0])));
/** THE BOXES AT EACH OF THE PILE'S PLACES, a box a file to what the places hold: the first row fills across every place,
 * then the second above it, then the third, each from the first place on, so the pile is as wide as it can be before it is
 * any higher. `places` is `pilePlaces`' answer, never more than the first row needs, so every place has a box. */
export function pileStacks(files: number, places: number): number[] {
  const out = Array.from({ length: Math.max(1, places) }, () => 0);
  // (the rows hold what they hold: boxes past them are never placed)
  let left = files;
  for (const row of PILE_ROWS) for (let i = 0; i < out.length && left > 0; i++) { const n = Math.min(row, left); out[i] += n; left -= n; }
  return out;
}
/** THE FILES AT EACH OF THE PILE'S PLACES, what each place's name counts (the first look at the floor: only the first place
 * had a count, "13 FILES", and the other groups none, so one group read as holding them all): a box a file, so a place's
 * files are its boxes (`stacks`, `pileStacks`' answer); and when the pile holds more files than its places have boxes for,
 * the files past them are shared out a place at a time from the first, so the counts along the floor always add up to
 * `files`. */
export function pileCounts(files: number, stacks: readonly number[]): number[] {
  const out = [...stacks];
  for (let left = files - out.reduce((a, b) => a + b, 0), i = 0; left > 0 && out.length; left--, i = (i + 1) % out.length) out[i]++;
  return out;
}
/** A SCRATCH FILE'S ID AMONG THE FLOOR'S THINGS, NEVER ITS PATH: a repository's file is known by its path inside the
 * repository, but a scratch file has only its whole path, which names the user's home folder, and a world document is saved
 * in fixtures, shots and reports. So: a short hash of the whole path (either separator the same), then the file's name, which
 * is all the page shows. Two files of one name in two folders stay two things. */
export function scratchId(path: string): string {
  const unix = path.replaceAll("\\", "/");
  let h = 0x811c9dc5;
  for (let i = 0; i < unix.length; i++) { h ^= unix.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return `${(h >>> 0).toString(16).padStart(8, "0")}/${baseName(unix)}`;
}
/** A BACKGROUND JOB'S OUTPUT FILE, the harness's `tasks/<id>.output`, and the job's id in it. A read of a job's own output
 * is that job's, never a place of its own: spend lands where the job was launched (attribution.ts `output_of`), and the agent
 * is not sent to a scratch box for it (world.ts touchOf; a lead reads its watch's output at every wake, and would live on the
 * scratch floor). One pattern for the stream's adapter (claude-code.ts) and the file's reader (reader.ts). */
export const TASK_OUTPUT = /[\\/]tasks[\\/](\w+)\.output$/;
export const taskOutputId = (path: string): string | undefined => TASK_OUTPUT.exec(path)?.[1];
/** A path that is somewhere: absolute, with either separator. A relative one is relative to nobody knows where. */
export const isAbsolutePath = (path: string) => /^([a-zA-Z]:)?[\\/]/.test(path);

interface Piled { id: string; kind: string; top: string; t: number; n: number; lit: boolean; shares: Record<string, number>; f?: number }
/**
 * The scratch floor's things, from every scratch file of the window (`all`): a loose box for each file someone stands at
 * (`stood`), most wanted first (`by`), and the pile for the rest, along every place the boxes leave (`pilePlaces`). `most`:
 * how many things the floor may hold, the pile's places included; at least a box and one place of the pile. Files stood at
 * past that are on the pile too (`piled`: their ids), their agents standing at its first place. No pile with nothing on it;
 * nothing at all (`things` empty) when no file is stood at and none was touched since `since`. `files`: how many the pile
 * holds; `stacks`: the boxes at each of the pile's places, by its id (`pileStacks`).
 */
export function scratchThings<T extends Piled>(all: readonly T[], stood: (th: T) => boolean, most: number, since: number,
                                               by: (a: T, b: T) => number): { things: Piled[]; piled: Set<string>; files: number; stacks: Map<string, number> } {
  const here = all.filter(stood).sort(by);
  if (!here.length && !all.some((th) => th.t >= since)) return { things: [], piled: new Set(), files: 0, stacks: new Map() };
  const room = Math.max(2, most);
  // (every file stood at has a box when they all fit beside the pile, or when there is no pile to make room for)
  const loose = here.length === all.length && here.length <= room ? here : here.slice(0, room - 1);
  const rest = all.filter((th) => !loose.includes(th));
  const things: Piled[] = loose.map((th) => ({ ...th, lit: true }));
  const stacks = new Map<string, number>();
  if (rest.length) {
    const shares: Record<string, number> = {};
    for (const th of rest) for (const [who, n] of Object.entries(th.shares)) shares[who] = (shares[who] ?? 0) + n;
    const t = rest.reduce((m, th) => Math.max(m, th.t), 0), n = rest.reduce((s, th) => s + th.n, 0);
    pileStacks(rest.length, pilePlaces(rest.length, room - loose.length)).forEach((boxes, i) => {
      stacks.set(pileId(i), boxes);
      things.push({ id: pileId(i), kind: "pile", top: "", t, n: i === 0 ? n : 0, lit: true, shares: i === 0 ? shares : {} });
    });
  }
  return { things, piled: new Set(rest.map((th) => th.id)), files: rest.length, stacks };
}
// WHAT'S DISPLAYED IS TRUE (an audit): an agent is shown at a thing only for this long after its own call, or
// while that call is open. An agent was shown writing 6 minutes after its turn ended. A live check of each agent against its own log holds it.
export const AT_MAX_S = 60;

// FREQUENCY AND RECENCY (JJ: "maybe we need to use an algorithm of frequency" · "Frequency and recency,
// maybe"): a station's score is the sum over its touches of a half every `HALF_LIFE_S`, highest nearest the ladder (
// "the most recent ... should appear closest to the ladder"). Ten minutes, replayed on a recorded notebook floor (24 renders
// of a chart, each a new file): the newest one 1.33 stations out on average against 3.46 by first-free-slot, where 30
// minutes let a chart read twice eight minutes before outrank it; and a command used 40 times in the last hour still scores
// about 9.5, ahead of one used once just now, so the user's most-used order holds on a command floor.
export const HALF_LIFE_S = 600;
/** Under this both are quiet (about an hour and more since): their lifetime count orders them, not a shuffle of near zeros. */
export const QUIET_SCORE = 0.01;
const decay = (s: number) => 0.5 ** (s / HALF_LIFE_S);
/** A station's score at `now`: `f` is its score as of its last touch `t` (a thing from before scores: its count). */
export const scoreAt = (th: { f?: number; n: number; t: number }, now: number) => (th.f ?? th.n) * decay(Math.max(0, now - th.t));
/** One more touch at `t`, in or out of order: its score as of its (new) last touch. */
export function touched(th: { f?: number; n: number; t: number }, t: number): number {
  if (!th.n) return 1;
  return t >= th.t ? scoreAt(th, t) + 1 : (th.f ?? th.n) + decay(th.t - t);
}
/** Most wanted first: the higher score; both quiet, the more touches; then the newer, then by name. */
export const byScore = (now: number) => (a: { id: string; f?: number; n: number; t: number }, b: { id: string; f?: number; n: number; t: number }) => {
  const sa = scoreAt(a, now), sb = scoreAt(b, now);
  if (Math.max(sa, sb) >= QUIET_SCORE && sa !== sb) return sb - sa;
  return b.n - a.n || b.t - a.t || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
};

const DOCS = new Set([".md", ".mdx", ".rst", ".txt", ".adoc"]);
const CONFIG = new Set([".json", ".yaml", ".yml", ".toml", ".ini", ".cfg", ".conf", ".xml", ".lock"]);
const ASSETS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".mp4", ".webm", ".wav", ".mp3", ".ttf", ".woff2", ".pdf"]);
const DATA = new Set([".csv", ".tsv", ".parquet", ".sqlite", ".db", ".sql", ".jsonl", ".ipynb"]);
const SCRIPTS = new Set([".sh", ".ps1", ".bat", ".cmd"]);
const GLUE = /^(select-object|where-object|foreach-object|sort-object|measure-object|group-object|convertfrom-json|convertto-json|format-table|format-list|out-string|out-null|out-host|write-output|write-host|tee-object|get-content|head|tail|sort|uniq|wc|jq|cut|tr|xargs|echo|printf)$/;

/** A path's last part, with either separator. */
export const baseName = (path: string) => path.replaceAll("\\", "/").split("/").pop() as string;

/** The kind of object a file is, from its name alone: where it sits says nothing (JJ). */
export function fileKind(rel: string): string {
  const name = baseName(rel).toLowerCase(), dot = name.lastIndexOf("."), ext = dot > 0 ? name.slice(dot) : "";
  if (name === ".env" || name.startsWith(".env.") || ext === ".pem" || ext === ".key" || name.includes("secret") || name.includes("token")) return "secrets";
  if (ASSETS.has(ext)) return "assets";
  if (name.startsWith("test_") || /[._](test|spec)\.\w+$/.test(name)) return "tests";
  if (DOCS.has(ext)) return "docs";
  if (DATA.has(ext)) return "data";
  if (SCRIPTS.has(ext)) return "scripts";
  if (CONFIG.has(ext) || name.startsWith(".") || name === "dockerfile" || name === "makefile") return "config";
  return "source";
}

// a user's own commands, from `TNI_TOOLS` (tools.ts, which adds them at start; this module stays Node-free)
const OWN_FAMILIES = new Map<string, string>();
export function addFamilies(families: Record<string, string>): void {
  for (const [cmd, family] of Object.entries(families)) OWN_FAMILIES.set(cmd.toLowerCase(), family);
}

/** Which machine a command is: Command Bridge's table, so 'other' stays rare. Null for pipeline glue. */
export function familyOf(cmd: string, sub: string | null): string | null {
  const c = cmd.toLowerCase(), s = (sub ?? "").toLowerCase();
  if (GLUE.test(c)) return null;
  const own = OWN_FAMILIES.get(c);
  if (own) return own;
  if ((c === "gh" && /release|deploy/.test(s)) || /^(deploy|vercel|netlify|flyctl|fly|wrangler|docker|az|aws|kubectl|terraform)$/.test(c) || (c === "npm" && s === "publish")) return "deploy";
  if (c === "git" || c === "gh") return "git";
  if (/^(rg|grep|find|fd|ag|ack|select-string|get-childitem|ls|glob)$/.test(c)) return "search";
  if (/^(python|python3|py|node|npm|npx|pnpm|pytest|uv|pip|cargo|go|deno|bun|jupyter|pwsh|powershell|bash|sh)$/.test(c) || /\.(py|ps1|sh|js|mjs|ts|cmd|bat)$/.test(c)) return "script";
  if (/^(curl|wget|invoke-webrequest|iwr|webfetch|websearch|http)$/.test(c)) return "web";
  if (c === "herdr") return "herdr";
  if (c === "command-bridge" || c === "cb") return "bridge";
  if (/^(codex|claude|opencode|gemini|aider)$/.test(c)) return "delegate";
  if (/^(agent-mail|gog|jira|mcporter)$/.test(c)) return "telegraph";
  if (/^(copy-item|move-item|remove-item|new-item|rename-item|test-path|set-content|out-file|expand-archive|compress-archive|cp|mv|rm|rmdir|robocopy|xcopy|obsidian\.com)$/.test(c)) return "files";
  return "other";
}
