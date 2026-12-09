// WORKTREES AND A REPO'S COMMANDS ARE ON THAT REPO'S FLOOR (JJ: "I think work trees should be shown in the same repo
// floor." · "And the same with commands, like commands that belong to a repo, that are files that are being executed from a
// repo, should show in that repo."). Three seams: the command line, the reader's file facts on real folders, and agent state
// to world. Expected values are worked by hand from those words.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { gather, type AgentRecord, type AgentState, type Doing } from "../src/server/agents";
import { newSession, parseCommand, Reader, readLine } from "../src/server/reader";
import { newWorldMemory, step } from "../src/server/world";

const T = 1793740000;

describe("which file a command line runs", () => {
  it("a script by path, whatever runs it", () => {
    expect(parseCommand("python D:/work/shop/scripts/sync.py run")?.ran).toBe("D:/work/shop/scripts/sync.py");
    expect(parseCommand("python scripts/sync.py run")?.ran).toBe("scripts/sync.py");
    expect(parseCommand("D:/work/shop/venv/Scripts/python.exe tools/fast.py")?.ran).toBe("tools/fast.py");
    expect(parseCommand("& D:/work/shop/start.ps1 -Port 1")?.ran).toBe("D:/work/shop/start.ps1");
    expect(parseCommand("./scripts/sync.sh go")?.ran).toBe("./scripts/sync.sh");
    expect(parseCommand("D:/work/shop/bin/tool hot")?.ran).toBe("D:/work/shop/bin/tool");
    expect(parseCommand("$p='D:/work/shop/cells.py'; python $p cell")?.ran).toBe("D:/work/shop/cells.py");
  });
  it("no file for a command found on the path, or an interpreter running no script", () => {
    expect(parseCommand("git status")?.ran).toBeUndefined();
    expect(parseCommand("tool hot")?.ran).toBeUndefined();
    expect(parseCommand("D:/work/shop/venv/Scripts/python.exe -m pytest")?.ran).toBeUndefined();
  });
  it("Command Bridge's own shim stays its command: its watch station is where a lead listens", () => {
    expect(parseCommand("D:/work/command-bridge/bin/command-bridge status")?.ran).toBeUndefined();
    expect(parseCommand("D:/work/command-bridge/bin/command-bridge.cmd watch --lane a")?.ran).toBeUndefined();
  });
});

describe("a file's repository, on real folders", () => {
  const root = mkdtempSync(join(tmpdir(), "tni-repo-floor-")).replaceAll("\\", "/");
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const dir = (p: string) => { mkdirSync(join(root, p), { recursive: true }); return `${root}/${p}`; };
  dir("shop/.git/worktrees/shop-fix");
  dir("shop-fix");
  writeFileSync(join(root, "shop-fix/.git"), `gitdir: ${root}/shop/.git/worktrees/shop-fix\n`);
  dir("shop/.claude/worktrees/inner");
  writeFileSync(join(root, "shop/.claude/worktrees/inner/.git"), `gitdir: ${root}/shop/.git/worktrees/inner\n`);
  dir("relative-one");
  writeFileSync(join(root, "relative-one/.git"), "gitdir: ../shop/.git/worktrees/relative-one\n");
  dir("shop/wt");
  writeFileSync(join(root, "shop/wt/.git"), "gitdir: ../.git/worktrees/wt\n");
  dir("shop/vendor/lib");
  writeFileSync(join(root, "shop/vendor/lib/.git"), `gitdir: ${root}/shop/.git/modules/lib\n`);
  dir("broken");
  writeFileSync(join(root, "broken/.git"), "not a gitdir line\n");
  const r = new Reader([]);

  it("the repository itself, with the file's path inside it", () => {
    expect(r.fileFacts(`${root}/shop/src/a.ts`)).toEqual({ repo: "shop", note: null, rel: "src/a.ts" });
  });
  it("a worktree beside it is that repository", () => {
    expect(r.fileFacts(`${root}/shop-fix/src/a.ts`)).toEqual({ repo: "shop", note: null, rel: "src/a.ts" });
  });
  it("a worktree inside it is that repository, the file's path from the worktree's root", () => {
    expect(r.fileFacts(`${root}/shop/.claude/worktrees/inner/src/a.ts`)).toEqual({ repo: "shop", note: null, rel: "src/a.ts" });
  });
  it("a worktree naming its repository relatively", () => {
    expect(r.fileFacts(`${root}/relative-one/a.ts`)).toEqual({ repo: "shop", note: null, rel: "a.ts" });
    expect(r.fileFacts(`${root}/shop/wt/a.ts`)).toEqual({ repo: "shop", note: null, rel: "a.ts" });
  });
  it("a submodule is its own repository", () => {
    expect(r.fileFacts(`${root}/shop/vendor/lib/a.ts`)).toEqual({ repo: "lib", note: null, rel: "a.ts" });
  });
  it("a .git file it can't read is its own folder's", () => {
    expect(r.fileFacts(`${root}/broken/a.ts`)).toEqual({ repo: "broken", note: null, rel: "a.ts" });
  });
});

