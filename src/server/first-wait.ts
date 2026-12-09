// THE FIRST DOCUMENT'S WAIT (spec 005 contract-adds), apart from the gatherer's loop so each of its rules can be held with
// stand-ins a test releases (tests/first-wait.test.ts): held against a real herdr and a real Command Bridge, each rule was
// a margin of tenths of a second on the test's clock, which a busy machine moved.
//
// The first document waits for herdr's and Command Bridge's first word, both together at most a bound, and is then written
// without whichever has not come; the asks go on, and fill it in on a later tick.
// A "STILL LOOKING" IS NO WORD: within the bound, Command Bridge is asked again until it answers, with its facts or that
// there is none. Taken for a word, the first document was written as if there were no Command Bridge, without the lanes
// only it names.

/** A source asked for its first word (agents.ts `heldSource`): `ask` settles when one ask is over, and `settled` says
 * whether any ask has answered yet, with facts or with none. */
export interface FirstWord { ask: (now: number) => Promise<void>; settled: () => boolean }

/** Wait for herdr's and Command Bridge's first word, or for `late` (the bound), whichever comes first. Both asks are out
 * before this returns its promise, so a caller can do its own work while they run and await the answer after.
 * Resolves with which of the two had answered when the wait ended. Once it has ended, Command Bridge is asked no more
 * from here: the caller's own reads go on asking. */
export function firstWait(herdr: (now: number) => Promise<void>, bridge: FirstWord, late: Promise<void>,
                          now: () => number = () => Date.now() / 1000): Promise<{ herdr: boolean; bridge: boolean }> {
  let waiting = true, herdrIn = false;
  const bridgeWord = async () => { while (waiting) { await bridge.ask(now()); if (bridge.settled()) return; } };
  const asked = Promise.all([herdr(now()).then(() => { herdrIn = true; }), bridgeWord()]);
  return Promise.race([asked, late]).then(() => { waiting = false; return { herdr: herdrIn, bridge: bridge.settled() }; });
}
