// WHAT A REQUEST ASKS FOR, OR THAT IT CAN'T BE READ. A request's target is whatever its sender typed, and two shapes of it
// throw when parsed: a path with a broken escape ("/%zz", decodeURIComponent's URIError) and one that reads as a URL with
// no host ("//", new URL's TypeError). Thrown at the top of a request handler, either is an error nobody handles, and Node
// ends the process on one: any page open in a browser can send it with an image tag, so one request stopped the server.
// Both servers read their target here, and answer 400 to one that can't be read.

// AND WHATEVER ELSE A ROUTE THROWS IS THAT REQUEST'S FAILURE, NOT THE SERVER'S. The two targets above are the throws that
// were found; a handler of a hundred lines of routes will have others, and each one unhandled ends the process for every
// page and every reader of the agent state. A handler run through `guarded` answers 500 and says what failed.
import type { IncomingMessage, ServerResponse } from "node:http";

type Handler = (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;

/** `handle`, with any throw or rejection of it caught: one line to `log` (who, the method, the target, the error with its
 *  stack), and a 500 if nothing of an answer has gone out yet; an answer already begun is cut, since it can't be taken
 *  back and must not be left hanging open. */
export function guarded(who: string, handle: Handler, log: (line: string) => void): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => {
    const failed = (e: unknown) => {
      log(`${who}: request failed: ${req.method} ${req.url}: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
      try {
        if (!res.headersSent) res.writeHead(500, { "Content-Type": "text/plain" }).end("internal error\n");
        else res.destroy();
      } catch { /* the connection is gone already */ }
    };
    try {
      const done = handle(req, res);
      if (done) done.catch(failed);
    } catch (e) { failed(e); }
  };
}

/** The request's URL and its decoded path, or null when the target can't be read. Only an origin-form target (a path, the
 *  only form a browser or a client of this server sends) is read: by its own text after a fixed origin, so a path that
 *  starts with "//" stays a path and names no host. */
export function target(reqUrl: string | undefined): { url: URL; path: string } | null {
  const raw = reqUrl ?? "/";
  if (!raw.startsWith("/")) return null;
  try {
    const url = new URL(`http://x${raw}`);
    return { url, path: decodeURIComponent(url.pathname) };
  } catch {
    return null;
  }
}
