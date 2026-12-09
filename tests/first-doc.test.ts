// THE GATHERER SAYS WHAT ITS FIRST DOCUMENT WAITED FOR (src/server/first-doc.ts, agents-main.ts): which of herdr and
// Command Bridge had answered when the first document's wait ended. The slow tier reads it to hold that a slow herdr does
// not hold the first document (tests/slow/tick.test.ts); read from outside as a time, under 2 s from the start line to
// the first document, it was the reader's clock on a busy machine. Here: the line, and that the gatherer says it at the
// end of the wait, before its first tick, from what had really answered.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bridgeAsked, bridgeSaid, firstDocLine, herdrSaid } from "../src/server/first-doc";

describe("the first document's wait, said by the gatherer", () => {
  it("names the bound and, for herdr and for Command Bridge, whether its word had come", () => {
    expect(firstDocLine(1000, "not yet", "answered")).toBe("tni-agents: the first document's wait is over (at most 1000 ms): herdr not yet, Command Bridge answered");
    expect(firstDocLine(300, "answered", "not yet")).toBe("tni-agents: the first document's wait is over (at most 300 ms): herdr answered, Command Bridge not yet");
  });
  // (a rig or a test on a made-up home never asks herdr: "answered" there read as if the machine's panes had been read)
  it("herdr not asked says not asked, whatever its reader has settled; asked, answered once its word came and not yet before", () => {
    expect(herdrSaid(false, true)).toBe("not asked");
    expect(herdrSaid(false, false)).toBe("not asked");
    expect(herdrSaid(true, true)).toBe("answered");
    expect(herdrSaid(true, false)).toBe("not yet");
    expect(firstDocLine(1000, herdrSaid(false, true), "not asked")).toBe("tni-agents: the first document's wait is over (at most 1000 ms): herdr not asked, Command Bridge not asked");
  });
  // (to someone who has never had Command Bridge, "answered" read as if one had been found)
  it("a machine that asks no Command Bridge says not asked, whatever the source has settled", () => {
    expect(bridgeSaid(false, true)).toBe("not asked");
    expect(bridgeSaid(false, false)).toBe("not asked");
    expect(firstDocLine(1000, "not yet", bridgeSaid(false, true))).toBe("tni-agents: the first document's wait is over (at most 1000 ms): herdr not yet, Command Bridge not asked");
  });
  it("one that asks says answered once its word has come, with facts or that there is none, and not yet before", () => {
    expect(bridgeSaid(true, true)).toBe("answered");
    expect(bridgeSaid(true, false)).toBe("not yet");
  });
  it("asked: never with TNI_BRIDGE off; left to search, only with command-bridge on PATH; always with its URL", () => {
    expect(bridgeAsked({ kind: "off" }, () => true)).toBe(false);
    expect(bridgeAsked({ kind: "auto" }, () => false)).toBe(false);
    expect(bridgeAsked({ kind: "auto" }, () => true)).toBe(true);
    expect(bridgeAsked({ kind: "url", url: "http://127.0.0.1:1/?token=x" }, () => false)).toBe(true);
  });
  it("is said once, when the wait ends and before the first tick, from herdr's own answer and Command Bridge's", () => {
    const src = readFileSync(join(__dirname, "..", "src", "server", "agents-main.ts"), "utf8").replaceAll("\r\n", "\n");
    const at = (text: string) => { const i = src.indexOf(text); expect(i, text).toBeGreaterThan(-1); expect(src.indexOf(text, i + 1), `once: ${text}`).toBe(-1); return i; };
    // (which of the two had answered is the wait's own word, first-wait.ts: held on its own in tests/first-wait.test.ts)
    const order = [at("const waited = firstWait(herdr.ask, bridge, late);"),
      at("const answered = await waited;"),
      at(`console.error(firstDocLine(FIRST_WAIT_MS, herdrSaid(ASK_HERDR, answered.herdr), bridgeSaid(bridgeAsked(bridgeSetting(process.env.TNI_BRIDGE), () => onPath("command-bridge")), answered.bridge)));`),
      at("void tick();\n}\n\n/** The stream's step")];
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
  // (the slow tier's case reads that word and no clock: a bound in milliseconds there failed at 2032 against 2000 with the
  // gatherer right, the slow tier's own load)
  it("the slow tier holds a slow herdr by that word, and by no time on its own clock", () => {
    const slow = readFileSync(join(__dirname, "slow", "tick.test.ts"), "utf8").replaceAll("\r\n", "\n");
    const from = slow.indexOf("const g = start(\"\", bin, extra);"), to = slow.indexOf("it(\"the discovery's own deadline", from);
    expect(from).toBeGreaterThan(-1); expect(to).toBeGreaterThan(from);
    const body = slow.slice(from, to);
    expect(body).toContain("expect(g.err()).toMatch(/the first document's wait is over \\(at most 1000 ms\\): herdr not yet, Command Bridge not asked\\n/);");
    expect(body).not.toMatch(/Date\.now\(\)/);
    expect(body).not.toMatch(/toBeLessThan/);
  });
});
