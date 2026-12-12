"""Run the same scratch task in two authenticated agent CLIs and replay both logs through TNI.

Run from an environment with git, claude, codex, node and this clone's npm dependencies.
CLAUDE_CONFIG_DIR and CODEX_HOME select the accounts. The portable counterpart is
tests/harness-parity.test.ts. Captures stay in a temporary folder and are removed on exit.
"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
TASK = ("In this scratch repository perform exactly these operations in order. Read input.txt. "
        "Create output.txt with the same contents, using the native file-write or patch tool. "
        "Execute git status --short once. Spawn one subagent to reply OK without using tools, "
        "wait for completion, then answer OK. Use a shell only for git and for reading if there "
        "is no native read tool. Use absolute paths if the tool requires them. No other checks.")


def run_agent(name, args, folder, env):
    binary = shutil.which(name)
    if not binary:
        raise RuntimeError(f"{name} is missing from PATH")
    folder.mkdir()
    subprocess.run(["git", "init", "--quiet"], cwd=folder, check=True)
    (folder / "input.txt").write_text("sample\n", encoding="utf-8")
    result = subprocess.run([binary, *args], cwd=folder, env=env, input=TASK,
                            text=True, encoding="utf-8", capture_output=True, timeout=300)
    if result.returncode:
        raise RuntimeError(f"{name} exited {result.returncode}; verify its account and workspace permissions")
    if (folder / "output.txt").read_text(encoding="utf-8") != "sample\n":
        raise ValueError(f"{name} did not copy the input")
    return result.stdout


def main():
    env = os.environ.copy()
    for key in ("HERDR_ENV", "HERDR_PANE_ID", "CODEX_THREAD_ID", "CLAUDECODE", "CLAUDE_CODE_SESSION_ID"):
        env.pop(key, None)
    claude_home = Path(env.get("CLAUDE_CONFIG_DIR", Path.home() / ".claude"))
    codex_home = Path(env.get("CODEX_HOME", Path.home() / ".codex"))
    with tempfile.TemporaryDirectory(prefix="tni-parity-") as tmp:
        root = Path(tmp)
        shell = "PowerShell" if os.name == "nt" else "Bash"
        reply = json.loads(run_agent("claude", ["-p", "--permission-mode", "dontAsk", "--tools",
            f"Read,Write,{shell},Agent", "--allowedTools", f"Read,Write,{shell}(git status --short),Agent",
            "--output-format", "json"], root / "first", env))
        if reply.get("is_error"):
            raise RuntimeError("Claude reported an error")
        sid = reply["session_id"]
        log, = (claude_home / "projects").glob(f"*/{sid}.jsonl")
        project = root / "claude/projects/sample"
        project.mkdir(parents=True)
        with (project / log.name).open("wb") as out, log.open("rb") as source:
            out.write(b'{"type":"agent-name","agentName":"pilot"}\n')
            shutil.copyfileobj(source, out)
        shutil.copytree(log.with_suffix("") / "subagents", project / sid / "subagents")

        since = time.time() - 2
        trace = run_agent("codex", ["exec", "-s", "workspace-write", "-c", "features.multi_agent=true",
                                   "--json", "-"], root / "second", env)
        sid = next(r["thread_id"] for r in map(json.loads, trace.splitlines()) if r["type"] == "thread.started")
        day = root / "codex/sessions/2020/01/04"   # (the sample's day: a Saturday, on the fixtures' clock)
        day.mkdir(parents=True)
        for path in (codex_home / "sessions").glob("*/*/*/rollout-*.jsonl"):
            if path.stat().st_mtime < since:
                continue
            with path.open(encoding="utf-8") as src:
                header = src.readline()
            try:
                meta = json.loads(header)["payload"]
            except (KeyError, ValueError):
                continue
            if meta.get("id") == sid or meta.get("parent_thread_id") == sid:
                shutil.copyfile(path, day / path.name)
        registry = root / "codex/tni-lanes"
        registry.mkdir()
        (registry / sid).write_text("pilot\n", encoding="utf-8")
        subprocess.run(["node", "node_modules/vitest/vitest.mjs", "run", "tests/harness-parity.test.ts"],
                       cwd=ROOT, env={**env, "TNI_HARNESS_CAPTURE": str(root)}, check=True)


if __name__ == "__main__":
    main()