describe("which file, with spaces in its path or after a cd on the line", () => {
  it("a quoted path keeps its spaces", () => {
    expect(parseCommand('python "D:/my repo/scripts/sync.py" run')?.ran).toBe("D:/my repo/scripts/sync.py");
    expect(parseCommand("& 'C:/Program Files/nodejs/node.exe' 'D:/my repo/x.js'")?.ran).toBe("D:/my repo/x.js");
    expect(parseCommand("$p='D:/my repo/cells.py'; python $p cell")?.ran).toBe("D:/my repo/cells.py");
    expect(parseCommand('& "D:/my repo/bin/tool.cmd" hot')?.ran).toBe("D:/my repo/bin/tool.cmd");
  });
  it("a relative script is from the folder a cd on the same line went to", () => {
    expect(parseCommand("cd D:/work/shop && python scripts/sync.py run")?.ran).toBe("D:/work/shop/scripts/sync.py");
    expect(parseCommand("Set-Location D:/work/shop; python scripts/sync.py")?.ran).toBe("D:/work/shop/scripts/sync.py");
    expect(parseCommand('cd "D:/my repo"; ./run.sh go')?.ran).toBe("D:/my repo/./run.sh");
    expect(parseCommand("cd sub && python a.py")?.ran).toBe("sub/a.py");
    expect(parseCommand("cd D:/work/shop && python D:/other/b.py")?.ran).toBe("D:/other/b.py");
  });
  it("a file whose own name has a space, run directly", () => {
    expect(parseCommand("& 'D:/w/my shop/tools/serve me.ps1' -Port 1")).toMatchObject({ cmd: "serve me.ps1", family: "script", ran: "D:/w/my shop/tools/serve me.ps1" });
    expect(parseCommand('python "D:/w/my shop/tools/sync it.py" run')).toMatchObject({ cmd: "sync it.py", ran: "D:/w/my shop/tools/sync it.py" });
  });
  it("a cd's flags aren't its folder: Set-Location -Path, cmd's cd /d", () => {
    expect(parseCommand("Set-Location -Path D:/work/shop; python scripts/sync.py")?.ran).toBe("D:/work/shop/scripts/sync.py");
    expect(parseCommand("Set-Location -LiteralPath 'D:/my repo'; python a.py")?.ran).toBe("D:/my repo/a.py");
    expect(parseCommand("cd /d D:\\work\\shop && python scripts\\sync.py")?.ran).toBe("D:\\work\\shop/scripts\\sync.py");
  });
  it("a cd alone runs nothing", () => {
    expect(parseCommand("cd D:/work/shop")).toBeNull();
  });
});

