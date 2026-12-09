// A CALL THAT WAITED ON A PERSON IS A WAIT, NOT A RUN. A tool call that needs the user's permission sits behind a dialog
// until they answer, and its log only says, on the result, that a person decided (`permission: "person"`), never when. A
// run that long would read as the slowest kind; it was a hand up. So its time is split: the stretch the session was
// seen pending a permission (a live source, the harness's own notice or the terminal's blocked state) is the wait and the
// rest the run; with no such stretch seen, from the log alone, the whole call is the run: a wait is only what was measured.

/** One stretch a session was pending a person's permission, epoch seconds: from `t0` to `t1`, `t1` null while open. */
export interface PendingSpan { t0: number; t1: number | null }

/** A completed call as the stream gives it: its start, how long it took, and whether a person decided its permission. */
export interface DecidedCall { t: number; duration_s: number; permission?: "person" }

/** A completed call's time as waiting for a person (`wait_s`) and as running (`run_s`), seconds, together its duration.
 *  No person's decision: all of it ran. A person's, with stretches of its session pending a permission: the time those
 *  cover inside the call is the wait (an open stretch reaches the call's end). A person's and no stretch seen inside it:
 *  all of it ran, since no wait was measured. */
export function splitWait(call: DecidedCall, spans: readonly PendingSpan[]): { wait_s: number; run_s: number } {
  const d = Math.max(0, call.duration_s);
  if (call.permission !== "person") return { wait_s: 0, run_s: d };
  const end = call.t + d;
  // (the stretches inside the call, merged, so two that overlap aren't counted twice)
  const inside = spans
    .map((s) => [Math.max(s.t0, call.t), Math.min(s.t1 ?? end, end)] as const)
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  if (!inside.length) return { wait_s: 0, run_s: d };
  let wait = 0, at = -Infinity;
  for (const [a, b] of inside) {
    const from = Math.max(a, at);
    if (b > from) wait += b - from;
    at = Math.max(at, b);
  }
  return { wait_s: wait, run_s: d - wait };
}

/** The decision sources that are a person's: the harness names those `user_...` (once, for the session, always), and a
 *  rule's or a mode's otherwise (`config`). An explicit list, never a prefix (a pre-read): a new source the
 *  harness adds, `user_rule_import` say, is not a person's until someone has read what it means and added it here. */
export const PERSON_SOURCES: ReadonlySet<string> = new Set(["user_temporary", "user_permanent", "user"]);

/** Whether a decision's source is one of PERSON_SOURCES. */
export const personDecided = (source: unknown): boolean => typeof source === "string" && PERSON_SOURCES.has(source);
