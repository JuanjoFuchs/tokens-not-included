import { defineConfig } from "vitest/config";
import { PYTHON_WORKERS, pythonFiles } from "./tests/python-tier";
import { LOCAL_DRIVES } from "./tests/drive-table";

// THE FAST TESTS THAT START PYTHON, A FEW AT A TIME, AFTER THE REST (tests/python-tier.ts): the same
// tests and time limit as the fast tier, `npm test` runs them right after it, so a Python start never waits behind ~95 files
export default defineConfig({ test: { include: pythonFiles(import.meta.dirname), globalSetup: ["tests/temp-root.ts"], setupFiles: ["tests/no-network.ts"], testTimeout: 30_000,
  maxWorkers: PYTHON_WORKERS, env: { TNI_TOOLS: "none", TNI_DRIVE_TYPES: LOCAL_DRIVES }, fsModuleCachePath: `${import.meta.dirname}/.vitest-cache` } });
