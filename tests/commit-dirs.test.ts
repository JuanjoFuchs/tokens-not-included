// Where each commit landed: a commit call's `commit_dirs` and each entity's `commit_dirs`, as Command Bridge's
// fleet.py records them (`commits_in`, `_merge_activity`). The expected directories of the line cases were printed by
// fleet.py's own `commits_in` (a one-off script), not worked out from the code under test.
import { describe, expect, it } from "vitest";
import { adaptLine, commitDirs, DEFAULT_CHANNELS, newLogState } from "../src/server/claude-code";
import type { Draft } from "../src/server/contract";
import { Fold } from "../src/server/fold";
import { gitSubIn } from "../src/server/shell";

const B = "D:/x/b";
// [line, cwd, fleet.py's commits_in]
const CASES: [string, string | null, (string | null)[]][] = [
  ['git -C D:/x/a commit -m "one"', B, ["D:/x/a"]],
  ['git commit -m "q"', B, [B]],
  ['git add a.ts && git commit -m "fix; git commit later"', B, [B]],
  ["git -C sub commit -m x", B, ["D:/x/b\\sub"]],
  ["git -C sub commit -m x", null, [null]],
  ["cd D:/x/c && git commit -m x; git -C ../d commit -m y", B, ["D:/x/c", "D:/x/c\\../d"]],
  ["pushd D:/x/e; git commit -m x; popd; git commit -m y", B, ["D:/x/e", B]],
  ["git -c user.name=a commit -m x", B, [B]],
  ["git commit-tree abc", B, []],
  ['echo "git commit"', B, []],
  ["git -C $repo commit -m x", B, ["$repo"]],
  ['& "C:\\Program Files\\Git\\bin\\git.exe" -C D:\\x\\f commit -m x', B, ["D:\\x\\f"]],
  ["git commit -F - <<'EOF'\ngit -C D:/x/z commit\nEOF\ngit -C D:/x/g commit -m y", B, [B, "D:/x/g"]],
  ["git commit -m @'\nline; git commit\n'@", B, [B]],
  ["FOO=1 git --no-pager -C D:/x/h commit -m x | tail -1", B, ["D:/x/h"]],
  ["git -C D:/x/i log -1 && git -C D:/x/i status", B, []],
  ["git -C D:/ commit -m x", B, ["D:/"]],
  ["git commit -m \"$(cat <<'EOF'\nmsg (with) 'quotes'\nEOF\n)\"; git -C D:/x/j commit", B, [B, "D:/x/j"]],
];

describe("the directory each commit in a line ran in, as fleet.py's commits_in", () => {
  it.each(CASES)("%j in %s", (line, cwd, want) => {
    expect(gitSubIn(line, cwd, "commit")).toEqual(want);
  });

  it("an empty cd moves nothing, as fleet.py's `if target:`", () => {
    expect(gitSubIn('cd ""; git commit -m x', B, "commit")).toEqual([B]);
    expect(gitSubIn("pushd ''; git commit -m x; popd; git commit -m y", B, "commit")).toEqual([B, B]);
  });

  it("a command substitution is no directory: its text never leaves (FR7, a deliberate difference from fleet.py)", () => {
    expect(gitSubIn('cd "$(git rev-parse --show-toplevel)" && git commit -m x', B, "commit")).toEqual([null]);
    expect(gitSubIn("git -C $(pwd)/sub commit -m x", B, "commit")).toEqual([null]);
    // a plain variable is a name, kept as fleet.py keeps it
    expect(gitSubIn("git -C $repo commit -m x", B, "commit")).toEqual(["$repo"]);
  });

  it("a `contains` mark (a user's own commit tool, from TNI_TOOLS) lands where the call stands, only when no git commit is in the line; without the rows, nothing", () => {
    const marks = [...(DEFAULT_CHANNELS.marks ?? []), { contains: "tool-commit apply", mark: "commit" as const }];
    expect(commitDirs(marks, "python scripts/tool.py tool-commit apply plan.json", B)).toEqual([B]);
    expect(commitDirs(marks, "tool tool-commit plan", B)).toEqual([]);
    expect(commitDirs(DEFAULT_CHANNELS.marks ?? [], "python scripts/tool.py tool-commit apply plan.json", B)).toEqual([]);
    expect(commitDirs(marks, "git -C D:/x/a commit -m x", B)).toEqual(["D:/x/a"]);
    expect(commitDirs([], "git -C D:/x/a commit -m x", B)).toEqual([]);
  });
});

