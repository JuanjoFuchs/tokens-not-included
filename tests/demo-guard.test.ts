// A DEMO SERVER NEVER SHOWS THE REAL AGENTS (after a recording window lost ?agents= and showed real
// lanes at coffee): started with --demo or TNI_DEMO=1, a server plays fixtures only. A bare /world is an empty
// building, the bare page is sent to the demo scene, the other live answers (/agents, /state, /voice, /both, /follow) are
// refused, and a fixture (?agents=, ?contract=) and every other file answer as before.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEMO_SCENE, demoAnswer, isDemo, snapshotSaver } from "../src/server/demo";
import { parseWorld } from "../src/web/world";

describe("a demo server", () => {
  it("is asked for by --demo or TNI_DEMO=1, nothing else", () => {
    expect(isDemo({}, ["node", "dist/main.js", "--demo"])).toBe(true);
    expect(isDemo({ TNI_DEMO: "1" }, ["node", "dist/main.js"])).toBe(true);
    expect(isDemo({}, ["node", "dist/main.js", "--port", "8768"])).toBe(false);
    expect(isDemo({ TNI_DEMO: "0" }, [])).toBe(false);
  });
  it("and by the flag npm kept for itself when a shell dropped the -- before it, handed back as npm_config_demo", () => {
    expect(isDemo({ npm_config_demo: "true" }, ["node", "dist/main.js"])).toBe(true);
    expect(isDemo({ npm_config_demo: "false" }, ["node", "dist/main.js"])).toBe(false);
    expect(isDemo({ npm_config_demo: "" }, [])).toBe(false);
  });
  it("answers a bare /world with an empty building: no agents, no floors, no beds", () => {
    const a = demoAnswer("/world", new URLSearchParams(), 1795200000);
    expect(a?.status).toBe(200);
    expect(JSON.parse(a!.body)).toEqual({ t: 1795200000, floors: [], agents: [], beds: 0 });
  });
  // (without `beds` the page refused it on every poll and drew nothing)
  it("a world the page takes", () => {
    expect(() => parseWorld(JSON.parse(demoAnswer("/world", new URLSearchParams(), 1795200000)!.body))).not.toThrow();
  });
  it("refuses every other live answer, the socket card's last hour (/power) and the heat card's (/heat) included", () => {
    // (/text among them: what a live agent writes or reads is nothing a demo, a recording's server, may answer)
    for (const p of ["/agents", "/state", "/voice", "/both", "/follow", "/power", "/heat", "/text"]) expect(demoAnswer(p, new URLSearchParams(), 0)?.status, p).toBe(404);
  });
  it("leaves a fixture and the page's files to the server, as before", () => {
    expect(demoAnswer("/world", new URLSearchParams("agents=sun-7"), 0)).toBeNull();
    expect(demoAnswer("/world", new URLSearchParams("contract=x"), 0)).toBeNull();
    // (a contract scene's cards, from the scene's own stream: JJ; the structural guard below holds that
    // those routes read nothing live)
    for (const p of ["/power", "/heat"]) expect(demoAnswer(p, new URLSearchParams("contract=x&t=1&agent=a"), 0), p).toBeNull();
    for (const p of ["/app.js", "/frames", "/private/colony.json"]) expect(demoAnswer(p, new URLSearchParams(), 0), p).toBeNull();
    // (a page already on a scene is served as it is)
    for (const p of ["/", "/index.html"]) for (const q of ["agents=demo-talk", "state=x", "contract=x", "agents=demo-work&lapse=4"])
      expect(demoAnswer(p, new URLSearchParams(q), 0), `${p}?${q}`).toBeNull();
  });
  // THE BARE PAGE PLAYS THE DEMO SCENE (the public release: a `--demo` start, which an empty building's line names,
  // prints the bare URL, and that opens on the colony at work). Still never a real lane: a recording window that lost its
  // ?agents= is sent to the scene again, and the bare /world is the empty building above, reading nothing live.
  it("sends the bare page to the demo scene, whatever else its address carries", () => {
    for (const p of ["/", "/index.html"]) for (const q of ["", "lapse=4", "step"])
      expect(demoAnswer(p, new URLSearchParams(q), 0), `${p}?${q}`).toEqual({ status: 302, body: "", location: `./?agents=${DEMO_SCENE}` });
  });
  it("the scene is one the repo ships, and the one the release proof opens", () => {
    expect(DEMO_SCENE).toBe("demo-work");
    expect(existsSync(join(__dirname, "..", "web", "fixtures", "demo", `${DEMO_SCENE}.json`))).toBe(true);
    expect(readFileSync(join(__dirname, "..", "scripts", "clone_check.py"), "utf8")).toContain(`DEMO_SCENE = "${DEMO_SCENE}"`);
  });
  it("main.ts sends the redirect's Location with its status", () => {
    const MAIN = readFileSync(join(__dirname, "..", "src", "server", "main.ts"), "utf8");
    expect(MAIN).toContain("...(demo.location ? { Location: demo.location } : {}) }).end(demo.body);");
  });
});

