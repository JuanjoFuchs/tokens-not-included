// SPEC 005 STAGE 4, AC13: FIXTURES AT BOTH LAYERS. Each contract fixture (web/fixtures/contract/<name>/: the gatherer's
// stream, its terminals and usage included, and the moments with Command Bridge's /status) builds exactly its agent-state fixture's
// documents, and through the unchanged transform exactly its world fixture. The expected values are the agent-state and
// world fixtures already on main, worked by hand for spec 002 to 004, never the builder's output.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AgentState } from "../src/server/agents";
import { contractDocs } from "../src/server/contract-fixture";
import { transform } from "../src/server/world";

const WEB = join(__dirname, "..", "web", "fixtures");
const NAMES = ["briefing-at-one-station", "lead-delegating", "idle-past-grace", "all-panes-down", "leads-one-talking", "life-bars", "lead-edits-between-two-watches"];
const json = (p: string) => JSON.parse(readFileSync(p, "utf8"));

describe("AC13: a contract fixture builds its agent-state fixture, and through the transform its world fixture", () => {
  for (const name of NAMES) {
    it(name, () => {
      const docs = contractDocs(join(WEB, "contract"), name)!;
      const want: AgentState[] = json(join(WEB, "agents", `${name}.json`));
      expect(docs.map((d) => d.t)).toEqual(want.map((d) => d.t));
      docs.forEach((d, i) => {
        expect(d.agents.map((a) => a.lane), `document ${i}`).toEqual(want[i].agents.map((a) => a.lane));
        // every field the agent-state fixture has (the older ones predate `recent` and `context`)
        // (and of each call, which before main's long-command work had no `open`)
        const like = (got: any, want: any): any => (Array.isArray(want) ? want.map((w, k) => like(got?.[k], w))
          : want && typeof want === "object" && got && typeof got === "object" ? Object.fromEntries(Object.keys(want).map((k) => [k, like(got[k], want[k])])) : got);
        want[i].agents.forEach((a, j) => expect(like(d.agents[j], a), `document ${i}, ${a.lane}`).toEqual(a));
      });
      const roster = join(WEB, "roster", `${name}.json`), world = json(join(WEB, "world", `${name}.json`));
      const got = transform(docs, existsSync(roster) ? json(roster) : []);
      // THE ONE KNOWN DIFFERENCE: main's long-command work stops `thinking` under an open call. lead-delegating's
      // lead has its Agent call open, which main's own `gather` also gives as `open: true`; its agent-state fixture predates
      // `open`, so its world fixture still has the lead thinking. That fixture is main's to update
      if (name === "lead-delegating") { for (const w of world) for (const a of w.agents) if (a.lane === "worker-a") a.thinking = false; }
      expect(got).toEqual(world);
    });
  }
  it("a name that isn't a fixture, or isn't a name, has none", () => {
    expect(contractDocs(join(WEB, "contract"), "no-such-fixture")).toBeNull();
    expect(contractDocs(join(WEB, "contract"), "../agents")).toBeNull();
  });
});
