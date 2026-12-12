import { readSync } from "node:fs";

/** Just past the next newline at or after `from`, however far (a log's record can run to megabytes); `size` if none. */
const PROBE = Buffer.alloc(1 << 16);             // one buffer for every look-ahead: a 1 MB one per probe cost seconds at a start
export function nextNewline(fd: number, from: number, size: number): number {
  for (let at = from; at < size; at += PROBE.length) {
    const n = readSync(fd, PROBE, 0, Math.min(PROBE.length, size - at), at);
    const nl = PROBE.subarray(0, n).indexOf(10);
    if (nl >= 0) return at + nl + 1;
    if (n <= 0) break;
  }
  return size;
}
