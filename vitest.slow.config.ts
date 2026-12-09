import { configDefaults, defineConfig } from "vitest/config";

// tests/slow/contract.test.ts (spec 005 stage 4, AC15) runs alone after it (`npm run check`): a gatherer, a server and 50
// timed lines, which beside the other files made the gatherer's own tests read its contention (its stderr gap log)
// NO passWithNoTests: it was set while the tier was empty, and it made a run naming a file this tier
// doesn't hold, contract.test.ts above, exit 0 with nothing run. tests/slow/tiers.test.ts holds every tier to it
export default defineConfig({ test: { include: ["tests/slow/*.test.ts"], exclude: [...configDefaults.exclude, "tests/slow/contract.test.ts"], globalSetup: ["tests/temp-root.ts"], env: { TNI_TOOLS: "none" },
  fsModuleCachePath: `${import.meta.dirname}/.vitest-cache` } });
