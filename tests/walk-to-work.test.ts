// A WALK TO WORK TAKES HALF THE TIME (JJ: "we made the agents walk fast whenever needed so that they spend the necessary amount
// of time in the station"): only a move to a station for a call of its own. A walk to the cafe or home keeps its pace, and a clip
// that comes up on the way hurries a walk to work no faster than the page can run.
import { describe, expect, it } from "vitest";
import type { AgentRecord, AgentState } from "../src/server/agents";
import { newWorldMemory, step, withVoice, WORK_SHARE, type World } from "../src/server/world";

const T = 1584781200, HURRIED_UPS = 3600;
const edit = (file: string, t: number) => ({ tool: "Edit", target: `D:/work/shop/${file}`, repo: "shop", note: null, command: null, sub: null, op: "write" as const, t, open: false });
type Recent = AgentRecord["recent"];
const doc = (t: number, a: Partial<AgentRecord>, others: Partial<AgentRecord>[] = []): AgentState => ({ t, agents: [a, ...others].map((x, i) => ({ lane: `worker-${"ab"[i]}`, up: true, lead: null, leads: true,
  activity: "working", since: T - 100, doing: null, recent: [], voice: null, briefing: null, jobs: [], ...x }) as AgentRecord) });
const one = (w: World) => w.agents.find((x) => x.lane === "worker-a")!;
/** A floor of `n` files, each touched by the other agent, so the last of them stands far out from the ladder. */
const FILES = 12, floor = Array.from({ length: FILES }, (_, i) => edit(`f${i}.ts`, T - 50 - i)) as Recent;
const far = (t: number) => { const w = step(newWorldMemory(), doc(T, {}, [{ recent: floor }])); return edit(w.floors[0].stations.at(-1)!.label, t); };
const start = () => { const mem = newWorldMemory(); step(mem, doc(T, { recent: [edit("f0.ts", T - 5)] }, [{ recent: floor }])); return mem; };
/** Off to the far station a second later, for a call of its own. */
const off = (mem: ReturnType<typeof newWorldMemory>, voice: "speaking" | null = null, t = T + 1) =>
  step(mem, doc(t, { voice, recent: [far(T + 1), edit("f0.ts", T - 5)] }, [{ recent: floor }]));

describe("a walk to work", () => {
  it("takes half of what the same way takes going to the cafe", () => {
    // (the cafe is one floor below, its first place one width out: 1/6 s, a width each side and a floor)
    const mem = start(), w = step(mem, doc(T + 60, { activity: "idle", since: T, leads: false, recent: [edit("f0.ts", T - 5)] }, [{ recent: floor }]));
    expect(one(w).at).toBe("cafe");
    expect(one(w).arrive - (T + 60)).toBeGreaterThanOrEqual(1 / 6 + 0.25 * 2 + 1 / 3 - 1e-6);
    const back = step(mem, doc(T + 80, { recent: [edit("f0.ts", T + 79.5)] }, [{ recent: floor }]));
    expect(one(back).at).toMatchObject({ floor: "shop" });
    expect(one(back).arrive - (T + 80)).toBeCloseTo(WORK_SHARE * (one(w).arrive - (T + 60)), 5);
  });

  // the way left, in the page's units: the walk to work goes at the world's 1,200 a second over `WORK_SHARE`
  const units = (left: number) => (left * 1200) / WORK_SHARE;
  it("a clip that comes up on the way, between documents, hurries it, and never past what the page can run", () => {
    const mem = start(), w = off(mem), arrive = one(w).arrive, V = { live: null, heSpeaks: false, speakers: ["worker-a"], leads: ["worker-a"] };
    const from = T + 1.1, left = arrive - from;
    expect(left, "a walk long enough that the least time is not what decides").toBeGreaterThan(0.45);
    const hurried = one(withVoice(w, mem, V, from, new Map())).arrive - from;
    expect(hurried).toBeLessThan(left);
    expect(units(left) / hurried).toBeCloseTo(HURRIED_UPS, 0);
  });
  it("and the next document's own hurry is the same", () => {
    const mem = start(), arrive = one(off(mem)).arrive, from = T + 1.1, left = arrive - from;
    const hurried = one(off(mem, "speaking", from)).arrive - from;
    expect(hurried).toBeLessThan(left);
    expect(units(left) / hurried).toBeCloseTo(HURRIED_UPS, 0);
  });
});
