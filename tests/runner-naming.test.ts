// ONE RULE FOR THE PROGRAM AN INTERPRETER RUNS (AC11 chunk 5): a sub-agent ran
// `& .venv\Scripts\python.exe -m pytest -m unit -q` in the background; the contract (shell.ts's runs) named the job
// `pytest`, the file (reader.ts's parseCommand) `python`. Both now call `programOf`: a script by its name, else the `-m`
// module, else the interpreter. The two readers name the same program for every line here.
import { describe, expect, it } from "vitest";
import { commandOfRuns, parseCommand } from "../src/server/reader";
import { normalizeCommand, programOf } from "../src/server/shell";

const LINES = [
  String.raw`$s="C:\x"; Set-Location "$s\wt"; & .venv\Scripts\python.exe -m pytest -m unit -q`,
  "python -m pytest tests -q",
  "python3 -m http.server 8000",
  "python scripts/check.py 3 9 --url http://127.0.0.1:9000",
  "py -3 -m pip install x",
  "node dist/main.js --port 8790",
  "powershell -File D:/x/run.ps1",
  "uv run pytest -q",
];

describe("the program an interpreter runs, one rule for both readers", () => {
  it("programOf: a script, else a module, else the interpreter", () => {
    expect(programOf("python", ["-m", "pytest", "-q"]).name).toBe("pytest");
    expect(programOf("python", ["-u", "scripts/a.py", "-m", "x"]).name).toBe("a.py");
    expect(programOf("python", ["-u"]).name).toBe("python");
    expect(programOf("git", ["-m", "x"]).name).toBe("git");
  });
  for (const line of LINES) {
    it(`the file and the contract name one program: ${line}`, () => {
      expect(parseCommand(line)?.cmd ?? null).toBe(commandOfRuns(normalizeCommand(line))?.cmd ?? null);
    });
  }
  it("the sub-agent's pytest job is pytest on both sides", () => {
    expect(parseCommand(LINES[0])?.cmd).toBe("pytest");
  });
});
