// THE GATHERER NUMBERS ITS AGENT-STATE DOCUMENTS (src/server/agents-main.ts, `X-TNI-Documents` on /agents): how many it
// has written since its start. A reader that wants to know how many were written in a stretch (the slow tier's "one a
// second while the stream is stalled", tests/slow/tick.test.ts) takes two reads and subtracts, where counting the ones
// it managed to read made a starved reader see too few. Here, by the source: the count rises once for each document
// written and for nothing else, and /agents tells it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const src = readFileSync(join(__dirname, "..", "src", "server", "agents-main.ts"), "utf8").replaceAll("\r\n", "\n");

describe("the gatherer's count of documents written", () => {
  it("rises once a document, where the document is taken from its loop, and nowhere else", () => {
    expect(src).toContain("lastAgents = now; told = false; body = m.body; logs = m.logs; written++;");
    expect(src.match(/\bwritten(\+\+| \+= )/g)).toEqual(["written++"]);
  });
  it("is told on /agents, with the document", () => {
    expect(src).toContain(`res.writeHead(200, { ...json, "X-TNI-Documents": String(written) }).end(body);`);
  });
});
