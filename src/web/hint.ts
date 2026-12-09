// AN EMPTY BUILDING SAYS WHY, IN ONE LINE (the public release: "an empty building shows a one-line hint naming the demo
// command, never fake agents by default"). A stranger who opens the page with no Claude Code sessions in their logs sees an
// empty building; this line tells them it's empty because nothing ran yet, and how to see the colony at work. Never on a
// staged scene (a fixture or a contract scene plays what it holds), never before the first world has come, and never over
// a building that has a floor: its sessions were found, they are only not up.

/** The line, as the README quotes it (tests/empty-hint.test.ts holds the two together). */
export const EMPTY_HINT = "No Claude Code sessions found yet. To see a demo, run npx tokens-not-included --demo.";

/** What in a page's address asks for a staged scene (./main.ts `source`); a page with none of them shows the live world. */
export const SCENE_PARAMS = ["state", "agents", "contract"] as const;
export const isLive = (q: URLSearchParams): boolean => !SCENE_PARAMS.some((k) => q.has(k));

/** The line the page shows, or null: the live world (`live`), once one has come, with nobody and nothing in it. */
export const hintFor = (world: { agents: readonly unknown[]; floors: readonly unknown[] } | null, live: boolean): string | null =>
  live && world !== null && world.agents.length === 0 && world.floors.length === 0 ? EMPTY_HINT : null;
