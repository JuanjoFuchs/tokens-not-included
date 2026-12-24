// A TEST ENDS WHAT IT STARTED (tests/stop-tree.ts): the program and the ones it started are gone, and no test stops one with
// `taskkill` of its own, which does nothing outside Windows.
import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { stopTree } from "./stop-tree";

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

it("the program and the one it started are both gone", async () => {
  const idle = "setInterval(()=>{},1000)", outer = `const c=require("child_process").spawn(process.execPath,["-e",${JSON.stringify(idle)}],{stdio:"ignore",windowsHide:true});console.log(c.pid);${idle}`;
  const p = spawn(process.execPath, ["-e", outer], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
  const inner = Number(await new Promise<string>((ok) => p.stdout!.once("data", (b) => ok(String(b)))));
  try {
    expect([alive(p.pid!), alive(inner)]).toEqual([true, true]);
    const ended = new Promise((ok) => p.once("exit", ok));
    stopTree(p.pid!);
    await ended;
    await expect.poll(() => alive(inner), { timeout: 5000 }).toBe(false);
  } finally {
    for (const pid of [p.pid!, inner]) if (alive(pid)) process.kill(pid, "SIGKILL");
  }
});

it("no test stops a program with a taskkill of its own", () => {
  const files = [__dirname, join(__dirname, "slow")].flatMap((d) => readdirSync(d).filter((f) => f.endsWith(".ts")).map((f) => join(d, f)));
  expect(files.filter((f) => /^\s*(?!\/\/).*spawn(?:Sync)?\("taskkill"/m.test(readFileSync(f, "utf8"))).map((f) => f.slice(__dirname.length + 1)))
    .toEqual(["shell-outs.test.ts", "stop-tree.ts"]);     // (the first holds it as a sample of code, never run)
});
