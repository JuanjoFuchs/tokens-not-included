// A SERVER ANSWERS AT NORMAL PRIORITY, HOWEVER IT WAS STARTED. A process takes its starter's priority, and a shell
// lowered for a build or a test run hands that on: the server then started below normal, and on a machine whose cores
// were all busy it waited for a free one. Seen from outside it stopped answering for one to five seconds at a time,
// about a third of every minute, with its own CPU idle the while; the page's art took over a minute to arrive, and
// every world came late. Beside it the gatherer and a second server, both at normal, answered at once. Set back to
// normal, alone, the same server on the same busy machine answered as they did.
// So the server and the gatherer put themselves at normal when they start, if they were started lower. Never the
// other way: one started above normal keeps what it was given.
import { getPriority, setPriority, constants } from "node:os";

/** The priority to set for a process now at `now` (an os priority: lower is more urgent), or null to leave it. */
export function raisedFrom(now: number, normal: number = constants.priority.PRIORITY_NORMAL): number | null {
  return now > normal ? normal : null;
}

/** This process at normal priority if it was started lower; what it did, for the start's log. A system that refuses
 *  (raising a priority can take a right the user lacks) leaves it as it was, and the server starts all the same. */
export function ownPriority(get: () => number = () => getPriority(), set: (p: number) => void = (p) => setPriority(p)): "raised" | "kept" | "refused" {
  try {
    const to = raisedFrom(get());
    if (to === null) return "kept";
    set(to);
    return "raised";
  } catch { return "refused"; }
}
