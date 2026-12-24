// ENDS A PROGRAM A TEST STARTED, AND EVERY PROGRAM IT STARTED, on any system: a plain kill leaves a server's gatherer
// running, and `taskkill` alone does nothing outside Windows, so a server would be left running.
import { spawnSync } from "node:child_process";

export function stopTree(pid: number): void {
  if (process.platform === "win32") { spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"]); return; }
  const rows = spawnSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8" }).stdout.trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number));
  const tree = [pid];
  for (const p of tree) tree.push(...rows.filter(([, parent]) => parent === p).map(([id]) => id));
  for (const p of tree) try { process.kill(p, "SIGKILL"); } catch { /* it has ended */ }
}
