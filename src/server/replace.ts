// A SERVER REPLACES A GATHERER OLDER THAN ITSELF. The gatherer runs whoever starts first and outlives its server, so a server
// started from a new build found the old gatherer on the port and followed it: a route the new server needs (its counts,
// /tallies) answered 404, and the stations showed nothing with nothing said. And a restart script that stops only the server
// never stops the gatherer. So a server asks the gatherer which build it runs (/build) and, when it is this server's own
// gatherer file rebuilt since that gatherer started, asks it to leave (/leave) and starts its own. A gatherer from before
// /build can't be asked: on its first start a server finds the process holding the agents port and stops it, but only
// when its command line runs this server's own gatherer file. A gatherer of another checkout (a spare's, a worktree's) is
// never touched: it is named in the log and left running.

/** What a gatherer says of its build at /build. `file`: the gatherer file it runs; `builtMs`: that file's modification
 *  time when the gatherer started. */
export interface Build { pid: number; file: string; builtMs: number }

/** A path as Windows compares it: forward or back slashes alike, any case. A gatherer started as `node <root>/x/dist/agents.js`
 *  and one started as `node <root>\X\Dist\agents.js` run the same file. */
export const samePath = (a: string, b: string): boolean => a.replace(/\//g, "\\").toLowerCase() === b.replace(/\//g, "\\").toLowerCase();

/**
 * What a server does with the gatherer on its port, from its answer to /build (`answer`: the build it said; "missing":
 * a 404, a gatherer from before /build; null: nothing answered, none runs) and this server's own gatherer file (`mine`, with
 * its modification time now). `start`: none runs, start ours as before. `keep`: it runs this build. `leave`: it runs this
 * file from before its last build, ask it to leave. `stop-old`: it is from before /build, so find its process. `other`: it
 * runs another checkout's file, leave it alone.
 */
export function gathererAction(answer: Build | "missing" | null, mine: { file: string; mtimeMs: number }): "start" | "keep" | "leave" | "stop-old" | "other" {
  if (answer === null) return "start";
  if (answer === "missing") return "stop-old";
  if (!samePath(answer.file, mine.file)) return "other";
  return answer.builtMs < mine.mtimeMs ? "leave" : "keep";
}

/**
 * THE ONE PROCESS A SERVER MAY STOP FOR A GATHERER THAT CAN'T BE ASKED: the one that both holds the agents port (`holders`)
 * and whose command line runs this server's own gatherer file (`mine`), the path matched whole, slashes and case alike.
 * A file name alone would match every checkout's gatherer and every isolated rig's; a process on another port, or one
 * running another checkout's file, is left alone. Each process: its pid and its command line.
 */
export function oldGatherers(procs: readonly { pid: number; cmd: string }[], holders: readonly number[], mine: string): number[] {
  const want = mine.replace(/\//g, "\\").toLowerCase();
  return procs.filter((p) => holders.includes(p.pid) && runsFile(p.cmd, want)).map((p) => p.pid);
}

/** What the replacement needs of the machine, given by main.ts (and by the tests, as stand-ins). `ask`: a request to the
 *  gatherer (null: nothing answered); `processes`: the pids holding the agents port and every node process's command line
 *  (null: this system can't say); `stop`: end a process; `held`: whether anything still holds the port. */
export interface Machine {
  ask(path: string, method?: "GET" | "POST"): Promise<{ status: number; text: string } | null>;
  processes(): Promise<{ holders: number[]; procs: { pid: number; cmd: string }[] } | null>;
  stop(pid: number): void;
  held(): Promise<boolean>;
  log(line: string): void;
  sleep(ms: number): Promise<void>;
}

/** How long a gatherer asked to leave, or stopped, gets to free the port. */
export const FREE_MS = 10_000;

/**
 * BEFORE A SERVER STARTS ITS GATHERER: an older one of its own file on the port is asked to leave (or, from before /leave,
 * stopped), and the port waited for; anything else is left as it is. Every step is said. Returns what it did.
 */
export async function replaceOld(mine: { file: string; mtimeMs: number }, m: Machine): Promise<ReturnType<typeof gathererAction> | "stopped" | "not-found"> {
  const r = await m.ask("/build");
  let answer: Build | "missing" | null = null;
  if (r?.status === 404) answer = "missing";
  else if (r?.status === 200) { try { answer = JSON.parse(r.text) as Build; } catch { answer = null; } }
  const action = gathererAction(answer, mine);
  if (action === "other") m.log(`tni: the gatherer on the port (pid ${(answer as Build).pid}) runs another checkout's ${(answer as Build).file}: left running`);
  if (action === "leave") {
    m.log(`tni: the gatherer on the port (pid ${(answer as Build).pid}) runs ${mine.file} from before its last build: asking it to leave`);
    await m.ask("/leave", "POST");
    await freed(m);
  }
  if (action !== "stop-old") return action;
  // FROM BEFORE /build: only the process that holds the port AND runs this server's own gatherer file (oldGatherers)
  const ps = await m.processes();
  if (!ps) { m.log("tni: the gatherer on the port is older than this server, and this system can't name its process: left running"); return "not-found"; }
  const pids = oldGatherers(ps.procs, ps.holders, mine.file);
  if (!pids.length) { m.log(`tni: the gatherer on the port is older than this server, but no process holding it runs ${mine.file}: left running`); return "not-found"; }
  for (const pid of pids) {
    m.log(`tni: stopping the gatherer from before this build: pid ${pid}, ${ps.procs.find((p) => p.pid === pid)!.cmd}`);
    m.stop(pid);
  }
  await freed(m);
  const after = await m.processes();
  const left = after ? pids.filter((p) => after.procs.some((x) => x.pid === p)) : [];
  m.log(left.length ? `tni: still running after the stop: pid ${left.join(", ")}` : `tni: stopped, no longer running: pid ${pids.join(", ")}`);
  return "stopped";
}

/** Waits up to FREE_MS for the port to be free, and says whether it is. */
async function freed(m: Machine): Promise<void> {
  for (let waited = 0; waited < FREE_MS && await m.held(); waited += 200) await m.sleep(200);
  m.log(await m.held() ? `tni: the agents port is still held after ${FREE_MS / 1000} s` : "tni: the agents port is free");
}

/** Whether a command line runs `want` (normalized: back slashes, lower case) as one argument, quoted or not. */
function runsFile(cmd: string, want: string): boolean {
  const args = cmd.match(/"[^"]*"|\S+/g) ?? [];
  return args.some((a) => a.replace(/^"|"$/g, "").replace(/\//g, "\\").toLowerCase() === want);
}
