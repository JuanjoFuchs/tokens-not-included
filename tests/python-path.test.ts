// A RELATIVE TNI_PYTHON IS READ FROM THE REPOSITORY'S ROOT (tests/python.ts): the README sets it to the clone's venv,
// `.venv/bin/python`, and a test that starts Python from a folder of its own would look for that path there and fail.
import { isAbsolute, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { pythonOf } from "./python";

const ROOT = join("some", "clone");

describe("the Python the tests start", () => {
  it("a path in TNI_PYTHON, either slash, is read from the repository's root", () => {
    expect(pythonOf(".venv/bin/python", "linux", ROOT)).toBe(resolve(ROOT, ".venv/bin/python"));
    expect(pythonOf(".venv\\Scripts\\python.exe", "win32", ROOT)).toBe(resolve(ROOT, ".venv\\Scripts\\python.exe"));
    expect(isAbsolute(pythonOf(".venv/bin/python", "linux", ROOT))).toBe(true);
  });
  it("an absolute path and a bare name stay as they are: the PATH finds a name", () => {
    const abs = resolve("/opt/py/bin/python3");
    expect(pythonOf(abs, "linux", ROOT)).toBe(abs);
    expect(pythonOf("python3.12", "linux", ROOT)).toBe("python3.12");
  });
  it("with none set, the system's own name: python on Windows, python3 elsewhere", () => {
    expect([pythonOf(undefined, "win32", ROOT), pythonOf("", "linux", ROOT), pythonOf(undefined, "darwin", ROOT)]).toEqual(["python", "python3", "python3"]);
  });
});
