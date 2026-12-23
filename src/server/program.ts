// WHERE A PROGRAM TNI STARTS IS: on Windows by its full path, looked for in PATH's folders alone. Elsewhere the bare name does,
// since only PATH is looked at there.
import { existsSync } from "node:fs";
import { win32 } from "node:path";

/** What to start for `name`: its full path from PATH's absolute folders, the current one never counted, or null when it isn't
 *  in them, which is a program that isn't installed. Off Windows, the name itself. `exts`: the endings it may have there. */
export function programAt(name: string, exts: readonly string[] = [".exe"], platform: NodeJS.Platform = process.platform, path = process.env.PATH ?? "",
  cwd = process.cwd(), there: (p: string) => boolean = existsSync): string | null {
  if (platform !== "win32") return name;
  const here = win32.resolve(cwd).toLowerCase();
  for (const entry of path.split(";")) {
    const dir = entry.trim().replace(/^"(.*)"$/, "$1");
    // (`\tools` and `C:tools` hang on the current drive or folder: only a drive and a root, or a share the user put there)
    if (!/^([A-Za-z]:[\\/]|[\\/]{2})/.test(dir) || win32.resolve(dir).toLowerCase() === here) continue;
    for (const ext of exts) { const at = win32.join(dir, name + ext); if (there(at)) return at; }
  }
  return null;
}

/** The same for a program that must be there to go on: a failure like a missing program's own where it isn't. */
export function installed(name: string, exts?: readonly string[]): string {
  const at = programAt(name, exts);
  if (at === null) throw Object.assign(new Error(`${name} is not on PATH`), { code: "ENOENT" });
  return at;
}

/** Windows' own PowerShell, by its full path. */
export const powershell = (): string => win32.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
