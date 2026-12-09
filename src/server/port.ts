// THE PAGE'S PORT: `--port <n>`, else `TNI_PORT`, else 8790. The environment is there because a flag can be lost on its way:
// `npm start -- --port 8871` typed in PowerShell loses its `--`, npm keeps `--port` for itself, and the server, given no
// flag, opened on the default with nothing said. An environment variable arrives whatever the shell. And a port that was
// given but can't be read is refused, never quietly replaced by the default: that is the same surprise again.

export const DEFAULT_PORT = 8790;

/** A port as typed: a whole number from 0 (the system picks one) to 65535, nothing else around it. */
const read = (s: string | undefined): number | null => (s !== undefined && /^\d{1,5}$/.test(s) && Number(s) <= 65535 ? Number(s) : null);

/** The port to listen on, or what was wrong with the one given (the flag before the environment; neither, the default).
 *  `args`: the program's own arguments, after its name. A bare number among them with no `--port` is the lost flag's
 *  value arriving alone, and is refused with the two ways that work in every shell. */
export function portOf(args: readonly string[], env: Record<string, string | undefined>): { port: number } | { error: string } {
  const at = args.indexOf("--port");
  if (at >= 0) {
    const n = read(args[at + 1]);
    return n === null ? { error: `--port needs a number from 0 to 65535, got ${args[at + 1] === undefined ? "nothing" : JSON.stringify(args[at + 1])}` } : { port: n };
  }
  // (the lost flag, handed back: npm gives a script every flag it kept for itself as npm_config_<name>, so the port typed
  // after a dropped `--` is still known. Read before the bare number is refused: with it, what was typed is what runs)
  const kept = read(env.npm_config_port);
  if (kept !== null) return { port: kept };
  const bare = args.find((a) => /^\d+$/.test(a));
  if (bare !== undefined)
    return { error: `got ${bare} with no --port before it: the shell or npm kept the flag (PowerShell drops the -- of npm start -- --port ${bare}). Set TNI_PORT=${bare}, or run node dist/main.js --port ${bare}` };
  if (env.TNI_PORT !== undefined && env.TNI_PORT !== "") {
    const n = read(env.TNI_PORT);
    return n === null ? { error: `TNI_PORT needs a number from 0 to 65535, got ${JSON.stringify(env.TNI_PORT)}` } : { port: n };
  }
  return { port: DEFAULT_PORT };
}
