// A COMMAND BEHIND A WRAPPER IS NAMED BY WHAT IT RUNS: a suite started as
// `env -C <clone> bash run.sh python suite.py` was a job called `env` with no file, and the same behind timeout and nice,
// so nothing said what was running. `timeout N`, `nice`, `nohup` and `env` only start the command after them, and a shell
// script given a program and its script (`bash run.sh python x.py`) only sets the place up for it. The contract (shell.ts
// `unwrapped`), as `bash -c '…'` runs the text it is given (`openShells`), the file reader (reader.ts) and fleet.py through scripts/fleet_patches.py read it the same way.
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";
import { parseCommands, ransOf } from "../src/server/reader";
import { normalizeCommand, openShells } from "../src/server/shell";

const root = mkdtempSync(join(tmpdir(), "tni-wrapped-")).replaceAll("\\", "/");
mkdirSync(join(root, "sub"));
for (const f of ["run.sh", "suite.py", "sub/suite.py"]) writeFileSync(join(root, f), "");
const at = (p: string) => resolve(root, p).replaceAll("\\", "/");
/** The file each program of the line runs, the call made in `cwd`. */
const files = (line: string, cwd: string) => ransOf(line, normalizeCommand(line), cwd);

describe("a command behind a wrapper", () => {
  it("env: the job is the suite, its file found in the folder env was given", () => {
    const line = `env -C ${root} bash run.sh python suite.py`;
    expect(normalizeCommand(line)).toEqual([["suite.py", null]]);
    expect(files(line, tmpdir())).toEqual([at("suite.py")]);
  });
  it("timeout: the same, with its own flags and any unit", () => {
    for (const t of ["timeout 600", "timeout -k 5 40m", "timeout --signal=KILL 1.5h", "/usr/bin/timeout 600"]) {
      const line = `${t} bash run.sh python suite.py`;
      expect(normalizeCommand(line), t).toEqual([["suite.py", null]]);
      expect(files(line, root), t).toEqual([at("suite.py")]);
    }
  });
  it("nice: the same, and through several wrappers at once", () => {
    for (const n of ["nice", "nice -n 10", "nice -10", "nohup nice -n 10 timeout 60 env A=1 -u B"]) {
      const line = `${n} bash run.sh python suite.py`;
      expect(normalizeCommand(line), n).toEqual([["suite.py", null]]);
      expect(files(line, root), n).toEqual([at("suite.py")]);
    }
  });
  it("env's folder is that one command's: the next on the line is back where the line was", () => {
    const line = `env -C sub python suite.py; python suite.py`;
    expect(files(line, root)).toEqual([at("sub/suite.py"), at("suite.py")]);
    expect(files(`cd ${root} && env -C sub python suite.py`, tmpdir())).toEqual([at("sub/suite.py")]);
  });
  it("time, setsid, sudo and cmd /c: the same, and a timeout whose limit is a variable", () => {
    for (const w of ["time timeout 100 nice -n 10", "/usr/bin/time -f %e", "setsid nohup", "setsid -w", "sudo", "sudo -n env A=1", "sudo -u bot A=1", "cmd /c", "cmd.exe /d /s /c", "cmd //c", "timeout $T", "timeout ${T}", 'timeout "$T"', "timeout -k 5 $T"]) {
      const line = `${w} python suite.py`;
      expect(normalizeCommand(line), w).toEqual([["suite.py", null]]);
      expect(files(line, root), w).toEqual([at("suite.py")]);
    }
  });
  it("a shell given its commands as text runs them, past its own wrappers", () => {
    for (const line of ["bash -c 'python suite.py'", 'sh -c "python suite.py"', "/bin/bash -lc 'python suite.py --x'", "timeout 60 bash -c 'nice python suite.py'", "A=1 bash -c 'python suite.py'", "nohup bash -c 'python suite.py' > run.log 2>&1 &","bash -c 'cd sub && python suite.py'"]) {
      expect(normalizeCommand(line), line).toEqual([["suite.py", null]]);
      expect(files(line, root), line).toEqual([at(line.includes("cd sub") ? "sub/suite.py" : "suite.py")]);
    }
    expect(normalizeCommand("bash -c 'git status; npm test' && python suite.py")).toEqual([["git", "status"], ["npm", "test"], ["suite.py", null]]);
  });
  it("but not text another program takes elsewhere, text that only looks, or text inside other text", () => {
    expect(normalizeCommand("docker exec box bash -c 'python suite.py'")).toEqual([["docker", "exec"]]);
    for (const line of ["ssh host bash -c 'python suite.py'", "bash -c 'cat suite.py'", 'bash -c "python $x"', "env -C sub bash -c 'python suite.py'", "bash -c 'cd sub && python suite.py'; git status", `git commit -m "x; bash -c 'python suite.py'"`])
      expect(normalizeCommand(line).map(([p]) => p), line).not.toContain("suite.py");
  });
  it("a tool keeps its subcommand, and a wrapped look or wait is still nothing", () => {
    expect(normalizeCommand("timeout 60 git status")).toEqual([["git", "status"]]);
    expect(parseCommands("nice -n 10 npm run build")[0]).toMatchObject({ cmd: "npm", sub: "run" });
    expect(normalizeCommand("timeout 60 sleep 5")).toEqual([]);
  });
  it("what isn't a wrapper stays: env alone, Windows' timeout, a script whose words only look like a program", () => {
    expect(normalizeCommand("env")).toEqual([["env", null]]);
    expect(normalizeCommand("timeout /t 5")).toEqual([["timeout", null]]);
    for (const w of ["time", "sudo", "setsid", "cmd"]) expect(normalizeCommand(w), w).toEqual([[w, null]]);
    expect(normalizeCommand("time /t")).toEqual([["time", null]]);
    expect(normalizeCommand("cmd /q")).toEqual([["cmd", null]]);
    for (const line of ["bash run.sh", "bash run.sh fast", "bash run.sh python", "bash run.sh notes.py"])
      expect(normalizeCommand(line), line).toEqual([["run.sh", null]]);
  });
  it("the file reader names the same programs as the contract, and fleet.py's patched line gives them too (spec 005 AC3)", () => {
    const lines = ["env -C /c bash run.sh python suite.py", "timeout 60 git status", "A=1 nice -n 5 npm test && env B=2 node x.js", "nohup timeout -k 5 40m python -m pytest", "env", "timeout /t 5", "ls | timeout 5 python x.py",
      "time timeout 100 nice python x.py", "sudo -u bot A=1 python x.py", "setsid nohup bash run.sh", "cmd /d /c python x.py", "timeout $T python x.py", "time /t"];
    const runs = lines.map((l) => normalizeCommand(l));
    lines.forEach((l, i) => expect(parseCommands(l).map((c) => c.cmd), l).toEqual(runs[i].map(([p]) => p)));
    const py = String.raw`
import json, sys
sys.path.insert(0, sys.argv[1])
from fleet_patches import open_wrappers
print(json.dumps([open_wrappers(l) for l in json.loads(sys.argv[2])]))`;
    const out: string[] = JSON.parse(execFileSync(PYTHON, ["-c", py, join(__dirname, "..", "scripts"), JSON.stringify(lines)], { encoding: "utf8" }));
    expect(out).toEqual(["python suite.py", "git status", "npm test && node x.js", "python -m pytest", "env", "timeout /t 5", "ls | python x.py",
      "python x.py", "python x.py", "bash run.sh", "python x.py", "python x.py", "time /t"]);
    const texts = ["bash -c 'python x.py'", "bash -c 'python x.py' 2> err.log","timeout 60 bash -lc 'git status; npm test' && node y.js", "docker exec box bash -c 'python x.py'", "bash -c 'cat x'", "bash -c 'cd a && python x.py'; ls", "env -C a bash -c 'python x.py'", "echo \"a; bash -c 'python x.py'\""];
    const shells = String.raw`
import json, sys
sys.path.insert(0, sys.argv[1])
from fleet_patches import open_shells
print(json.dumps([open_shells(l, lambda t: not t.startswith("cat")) for l in json.loads(sys.argv[2])]))`;
    expect(JSON.parse(execFileSync(PYTHON, ["-c", shells, join(__dirname, "..", "scripts"), JSON.stringify(texts)], { encoding: "utf8" }))).toEqual(texts.map((t) => openShells(t)));
  });
});
