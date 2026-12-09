import { defineConfig } from "vitest/config";

// Spec 005 stage 4's transport (AC15) alone, after the slow tier: a real gatherer, TNI's server and NFR4's 50 timed lines
export default defineConfig({ test: { include: ["tests/slow/contract.test.ts"], globalSetup: ["tests/temp-root.ts"], env: { TNI_TOOLS: "none" },
  fsModuleCachePath: `${import.meta.dirname}/.vitest-cache` } });
