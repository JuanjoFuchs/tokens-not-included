// THE PAGE'S PORT (src/server/port.ts): `--port`, else TNI_PORT, else 8790, and a port given but unreadable is refused.
// The case behind it: `npm start -- --port 8871` in PowerShell loses its `--`, npm keeps the flag, the server gets a bare
// 8871, and it opened on 8790 with nothing said.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { portOf } from "../src/server/port";

describe("the page's port", () => {
  it("with nothing said, 8790", () => {
    expect(portOf([], {})).toEqual({ port: 8790 });
    expect(portOf(["--demo"], { TNI_PORT: "" })).toEqual({ port: 8790 });
  });
  it("--port is taken, 0 for a port the system picks included", () => {
    expect(portOf(["--port", "8871"], {})).toEqual({ port: 8871 });
    expect(portOf(["--demo", "--port", "0"], {})).toEqual({ port: 0 });
  });
  it("TNI_PORT is taken when no flag is given: it arrives whatever the shell did to the arguments", () => {
    expect(portOf([], { TNI_PORT: "8871" })).toEqual({ port: 8871 });
    expect(portOf(["--demo"], { TNI_PORT: "0" })).toEqual({ port: 0 });
  });
  it("the flag wins over the environment", () => {
    expect(portOf(["--port", "8871"], { TNI_PORT: "9000" })).toEqual({ port: 8871 });
  });
  it("a --port that can't be read is refused, naming what it got, never replaced by the default", () => {
    for (const [args, got] of [[["--port"], "nothing"], [["--port", "--demo"], '"--demo"'], [["--port", "70000"], '"70000"'], [["--port", "8871x"], '"8871x"'], [["--port", "-1"], '"-1"']] as const)
      expect(portOf(args, { TNI_PORT: "9000" }), args.join(" ")).toEqual({ error: `--port needs a number from 0 to 65535, got ${got}` });
  });
  it("a TNI_PORT that can't be read is refused the same way", () => {
    for (const bad of ["abc", "65536", "8871 ", "1e3"]) expect(portOf([], { TNI_PORT: bad }), bad).toEqual({ error: `TNI_PORT needs a number from 0 to 65535, got ${JSON.stringify(bad)}` });
  });
  it("a bare number with no --port, the lost flag's value: refused, with the two ways that work in every shell", () => {
    const r = portOf(["8871"], {});
    expect("error" in r && r.error).toMatch(/^got 8871 with no --port before it/);
    expect("error" in r && r.error).toContain("TNI_PORT=8871");
    expect("error" in r && r.error).toContain("node dist/main.js --port 8871");
    // (even with TNI_PORT set: what was typed was meant, and it didn't arrive)
    expect("error" in portOf(["8871"], { TNI_PORT: "9000" })).toBe(true);
  });
  it("the flag npm kept for itself comes back as npm_config_port and is taken: what was typed is what runs", () => {
    // (npm start -- --port 8871 with its -- lost: the script gets a bare 8871, and npm_config_port=8871)
    expect(portOf(["8871"], { npm_config_port: "8871" })).toEqual({ port: 8871 });
    expect(portOf([], { npm_config_port: "8871", TNI_PORT: "9000" })).toEqual({ port: 8871 });
    // (the real flag still wins; and one npm can't have meant as a port is passed over)
    expect(portOf(["--port", "8872"], { npm_config_port: "8871" })).toEqual({ port: 8872 });
    expect(portOf([], { npm_config_port: "true" })).toEqual({ port: 8790 });
  });
  it("a number that is --port's own value is not a bare one", () => {
    expect(portOf(["--port", "8871", "--demo"], {})).toEqual({ port: 8871 });
  });
});

describe("the server only applies it", () => {
  const MAIN = readFileSync(join(__dirname, "..", "src", "server", "main.ts"), "utf8");
  it("its port is portOf's, of its own arguments and environment, and an error ends the start with exit 2", () => {
    expect(MAIN).toMatch(/const asked = portOf\(process\.argv\.slice\(2\), process\.env\);\r?\nif \("error" in asked\) \{ console\.error\(`tni: \$\{asked\.error\}`\); process\.exit\(2\); \}\r?\nconst port = asked\.port;/);
    expect(MAIN).not.toMatch(/indexOf\("--port"\)/);
  });
});
