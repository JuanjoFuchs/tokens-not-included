import { defineConfig } from "vitest/config";

// AC5 alone (spec 005): the gatherer's 2 s from a line written to its event, measured with nothing else of the suite
// running. In the parallel slow tier it measured the other files' contention for the machine instead.
export default defineConfig({ test: { include: ["tests/slow/gatherer.test.ts"], testNamePattern: "AC5", globalSetup: ["tests/temp-root.ts"], env: { TNI_TIMING: "1", TNI_TOOLS: "none" },
  fsModuleCachePath: `${import.meta.dirname}/.vitest-cache` } });
