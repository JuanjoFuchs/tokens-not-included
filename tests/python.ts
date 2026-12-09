// THE PYTHON EVERY TEST STARTS: `python` on Windows, where the installer puts it on the PATH by that name and `python3` may
// be the Store's stand-in, and `python3` elsewhere, where macOS and most Linux have no `python` at all. TNI_PYTHON names
// another one (a venv's, say). The tests start it by this name only; tests/python-tier.test.ts fails on the bare word.
import { isAbsolute, join, resolve } from "node:path";

/** The repository's root, which a relative TNI_PYTHON is read from. */
const ROOT = join(__dirname, "..");

/** The Python to start: TNI_PYTHON when set, a path in it read from the repository's root (the README's
 *  `.venv/bin/python`: a test that starts Python from a folder of its own would otherwise look for it there, and nine
 *  files did); a bare name stays a name the PATH finds; else the system's own name for Python. */
export function pythonOf(named: string | undefined, platform: string, root: string = ROOT): string {
  if (!named) return platform === "win32" ? "python" : "python3";
  return /[\\/]/.test(named) && !isAbsolute(named) ? resolve(root, named) : named;
}

export const PYTHON = pythonOf(process.env.TNI_PYTHON, process.platform);
