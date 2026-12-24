// THE GRAPHICS MEMORY A COST RUN REPORTS IS THE KERNEL'S COUNT (scripts/colony_cost.py drm_of): a process's own private
// memory misses most of what the page's buffers take. The kernel lists each open graphics handle in the process's fdinfo,
// and one client is often open several times, in one process or two, so each client is counted once.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

const handle = (client: number, resident: string, busy = 0, card = "0000:00:02.0", more = "") =>
  `pos:\t0\nflags:\t02100002\ndrm-driver:\ti915\ndrm-client-id:\t${client}\ndrm-pdev:\t${card}\ndrm-total-system0:\t9 GiB\ndrm-shared-system0:\t9 GiB\ndrm-resident-system0:\t${resident}\n${more}drm-engine-render:\t${busy} ns\ndrm-engine-copy:\t777 ns\n`;

function py(call: string, input: unknown): any {
  const r = spawnSync(PYTHON, ["-c", `import json, sys, colony_cost as c; x = json.load(sys.stdin); print(json.dumps(${call}))`],
    { cwd: join(import.meta.dirname, "..", "scripts"), encoding: "utf8", input: JSON.stringify(input), timeout: 20_000 });
  expect(r.stderr).toBe("");
  return JSON.parse(r.stdout);
}
const count = (texts: string[]): [number, number] => py("[sum(v[i] for v in c.drm_of(x).values()) for i in (0, 1)]", texts);
/** A phase `seconds` long, from the handles open at its start and at its end. */
const phase = (before: string[], after: string[], seconds: number) => py("c.drm_cost(c.drm_of(x[0]), c.drm_of(x[1]), x[2])", [before, after, seconds]);

describe("the kernel's count of a browser's graphics memory", () => {
  it("adds each client's resident memory and render time, whatever unit each is written in", () => {
    expect(count([handle(1, "2048 KiB", 5), handle(2, "3 MiB", 7), handle(3, "512"), handle(4, "1 GiB")]))
      .toEqual([2 * 2 ** 20 + 3 * 2 ** 20 + 512 + 2 ** 30, 12]);
  });

  it("counts a client open several times once, and the same number on another card as another client", () => {
    expect(count([handle(1, "4 MiB", 5), handle(1, "4 MiB", 5), handle(1, "2 MiB", 1, "0000:01:00.0")])).toEqual([6 * 2 ** 20, 6]);
  });

  it("adds every kind of memory a client holds", () => {
    expect(count([handle(1, "4 MiB", 0, undefined, "drm-resident-stolen-local0:\t1 MiB\n")])[0]).toBe(5 * 2 ** 20);
  });

  it("passes by a file that is no graphics client, and counts nothing for none", () => {
    // (each alone and first: two with no id would pass as one client, seen twice)
    expect(count(["pos:\t0\nflags:\t02\n"])).toEqual([0, 0]);
    expect(count(["drm-driver:\ti915\ndrm-resident-system0:\t8 MiB\n"])).toEqual([0, 0]);
    expect(count([])).toEqual([0, 0]);
  });
});

describe("the time the GPU spent drawing in a phase", () => {
  const S = 1e9;
  it("is each client's own, a new one's counted from nothing", () => {
    expect(phase([handle(1, "4 MiB", 100 * S)], [handle(1, "4 MiB", 101 * S), handle(2, "1 MiB", 1 * S)], 10)).toEqual({ gpu_held_mb: 5, gpu_busy_pct: 20 });
  });
  it("never falls below zero for a client that closed, whose earlier drawing is no part of it; and says one did", () => {
    expect(phase([handle(1, "4 MiB", 100 * S), handle(2, "8 MiB", 500 * S)], [handle(1, "4 MiB", 101 * S)], 10)).toEqual({ gpu_held_mb: 4, gpu_busy_pct: 10, gpu_closed: 1 });
  });
});
