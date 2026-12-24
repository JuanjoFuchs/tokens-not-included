// The reader against small fake session logs: what becomes a floor, an object, a worker.
import { appendFileSync, mkdirSync, mkdtempSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { FIRST_LOOK_BYTES, MAX_OBJECTS, Reader, commandFamily, fileKind, listens, parseCommand, parseHerdr } from "../src/server/reader";
import { gather } from "../src/server/agents";
import { SCRATCH_FLOOR, SCRATCH_PILE, scratchId } from "../src/server/kinds";
import { fleetSource, parseFleet, parseVoice, voiceSource } from "../src/server/voice";

describe("what a path and a command become", () => {
  it.each([["src/app.py", "source"], ["scripts/run.py", "source"], ["tests/helpers.py", "source"], ["docs/gen.py", "source"], ["fleet.py", "source"],
           ["src/test_app.py", "tests"], ["web/app.test.ts", "tests"], ["x/app_spec.rb", "tests"], ["x/app.spec.js", "tests"], ["README.md", "docs"],
           ["pyproject.toml", "config"], ["scripts/config.json", "config"], [".env", "secrets"], ["scripts/api_token.py", "secrets"], ["logo.png", "assets"],
           ["tests/logo.png", "assets"], ["data/rows.csv", "data"], ["src/run.sh", "scripts"], ["scripts\\run.py", "source"]])(
    "%s is %s", (rel, kind) => expect(fileKind(rel)).toBe(kind));
  it.each(["feed_watch.py watch", "agent-mail wait --for x", "python scripts/inbox_watch.py", "node watcher.js", "tail -f app.log", "tail --follow app.log",
           "Get-Content app.log -Wait", "while ($true) { check; Start-Sleep 60 }", "while true; do sleep 5; done",
           // two from an audit: a poller named for a word of its name, and a server it keeps up
           "python -u C:\\Temp\\work\\watch_item.py ITEM-1 2>&1", "uv run python -m example_app.app 2>&1", "python poll_jobs.py",
           "node tail-logs.js", "uvicorn app.main:app", "flask run", "npx serve web", "npm run dev", "npm start", "node server.js", "python -m http.server"])(
    "'%s' only listens", (cmd) => expect(listens(cmd)).toBe(true));
  it.each(["codex exec do-the-art", "npm run long", "python tests/test_watch.py", "pytest --watch-off", "tail -n 5 app.log", "command-bridge reload",
           "python scripts/build_watchlist.py", "python tests/test_poll_jobs.py", "npm run build", "python scripts/detail_report.py"])(
    "'%s' is work", (cmd) => expect(listens(cmd)).toBe(false));
  it.each([["git status", "git"], ["cd x && pytest -q", "script"], ["npm test", "script"], ["python scripts/x.py", "script"],
           ["ls -la", null], ["FOO=1 git log", "git"], ["docker ps", "deploy"], ["codex exec x", "delegate"], ["agent-mail send", "telegraph"],
           ["curl http://x", "web"], ["herdr pane list", "herdr"], ["ack x", "search"]])(
    "%s is %s", (line, fam) => expect(commandFamily(line)).toBe(fam));
  it("reads a Command Bridge subcommand and who a brief is for", () => {
    expect(parseCommand("command-bridge status --lane vela")).toEqual({ cmd: "command-bridge", family: "bridge", sub: "status", to: null });
    expect(parseCommand('command-bridge brief --lane magnus "[from vela] hi"')).toEqual({ cmd: "command-bridge", family: "bridge", sub: "brief", to: "magnus" });
    expect(parseCommand("git status --short")).toEqual({ cmd: "git", family: "git", sub: "status", to: null });
    expect(parseCommand("curl http://x")).toEqual({ cmd: "curl", family: "web", sub: null, to: null });
    expect(parseCommand("x | Out-Null")).toMatchObject({ cmd: "x" });
    expect(parseCommand("Out-Null")).toBeNull();
    expect(parseCommand("git -C some-repo status")).toMatchObject({ cmd: "git", sub: "status" });
    expect(parseCommand("C:/Users/me/work -x")).toBeNull();
    expect(parseCommand("D:/x/bin/gh pr")).toMatchObject({ cmd: "gh", sub: "pr" });
    expect(parseCommand("& D:/x/start.ps1 -Port 1")).toMatchObject({ cmd: "start.ps1", family: "script" });
    // (Get-Item only looks: the work is git's)
    expect(parseCommand("Get-Item x; git log")).toMatchObject({ cmd: "git" });
  });
  // an audit: a lane drove a notebook for 10 samples through lines like this one, and every line starting with `$` was
  // skipped, so it stood at a station it never touched
  it("reads a PowerShell command through the variables set earlier on its line", () => {
    const nb = "$nb='D:\\dev\\notebooks\\.venv\\Scripts\\python.exe'; $p='D:\\dev\\notebooks\\cells.py'; $d='C:\\Temp\\work\\nb'; & $nb $p cell 9 --file \"$d\\c9.py\"";
    // (cells.py isn't on disk here, so it declares no verb and `cell` is no subcommand: script-subs.test.ts)
    expect(parseCommand(nb)).toEqual({ cmd: "cells.py", family: "script", sub: null, to: null, ran: "D:\\dev\\notebooks\\cells.py", eco: { eco: "python", tool: "cells.py" } });
    expect(parseCommand("$cb='D:/x/bin/command-bridge.cmd'; & $cb status --lane vega")).toMatchObject({ cmd: "command-bridge", sub: "status" });
    expect(parseCommand("$r = git status --short; $r | Out-Host")).toMatchObject({ cmd: "git", sub: "status" });
    expect(parseCommand("$out = & 'D:/x/tool.exe' run")).toMatchObject({ cmd: "tool" });
    expect(parseCommand("$a = 'D:/x/cells.py'; $b = $a; $n = 5; $s = \"some words\"")).toBeNull();
  });
  it("keeps a git subcommand behind git's own -c, and a sub isn't its command", () => {
    expect(parseCommand("git -c core.hooksPath=/dev/null clone --depth 1 https://x/y")).toMatchObject({ cmd: "git", sub: "clone" });
    expect(parseCommand("git -C D:/repo -c a=b -c c=d push origin")).toMatchObject({ cmd: "git", sub: "push" });
    expect(parseCommand("bash -c 'rm x'")).toMatchObject({ cmd: "bash" });
    expect(parseCommand("git git")).toMatchObject({ cmd: "git", sub: null });
  });
  it("reads no command in a here-string's words", () => {
    expect(parseCommand("$body = @'\nhello there\nall of it\n'@\ngit status")).toMatchObject({ cmd: "git", sub: "status" });
  });
  it("reads no command in a quoted string's lines, which is how floors called private and sampler were born", () => {
    expect(parseCommand("$m = 'first line\nprivate link, thought\nsampler too'\ngit status")).toMatchObject({ cmd: "git", sub: "status" });
    expect(parseCommand("$cb='x'; \"private MB: \" + 1")).toBeNull();
    expect(parseCommand('$a = "x; private y"')).toBeNull();
  });
  it("still reads a quoted path as the program", () => {
    expect(parseCommand('& "C:/tools/x/tool.exe" run')).toMatchObject({ cmd: "tool" });
  });
});

const record = (t: number, cwd: string, ...tools: [string, object][]) => ({
  type: "assistant", timestamp: new Date(t * 1000).toISOString(), cwd,
  message: { usage: { output_tokens: 10 }, content: tools.map(([name, input]) => ({ type: "tool_use", name, input })) },
});

const readerOf = (dirs: string[], panes: () => Promise<Record<string, string>>) => new Reader(dirs, panes);

function world() {
  const root = mkdtempSync(join(tmpdir(), "tni-")), repo = join(root, "myrepo"), dir = join(root, "cfg", "projects", "p");
  mkdirSync(join(repo, ".git"), { recursive: true });
  mkdirSync(join(repo, "src"));
  mkdirSync(dir, { recursive: true });
  const log = join(dir, "s1.jsonl");
  return { repo, log, write: (...recs: object[]) => writeFileSync(log, recs.map((r) => JSON.stringify(r) + "\n").join("")),
           reader: () => readerOf([join(root, "cfg")], async () => ({ vega: "working" })) };
}
const now = Date.now() / 1000;

describe("the reader", () => {
  it("makes a session a worker at the object it touched", async () => {
    const w = world();
    w.write({ type: "agent-name", agentName: "vega" }, record(now - 5, w.repo, ["Edit", { file_path: join(w.repo, "src", "app.py"), new_string: "x" }]));
    const s = await w.reader().state(now);
    expect(s.floors.map((f) => f.repo)).toEqual(["myrepo"]);
    expect(s.floors[0].objects[0]).toMatchObject({ id: "src/app.py", kind: "source" });
    expect(s.floors[0].objects[0].shares).toEqual({ vega: 1 });
    expect(s.workers[0]).toMatchObject({ name: "vega", status: "working", at: { floor: "myrepo", object: "src/app.py", op: "write", file: "app.py" } });
  });

  it("never makes one object per file", async () => {
    const w = world();
    w.write(record(now - 5, w.repo, ...Array.from({ length: 500 }, (_, i) => ["Read", { file_path: join(w.repo, `d${i}`, "x.py") }] as [string, object])));
    expect((await w.reader().state(now)).floors[0].objects).toHaveLength(MAX_OBJECTS);
  });

  it("lets no prompt or command text out", async () => {
    const w = world();
    w.write(record(now - 5, w.repo, ["Bash", { command: "git commit -m SECRETWORD" }]), { type: "user", message: { content: "SECRETWORD" } });
    expect(JSON.stringify(await w.reader().state(now))).not.toContain("SECRETWORD");
  });

  it("reads only new bytes, and a half line waits", async () => {
    const w = world(), path = join(w.repo, "a.py");
    w.write(record(now - 5, w.repo, ["Read", { file_path: path }]));
    const r = w.reader();
    await r.state(now);
    appendFileSync(w.log, '{"type": "assist');
    await r.state(now + 1);
    expect([...r.sessions.values()][0].touches[path].n).toBe(1);
  });

  // JJ: "it shouldn't be types, it should be file names ... we shouldn't have any special handling for the
  // notes repo"
  it("gives a vault note its own station, by file name and file type, whatever its tags", async () => {
    const w = world();
    mkdirSync(join(w.repo, ".obsidian"));
    writeFileSync(join(w.repo, "x.md"), "---\ntags: [concept]\n---\n");
    w.write(record(now - 5, w.repo, ["Read", { file_path: join(w.repo, "x.md") }]));
    expect((await w.reader().state(now)).floors[0].objects[0]).toMatchObject({ id: "x.md", kind: "docs" });
  });

  it("furnishes the floor with a sub-agent's work, under its parent's name, and makes no worker of it", async () => {
    const w = world(), sub = join(w.log.replace(/\.jsonl$/, ""), "subagents");
    mkdirSync(sub, { recursive: true });
    w.write({ type: "agent-name", agentName: "vega" }, record(now - 9, w.repo, ["Read", { file_path: join(w.repo, "a.py") }]));
    writeFileSync(join(sub, "agent-1.jsonl"), JSON.stringify({ type: "agent-name", agentName: "nested" }) + "\n"
      + JSON.stringify(record(now - 5, join(w.repo, "src"), ["Edit", { file_path: join(w.repo, "src", "b.py"), new_string: "x" }])) + "\n");
    const s = await w.reader().state(now);
    expect(s.workers).toHaveLength(1);
    expect(s.workers[0]).toMatchObject({ name: "vega", at: { object: "a.py", file: "a.py" } });
    expect(s.floors[0].objects.find((o) => o.id === "src/b.py")!.shares).toEqual({ vega: 1 });
  });

  it("makes a brief a meeting and not a place, with both agents up", async () => {
    // (the second log beside the first, by its own name: a replace of "s1" anywhere in the path once hit the random temp
    // folder's name and wrote into a folder that doesn't exist)
    const w = world(), log2 = join(dirname(w.log), "s2.jsonl");
    writeFileSync(log2, [{ type: "agent-name", agentName: "magnus" }, record(now - 10, w.repo, ["Read", { file_path: join(w.repo, "a.py") }])].map((r) => JSON.stringify(r)).join("\n") + "\n");
    w.write({ type: "agent-name", agentName: "vela" }, record(now - 5, w.repo, ["Bash", { command: 'command-bridge brief --lane magnus "secret words"' }]));
    const s = await w.reader().state(now);
    expect(s.meets).toEqual([{ from: "vela", to: "magnus", t0: expect.any(Number) }]);
    expect(s.floors.some((f) => f.command)).toBe(false);
    expect(JSON.stringify(s)).not.toContain("secret words");
  });

  it("gives a command with two or more subcommands showing its own floor, its subcommands the stations, and a watch is not work", async () => {
    const w = world(), git = ["status", "log", "diff"].map((c) => ["Bash", { command: `git ${c}` }] as [string, object]);
    w.write({ type: "agent-name", agentName: "vega" }, record(now - 400, w.repo, ...git), record(now - 5, w.repo, ["Bash", { command: "command-bridge watch --lane vega" }]));
    const s = await readerOf([join(w.log, "..", "..", "..")], async () => ({ vega: "done" })).state(now);
    expect(s.floors.filter((x) => x.command).map((x) => x.repo).sort()).toEqual(["$ commands", "$ git"]);
    expect(s.floors.find((x) => x.repo === "$ git")!.machines.map((m) => m.id).sort()).toEqual(["diff", "log", "status"]);
    expect(s.workers[0].at).toBeNull();   // idle past the grace: the watch didn't count
  });

  it("puts a command with one subcommand showing on the shared floor, one station named for it, its agent there", async () => {
    const w = world();
    w.write({ type: "agent-name", agentName: "vega" }, record(now - 9, w.repo, ["Bash", { command: "herdr pane" }], ["Bash", { command: "nvidia-smi" }]), record(now - 5, w.repo, ["Bash", { command: "curl http://x" }]));
    const s = await w.reader().state(now);
    expect(s.floors.filter((f) => f.command).map((f) => f.repo)).toEqual(["$ commands"]);
    expect(s.floors.find((f) => f.command)!.machines.map((m) => m.id).sort()).toEqual(["curl", "herdr", "nvidia-smi"]);
    expect(s.workers[0].at).toMatchObject({ floor: "$ commands", machine: "curl", family: "web" });
  });

  it("gives a command its floor at two subcommands showing", async () => {
    const w = world();
    w.write({ type: "agent-name", agentName: "vega" }, record(now - 9, w.repo, ["Bash", { command: "herdr pane" }], ["Bash", { command: "herdr tab" }]));
    const s = await w.reader().state(now);
    expect(s.floors.find((f) => f.repo === "$ herdr")?.machines.map((m) => m.id).sort()).toEqual(["pane", "tab"]);
  });

  // A FLOOR IS EARNED BY WHAT IT SHOWS: subcommands seen hours ago earn nothing, so a command with one showing never
  // stands on a floor of its own with that one station
  it("a command whose other subcommands ran hours ago is one station on the shared floor", async () => {
    const w = world(), gh = (c: string) => ["Bash", { command: `gh ${c}` }] as [string, object];
    w.write({ type: "agent-name", agentName: "vega" }, record(now - 3 * 3600, w.repo, gh("issue"), gh("pr"), gh("release")), record(now - 9, w.repo, gh("repo")));
    const s = await w.reader().state(now);
    expect(s.floors.map((f) => f.repo)).not.toContain("$ gh");
    expect(s.floors.find((f) => f.repo === "$ commands")?.machines.map((m) => m.id)).toContain("gh");
  });

  describe("a displayed action is the agent's own, and recent", () => {
    const read = (t: number, w: ReturnType<typeof world>, file: string) => record(t, w.repo, ["Read", { file_path: join(w.repo, file) }]);
    // ITS SUB-AGENTS AT WORK PLACE IT NOWHERE (the owner's ruling: they are drawn as copies of it, and it shows only its own
    // session), in /state as in /world: delegating is a fact, with no `sub-agents` station
    it("shows a sub-agent's file as delegating, not as the parent reading it, and at no sub-agents station", async () => {
      const w = world(), dir = join(w.log.replace(/\.jsonl$/, ""), "subagents");
      w.write({ type: "agent-name", agentName: "vega" }, record(now - 300, w.repo, ["Bash", { command: "git status" }]));
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "agent-1.jsonl"), JSON.stringify(read(now - 5, w, "theirs.py")) + "\n");
      const s = await w.reader().state(now), v = s.workers[0];
      expect(v.at).toBeNull();
      expect(v.delegating).toBe(true);
      expect(s.floors.flatMap((f) => f.machines.map((m) => m.id))).not.toContain("sub-agents");
    });
    // A BACKGROUND LAUNCH IS NOT "LAUNCHING" (spec 005): /state's delegating keeps `gather`'s
    // rule, its open call no sub-agent at work until the sub-agent writes; a foreground launch's still is
    it("an open background launch, its sub-agent not yet writing, is not delegating; a foreground one is", async () => {
      // (90 s old: past AT_MAX_S, so the launch is no current call of its own placing it, and only the rule decides; at 2 s
      // the bg case read false either way: a planted `bgLaunches` break left it green)
      const launch = (bg: boolean) => ({ type: "assistant", timestamp: new Date((now - 90) * 1000).toISOString(), cwd: "D:/x",
        message: { content: [{ type: "tool_use", id: "toolu_ag", name: "Agent", input: { description: "x", prompt: "y", ...(bg ? { run_in_background: "true" } : {}) } }] } });
      for (const [bg, want] of [[true, false], [false, true]] as const) {
        const w = world();
        w.write({ type: "agent-name", agentName: "vega" }, record(now - 300, w.repo, ["Bash", { command: "git status" }]), launch(bg));
        expect((await w.reader().state(now)).workers[0].delegating, bg ? "background" : "foreground").toBe(want);
      }
    });
    it("keeps its own fresh action over a sub-agent's", async () => {
      const w = world(), dir = join(w.log.replace(/\.jsonl$/, ""), "subagents");
      w.write({ type: "agent-name", agentName: "vega" }, read(now - 10, w, "mine.py"));
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "agent-1.jsonl"), JSON.stringify(read(now - 5, w, "theirs.py")) + "\n");
      const v = (await w.reader().state(now)).workers[0];
      expect(v.at).toMatchObject({ file: "mine.py" });
      expect(v.delegating).toBe(false);
    });
    // THE SCRATCH FLOOR (the project owner: "a floor ... that represents that scratch pad slash no-repo"): a file outside
    // every repository is a place, its box on that floor, by its id (never its path, which names a home folder)
    it("stands an agent whose last touch was scratch at that file's box on the scratch floor, never back at an old real touch", async () => {
      const w = world(), scratch = scratchId(join(tmpdir(), "x.py"));
      w.write({ type: "agent-name", agentName: "vega" }, read(now - 360, w, "src/app.py"), record(now - 5, w.repo, ["Read", { file_path: join(tmpdir(), "x.py") }]));
      const s = await w.reader().state(now), v = s.workers[0];
      expect(v.at).toEqual({ floor: SCRATCH_FLOOR, object: scratch, op: "read", file: "x.py" });
      expect(v.was).toEqual(v.at);
      expect(s.floors.find((f) => f.repo === SCRATCH_FLOOR)!.objects.map((o) => o.id)).toEqual([scratch]);
    });
    it("a file by a relative path is still no place: it stands where it last really was", async () => {
      const w = world();
      w.write({ type: "agent-name", agentName: "vega" }, read(now - 360, w, "src/app.py"), record(now - 5, w.repo, ["Read", { file_path: "notes/x.py" }]));
      const s = await w.reader().state(now), v = s.workers[0];
      expect(v.at).toBeNull();
      expect(v.was).toMatchObject({ floor: "myrepo", object: "src/app.py" });
      expect(s.floors.some((f) => f.repo === SCRATCH_FLOOR)).toBe(false);
    });
    it("drops an action past the age limit, and keeps one inside it", async () => {
      const w = world();
      w.write({ type: "agent-name", agentName: "vega" }, read(now - 61, w, "src/app.py"));
      expect((await w.reader().state(now)).workers[0].at).toBeNull();
      w.write({ type: "agent-name", agentName: "vega" }, read(now - 59, w, "src/app.py"));
      expect((await w.reader().state(now)).workers[0].at).toMatchObject({ file: "app.py" });
    });
    it("keeps an old action while its own call is still open", async () => {
      const w = world(), call = { type: "assistant", timestamp: new Date((now - 300) * 1000).toISOString(), cwd: w.repo, message: { content: [{ type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "npm test" } }] } };
      w.write({ type: "agent-name", agentName: "vega" }, call);
      expect((await w.reader().state(now)).workers[0].at).toMatchObject({ machine: "npm" });
    });
  });

  it("puts an agent nobody has up in its bed", async () => {
    const w = world();
    w.write({ type: "agent-name", agentName: "altair" }, record(now - 2 * 86400, w.repo, ["Read", { file_path: join(w.repo, "a.py") }]));
    expect((await w.reader().state(now)).workers[0]).toMatchObject({ name: "altair", up: false, at: null });
  });

  // JJ: "right now I see Vega speaking. But their turn played already a while ago". `speech_pending` is THE USER'S
  // words closed and not yet transcribed; who's speaking is each lane's own state, `speaking` from its clip going out to
  // its `played` receipt
  it("reads the voice server's lane and who is speaking: a lane while its clip plays, never the user's words in transcription", () => {
    expect(parseVoice({ lane: "magnus", speech_pending: 1, user_speaking: false, lane_states: { magnus: "idle", vega: "speaking", rigel: "thinking" } }))
      .toEqual({ live: "magnus", speakers: ["vega"], heSpeaks: false, leads: [] });
  });
  it("reads a fresh voice once its short cache is out, one read for many asks, and none on its way", async () => {
    let t = 0, reads = 0, answer = "a";
    const get = async () => { reads++; return { live: answer, speakers: [], heSpeaks: false }; };
    const voice = voiceSource(get, 300, () => t);
    const [x, y] = await Promise.all([voice(), voice()]);
    expect([x?.live, y?.live, reads]).toEqual(["a", "a", 1]);
    answer = "b"; t = 299;
    expect((await voice())?.live).toBe("a");
    t = 300;
    expect([(await voice())?.live, reads]).toEqual(["b", 2]);
  });
  it("never stands an agent at a say or watch station while Command Bridge runs: its own lane's state says when it speaks", async () => {
    const w = world();
    w.write({ type: "agent-name", agentName: "vega" }, record(now - 30, w.repo, ["Read", { file_path: join(w.repo, "src", "app.py") }]), record(now - 5, w.repo, ["Bash", { command: 'command-bridge say --lane vega "done"' }]));
    const voice = { live: "magnus", speakers: [], heSpeaks: false, leads: ["magnus", "vega"] };
    expect((await w.reader().state(now, voice)).workers[0].at).toMatchObject({ file: "app.py" });
    expect((await w.reader().state(now)).workers[0].at).toMatchObject({ machine: "command-bridge" });
  });
  it("reads the leads from Command Bridge's liaisons, no names of its own", () => {
    expect(parseVoice({ lane: "vega", liaisons: { magnus: [], vega: ["rigel"] } }).leads).toEqual(["magnus", "vega"]);
  });

  it("furnishes a vault with its files as any repo is, a script beside a note", async () => {
    const w = world();
    mkdirSync(join(w.repo, ".obsidian"));
    writeFileSync(join(w.repo, "x.md"), "---\ntags: [concept]\n---\n");
    w.write(record(now - 5, w.repo, ["Read", { file_path: join(w.repo, "x.md") }], ["Read", { file_path: join(w.repo, "src", "tool.py") }]));
    const objects = (await w.reader().state(now)).floors[0].objects;
    expect(objects.map((o) => [o.id, o.kind]).sort()).toEqual([["src/tool.py", "source"], ["x.md", "docs"]]);
  });

  // an audit: a lane read out/img-*.png, which git ignores, and edited its scratchpad, and stayed drawn at an
  // old station: what git ignores is still a file it worked on; a file outside every repo is on the scratch floor
  it("shows a file git ignores as work, by its name and type, and scratch outside any repo at its box, after a command", async () => {
    const w = world(), none = async () => ({});
    writeFileSync(join(w.repo, ".gitignore"), "out/\n");
    w.write({ type: "agent-name", agentName: "vega" }, record(now - 20, w.repo, ["PowerShell", { command: "$nb='D:/x/python.exe'; $p='D:/x/cells.py'; & $nb $p cell 3" }]),
      record(now - 10, w.repo, ["Read", { file_path: join(w.repo, "out", "img-b0c8.png") }]));
    const s = await readerOf([join(w.log, "..", "..", "..")], none).state(now);
    expect(s.floors.find((f) => f.repo === "myrepo")!.objects).toMatchObject([{ id: "out/img-b0c8.png", kind: "assets" }]);
    expect(s.workers[0].at).toMatchObject({ object: "out/img-b0c8.png", file: "img-b0c8.png" });
    w.write({ type: "agent-name", agentName: "vega" }, record(now - 20, w.repo, ["PowerShell", { command: "$nb='D:/x/python.exe'; $p='D:/x/cells.py'; & $nb $p cell 3" }]),
      record(now - 3, w.repo, ["Edit", { file_path: join(tmpdir(), "scratchpad", "c9.py"), new_string: "x" }]));
    const t = (await readerOf([join(w.log, "..", "..", "..")], none).state(now)).workers[0];
    expect(t).toMatchObject({ status: "working", at: { floor: SCRATCH_FLOOR, object: scratchId(join(tmpdir(), "scratchpad", "c9.py")), op: "write", file: "c9.py" } });
  });

  it("removes a station after 15 minutes, however much the owner has said since", async () => {
    const w = world(), said = (t: number) => ({ type: "user", timestamp: new Date(t * 1000).toISOString(), message: { content: "hello" } });
    const fresh = join(w.repo, "src", "fresh.py"), stale = join(w.repo, "docs", "stale.md");
    w.write(record(now - 901, w.repo, ["Read", { file_path: stale }]), record(now - 899, w.repo, ["Read", { file_path: fresh }]),
      ...Array.from({ length: 5 }, (_, i) => said(now - 100 + i)));
    expect((await w.reader().state(now)).floors[0].objects.map((o) => o.id)).toEqual(["src/fresh.py"]);
  });

  it("keeps the user's time but never the user's words, and a tool result is not the user speaking", async () => {
    const w = world(), r = w.reader();
    w.write({ type: "user", timestamp: new Date(now * 1000).toISOString(), message: { content: "SECRETWORD" } },
      { type: "user", timestamp: new Date(now * 1000).toISOString(), message: { content: [{ type: "tool_result", content: "x" }] } });
    expect(JSON.stringify(await r.state(now))).not.toContain("SECRETWORD");
    expect([...r.sessions.values()][0].prompts).toHaveLength(1);
  });

  it("counts a background job as work until the harness says it's done, but never a watch", async () => {
    const w = world(), bg = (id: string, command: string) => ({ type: "assistant", timestamp: new Date((now - 500) * 1000).toISOString(), cwd: w.repo,
      message: { content: [{ type: "tool_use", id, name: "PowerShell", input: { command, run_in_background: true } }] } });
    const panes = async () => ({ vela: "done" });
    const cfg = join(w.log, "..", "..", "..");
    w.write({ type: "agent-name", agentName: "vela" }, bg("toolu_1", "command-bridge watch --lane vela"));
    expect((await readerOf([cfg], panes).state(now)).workers[0].status).toBe("idle");
    w.write({ type: "agent-name", agentName: "vela" }, bg("toolu_2", "codex exec do-the-art"));
    expect((await readerOf([cfg], panes).state(now)).workers[0].status).toBe("working");
    w.write({ type: "agent-name", agentName: "vela" }, bg("toolu_2", "codex exec do-the-art"),
      { type: "user", timestamp: new Date(now * 1000).toISOString(), message: { content: "<task-notification><tool-use-id>toolu_2</tool-use-id></task-notification>" } });
    expect((await readerOf([cfg], panes).state(now)).workers[0].status).toBe("idle");
  });

  it("doesn't count a polling loop as work, and a stopped job ends", async () => {
    const w = world(), when = new Date((now - 500) * 1000).toISOString();
    const bg = (id: string, command: string) => ({ type: "assistant", timestamp: when, cwd: w.repo,
      message: { content: [{ type: "tool_use", id, name: "PowerShell", input: { command, run_in_background: true } }] } });
    const panes = async () => ({ vela: "done" });
    const cfg = join(w.log, "..", "..", "..");
    w.write({ type: "agent-name", agentName: "vela" }, bg("toolu_1", "while ($true) { check; Start-Sleep 60 }"));
    expect((await readerOf([cfg], panes).state(now)).workers[0].status).toBe("idle");
    w.write({ type: "agent-name", agentName: "vela" }, bg("toolu_2", "npm run long"),
      { type: "user", timestamp: when, message: { content: [{ type: "tool_result", tool_use_id: "toolu_2", content: "Command running in background with ID: bx1. Output" }] } });
    expect((await readerOf([cfg], panes).state(now)).workers[0].status).toBe("working");
    w.write({ type: "agent-name", agentName: "vela" }, bg("toolu_2", "npm run long"),
      { type: "user", timestamp: when, message: { content: [{ type: "tool_result", tool_use_id: "toolu_2", content: "Command running in background with ID: bx1. Output" }] } },
      { type: "assistant", timestamp: when, cwd: w.repo, message: { content: [{ type: "tool_use", id: "toolu_3", name: "TaskStop", input: { task_id: "bx1" } }] } });
    expect((await readerOf([cfg], panes).state(now)).workers[0].status).toBe("idle");
  });

  // (the contract's side is tests/sleep-waits.test.ts: the same lines, the same answers)
  it("doesn't count a background sleep or a counted sleep-and-check loop as work", async () => {
    const w = world(), when = new Date((now - 500) * 1000).toISOString();
    const bg = (id: string, command: string) => ({ type: "assistant", timestamp: when, cwd: w.repo,
      message: { content: [{ type: "tool_use", id, name: "Bash", input: { command, run_in_background: true } }] } });
    const panes = async () => ({ pollux: "done" });
    const cfg = join(w.log, "..", "..", "..");
    w.write({ type: "agent-name", agentName: "pollux" }, bg("toolu_1", "sleep 1800"));
    expect((await readerOf([cfg], panes).state(now)).workers[0].status).toBe("idle");
    w.write({ type: "agent-name", agentName: "pollux" }, bg("toolu_1", "for i in $(seq 1 60); do git ls-remote origin refs/heads/main; sleep 60; done"));
    expect((await readerOf([cfg], panes).state(now)).workers[0].status).toBe("idle");
    w.write({ type: "agent-name", agentName: "pollux" }, bg("toolu_1", "sleep 2 && python train.py"));
    expect((await readerOf([cfg], panes).state(now)).workers[0].status).toBe("working");
  });

  // A MONITOR IS NEVER A JOB: its watcher's lines come back as notices, so the call only waits, as the contract has it
  // (tests/monitor-waits.test.ts). A reader of agents.json that checks each job's process for CPU would read it as a hung job
  it("a Monitor only waits: no job, no work, nothing it is at, open or answered", async () => {
    const w = world(), cfg = join(w.log, "..", "..", ".."), panes = async () => ({ vela: "done" });
    const mon = { type: "assistant", timestamp: new Date((now - 60) * 1000).toISOString(), cwd: w.repo,
      message: { content: [{ type: "tool_use", id: "toolu_mon", name: "Monitor", input: { command: "tail -f build.log | grep --line-buffered ERROR", description: "errors", timeout_ms: 1800000 } }] } };
    w.write({ type: "agent-name", agentName: "vela" }, mon);
    const r = readerOf([cfg], panes), s = await r.state(now), sess = [...r.sessions.values()][0];
    expect([s.workers[0].status, Object.keys(sess.bg), sess.lastCall, sess.calls.length]).toEqual(["idle", [], null, 0]);
    w.write({ type: "agent-name", agentName: "vela" }, mon, { type: "user", timestamp: new Date((now - 59) * 1000).toISOString(), message: { content: [{ type: "tool_result", tool_use_id: "toolu_mon", content: "Monitor started" }] } });
    expect((await readerOf([cfg], panes).state(now)).workers[0].status).toBe("idle");
    // (parked in it, as in a voice tool's watch: idle though the terminal says working)
    w.write({ type: "agent-name", agentName: "vela" }, mon);
    expect((await readerOf([cfg], async () => ({ vela: "working" })).state(now)).workers[0].status).toBe("idle");
  });

  it("gives a command in use its floor on top of the busiest six, and never cuts a station someone's at", async () => {
    const w = world(), busy = (c: string, n: number) => Array.from({ length: n }, () => ["Bash", { command: c }] as [string, object]);
    const three = (c: string, n = 5) => ["aa", "bb", "cc"].flatMap((sub) => busy(`${c} ${sub}`, n));
    const crowd = ["alpha.py", "bravo.py", "charlie.py", "delta.py", "echo2.py", "foxtrot.py"].flatMap((c) => three(`python ${c}`));
    // (each script declares the three verbs it is run with, so each is a command with subcommands: declared.ts)
    for (const c of ["alpha.py", "bravo.py", "charlie.py", "delta.py", "echo2.py", "foxtrot.py", "sync_fix.py"])
      writeFileSync(join(w.repo, c), ["aa", "bb", "cc"].map((v) => `if sys.argv[1] == "${v}": pass`).join("\n"));
    const subs = "add blame branch clean clone commit diff fetch grep init log merge mv".split(" ").flatMap((c) => busy(`git ${c}`, 3));
    w.write({ type: "agent-name", agentName: "dexter" }, record(now - 9, w.repo, ...crowd, ...three("python sync_fix.py", 1).slice(0, 3)), record(now - 5, w.repo, ["Bash", { command: "python sync_fix.py aa" }]));
    const s = await readerOf([join(w.log, "..", "..", "..")], async () => ({ dexter: "working" })).state(now);
    expect(s.workers[0].at).toMatchObject({ floor: "$ sync_fix.py" });
    expect(s.floors.filter((f) => f.command).map((f) => f.repo)).toContain("$ sync_fix.py");
    expect(s.floors.filter((f) => f.command)).toHaveLength(7);
    // a thirteenth subcommand, the one it's at, stays on the floor
    w.write({ type: "agent-name", agentName: "dexter" }, record(now - 9, w.repo, ...subs), record(now - 5, w.repo, ["Bash", { command: "git push" }]));
    const t = await readerOf([join(w.log, "..", "..", "..")], async () => ({ dexter: "working" })).state(now);
    expect(t.floors.find((f) => f.repo === "$ git")!.machines.map((m) => m.id)).toContain("push");
  });

  it("names no station after its floor when real subcommands stand there", async () => {
    const w = world();
    w.write(record(now - 5, w.repo, ["Bash", { command: "git --version" }], ["Bash", { command: "git status" }], ["Bash", { command: "git log" }], ["Bash", { command: "git diff" }]));
    const s = await w.reader().state(now);
    expect(s.floors.find((f) => f.repo === "$ git")!.machines.map((m) => m.id).sort()).toEqual(["diff", "log", "status"]);
  });

  it("never names a floor '..' or '.', and a path has one spelling", async () => {
    const w = world(), unix = w.repo.replaceAll("\\", "/");
    w.write(record(now - 5, `${unix}/src/.`, ["Read", { file_path: `${unix}/src/../src/deep/../app.py` }], ["Read", { file_path: join(w.repo, "src", "app.py") }]));
    const s = await w.reader().state(now);
    expect(s.floors.map((f) => f.repo)).toEqual(["myrepo"]);
    expect(s.floors[0].objects).toMatchObject([{ id: "src/app.py", n: 2 }]);
    expect(s.workers[0].home).toBe("myrepo");
  });

  it("reads an agent parked in its foreground watch as idle though Herdr says working, as Command Bridge does", async () => {
    const w = world(), cfg = join(w.log, "..", "..", ".."), panes = async () => ({ atlas: "working" });
    const call = (id: string, name: string, input: object) => ({ type: "assistant", timestamp: new Date((now - 30) * 1000).toISOString(), cwd: w.repo, message: { content: [{ type: "tool_use", id, name, input }] } });
    const watch = call("toolu_1", "Bash", { command: "command-bridge watch --lane atlas" });
    w.write({ type: "agent-name", agentName: "atlas" }, watch);
    expect((await readerOf([cfg], panes).state(now)).workers[0].status).toBe("idle");
    // its watch returned: Herdr's "working" is true again
    w.write({ type: "agent-name", agentName: "atlas" }, watch, { type: "user", timestamp: new Date(now * 1000).toISOString(), message: { content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "he spoke" }] } });
    expect((await readerOf([cfg], panes).state(now)).workers[0].status).toBe("working");
    // a real command in flight is work, whatever it's named
    w.write({ type: "agent-name", agentName: "atlas" }, call("toolu_2", "Bash", { command: "npm test" }));
    expect((await readerOf([cfg], panes).state(now)).workers[0].status).toBe("working");
  });

  it("ends a background job on the harness's notice in any record, even a sub-agent's", async () => {
    const w = world(), cfg = join(w.log, "..", "..", ".."), panes = async () => ({ lyra: "done" }), sub = join(w.log.replace(/\.jsonl$/, ""), "subagents");
    const job = { type: "assistant", timestamp: new Date((now - 300) * 1000).toISOString(), cwd: w.repo, message: { content: [{ type: "tool_use", id: "toolu_9", name: "Bash", input: { command: "npm run long", run_in_background: true } }] } };
    const notice = { type: "queue-operation", content: "<task-notification><tool-use-id>toolu_9</tool-use-id></task-notification>" };
    w.write({ type: "agent-name", agentName: "lyra" }, job, notice);
    expect((await readerOf([cfg], panes).state(now)).workers[0].status).toBe("idle");
    mkdirSync(sub, { recursive: true });
    w.write({ type: "agent-name", agentName: "lyra" });
    writeFileSync(join(sub, "agent-1.jsonl"), JSON.stringify(job) + "\n");
    expect((await readerOf([cfg], panes).state(now)).workers[0].status).toBe("working");
    writeFileSync(join(sub, "agent-1.jsonl"), [job, notice].map((r) => JSON.stringify(r)).join("\n") + "\n");
    expect((await readerOf([cfg], panes).state(now)).workers[0].status).toBe("idle");
  });

  it("counts an async sub-agent as work from the harness's receipt, without the flag", async () => {
    const w = world(), cfg = join(w.log, "..", "..", ".."), panes = async () => ({ vela: "done" }), when = new Date((now - 300) * 1000).toISOString();
    w.write({ type: "agent-name", agentName: "vela" }, { type: "assistant", timestamp: when, cwd: w.repo, message: { content: [{ type: "tool_use", id: "toolu_5", name: "Agent", input: { prompt: "x" } }] } },
      { type: "user", timestamp: when, message: { content: [{ type: "tool_result", tool_use_id: "toolu_5", content: "Async agent launched successfully" }] } });
    expect((await readerOf([cfg], panes).state(now)).workers[0].status).toBe("working");
  });

  it("with no Herdr, reads a call in flight or fresh work as working, and old work as idle", async () => {
    const w = world(), cfg = join(w.log, "..", "..", ".."), none = async () => ({});
    const at = (ago: number, id: string) => ({ type: "assistant", timestamp: new Date((now - ago) * 1000).toISOString(), cwd: w.repo, message: { content: [{ type: "tool_use", id, name: "Bash", input: { command: "npm test" } }] } });
    const done = (id: string) => ({ type: "user", timestamp: new Date(now * 1000).toISOString(), message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } });
    w.write({ type: "agent-name", agentName: "solo" }, at(300, "toolu_1"));
    expect((await readerOf([cfg], none).state(now)).workers[0].status).toBe("working");
    w.write({ type: "agent-name", agentName: "solo" }, at(300, "toolu_1"), done("toolu_1"));
    expect((await readerOf([cfg], none).state(now)).workers[0].status).toBe("idle");
    w.write({ type: "agent-name", agentName: "solo" }, at(5, "toolu_1"), done("toolu_1"));
    expect((await readerOf([cfg], none).state(now)).workers[0].status).toBe("working");
  });

  it("takes working or idle from Command Bridge when it's running, and an idle agent stands at no station", async () => {
    const w = world(), cfg = join(w.log, "..", "..", ".."), read = (t: number) => record(t, w.repo, ["Read", { file_path: join(w.repo, "plan.md") }]);
    const panes = async () => ({ bellatrix: "working" });
    w.write({ type: "agent-name", agentName: "bellatrix" }, read(now - 5));
    expect((await readerOf([cfg], panes).state(now, null, { bellatrix: "idle" })).workers[0]).toMatchObject({ status: "idle", at: null });
    const quiet = async () => ({ bellatrix: "done" });
    expect((await readerOf([cfg], quiet).state(now, null, { bellatrix: "working" })).workers[0]).toMatchObject({ status: "working", at: { file: "plan.md" } });
    // a lane it doesn't know, and no Command Bridge at all: the reader alone
    expect((await readerOf([cfg], panes).state(now, null, { other: "idle" })).workers[0].status).toBe("working");
    expect((await readerOf([cfg], panes).state(now, null, null)).workers[0].status).toBe("working");
    // a blocked agent is Herdr's to call
    expect((await readerOf([cfg], async () => ({ bellatrix: "blocked" })).state(now, null, { bellatrix: "idle" })).workers[0].status).toBe("blocked");
  });

  it("reads Command Bridge's fleet: only what it can call, asked at most once per ttl, and gone when it stops", async () => {
    expect(parseFleet({ lanes: { a: { state: "working" }, b: { state: "idle", idle_s: 4 }, c: { state: "unknown" }, d: { state: "off" } } })).toEqual({ a: "working", b: "idle", d: "off" });
    let t = 0, asked = 0, answer: () => Promise<any> = async () => ({ lanes: { a: { state: "idle" } } });
    const read = fleetSource(() => { asked++; return answer(); }, 5000, () => t);
    expect(read()).toBeNull();                 // the first answer lands after, and nothing waited for it
    await Promise.resolve(); await new Promise((r) => setImmediate(r));
    t = 4999;
    expect(read()).toEqual({ a: "idle" });
    expect(asked).toBe(1);
    // ONE SLOW READ ISN'T COMMAND BRIDGE GONE (two lanes blipped idle together, 16 reads of 660):
    // every lane fell to the reader's own rule until the next read
    t = 5000; answer = async () => { throw new Error("timed out"); };
    read();
    await new Promise((r) => setImmediate(r));
    expect(read()).toEqual({ a: "idle" });
    t = 59_999; read();
    await new Promise((r) => setImmediate(r));
    expect(read()).toEqual({ a: "idle" });
    t = 65_000; read();
    await new Promise((r) => setImmediate(r));
    expect(read()).toBeNull();
  });

  it("a lane Command Bridge reads off is off here too, even inside the hours a quiet session stays up", async () => {
    const w = world(), cfg = join(w.log, "..", "..", ".."), read = (t: number) => record(t, w.repo, ["Read", { file_path: join(w.repo, "plan.md") }]);
    w.write({ type: "agent-name", agentName: "mira" }, read(now - 600));
    const none = async () => ({});
    expect((await readerOf([cfg], none).state(now, null, null)).workers[0].up).toBe(true);
    expect((await readerOf([cfg], none).state(now, null, { mira: "off" })).workers[0]).toMatchObject({ status: "off", up: false, at: null, thinking: false });
  });

  it("sends an agent reading a file outside any repo to the scratch floor, from the file it read just before", async () => {
    const w = world(), real = join(w.repo, "src", "app.py");
    w.write({ type: "agent-name", agentName: "vega" }, record(now - 9, w.repo, ["Read", { file_path: real }]), record(now - 5, w.repo, ["Read", { file_path: join(tmpdir(), "x.txt") }]));
    expect((await w.reader().state(now)).workers[0].at).toMatchObject({ floor: SCRATCH_FLOOR, file: "x.txt" });
  });
  // A READ OF ITS OWN BACKGROUND JOB'S OUTPUT IS THAT JOB'S (the stream's `output_of`; one pattern, kinds.ts TASK_OUTPUT): a
  // lead reads its watch's output file at every wake, a file outside every repo, and would live on the scratch floor
  describe("a background job's output file", () => {
    const ts = (t: number) => new Date(t * 1000).toISOString(), out = (id: string) => join(tmpdir(), "tni-job-out", "tasks", `${id}.output`);
    const use = (w: ReturnType<typeof world>, t: number, id: string, name: string, input: object) =>
      ({ type: "assistant", timestamp: ts(t), cwd: w.repo, message: { usage: { output_tokens: 10 }, content: [{ type: "tool_use", id, name, input }] } });
    const receipt = (t: number, id: string, text: string) => ({ type: "user", timestamp: ts(t), message: { content: [{ type: "tool_result", tool_use_id: id, content: text }] } });
    const session = (w: ReturnType<typeof world>, readOf: string) => w.write({ type: "agent-name", agentName: "vega" },
      use(w, now - 30, "toolu_j1", "Bash", { command: "npm run long", run_in_background: true }),
      receipt(now - 29, "toolu_j1", "Command running in background with ID: bjob1. Output is being written to: somewhere"),
      use(w, now - 5, "toolu_r1", "Read", { file_path: out(readOf) }));
    it("read by the session that launched the job: the job's, marked on the call, no scratch box and no place there", async () => {
      const w = world();
      session(w, "bjob1");
      const r = w.reader(), s = await r.state(now), calls = [...r.sessions.values()][0].calls;
      expect(calls.at(-1)).toMatchObject({ tool: "Read", output: true });
      expect(s.floors.some((f) => f.repo === SCRATCH_FLOOR)).toBe(false);
      expect(s.workers[0].at?.floor).not.toBe(SCRATCH_FLOOR);
      // (and the agent-state document carries it on the call, so the world places nothing for it)
      const doc = gather({ now, sessions: [...r.sessions.values()], herdr: null, bridge: null });
      expect(doc.agents[0].recent!.find((d) => d.tool === "Read")).toMatchObject({ output: true, target: out("bjob1").replaceAll("\\", "/") });
    });
    it("an output file of a job it never launched is a file like any other outside a repo: scratch", async () => {
      const w = world();
      session(w, "bother9");
      const r = w.reader(), s = await r.state(now), calls = [...r.sessions.values()][0].calls;
      expect(calls.at(-1)!.output).toBeUndefined();
      expect(s.workers[0].at).toMatchObject({ floor: SCRATCH_FLOOR, file: "bother9.output" });
      const doc = gather({ now, sessions: [...r.sessions.values()], herdr: null, bridge: null });
      expect("output" in doc.agents[0].recent!.find((d) => d.tool === "Read")!).toBe(false);
    });
  });

  // (the pile, and the floor never wider than the widest other: kinds.ts scratchThings, held in tests/scratch-floor.test.ts)
  it("an agent whose scratch file has no box of its own stands at the pile", async () => {
    const w = world(), files = ["a.txt", "b.txt", "c.txt"].map((f) => join(tmpdir(), "tni-scratch-reader", f));
    // (one repo file lit, so the widest other floor has one station: the scratch floor holds a box and the pile, no more)
    const names = ["vega", "rigel", "mira"], logs = names.map((n, i) => [{ type: "agent-name", agentName: n }, record(now - 5 - i, w.repo, ["Read", { file_path: files[i] }])]);
    w.write(record(now - 120, w.repo, ["Read", { file_path: join(w.repo, "src", "app.py") }]));
    names.forEach((n, i) => writeFileSync(join(w.log, "..", `${n}.jsonl`), logs[i].map((l) => JSON.stringify(l)).join("\n") + "\n"));
    const s = await w.reader().state(now), floor = s.floors.find((f) => f.repo === SCRATCH_FLOOR)!;
    expect(floor.objects.map((o) => o.id).sort()).toEqual([scratchId(files[0]), SCRATCH_PILE].sort());
    const at = Object.fromEntries(s.workers.filter((x) => names.includes(x.name ?? "")).map((x) => [x.name, x.at?.object]));
    expect(at).toEqual({ vega: scratchId(files[0]), rigel: SCRATCH_PILE, mira: SCRATCH_PILE });
    // (and no path of the machine's leaves in a scratch thing's id)
    expect(JSON.stringify(s.floors.find((f) => f.repo === SCRATCH_FLOOR))).not.toContain("tni-scratch-reader");
  });

  it("keeps only Herdr's labelled agents", () => {
    expect(parseHerdr({ result: { panes: [{ agent: "claude", label: "vega", agent_status: "done" }, { label: "shell" }, { agent: "claude" }] } })).toEqual({ vega: "done" });
  });
});

