// THE ORDER A COLD COLONY LOADS IN (the ask: on the phone, the first agent shows in seconds; measured on a phone link,
// 1.6 Mbit and 4x CPU: the first agent at 28.7 s, its still sheet in at 9.7 s because some sixty floor sheets (5 MB) shared
// the link with it, then 18.6 s more waiting for every floor sheet before anyone was placed; the clean and the decode are a
// fraction of a second). So the agents are placed early: the cast's still sheets go out first, the floor sheets once those
// are in (or STILLS_WAIT_MS passes), and the agents are placed once their stills and the rooms are in, each machine, station
// and prop drawn as its sheet lands. Placed early, the first agent came at 10.2 s on the same link. JJ, shown the two side by
// side: "Yes, I like it."

/** WHICH BUNK ART CAN BE DRAWN WHILE THE SHEETS LAND: placed early, the made bunk can be in before the bare one. A bunk
 *  with a sleeper is drawn from both (the bare frame, the made beds over it, the made pillow on a taken bed), so with
 *  one missing every bunk is drawn made, as if empty, until both are in; with no made bunk, none is drawn. */
export type BunkArt = "none" | "made" | "both";
export function bunkArt(made: boolean, bare: boolean): BunkArt {
  return !made ? "none" : bare ? "both" : "made";
}

/** A FLOOR SHEET THAT COMES LATE, OR FAILS, IS STILL DRAWN. The building waits `waitMs` for a sheet at most and goes up
 *  without it (`take(null)`), as it does for one that failed; that used to be the end of it, so on a server slow to answer
 *  once, the last sheet asked for (the bunks') came after the wait and was never drawn: the page showed its sleepers bare
 *  on the floor for as long as it stayed open. So a sheet that answers after the wait is taken then (`take` again, with
 *  it), and one that failed is asked for again after each of SHEET_RETRY_MS, then given up: a file that is not there is
 *  not asked for forever. Resolves when the building need not wait for this sheet any longer. `load` never has to
 *  reject: null, or a throw, is a failure. `later`: a timer, setTimeout unless a test's. */
export const SHEET_RETRY_MS = [5_000, 15_000, 45_000, 120_000];
export function sheetLoad<T>(load: () => Promise<T | null>, take: (t: T | null) => void, waitMs: number,
                             later: (f: () => void, ms: number) => void = (f, ms) => { setTimeout(f, ms); }): Promise<void> {
  let go!: () => void, gone = false;
  const settled = new Promise<void>((ok) => { go = ok; });
  // (without it, once: the building goes on)
  const without = () => { if (!gone) { gone = true; take(null); go(); } };
  const ask = (tries: number) => {
    void load().catch(() => null).then((t) => {
      if (t) { gone = true; take(t); go(); return; }
      without();
      if (tries < SHEET_RETRY_MS.length) later(() => ask(tries + 1), SHEET_RETRY_MS[tries]);
    });
  };
  later(without, waitMs);
  ask(0);
  return settled;
}

/** THE STILLS THE FLOORS WAIT FOR: the first world's agents that are not asleep. The world carries every agent of the
 *  fleet, the ones down asleep in the bunks below the floors the first view opens on; their stills, cleaned one after
 *  another with the rest, held the building back about 2 s on a cold open with a few agents on screen and most asleep. A
 *  sleeper's still is asked for once the floors are up. */
export function gateWorkers<W extends { at: { room: string } }>(workers: readonly W[]): W[] {
  return workers.filter((w) => w.at.room !== "sleep");
}

/** How long the floor sheets wait for the stills at most: a still that never answers holds the building back no longer. */
export const STILLS_WAIT_MS = 6000;

/** THE GATE THE FLOOR SHEETS WAIT AT: open once the first world is known and every still asked for it is in, at once for a
 *  world with nobody in it, and after `waitMs` whatever happens. `later`: a timer, setTimeout unless a test's. */
export function stillsGate(waitMs = STILLS_WAIT_MS, later: (f: () => void, ms: number) => void = (f, ms) => { setTimeout(f, ms); }) {
  let open!: () => void, opened = false;
  const gate = new Promise<void>((ok) => { open = () => { if (!opened) { opened = true; ok(); } }; });
  later(open, waitMs);
  return {
    gate,
    get opened() { return opened; },
    /** The first world's stills, as their loads: the gate opens when all have settled (a failed one counts as settled). */
    stills(loads: Promise<unknown>[]) {
      if (!loads.length) { open(); return; }
      void Promise.allSettled(loads).then(open);
    },
  };
}