describe("a command's call in the agent state, on real folders", () => {
  const root = mkdtempSync(join(tmpdir(), "tni-ran-")).replaceAll("\\", "/"), shop = `${root}/shop`, spaced = `${root}/my repo`;
  for (const d of [`${shop}/scripts`, `${shop}/sub`, `${spaced}/scripts`]) mkdirSync(d, { recursive: true });
  for (const f of [`${shop}/scripts/sync.py`, `${shop}/sub/a.py`, `${spaced}/scripts/sync.py`, `${root}/scratch.py`]) writeFileSync(f, "");
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const use = (id: string, command: string, t: number, extra: object = {}, cwd = shop) =>
    JSON.stringify({ type: "assistant", timestamp: new Date(t * 1000).toISOString(), cwd, message: { content: [{ type: "tool_use", id, name: "Bash", input: { command, ...extra } }] } });
  const facts = (p: string) => {
    for (const [r, name] of [[`${shop}/`, "shop"], [`${spaced}/`, "my repo"]] as const) if (p.startsWith(r)) return { repo: name, note: null, rel: p.slice(r.length) };
    return { repo: null, note: null };
  };
  const agent = (...lines: string[]) => {
    const s = newSession("/logs/worker-a.jsonl");
    readLine(s, JSON.stringify({ type: "agent-name", agentName: "worker-a" }), T);
    for (const l of lines) readLine(s, l, T);
    return gather({ now: T, sessions: [s], herdr: { "worker-a": "working" }, bridge: null, files: facts }).agents.find((a) => a.lane === "worker-a")!;
  };
  it("a script in a repository, by its whole path: the file and its repository", () => {
    expect(agent(use("t1", `python ${shop}/scripts/sync.py run`, T - 1)).doing).toMatchObject({ target: `${shop}/scripts/sync.py`, repo: "shop", rel: "scripts/sync.py", command: "sync.py", op: null });
  });
  it("by a path from the session's folder", () => {
    expect(agent(use("t2", "python scripts/sync.py run", T - 1)).doing).toMatchObject({ target: `${shop}/scripts/sync.py`, repo: "shop", rel: "scripts/sync.py" });
  });
  it("from the folder its own record names, not the session's newest", () => {
    // (Claude Code's cd carries to the next call: each record has the folder it ran in)
    const a = agent(use("t5", "python sub/a.py", T - 3), use("t6", "git status", T - 1, {}, root));
    expect(a.recent.find((c) => c.command === "a.py")).toMatchObject({ target: `${shop}/sub/a.py`, repo: "shop", rel: "sub/a.py" });
  });
  it("a path with spaces", () => {
    expect(agent(use("t7", `python "${spaced}/scripts/sync.py"`, T - 1)).doing).toMatchObject({ target: `${spaced}/scripts/sync.py`, repo: "my repo", rel: "scripts/sync.py" });
  });
  it("after a cd on the line", () => {
    expect(agent(use("t8", `cd "${spaced}" && python scripts/sync.py`, T - 1, {}, root)).doing).toMatchObject({ target: `${spaced}/scripts/sync.py`, repo: "my repo" });
  });
  it("a script that doesn't exist is no station: it stays a command", () => {
    expect(agent(use("t9", "python scripts/missing.py", T - 1)).doing).toMatchObject({ target: null, repo: null, command: "missing.py" });
  });
  it("a script outside every repository: no target, as before, so it stays a command", () => {
    expect(agent(use("t3", `python ${root}/scratch.py`, T - 1)).doing).toMatchObject({ target: null, repo: null, command: "scratch.py" });
  });
  it("a background job carries it too", () => {
    expect(agent(use("t4", `python ${shop}/scripts/sync.py run`, T - 1, { run_in_background: true })).jobs[0]).toMatchObject({ target: `${shop}/scripts/sync.py`, repo: "shop", rel: "scripts/sync.py", command: "sync.py" });
  });
});

