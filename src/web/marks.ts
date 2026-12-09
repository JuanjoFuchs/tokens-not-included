// WHERE A COLD BOOT'S TIME GOES (a phone's first agent at 17.0 s, app.js all in at ~1.2 s, and nothing said where the rest
// went; so app.js writes stage marks, so a browser run only measures). Each stage is marked once, the first time it happens, on the page's own clock
// (`performance.mark("tni:<stage>")`); scripts/cold_boot.py reads them. A mark records; it decides nothing.
//   run      the page's script is parsed and running (main.ts's first line)
//   bar      the cast and roster files are in, the bar mounted
//   world    the first world is taken
//   mounted  the colony's view exists
//   sheet    the first art file is decoded
//   still    the first agent's own still sheet is in (a character's, or a generic look's): what an agent needs to be drawn
//   rest     every floor sheet is in (machines, stations, props), which the first agent's placing waits behind
//   agent    the first agent is placed in the colony
//   applied  the update that placed it has returned, so the page's thread is free to draw it
//   painted  the first frame drawn with an agent in it
//   floors   the floors are drawn (the view's `ready`)
// (still and rest split the wait from mounted to agent: whichever comes later is what holds the first agent;
// applied and painted split the wait after it: the placing's own work against the next frame)
export const STAGES = ["run", "bar", "world", "mounted", "sheet", "still", "rest", "agent", "applied", "painted", "floors"] as const;
export type Stage = (typeof STAGES)[number];

type Marks = Pick<Performance, "mark" | "getEntriesByName">;

/** Mark a stage the first time it happens; later calls keep the first. */
export function mark(stage: Stage, perf: Marks = performance) {
  const name = `tni:${stage}`;
  if (perf.getEntriesByName(name, "mark").length === 0) perf.mark(name);
}

// EACH SHEET'S OWN TIME (where the wait between the floors and the first agent goes, and the paint after it): a sheet is
// downloaded, then cleaned (the fringe pass, in the worker or on the page) or only decoded. Each part is one measure,
// `tni:<part>:<file>`, on the page's clock; scripts/cold_boot.py reads them. Like a mark, it records and decides nothing.
export const SHEET_PARTS = ["fetch", "clean", "decode"] as const;
export type SheetPart = (typeof SHEET_PARTS)[number];

/** Record one part of one sheet's load, from `start` to `end` (the page's clock), named by the sheet's file. */
export function sheetSpan(part: SheetPart, url: string, start: number, end: number, perf: Pick<Performance, "measure"> = performance) {
  perf.measure(`tni:${part}:${url.split("/").pop()}`, { start, end });
}
