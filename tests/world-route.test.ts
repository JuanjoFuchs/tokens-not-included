// A PAGE RIG'S WORLD, AS THE LIVE PAGE READS IT (scripts/world_route.py): the live page reads /world/stream, pushed, so a
// rig that routed only **/world drew nobody (the glob doesn't match the stream). The helper answers both, the stream with
// one event as the server writes it and a short retry, so the page opens it again and takes the rig's world as it is then.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { worldEvent } from "../src/server/push";
import { PYTHON } from "./python";

const SCRIPTS = join(__dirname, "..", "scripts");
function py(code: string) {
  const r = spawnSync(PYTHON, ["-c", `import sys, json; import world_route as w\n${code}`], { cwd: SCRIPTS, encoding: "utf8", timeout: 30_000 });
  expect(r.stderr).toBe("");
  return JSON.parse(r.stdout);
}

describe("the rig's stream event is the server's own", () => {
  it("one event as push.ts worldEvent writes it, after a retry line", () => {
    const world = { t: 1584774000, agents: [{ lane: "vega", at: { room: "cafe" } }], floors: [] };
    const got = py(`print(json.dumps(w.world_event(1584774000.5, ${JSON.stringify(world)})))`);
    expect(got).toBe(`retry: ${py("print(w.RETRY_MS)")}\n` + worldEvent(1584774000.5, JSON.stringify(world)));
  });
});

describe("route_world answers /world and /world/stream with the world as it is at each ask", () => {
  // (a stand-in page and route: the patterns routed, and what each answer was fulfilled with)
  const RIG = `
class Route:
    def fulfill(self, **kw): self.kw = kw
class Page:
    def __init__(self): self.routes = {}
    def route(self, pattern, handler): self.routes[pattern] = handler
def answer(page, pattern):
    r = Route(); page.routes[pattern](r); return r.kw
state = {"t": 1}
pg = Page(); w.route_world(pg, lambda: dict(state))
`;
  it("both patterns routed; /world the world as JSON", () => {
    const got = py(`${RIG}print(json.dumps([sorted(pg.routes), answer(pg, "**/world")]))`);
    expect(got).toEqual([["**/world", "**/world/stream"], { json: { t: 1 } }]);
  });
  it("the stream an event-stream whose one event carries the world at that ask, the next ask the world changed since", () => {
    const got = py(`${RIG}a = answer(pg, "**/world/stream"); state["t"] = 2; b = answer(pg, "**/world/stream")
data = lambda kw: json.loads([l for l in kw["body"].split("\\n") if l.startswith("data: ")][0][6:])
print(json.dumps([a["status"], a["content_type"], data(a)["world"], data(b)["world"], data(b)["now"] > 1e9]))`);
    expect(got).toEqual([200, "text/event-stream", { t: 1 }, { t: 2 }, true]);
  });
});

describe("no page rig fakes the live world on /world alone", () => {
  it("every script that routes **/world does it through route_world", () => {
    const bare = readdirSync(SCRIPTS).filter((f) => f.endsWith(".py") && f !== "world_route.py")
      .filter((f) => /\.route\(\s*f?["']\*\*\/world["']/.test(readFileSync(join(SCRIPTS, f), "utf8")));
    expect(bare).toEqual([]);
  });
  it("the two rigs that fake the live page use it", () => {
    for (const f of ["parity.py", "blanket_audit.py"]) expect(readFileSync(join(SCRIPTS, f), "utf8")).toMatch(/route_world\((pg|tab|wt|ph), /);
  });
});