describe("the world's floors", () => {
  const doing = (d: Partial<Doing>): Doing => ({ tool: "Edit", target: null, repo: null, note: null, command: null, sub: null, op: "write", t: T - 1, ...d });
  const rec = (lane: string, d: Doing | null, r: Partial<AgentRecord> = {}): AgentRecord => ({ lane, up: true, lead: null, leads: false, activity: "working", since: T - 60, doing: d, recent: d ? [d] : [], voice: null, briefing: null, jobs: [], ...r });
  const doc = (...agents: AgentRecord[]): AgentState => ({ t: T, agents });
  const at = (w: ReturnType<typeof step>, lane: string) => w.agents.find((a) => a.lane === lane)!.at;

  it("a file in a worktree is on its repository's floor, at the same station as the file in the repository", () => {
    const w = step(newWorldMemory(), doc(
      rec("worker-a", doing({ target: "D:/work/shop/src/a.ts", repo: "shop", rel: "src/a.ts" })),
      rec("worker-b", doing({ target: "D:/work/shop-fix/src/a.ts", repo: "shop", rel: "src/a.ts" }))));
    expect(w.floors.map((f) => f.key)).toEqual(["shop"]);
    expect(w.floors[0].stations.map((s) => s.key)).toEqual(["shop|o|src/a.ts"]);
    expect(at(w, "worker-b")).toEqual(at(w, "worker-a"));
  });
  it("a repo's script is a station on that repo's floor, and nothing on $ commands", () => {
    const w = step(newWorldMemory(), doc(rec("worker-a", doing({ tool: "Bash", target: "D:/work/shop/scripts/sync.py", repo: "shop", rel: "scripts/sync.py", command: "sync.py", sub: "run", op: null }))));
    expect(w.floors.map((f) => f.key)).toEqual(["shop"]);
    expect(at(w, "worker-a")).toMatchObject({ floor: "shop", station: "shop|o|scripts/sync.py" });
  });
  // JJ "the reading pose is for reading." · "Whenever executing something, it has to be like
  // operating that machine. Depending on the machine, right?"
  const running = (target: string, rel: string) => doing({ tool: "Bash", target, repo: "shop", rel, command: rel.split("/").pop()!, sub: null, op: null });
  for (const [rel, machine, pose] of [["scripts/sync.py", "a script machine", "hammer"], ["tools/start.ps1", "a reload station", "crank"], ["src/cart.test.ts", "a test machine", "rummage"]])
    it(`a running ${rel} operates ${machine}`, () => {
      const w = step(newWorldMemory(), doc(rec("worker-a", running(`D:/work/shop/${rel}`, rel))));
      expect(at(w, "worker-a")).toMatchObject({ station: `shop|o|${rel}`, pose });
    });
  it("a background job's script operates its machine too", () => {
    const job = { tool: "Bash", target: "D:/work/shop/scripts/sync.py", repo: "shop", rel: "scripts/sync.py", command: "sync.py", sub: "run", t: T - 5 };
    expect(at(step(newWorldMemory(), doc(rec("worker-a", null, { jobs: [job] }))), "worker-a")).toMatchObject({ pose: "hammer" });
  });
  it("reading a script is still reading, and editing it still writing", () => {
    const file = { target: "D:/work/shop/scripts/sync.py", repo: "shop", rel: "scripts/sync.py" };
    expect(at(step(newWorldMemory(), doc(rec("worker-a", doing({ ...file, tool: "Read", op: "read" })))), "worker-a")).toMatchObject({ pose: "vread" });
    expect(at(step(newWorldMemory(), doc(rec("worker-a", doing({ ...file, tool: "Edit", op: "write" })))), "worker-a")).toMatchObject({ pose: "vwrite" });
  });
  it("a recorded document with no `op` and no command is still a read", () => {
    const w = step(newWorldMemory(), doc(rec("worker-a", doing({ tool: "Read", target: "D:/work/shop/src/a.ts", repo: "shop", op: null }))));
    expect(at(w, "worker-a")).toMatchObject({ pose: "vread" });
  });
  it("a script run again where it's already drawn isn't played again as a new call", () => {
    const mem = newWorldMemory(), first = running("D:/work/shop/scripts/sync.py", "scripts/sync.py");
    step(mem, doc(rec("worker-a", first)));
    step(mem, { t: T + 1, agents: [rec("worker-a", first)] });
    step(mem, { t: T + 8, agents: [rec("worker-a", first)] });     // (its call has played out)
    const w = step(mem, { t: T + 9, agents: [rec("worker-a", { ...first, t: T + 8.5 })] });
    expect(mem.queue.entries.filter((e) => e.src.kind === "call")).toEqual([]);
    expect(at(w, "worker-a")).toMatchObject({ pose: "hammer" });
  });
  it("a command that is no file of a repo stays on the commands floor", () => {
    const w = step(newWorldMemory(), doc(rec("worker-a", doing({ tool: "Bash", command: "git", sub: "status", op: null }))));
    expect(w.floors.map((f) => f.key)).toEqual(["$ commands"]);
  });
  it("a background job's script holds its station on the repo's floor", () => {
    const job = { tool: "Bash", target: "D:/work/shop/scripts/sync.py", repo: "shop", rel: "scripts/sync.py", command: "sync.py", sub: "run", t: T - 5 };
    const w = step(newWorldMemory(), doc(rec("worker-a", null, { jobs: [job] })));
    expect(at(w, "worker-a")).toMatchObject({ floor: "shop", station: "shop|o|scripts/sync.py" });
  });
  it("a recorded document with no `rel` still finds its place from the path", () => {
    const w = step(newWorldMemory(), doc(rec("worker-a", doing({ target: "D:/work/shop/src/a.ts", repo: "shop" }))));
    expect(at(w, "worker-a")).toMatchObject({ floor: "shop", station: "shop|o|src/a.ts" });
  });
});
