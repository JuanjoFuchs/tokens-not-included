// WHEN A TEST MAY START ITS GATHERER AGAIN (tests/slow/gatherer-exit.test.ts): a gatherer started by a server leaves a
// grace after its last server, and a test's follower must reach it inside that grace. On a busy machine the grace can
// pass first, and the gatherer leaves as it should, before the case has begun. Only that is a start to make again. A
// gatherer that left while a follower held it, one that ended any other way, or a follow that failed with the gatherer
// still up is the fault the case exists to catch, and a retry would hide it.

const LEAVING = /no server for \d+ s, and a server started this gatherer: leaving/;

/** Whether the gatherer left at its grace before ANY follower reached it: a follow failed, none had got on (`held`,
 *  how many had), and the gatherer has ended by its own rule, exit 0 with its own word for why. With even one follower
 *  on it, a gatherer that leaves has left while followed, however many more were still to come. Anything else is not
 *  this, and must fail the case at once. */
export function leftBeforeFollowed(g: { followFailed: boolean; held: number; exitCode: number | null; out: string }): boolean {
  return g.followFailed && g.held === 0 && g.exitCode === 0 && LEAVING.test(g.out);
}
