// WHETHER THE GATHERER ASKS HERDR: `herdr pane list` names the panes of the machine's own running agents, so a gatherer
// on a made-up home (a test, a rig, a demo) that asked it drew the real fleet's names into its world. A rig's PATH is not
// the guard: a rig started with the user's PATH reaches the real herdr. So herdr is asked only when this is the user's own
// home and their own logs, or when told to.
import { userInfo } from "node:os";

let here: boolean | undefined;
/** Whether this process asks herdr: `herdrAsked` on its own environment and the system's home, decided once. Every reader of
 *  herdr's panes asks this first (the gatherer's, agents-main.ts; the server's /state, reader.ts herdrPanes); a reader that
 *  did not would bypass the guard. */
export const herdrHere = (): boolean => (here ??= herdrAsked(process.env, systemHome()));

/** The user's home as the system knows it (the passwd entry, the Windows profile), which no environment moves: `homedir()`
 *  answers HOME or USERPROFILE when set, so a made-up home would have read as the user's own. null where the system has
 *  none to give. */
export function systemHome(): string | null {
  try { return userInfo().homedir || null; } catch { return null; }
}

/** `TNI_HERDR`: `on` always asks, `off` never; unset or `auto`, asked only when no TNI_CLAUDE_DIRS names other logs and
 *  the home this process was given (HOME, USERPROFILE) is the user's own (`realHome`, from the system, never from the
 *  environment; `systemHome`, and none known asks nothing). Any other value is refused at start, never guessed. */
export function herdrAsked(env: Record<string, string | undefined>, realHome: string | null, platform: string = process.platform): boolean {
  const v = (env.TNI_HERDR ?? "").trim().toLowerCase();
  if (v === "on") return true;
  if (v === "off") return false;
  if (v !== "" && v !== "auto") throw new Error(`TNI_HERDR is "${env.TNI_HERDR}": it takes auto, on or off`);
  if ((env.TNI_CLAUDE_DIRS ?? "").trim() !== "" || realHome === null) return false;
  const same = (a: string) => {
    const norm = (p: string) => p.replace(/[\\/]+$/, "").replace(/\\/g, "/");
    return platform === "win32" ? norm(a).toLowerCase() === norm(realHome).toLowerCase() : norm(a) === norm(realHome);
  };
  return [env.HOME, env.USERPROFILE].every((h) => h === undefined || h === "" || same(h));
}