// NOTHING LIVE IS READ ON A DEMO, AT ALL (the rule: "a test that no live read at all happens in --demo, not just
// this one"). Caught that day: main.ts called the file world's warm-up ungated, so a demo server asked the
// live gatherer for its last 10 minutes and held its documents; tests/slow/demo-server.test.ts pointed the gatherer at
// port 1, where the ask failed unseen. Every way main.ts reads the live world, each behind the demo gate:
describe("main.ts: every live read behind the demo gate", () => {
  const MAIN = readFileSync(join(__dirname, "..", "src", "server", "main.ts"), "utf8");
  const calls = (re: RegExp) => [...MAIN.matchAll(re)].length;
  it("the file world's warm-up from the gatherer's history", () => {
    expect(calls(/warmFileWorld\(\);/g)).toBe(1);
    expect(MAIN).toMatch(/^if \(!DEMO\) void warmFileWorld\(\);$/m);
  });
  it("the gatherer's stream, followed", () => {
    expect(calls(/follower\.start\(\)/g)).toBe(1);
    expect(MAIN).toMatch(/^if \(!DEMO\) \{\r?\n(?:  [^\n]*\r?\n)*?  follower\.start\(\);\r?\n\}/m);
  });
  it("the gatherer's tallies, asked", () => {
    expect(calls(/tallies\.poll\(\)/g)).toBe(2);
    expect(MAIN).toMatch(/^if \(!DEMO\) \{\r?\n(?:  [^\n]*\r?\n)*?  void tallies\.poll\(\);\r?\n  setInterval\(\(\) => void tallies\.poll\(\), 1000\)\.unref\(\);\r?\n(?:  [^\n]*\r?\n)*?\}/m);
  });
  it("the world snapshot beside the live agent state, read", () => {
    const lines = MAIN.split(/\r?\n/).filter((l) => /loadSnapshot\(/.test(l) && !/^import /.test(l));
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) expect(l, l).toMatch(/!DEMO/);
  });
  it("the live agent state file, read every tick", () => {
    expect(calls(/try \{ current\(\); \}/g)).toBe(1);
    expect(MAIN).toMatch(/^if \(!DEMO\) setInterval\(\(\) => \{ try \{ current\(\); \}/m);
  });
  it("a gatherer, started", () => {
    expect(calls(/spawn\(process\.execPath, \[GATHERER\b/g)).toBe(1);
    expect(MAIN).toMatch(/^if \(!DEMO && existsSync\(GATHERER\)\) \{\r?\n(?:  [^\n]*\r?\n)*? +const g = spawn\(process\.execPath, \[GATHERER\b/m);
  });
  it("the live logs, read by the reader's first look", () => {
    expect(calls(/reader\.firstLook\(/g)).toBe(1);
    expect(MAIN).toMatch(/  if \(!DEMO\) \{\r?\n    const w0 = Date\.now\(\);\r?\n    void reader\.firstLook\(/);
  });
});

// EVERY ROUTE THAT ANSWERS FROM THE LIVE WORLD, A DEMO REFUSES (the rule: "a structural guard, so any path branch
// in main.ts whose body touches lanes[, current() or voiceNow must be in LIVE"). /power answered from the live lane on a demo
// until the guard, and /heat would have too: a new route that reads the live world fails here until demo.ts answers it first.
describe("main.ts: each route that reads the live world, a demo answers first", () => {
  const MAIN = readFileSync(join(__dirname, "..", "src", "server", "main.ts"), "utf8");
  // (what a route reads the live world through: its lanes, the documents now, the voice, the follower, the reader of the
  // live logs, the spend attribution, the comparison's pair, the git facts, the fleet, and the gatherer itself, fetched by its URL;
  // and the imports that read live files: the world snapshot beside the user's agent state, the agent state, Command Bridge's facts)
  const BASE = ["lanes", "current", "voiceNow", "follower", "reader", "readFleet", "spend", "pair", "gitFacts", "GATHERER_URL",
    "loadSnapshot", "readAgentState", "bridgeNow",
    // (and the gatherer reached around its name: its live port written out, or the settings that say where
    // it is. Only those two: TNI_ at large would take in TNI_SOURCE, a setting that reads nothing)
    "8792", "process\\.env\\.TNI_GATHERER", "process\\.env\\.TNI_AGENTS_PORT"];
  // ONE RULE, BARE NAMES (three shapes: R1 a route fetching GATHERER_URL itself; R2 a module-level alias
  // of live state, as counts, feeding and fileStart are; R3 a live helper passed by reference, `.then(notYet)`). A name is
  // live when it is one of BASE or a top-level function, arrow, const or let whose body, initialiser or any assignment to it
  // reads a live name, to a fixed point; a route reads the live world when its body names one, called or not. Comments are
  // stripped first, so "the current document" in a comment names nothing.
  const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
  const lines = MAIN.split(/\r?\n/), helpers = new Map<string, string>();
  lines.forEach((l, i) => {
    const name = /^(?:export )?(?:async )?function (\w+)\(|^(?:export )?(?:const|let) (\w+)\b/.exec(l);
    if (!name) return;
    const body = [l];
    if (!/;\s*(\/\/.*)?$/.test(l)) for (let j = i + 1; j < lines.length && (/^\s/.test(lines[j]) || /^[}\])]/.test(lines[j]) || lines[j] === ""); j++) {
      body.push(lines[j]);
      if (/^[}\])]/.test(lines[j])) break;
    }
    const n = name[1] ?? name[2];
    // (the router itself is judged route by route below, never as one helper: whatever one route writes isn't another's)
    if (n === "server") return;
    // (a let assigned later: each assignment to it, anywhere, is part of what it holds)
    const later = [...MAIN.matchAll(new RegExp(`(?:^|[^.\\w])${n} = [^=\\n][^\\n]*`, "gm"))].map((m) => m[0]);
    helpers.set(n, strip([...body, ...later].join("\n")));
  });
  const names = (s: string, set: Iterable<string>) => [...set].some((h) => new RegExp(`\\b${h}\\b`).test(s));
  const live = new Set<string>(BASE);
  for (let grew = true; grew;) {
    grew = false;
    for (const [n, body] of helpers) if (!live.has(n) && names(body.replace(new RegExp(`\\b${n}\\b`, "g"), ""), live)) { live.add(n); grew = true; }
    // (and a top-level name a live function writes holds live state, whatever local it came through: `built`, set in current())
    for (const [n, body] of helpers) if (live.has(n)) for (const m of body.matchAll(/(?:^|[^.\w])(\w+) = [^=]/gm))
      if (helpers.has(m[1]) && !live.has(m[1])) { live.add(m[1]); grew = true; }
  }
  const readsLive = (body: string) => names(strip(body), live);
  it("the module-level names bound to live state are live (R2): counts, feeding, fileStart; and the gatherer's URL (R1)", () => {
    for (const n of ["counts", "feeding", "fileStart", "GATHERER_URL", "built"]) expect(live.has(n), n).toBe(true);
    for (const n of ["SOURCE", "WEB", "FIXTURES", "DEMO", "frames"]) expect(live.has(n), n).toBe(false);
  });
  const routes = [...MAIN.matchAll(/else if \(path === "(\/[\w-]+)"((?: && [^)]*?\))*?)\) \{\r?\n([\s\S]*?)(?=\r?\n  \} else)/g)]
    .map((m) => ({ path: m[1], param: /searchParams\.has\("(\w+)"\)/.exec(m[2])?.[1] ?? null, body: m[3] }));
  it("the gatherer reached around its name is live: its port 8792 written out, TNI_GATHERER, TNI_AGENTS_PORT; other settings aren't", () => {
    expect(readsLive("const r = await fetch(`http://127.0.0.1:8792/history`);")).toBe(true);
    expect(readsLive("const r = await fetch(process.env.TNI_GATHERER + \"/history\");")).toBe(true);
    expect(readsLive("const r = await fetch(`http://127.0.0.1:${process.env.TNI_AGENTS_PORT}/history`);")).toBe(true);
    for (const s of ["process.env.TNI_SOURCE", "process.env.TNI_DOC_LOG", "process.env.TNI_GATHERER_X", "87920", "port 8790"]) expect(readsLive(s), s).toBe(false);
  });
  it("the helpers that read the live world are found: the warm-up, the documents now, the contract's state", () => {
    for (const n of ["warmFileWorld", "current", "contractUp", "notYet"]) expect(live.has(n), n).toBe(true);
    for (const n of ["fixtureWorlds", "readBody", "getText"]) expect(live.has(n), n).toBe(false);
  });
  it("the routes are found: a bare /world among them, reading the live world, and its fixtures, reading none", () => {
    expect(routes.length).toBeGreaterThanOrEqual(10);
    expect(readsLive(routes.find((r) => r.path === "/world" && !r.param)!.body)).toBe(true);
    for (const p of ["agents", "contract"]) expect(readsLive(routes.find((r) => r.path === "/world" && r.param === p)!.body), p).toBe(false);
    for (const p of ["/power", "/heat"]) expect(readsLive(routes.find((r) => r.path === p && r.param === "contract")!.body), p).toBe(false);
  });
  it("each that reads it, itself or through a helper, is answered by demo.ts before it runs", () => {
    const open = routes.filter((r) => readsLive(r.body) && demoAnswer(r.path, new URLSearchParams(r.param ? `${r.param}=x` : ""), 0) === null);
    expect(open.map((r) => r.path + (r.param ? `?${r.param}=` : ""))).toEqual([]);
  });
});

// (found on demo-guard: beside the default agent state a demo shares the live tni-world.json, so its
// saver must never write, even for a world that was stepped)
describe("the world snapshot's saver", () => {
  it("never saves on a demo, a stepped lane included", () => {
    const saves: number[] = [];
    const tick = snapshotSaver(true, (_mem: object, t: number) => saves.push(t));
    tick({ mem: {}, t: 5 }); tick({ mem: {}, t: 9 });
    expect(saves).toEqual([]);
  });
  it("saves a stepped lane otherwise, once per step", () => {
    const saves: number[] = [];
    const tick = snapshotSaver(false, (_mem: object, t: number) => saves.push(t));
    tick({ mem: {}, t: 5 }); tick({ mem: {}, t: 5 }); tick({ mem: {}, t: 9 });
    expect(saves).toEqual([5, 9]);
  });
});
