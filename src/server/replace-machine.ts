// THE MACHINE replace.ts ASKS, for a live server (main.ts): the gatherer over HTTP, the agents port by a connect, and, on
// Windows, the processes holding that port and every node process's command line, from one PowerShell query. Elsewhere it
// can't name the process (null), and an older gatherer from before /build is left running, said in the log.
import { execFile } from "node:child_process";
import { request } from "node:http";
import { connect } from "node:net";
import { powershell } from "./program.js";
import type { Machine } from "./replace.js";

export function liveMachine(base: string, log: (s: string) => void = console.error): Machine {
  const url = new URL(base), port = Number(url.port) || 80;
  return {
    ask: (path, method = "GET") => new Promise((ok) => {
      const req = request(new URL(path, base), { method, timeout: 3000 }, (r) => {
        let text = "";
        r.setEncoding("utf8").on("data", (c) => { text += c; }).on("end", () => ok({ status: r.statusCode ?? 0, text }));
      });
      req.on("timeout", () => req.destroy());
      req.on("error", () => ok(null));
      req.end();
    }),
    processes: () => new Promise((ok) => {
      if (process.platform !== "win32") { ok(null); return; }
      const script = `$h = @(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { $_.OwningProcess }); `
        + `$p = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | ForEach-Object { @{ pid = $_.ProcessId; cmd = [string]$_.CommandLine } }); `
        + `@{ holders = $h; procs = $p } | ConvertTo-Json -Compress -Depth 3`;
      execFile(powershell(), ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, timeout: 20_000 }, (err, stdout) => {
        if (err) { ok(null); return; }
        try {
          const o = JSON.parse(stdout) as { holders?: number | number[]; procs?: { pid: number; cmd: string } | { pid: number; cmd: string }[] };
          // (PowerShell writes a list of one as the one item)
          ok({ holders: ([] as number[]).concat(o.holders ?? []), procs: ([] as { pid: number; cmd: string }[]).concat(o.procs ?? []) });
        } catch { ok(null); }
      });
    }),
    stop: (pid) => { try { process.kill(pid); } catch (e) { log(`tni: stopping pid ${pid} failed: ${(e as Error).message}`); } },
    held: () => new Promise((ok) => {
      const s = connect(port, url.hostname);
      s.once("connect", () => { s.destroy(); ok(true); });
      s.once("error", () => ok(false));
    }),
    log,
    sleep: (ms) => new Promise((ok) => setTimeout(ok, ms)),
  };
}
