// ONE PLACE DECIDES (spec 002 AC13): the page holds no rule of where an agent is or what it's doing. Two checks:
// - the page's import graph, from the bundle's entry (src/web/main.ts), never leaves src/web, so the engine (the transform,
//   src/server/model.ts's toModel) can't be bundled into it;
// - no page file, the graph's and any other in src/web, holds the makings of such a rule: the idle grace, a cafe choice (it
//   reads whether an agent is idle or working), the meeting hold (it reads briefs), a radio choice (it reads who speaks or
//   leads), or a call into the engine.
// A rule needs those inputs, which the world never carries (it carries their outcome), so a page that has them is deciding.
// The scanner is shown to find each named rule in the engine, where the rules really are, and in stage 3's page-side radio
// rule, so a scan that finds nothing in the page is a scan that could have.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const REPO = join(__dirname, ".."), WEB = join(REPO, "src", "web"), ENTRY = join(WEB, "main.ts");

const RULES: Record<string, RegExp> = {
  "idle grace": /grace|\bIDLE_\w*_S\b/i,
  "cafe choice": /["']idle["']|\bidle\b|\bactivity\b|\bstatus\s*[!=]==?|\bcoffee(From)?\s*[!=]==?|\bRETURN_S\b/,
  "meeting hold": /\bmeets\b|\bbriefing\b/,
  "radio choice": /\bspeakers\b|\bheSpeaks\b|\bleads\b|["'`]\.?\/voice\b/,
  "agent state read": /["'`]\.?\/(agents|state)\b/,
  "the engine called": /\b(toModel|newMemory|newWorldMemory|withVoice|radioOf|thinksUnder|transform)\s*\(/,
  // (a station's name is the world's `label`: one made from the file being touched read differently while an agent was there)
  "a station's name": /\btouching\b[^;\n]*\.(replace|slice|split)\s*\(|\.md\$/i,
};

/** Code with its comments taken out (strings kept): a rule is code, and a comment about one is not. */
const code = (src: string) => src.replace(/("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m, str) => str ?? "");

/** The rules a source holds, by name, each with its first line that shows it. */
function rulesIn(src: string): Record<string, string> {
  const lines = code(src).split("\n"), found: Record<string, string> = {};
  for (const [name, re] of Object.entries(RULES)) {
    const line = lines.find((l) => re.test(l));
    if (line !== undefined) found[name] = line.trim().slice(0, 160);
  }
  return found;
}

/** Every file the page's bundle reaches from its entry, type-only imports included (they name what the page depends on). */
function graph(entry: string): string[] {
  const seen = new Set<string>(), todo = [entry];
  while (todo.length) {
    const file = todo.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    // (a JSON file is data, config the page reads, overlay 8's power-scale.json: it imports nothing)
    if (file.endsWith(".json")) continue;
    const src = code(readFileSync(file, "utf8"));
    for (const m of src.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["']([^"']+)["']/g)) {
      const spec = m[1];
      if (!spec.startsWith(".")) continue;     // a package (three): not ours
      const base = resolve(dirname(file), spec), hit = [base, base.replace(/\.js$/, ".ts"), `${base}.ts`, join(base, "index.ts")].find((p) => existsSync(p) && (p.endsWith(".ts") || p.endsWith(".json")));
      if (!hit) throw new Error(`${relative(REPO, file)}: can't resolve ${spec}`);
      todo.push(hit);
    }
  }
  return [...seen];
}

describe("the page keeps no rule of place or activity (AC13)", () => {
  it("finds each rule it names in the engine, where the rules are", () => {
    const engine = rulesIn(readFileSync(join(REPO, "src", "server", "model.ts"), "utf8"));
    expect(Object.keys(engine)).toEqual(expect.arrayContaining(["idle grace", "cafe choice", "meeting hold", "radio choice", "the engine called"]));
  });

  it("finds stage 3's page-side radio rule (withVoice), and nothing in its comments alone", () => {
    const stage3 = `export function withVoice(w: World, v: Voice | null): World {
  if (!v) return w;
  const radio = (a: WorldAgent): Radio => (v.speakers?.includes(a.lane) ? "talk" : v.live === a.lane && v.heSpeaks ? "listen"
    : v.leads?.includes(a.lane) && !(typeof a.at === "object" && "bed" in a.at) ? "hold" : null);
  return { ...w, agents: w.agents.map((a) => ({ ...a, radio: radio(a) })) };
}`;
    expect(Object.keys(rulesIn(stage3))).toEqual(["radio choice", "the engine called"]);
    expect(rulesIn("// the idle grace, the cafe, who speaks and leads, a briefing\n/* meets, activity */\nconst x = 1;")).toEqual({});
  });

  it("finds a station named from the file being touched, the page's own label rule before the world's alone", () => {
    expect(Object.keys(rulesIn(`const label = t.touching ? String(t.touching).replace(/\\.md$/i, "") : t.lit ? t.label : null;`))).toEqual(["a station's name"]);
    expect(rulesIn("const label = t.touching || t.lit ? t.label : null;")).toEqual({});
  });

  it("the page's import graph stays inside src/web: the engine can't be bundled in", () => {
    const files = graph(ENTRY).map((f) => relative(REPO, f).replaceAll("\\", "/"));
    expect(files).toContain("src/web/colony.ts");
    expect(files.filter((f) => !f.startsWith("src/web/"))).toEqual([]);
  });

  it("no page file holds a rule of place or activity", () => {
    const files = new Set([...graph(ENTRY), ...readdirSync(WEB).filter((n) => n.endsWith(".ts")).map((n) => join(WEB, n))]);
    const found = Object.fromEntries([...files].map((f) => [relative(REPO, f).replaceAll("\\", "/"), rulesIn(readFileSync(f, "utf8"))]).filter(([, r]) => Object.keys(r).length));
    expect(found).toEqual({});
  });
});
