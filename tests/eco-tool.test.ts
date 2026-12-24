// THE TOOL A RUN STARTED, AND ITS ECOSYSTEM (src/server/shell.ts ecoTool): a launcher read through to what it launches,
// inline Python one station, a script by its name; only the canonical tools of ecosystems.json, anything else null.
import { describe, expect, it } from "vitest";
import { ecoTool } from "../src/server/shell";

const of = (line: string, inline = / -c /.test(` ${line} `)) => { const [head, ...rest] = line.split(/\s+/); return ecoTool(head, rest, inline); };

describe("ecoTool", () => {
  it.each([
    ["npx vitest run tests/a.test.ts", { eco: "node", tool: "vitest" }],
    ["npx tsc --noEmit -p .", { eco: "node", tool: "tsc" }],
    ["npm run build", { eco: "node", tool: "build" }],
    ["npm test", { eco: "node", tool: "test" }],
    ["npm exec vitest", { eco: "node", tool: "vitest" }],
    ["npm view tokens-not-included", { eco: "node", tool: "npm view" }],
    ["pnpm dlx tsc", { eco: "node", tool: "tsc" }],
    ["node dist/main.js --port 8790", { eco: "node", tool: "main.js" }],
    ["node -e 1", { eco: "node", tool: "node" }],
    ["vitest run", { eco: "node", tool: "vitest" }],
  ] as const)("Node: %s -> %o", (line, want) => expect(of(line)).toEqual(want));

  it.each([
    ["python -c import json", { eco: "python", tool: "inline" }],
    ["python -", { eco: "python", tool: "inline" }],
    ["python", { eco: "python", tool: "inline" }],
    ["python -m pytest tests", { eco: "python", tool: "pytest" }],
    ["python -m json.tool", { eco: "python", tool: "python" }],
    ["python scripts/plant.py plan.json", { eco: "python", tool: "plant.py" }],
    ["py -3 tools/x.py", { eco: "python", tool: "x.py" }],
    ["uv run pytest -q", { eco: "python", tool: "pytest" }],
    ["uv run python -m pytest", { eco: "python", tool: "pytest" }],
    ["uv run python -c print(1)", { eco: "python", tool: "inline" }],
    ["uv sync", { eco: "python", tool: "uv sync" }],
    ["uvx ruff check", { eco: "python", tool: "ruff" }],
    ["pip install -r requirements-dev.txt", { eco: "python", tool: "pip" }],
    ["pytest -q", { eco: "python", tool: "pytest" }],
  ] as const)("Python: %s -> %o", (line, want) => expect(of(line)).toEqual(want));

  it.each([
    ["npx some-private-cli build"], ["npx wrangler deploy"], ["uvx some-private-tool"], ["uv run some-private-app"],
    ["git status"], ["command-bridge watch"], ["npx"], ["npm run"],
  ])("not a canonical tool, or none: null, so it stays where it was (%s)", (line) => expect(of(line)).toBeNull());

  it("a launcher of the other ecosystem's tool is null: npx is Node's, uvx Python's", () => {
    expect(of("npx pytest")).toBeNull();
    expect(of("uvx vitest")).toBeNull();
  });

  it("an npm script named with a colon is still the script: check:full, test:unit", () => {
    expect(of("npm run check:full")).toEqual({ eco: "node", tool: "check:full" });
    expect(of("pnpm run test:unit")).toEqual({ eco: "node", tool: "test:unit" });
    expect(of("npm run --silent build")).toEqual({ eco: "node", tool: "build" });
  });

  it("a flag's value before the verb is not the verb: npm --prefix web run build, uv --directory x run pytest", () => {
    expect(of("npm --prefix web run build")).toEqual({ eco: "node", tool: "build" });
    expect(of("pnpm -C web exec vitest")).toEqual({ eco: "node", tool: "vitest" });
    expect(of("yarn --cwd web test")).toEqual({ eco: "node", tool: "test" });
    expect(of("uv --directory x run pytest")).toEqual({ eco: "python", tool: "pytest" });
    expect(of("uv run --with rich python -m pytest")).toEqual({ eco: "python", tool: "pytest" });
  });

  it("npm's -w names a workspace; pnpm's -w is the root and takes nothing", () => {
    expect(of("npm -w web run build")).toEqual({ eco: "node", tool: "build" });
    expect(of("pnpm -w vitest run")).toEqual({ eco: "node", tool: "vitest" });
  });

  it("npx's -p names the package, never the tool: npx -p typescript tsc", () => {
    expect(of("npx -p typescript tsc")).toEqual({ eco: "node", tool: "tsc" });
    expect(of("npx --package typescript tsc --noEmit")).toEqual({ eco: "node", tool: "tsc" });
  });

  it("pnpm and yarn run a package's binary by its name; their own verbs stay theirs", () => {
    expect(of("yarn vitest run")).toEqual({ eco: "node", tool: "vitest" });
    expect(of("pnpm vitest")).toEqual({ eco: "node", tool: "vitest" });
    expect(of("yarn install")).toEqual({ eco: "node", tool: "yarn install" });
    expect(of("pnpm node x")).toEqual({ eco: "node", tool: "pnpm node" });
  });

  it("python with a flag alone runs no code of the call's: python, not inline", () => {
    for (const line of ["python --version", "python -V", "python -m", "python3 -u"]) expect(of(line), line).toEqual({ eco: "python", tool: "python" });
    expect(of("python -u -")).toEqual({ eco: "python", tool: "inline" });
  });

  it("a command named like an Object method has no flags of its own and is no tool", () => {
    expect(of("constructor x")).toBeNull();
    expect(of("toString -p x")).toBeNull();
  });

  it("a versioned interpreter is its interpreter: python3.12, pip3.12", () => {
    expect(of("python3.12 -m pytest -q")).toEqual({ eco: "python", tool: "pytest" });
    expect(of("python3.12 scripts/plant.py plan.json")).toEqual({ eco: "python", tool: "plant.py" });
    expect(of("python3.12")).toEqual({ eco: "python", tool: "inline" });
    expect(of("pip3.12 install rich")).toEqual({ eco: "python", tool: "pip3" });
    expect(of("uv run python3.12 -m pytest")).toEqual({ eco: "python", tool: "pytest" });
  });

  it("every tool in the table can be matched: py_compile by its module, pyright through npx too (it ships on npm)", () => {
    expect(of("python -m py_compile src/x.py")).toEqual({ eco: "python", tool: "py_compile" });
    expect(of("npx pyright scripts")).toEqual({ eco: "python", tool: "pyright" });
  });
});