describe("the first scan, bounded (spec 005 contract-adds: the first agents.json on a cold start)", () => {
  // five sessions of ~1 MB each, written a minute apart: a first look at all of them in one pass is what took the gatherer's
  // first document 25 s on a real machine (a week of logs, 8 MB tails)
  const fleet = () => {
    const root = mkdtempSync(join(tmpdir(), "tni-first-")), dir = join(root, "cfg", "projects", "p"), names = ["n1", "n2", "n3", "n4", "n5"];
    mkdirSync(dir, { recursive: true });
    const pad = "x".repeat(1000);
    names.forEach((name, i) => {
      const log = join(dir, `${name}.jsonl`), t = now - 600 + i * 60;
      writeFileSync(log, [{ type: "agent-name", agentName: name }, ...Array.from({ length: 1000 }, () => ({ type: "system", subtype: "x", pad }))]
        .map((r) => JSON.stringify(r) + "\n").join(""));
      utimesSync(log, t, t);
    });
    return join(root, "cfg");
  };
  const names = (r: Reader) => [...r.sessions.values()].map((s) => s.name).sort();

  it("reads at most its first-look budget a scan, newest first, and the rest at the next scans", () => {
    const r = readerOf([fleet()], async () => ({}));
    r.scan(now, 2_500_000);
    expect(names(r)).toEqual(["n3", "n4", "n5"]);
    r.scan(now, 2_500_000);
    expect(names(r)).toEqual(["n1", "n2", "n3", "n4", "n5"]);
  });

  it("the gatherer's own budget keeps each tick's first looks to about 2 MB (a 16 MB one left agents.json 5.6 s unwritten)", () => {
    const r = readerOf([fleet()], async () => ({}));
    r.scan(now, FIRST_LOOK_BYTES);
    // ~1 MB sessions: two read under a 2 MB budget (the second takes it past), the rest at the next ticks
    expect(FIRST_LOOK_BYTES).toBeLessThanOrEqual(2 << 20);
    expect(r.firstLookRead).toBeLessThanOrEqual(FIRST_LOOK_BYTES + 1_100_000);
    expect(names(r).length).toBeLessThan(5);
  });

  it("a log bigger than the budget has its tail read over several ticks, never more than the budget in one (cold start 4.1 s)", () => {
    // one 6 MB session (its name logged again and again, as Claude Code does): its first look read its whole tail in one tick
    const root = mkdtempSync(join(tmpdir(), "tni-big-")), dir = join(root, "cfg", "projects", "p"), log = join(dir, "big.jsonl");
    mkdirSync(dir, { recursive: true });
    const pad = "x".repeat(1000);
    writeFileSync(log, Array.from({ length: 6000 }, (_, i) => JSON.stringify(i % 500 === 0 ? { type: "agent-name", agentName: "big" } : { type: "system", subtype: "x", pad }) + "\n").join(""));
    const r = readerOf([join(root, "cfg")], async () => ({})), size = statSync(log).size, reads: number[] = [];
    for (let i = 0; i < 10 && (r.sessions.get(log)?.offset ?? 0) < size; i++) { r.scan(now, 2 << 20); reads.push(r.firstLookRead); }
    expect(reads.length).toBeGreaterThan(2);
    expect(Math.max(...reads)).toBeLessThanOrEqual((2 << 20) + 1100);          // the budget, plus at most the line it ends in
    expect(r.sessions.get(log)!.offset).toBe(size);
    expect(names(r)).toEqual(["big"]);
  });

  it("without a budget, one pass reads them all (TNI's own reader, the tests)", () => {
    const r = readerOf([fleet()], async () => ({}));
    r.scan(now);
    expect(names(r)).toEqual(["n1", "n2", "n3", "n4", "n5"]);
  });
});
