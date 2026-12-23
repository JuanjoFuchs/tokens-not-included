// THE FAST TIERS NEVER ASK THE SYSTEM FOR ITS DRIVES: a script's verbs are read only from a local drive
// (src/server/declared.ts), and the live drive table comes from a PowerShell query with a 15 s limit, which a busy machine
// can near; past the limit every drive reads remote and a script's verbs vanish. Both test configs give the reader
// every letter local (TNI_DRIVE_TYPES); a test about network drives removes it and answers the query itself.

/** Every drive letter local (type 3), as the reader reads TNI_DRIVE_TYPES. */
export const LOCAL_DRIVES = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((d) => `${d}:=3`).join(";");