// one line of a Claude Code log: a shell call standing in `cwd`
const line = (id: string, iso: string, command: string, cwd: string) => JSON.stringify({ type: "assistant", timestamp: iso, cwd,
  message: { content: [{ type: "tool_use", id, name: "Bash", input: { command } }] } });
const callsOf = (lines: string[]) => {
  const st = Object.assign(newLogState("s"), { started: true });
  return lines.flatMap((l) => adaptLine(st, l)).filter((e) => e.kind === "call");
};

describe("a commit call carries where it landed", () => {
  it("one per commit, in order; a plain run carries neither field", () => {
    const [two, plain] = callsOf([
      line("toolu_1", "2020-03-21T07:00:00Z", "git -C D:/x/a commit -m one && git -C D:/x/a commit -m two", B),
      line("toolu_2", "2020-03-21T07:00:01Z", "git -C D:/x/a status", B),
    ]);
    expect([two.commit, two.commit_dirs]).toEqual([true, ["D:/x/a", "D:/x/a"]]);
    expect("commit" in plain || "commit_dirs" in plain).toBe(false);
  });
});

describe("each entity's commit_dirs", () => {
  const T1 = Date.parse("2020-03-21T07:00:00Z") / 1000;
  const fold = new Fold(1e12);
  fold.apply({ t: T1 - 10, agent: "P", name: "lane", parent: null, kind: "agent_start", type: null, desc: null });
  fold.apply({ t: T1 - 9, agent: "C", name: null, parent: "P", kind: "agent_start", type: "general-purpose", desc: "task" });
  const own = callsOf([
    line("toolu_a1", "2020-03-21T07:00:00Z", "git -C D:/x/a commit -m one", B),
    line("toolu_b1", "2020-03-21T07:00:05Z", "git commit -m here", B),
    line("toolu_a2", "2020-03-21T07:00:20Z", "git -C D:/x/a commit -m two", B),
  ]);
  for (const e of own) fold.apply({ ...e, agent: "P", parent: null } as Draft);
  const sub = callsOf([line("toolu_c1", "2020-03-21T07:00:30Z", "git -C D:/x/a commit -m three", B)]);
  for (const e of sub) fold.apply({ ...e, agent: "C", parent: "P" } as Draft);
  const doc = fold.doc(0, T1 + 60, null), of = (id: string) => doc.agents.find((a) => a.id === id)!;

  it("two `git -C D:/x/a commit` and one `git commit` in D:/x/b, each place its count and newest", () => {
    expect(of("C").commit_dirs).toEqual({ "D:/x/a": { n: 1, t: T1 + 30 } });
    // the lane's own three, and its sub-agent's one added in: n summed, t the newest
    expect(of("P").commit_dirs).toEqual({ "D:/x/a": { n: 3, t: T1 + 30 }, [B]: { n: 1, t: T1 + 5 } });
    expect(of("P").commits).toBe(4);
  });

  it("left out of the no-totals snapshot, as commits is", () => {
    expect(fold.docNoTotals(0, T1 + 60, null).agents.some((a) => "commit_dirs" in a)).toBe(false);
  });

  it("an event from before commit_dirs is one commit, nowhere known", () => {
    const f = new Fold(1e12);
    f.apply({ t: 1, agent: "P", name: null, parent: null, kind: "call", tool: "Bash", op: "run", path: null, cmd: "git", sub: "commit",
      runs: [["git", "commit"]], chars: 10, call: "toolu_old", bg: false, commit: true });
    const e = f.doc(0, 10, null).agents[0];
    expect([e.commits, e.commit_dirs]).toEqual([1, {}]);
  });
});
