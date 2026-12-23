import { configDefaults, defineConfig } from "vitest/config";
import { pythonFiles } from "./tests/python-tier";
import { LOCAL_DRIVES } from "./tests/drive-table";

// THE FAST TIER'S TIME LIMIT CATCHES A HANG, NOTHING ELSE (load timeouts were every one fixed work, none a hang): its tests do a set amount of work on fixtures and wait on no clock, so vitest's 5 s default only
// ever said the machine was busy (hooks at below-normal priority while the machine was in use). 30 s still catches a hang. A test that
// measures time keeps its own explicit bound (world.test's AC7), and the per-test backstops stay, saying why each is slow
// (the files that start Python run after this, a few at a time: vitest.python.config.ts, tests/python-tier.ts)
// Every tier runs with TNI_TOOLS=none, so a machine's own ~/.tni-tools.json never changes a result (src/server/tools.ts),
// and with tests/temp-root.ts as its globalSetup, so a run's temp folders live in one folder the run removes
// EACH CHECKOUT KEEPS ITS OWN MODULE CACHE (`fsModuleCachePath`, every tier's config): by default vitest keeps it in
// node_modules/.vitest-cache, so worktrees that share one node_modules shared one cache too, grown by every branch and never
// pruned (2.34 GB, 63 thousand files). In the checkout, gitignored, it goes with the checkout
export default defineConfig({ test: { include: ["tests/*.test.ts"], exclude: [...configDefaults.exclude, ...pythonFiles(import.meta.dirname)],
  globalSetup: ["tests/temp-root.ts"], setupFiles: ["tests/no-network.ts"], testTimeout: 30_000, env: { TNI_TOOLS: "none", TNI_DRIVE_TYPES: LOCAL_DRIVES },
  fsModuleCachePath: `${import.meta.dirname}/.vitest-cache` } });
