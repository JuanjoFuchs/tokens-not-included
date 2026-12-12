// A PORT NUMBER NEEDED BEFORE ANYTHING LISTENS ON IT comes from its test file's own block, below the system's dynamic
// range: Windows hands out 49152-65535 as the local port of any outgoing connection too, so a port asked of the system,
// closed, and used a moment later can be taken by any connection on the machine, not only another test (a demo server's
// run refused its gatherer port when a serve test's connection took it). A block's ports are never handed out by the system
// and belong to one file, so only a deliberate listener can hold one; each is checked free just before it is given. A
// child that can bind port 0 itself takes 0 instead and says what it got (./gatherer-port.ts).
import { connect, createServer } from "node:net";

/** Where the system's dynamic range starts on Windows (and the IANA's): no block reaches it. */
export const DYNAMIC_FROM = 49152;
/** Ports held by name, by a test or a running server: no block overlaps them. */
export const NAMED = [8765, 8768, 8769, 8783, 8784, 8790, 8792, 8794, 8795, 8796, 8797];
/** Each file's block, [first, past the last]. */
export const BLOCKS = {
  "demo-live": [27100, 27120],
  contract: [27120, 27130],
} as const;

/** Whether something answers a connection to `host`:`port` (refused or no answer within the wait: nothing). */
const answers = (host: string, port: number) => new Promise<boolean>((ok) => {
  const s = connect({ host, port });
  const done = (v: boolean) => { s.destroy(); ok(v); };
  s.setTimeout(500, () => done(false));
  s.once("connect", () => done(true));
  s.once("error", () => done(false));
});

/** WHETHER NOTHING LISTENS ON `port` NOW, ON ANY ADDRESS: a listener on every address (0.0.0.0, ::) leaves 127.0.0.1 free to
 *  bind on Windows, so a bind alone hands its port out; a connection to each loopback reaches any listener there, the
 *  wildcard's included, and the bind after it holds the rest. */
export async function portFree(port: number): Promise<boolean> {
  if ((await answers("127.0.0.1", port)) || (await answers("::1", port))) return false;
  return new Promise<boolean>((ok) => {
    const s = createServer();
    s.once("error", () => ok(false));
    s.listen(port, "127.0.0.1", () => s.close(() => ok(true)));
  });
}

/** `n` ports from `file`'s block that are free now, in order, passing over any held. */
export async function portsFrom(file: keyof typeof BLOCKS, n: number): Promise<number[]> {
  const [from, to] = BLOCKS[file], out: number[] = [];
  for (let p = from; p < to && out.length < n; p++) if (await portFree(p)) out.push(p);
  if (out.length < n) throw new Error(`${file}: only ${out.length} of ${n} ports free in ${from}-${to - 1}`);
  return out;
}
