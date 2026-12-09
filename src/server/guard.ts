// WHO MAY ASK: the server binds 127.0.0.1, which keeps other machines out but not a web page in this machine's browser.
// A page on any site can point its own domain's name at 127.0.0.1 (DNS rebinding) and then read /world, file names from
// private repos included, as same-origin; the request it sends still names that domain as its Host. So a request whose
// Host isn't this server's own name is refused. A page can also POST to /frames across sites without reading the answer;
// a request whose Origin is another site's is refused, and what /frames keeps is capped either way.

/** The hosts this server answers to on `port`: 127.0.0.1 and localhost, with the port or without it when it's 80, and any
 *  `extra` (TNI_ALLOW_HOSTS, comma-separated, for a front such as a tunnel that passes its own name on). */
export function allowedHosts(port: number, extra: string[] = []): Set<string> {
  const names = ["127.0.0.1", "localhost"];
  const out = new Set(names.map((n) => `${n}:${port}`));
  if (port === 80) for (const n of names) out.add(n);
  for (const h of extra) if (h.trim()) out.add(h.trim().toLowerCase());
  return out;
}

/** A request may be answered: its Host is one of `hosts` (none at all is an old HTTP/1.0 client, never a browser), and an
 *  Origin, when it sends one, is http(s) on one of them. */
export function mayAsk(headers: { host?: string; origin?: string }, hosts: Set<string>): boolean {
  if (headers.host !== undefined && !hosts.has(headers.host.toLowerCase())) return false;
  if (headers.origin === undefined || headers.origin === "null") return headers.origin === undefined;
  try {
    const o = new URL(headers.origin);
    return (o.protocol === "http:" || o.protocol === "https:") && hosts.has(o.host.toLowerCase());
  } catch {
    return false;
  }
}

/** What /frames keeps: the ones younger than `keepS`, then the newest that fit in `maxCount` and `maxBytes` of image. */
export function keptFrames<F extends { t: number; jpeg?: string }>(frames: F[], now: number, keepS: number, maxCount: number, maxBytes: number): F[] {
  const young = frames.filter((f) => now - f.t < keepS).sort((a, b) => a.t - b.t);
  const out: F[] = [];
  let bytes = 0;
  for (let i = young.length - 1; i >= 0 && out.length < maxCount; i--) {
    bytes += young[i].jpeg?.length ?? 0;
    if (bytes > maxBytes) break;
    out.push(young[i]);
  }
  return out.reverse();
}
