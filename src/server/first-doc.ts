// WHAT THE GATHERER'S FIRST DOCUMENT WAITED FOR, SAID ONCE (tests/first-doc.test.ts): it waits for herdr's and Command
// Bridge's first word, both together at most a bound, and is then written without whichever has not come. Which had come
// when the wait ended is the gatherer's to say, on its own clock: read from outside, "it did not wait" was a time on the
// reader's clock, which a busy machine moved.
import type { BridgeSetting } from "./voice.js";

/** Whether this machine asks Command Bridge at all (voice.ts finder): never with `TNI_BRIDGE=off`, nor, left to search,
 *  with no `command-bridge` on PATH; always when its URL is given. */
export const bridgeAsked = (setting: BridgeSetting, onPath: () => boolean): boolean =>
  setting.kind === "url" || (setting.kind === "auto" && onPath());

/** Command Bridge's part of the line. "not asked" where the machine has none to ask: "answered" there read, to someone
 *  who has never had Command Bridge, as if one had been found. */
export const bridgeSaid = (asked: boolean, settled: boolean): "answered" | "not yet" | "not asked" =>
  !asked ? "not asked" : settled ? "answered" : "not yet";

/** herdr's part, the same three: "not asked" where the gatherer was not to ask it (herdr.ts herdrAsked: a made-up home, other
 *  logs, TNI_HERDR=off), where "answered" read as if the machine's panes had been read. */
export const herdrSaid = (asked: boolean, settled: boolean): "answered" | "not yet" | "not asked" =>
  !asked ? "not asked" : settled ? "answered" : "not yet";

/** The line, to stderr, when the first document's wait ends: the bound, herdr's part (`herdrSaid`) and Command Bridge's
 *  (`bridgeSaid`). */
export const firstDocLine = (waitMs: number, herdr: "answered" | "not yet" | "not asked", bridge: "answered" | "not yet" | "not asked"): string =>
  `tni-agents: the first document's wait is over (at most ${waitMs} ms): herdr ${herdr}, Command Bridge ${bridge}`;
