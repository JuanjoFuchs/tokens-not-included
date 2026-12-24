"""THE OVERLAY SCENES, AS THE GATHERER'S OWN STREAM (JJ: scenes of the overlays to record; contract fixtures
fed through the same Attribution as live are the proper fix, since the scenes then show the real pipeline).

Each scene is written as a contract fixture, web/fixtures/demo/<scene>/: `events.jsonl` (the gatherer's events: terminals,
states, usage, briefs, and for every call its `spend`, the call naming that message, and its result), `fixture.json` (the
moments its documents are built at, the repos, and each repo floor's commits, what git's log would say) and `roster.json`.
The server plays one at `/world?contract=<scene>` through the builder, the transform and the overlays' one Attribution
(contract-fixture.ts withOverlays), so heat, power and the git chart are what TNI computes, never drawn for the film. The
page plays it at `/?contract=<scene>`, with `&follow=`, `&overlay=7@0,8@2,...`, `&card=` and `&lapse=` cues.

THE SECOND CUT (JJ): the worms out of the set; the colony scenes spread over several floors,
each agent on its own station and some in the cafeteria ("There shouldn't be agents on top of agents ... it doesn't make
sense that everybody's on the same floor"), the layers on 5 s apart and the first scene ending on git; the git scene a
small colony and a time-lapse of many commits ("accelerate the timeline ... stacked, close to each other").

Generated data only: made-up sessions in the author's public repos' own file names, never real
logs, and no made-up repo (JJ: "not to show a [made-up repo] but instead to show my public repos").

The scenes have HISTORY: overlays 7 and 8 read the last 15 minutes (heat.ts, power.ts POWER_WINDOW_S) and overlay 9 the last
8 hours, so each scene's agents have worked HISTORY_S before it opens and the day's commits are in, and the layers already
glow when the scene starts. The page steps only the last PREROLL_S of it (the page's &preroll=), enough for everyone to
have walked to their place and the idle to have reached the cafeteria: that history is the server's, not the page's.

Usage: python scripts/overlay_world.py [scene ...]   (all, by default) -> web/fixtures/demo/<scene>/
Deterministic: the same scene writes the same bytes (its own seeded random).
"""
import json
import math
import random
import subprocess
import sys
import tempfile
from pathlib import Path

from esbuild_cli import esbuild

REPO = Path(__file__).resolve().parent.parent
OUT = REPO / "web" / "fixtures" / "demo"
T0 = 1_584_806_400           # a scene's second 0 (epoch s), a made-up afternoon on the fixtures' clock (a 2020 Saturday)
# the spend before second 0 the layers read (15 minutes, and a minute's margin), and the part of it the page steps through
# (the page's &preroll=, src/web/clock.ts prerollAt): a walk across the building and the 30 s idle grace fit in it
HISTORY_S, PREROLL_S, PREROLL_EVERY_S = 16 * 60, 60, 2
BREAK_S = 4                  # each working agent's one break in the pre-roll, seconds: two of its moments (Scene.breaks)
# the way back's lengths to choose from, seconds, shortest first: a clock counts only its stay's work, so the way back's
# length is what sets two stays apart (Scene.breaks), placed until no two clocks clash (settle)
BACK_S = (0.4, 2.5, 4.5, 6.5, 8.5, 10.5, 12.5, 14.5)
SETTLE_ROUNDS, SETTLE_SEED = 200, 7   # settle's writes at most, and its own seeded pick of which of a pair to move
ROOM_AT = -6.0               # the call that makes room for a break, scene s (Scene.breaks)
NUDGE_S, NUDGES = 0.7, 4     # each step a clash begun in the scene moves an agent's calls later, and how many (Scene.nudge)
NUDGE_FROM = -10.0           # the scene second the nudged calls start from: a stay begun just before second 0 is reached too
MODEL = "claude-opus-5-5"
ROOT = "D:/dev"
# the repos, each a floor: the author's public repos, by their own file names (github.com/JuanjoFuchs)
FILES = {
    "command-bridge": ["README.md", "command_bridge/server.py", "command_bridge/web/index.html", "command_bridge/fleet.py",
                       "command_bridge/cli.py", "command_bridge/canvas/page.py", "tests/test_fleet.py", "command_bridge/lanes.py"],
    "tokens-not-included": ["src/web/colony.ts", "src/server/world.ts", "src/server/model.ts", "src/server/gatherer.ts",
                            "tests/world.test.ts", "scripts/shot.py", "src/server/reader.ts", "src/web/layout.ts"],
    "ccburn": ["src/ccburn/cli.py", "src/ccburn/app.py", "src/ccburn/data/usage_client.py", "src/ccburn/display/chart.py",
               "README.md"],
    "hwinfo-tui": ["src/hwinfo_tui/main.py", "src/hwinfo_tui/data/sensors.py", "src/hwinfo_tui/display/chart.py",
                   "src/hwinfo_tui/display/table.py", "README.md"],
}
# (the demo shows the owner's public repos and no other: web/fixtures/public-repos.txt, the one list)
PUBLIC = {l.strip() for l in (REPO / "web" / "fixtures" / "public-repos.txt").read_text(encoding="utf-8").splitlines()
          if l.strip() and not l.startswith("#")}
assert set(FILES) <= PUBLIC, "an overlay scene's repo is off web/fixtures/public-repos.txt"
# (the scenes' agents are the shipped cast, web/cast/roster.json, and no other name)
CAST = ["magnus", "vega", "orion", "sirius", "rigel", "capella", "atlas", "kepler", "dexter", "lyra", "deneb", "pollux",
        "phoenix", "mira", "polaris", "altair", "hubble", "bellatrix", "castor", "vela", "genie", "nova", "draco"]


def path(repo, rel):
    return f"{ROOT}/{repo}/{rel}"


class Scene:
    """`length` and every time in world seconds; `every` the moments' step in the scene (1 s, or more for a time-lapse)."""

    def __init__(self, name, about, length, repos, seed=1, every=1, preroll=PREROLL_S, preroll_every=PREROLL_EVERY_S):
        self.name, self.about, self.length, self.repos = name, about, length, repos
        self.every, self.preroll, self.preroll_every = every, preroll, preroll_every
        self.rand = random.Random(seed)
        self.events, self.agents, self.commits, self.working = [], [], {}, []
        self.n_msg = self.n_call = 0
        self.choices = {}       # lane -> which of its break's candidates (Scene.breaks), set by settle
        self.movable = {}       # lane -> how many candidates its break has (Scene.breaks): more than one, settle can move it
        self.nudges = {}        # lane -> seconds its calls from second 0 on move later (Scene.nudge), set by settle
        self.rounds = self.unsettled = 0    # the writes settle took, and the clashes it couldn't settle

    def emit(self, t, kind, agent=None, **f):
        e = {"seq": 0, "t": round(T0 + t, 3), "harness": "claude-code", "schema": 1}
        if agent is not None:
            e.update(agent=agent.id, name=agent.lane, parent=None)
        e["kind"] = kind
        e.update(f)
        self.events.append(e)

    def agent(self, lane, used=60_000, state="working", since=None):
        a = Agent(self, lane, len(self.agents) + 1)
        self.agents.append(a)
        if state == "working":
            self.working.append(a)
        since = -max(HISTORY_S, self.preroll) - 60 if since is None else since
        self.emit(since, "state", a, state=state)
        self.emit(since, "usage", a, used=used, model=MODEL)
        return a

    def commit(self, t, added, removed, floor):
        """What git's log reads for a commit at scene time `t` on `floor`."""
        n = sum(len(v) for v in self.commits.values()) + 1
        self.commits.setdefault(floor, []).append({"hash": f"{n:040x}", "t": round(T0 + t, 3), "added": added, "removed": removed})

    def breaks(self):
        """EACH STATION'S CLOCK READS ITS OWN STAY (src/server/world.ts staysAtWork): every working agent has worked since
        the history began, so every clock read the same 17 minutes in red. One short break each at its own moment in the
        pre-roll (the only part the page steps, so a world sees it): a `git status` on the commands floor, so it leaves its
        station, then BREAK_S later its last call before the break again, which brings it back, and its stay, and so its
        clock, starts again there. A stay is its agent never leaving the station: an idle break where it stood would keep
        it. The break, its way back included, ends before the agent's last call begun before second 0 and overlaps none of
        its calls: one drawn over a call still running left that call's station for git in the shown scene. An agent with
        no such gap gets no break. A time-lapse steps no pre-roll, and hides its clocks: none.
        NO TWO CLOCKS ALIKE (JJ, the heat scene: three clocks on one floor all read twelve seconds): a clock counts only its stay's
        work, so stays holding the same calls read the same wherever they begin (three agents reading a file a minute: each
        stay its way-back call alone). So the way back is a call of its own length too (BACK_S), and each agent's break is one
        of its candidates, (moment, length), by its `choices` index: the first by default, a free moment for each length in
        turn, then a second moment for each, and so on. `settle` measures the clocks and moves on the index of an agent whose
        clock clashes, since a stay's clock hangs on its walk back, which only the layout knows. An agent whose last call
        came too early in the pre-roll, or before it, had no room for a break: one more call at its station, ROOM_AT, makes it."""
        if self.every != 1:
            return
        fields = ("tool", "op", "path", "cmd", "sub", "runs", "chars", "bg")
        last_call = lambda a, before: max((e for e in self.events if e.get("agent") == a.id and e["kind"] == "call" and e["t"] < before),
                                          key=lambda e: e["t"], default=None)
        for a in self.working:
            tries = [self.rand.uniform(0, 1) for _ in range(20)]
            cands = self.candidates(a, tries)
            if not cands and (ago := last_call(a, T0)) and ago["t"] < T0 + ROOM_AT - BREAK_S - 2:
                a._call(ROOM_AT, 0.4, tok(0.05), **{k: ago[k] for k in fields if k in ago})
                cands = self.candidates(a, tries)
            if not cands:
                continue
            self.movable[a.lane] = len(cands)
            t, dur = cands[self.choices.get(a.lane, 0) % len(cands)]
            last = last_call(a, T0 + t)
            a.run(t, "git", "status", dur=1.0, k=0.05)
            if last:
                a._call(t + BREAK_S, dur, tok(0.05), **{k: last[k] for k in fields if k in last})

    def candidates(self, a, tries):
        """`a`'s break candidates, (moment, way-back length), for `tries` (each a fraction across the room): a free moment for
        each length in turn, then a second for each, and so on (Scene.breaks)."""
        spans = self.call_spans(a)
        final = max((s for s, _ in spans if s < T0), default=None)
        lo = -self.preroll + 5
        hi = lambda d: min(-BREAK_S - 3 - d, (final - T0) - BREAK_S - 1 - d) if final is not None else -BREAK_S - 3 - d
        free = lambda t, d: not any(s < T0 + t + BREAK_S + d and e > T0 + t for s, e in spans)
        at = lambda d, u: round(lo + u * (hi(d) - lo), 1)
        each = [[at(d, u) for u in tries if hi(d) > lo and free(at(d, u), d)] for d in BACK_S]
        return [(xs[i], d) for i in range(len(tries)) for d, xs in zip(BACK_S, each) if i < len(xs)]

    def nudge(self):
        """A CLASH BEGUN AT OR AFTER SECOND 0 (two stays begun at the same second run in step: in the scene, or just before it
        at a reader's last change of file): no break reaches it, so `settle` moves the agent's calls begun from NUDGE_FROM on
        later by `nudges` (lane -> seconds), each call with its spend and its result, all by the same, so their order and
        gaps hold."""
        ids = {a.id: self.nudges[a.lane] for a in self.agents if self.nudges.get(a.lane)}
        moved = {e["call"]: ids[e["agent"]] for e in self.events if e["kind"] == "call" and e.get("agent") in ids and e["t"] >= T0 + NUDGE_FROM}
        msgs = {e["msg"] for e in self.events if e["kind"] == "call" and e["call"] in moved}
        for e in self.events:
            by = moved.get(e.get("call")) if e["kind"] in ("call", "result") else ids.get(e.get("agent")) if e["kind"] == "spend" and e.get("msg") in msgs else None
            if by:
                e["t"] = round(e["t"] + by, 3)

    def call_spans(self, a):
        """Each of `a`'s calls so far: (its start, its result's time), absolute seconds."""
        ends = {e["call"]: e["t"] for e in self.events if e.get("agent") == a.id and e["kind"] == "result"}
        return [(e["t"], ends.get(e["call"], e["t"])) for e in self.events if e.get("agent") == a.id and e["kind"] == "call"]

    def write(self, say=True):
        self.breaks()
        self.nudge()
        start = min(e["t"] for e in self.events)
        self.emit(start - T0 - 1, "terminals", names=[a.lane for a in self.agents])
        self.events.sort(key=lambda e: (e["t"], 0 if e["kind"] == "terminals" else 1))
        for i, e in enumerate(self.events, start=1):
            e["seq"] = i
        d = OUT / self.name
        d.mkdir(parents=True, exist_ok=True)
        (d / "events.jsonl").write_text("".join(json.dumps(e) + "\n" for e in self.events), encoding="utf-8")
        moments = list(range(-self.preroll, 0, self.preroll_every)) + list(range(0, self.length + 1, self.every))
        repos = {f"{ROOT}/{r}": r for r in self.repos}
        # (work_share: these scenes were approved with a walk to work at its full time, and keep it: contract-fixture.ts)
        fx = {"about": self.about, "work_share": 1, "repos": repos, "commits": self.commits, "moments": [{"t": T0 + s} for s in moments]}
        (d / "fixture.json").write_text(json.dumps(fx, indent=1) + "\n", encoding="utf-8")
        (d / "roster.json").write_text(json.dumps([a.lane for a in self.agents]) + "\n", encoding="utf-8")
        self.n_moments = len(moments)
        if say:
            self.say()

    def say(self):
        settled = "" if not self.rounds else f", clocks settled in {self.rounds} writes" if not self.unsettled else \
            f", {self.unsettled} clock clashes left, the fewest of {self.rounds} writes"
        print(f"{self.name}: {len(self.agents)} agents, {len(self.events)} events, {self.n_moments} moments, {self.length} s{settled}")


class Agent:
    def __init__(self, scene, lane, n):
        self.s, self.lane, self.id = scene, lane, f"00000000-0000-4000-8000-{n:012x}"

    def state(self, t, state):
        self.s.emit(t, "state", self, state=state)
        return self

    def _call(self, t, dur, tokens, **call):
        """One assistant message making one call: its spend, the call naming it, and its result `dur` seconds later."""
        s = self.s
        s.n_msg += 1; s.n_call += 1
        msg, cid = f"msg_{s.n_msg:06d}", f"toolu_{s.n_call:06d}"
        s.emit(t, "spend", self, msg=msg, model=MODEL, tokens=tokens)
        base = {"tool": None, "op": None, "path": None, "cmd": None, "sub": None, "runs": [], "chars": 200, "call": cid, "bg": False}
        s.emit(t, "call", self, **{**base, **call, "msg": msg})
        s.emit(t + dur, "result", self, call=cid, chars=800, duration_s=dur, outcome="ok")
        return self

    def read(self, t, p, dur=0.4, k=1.0):
        return self._call(t, dur, tok(k), tool="Read", op="read", path=p)

    def edit(self, t, p, dur=0.6, k=1.5):
        return self._call(t, dur, tok(k), tool="Edit", op="edit", path=p)

    def run(self, t, cmd, sub, dur=2.0, k=1.0, commit=False, repo=None):
        call = {"tool": "Bash", "op": "run", "cmd": cmd, "sub": sub, "runs": [[cmd, sub]]}
        if commit:
            call.update(commit=True, commit_dirs=[f"{ROOT}/{repo}"])
        return self._call(t, dur, tok(k), **call)

    def brief(self, t, to, n=3, gap=4.0):
        """A brief to `to` (Command Bridge's `brief`, a note between two main sessions): a meeting, `n` lines `gap` s apart,
        each answered by `to` halfway between (the builder's noteBrief, reader.ts MEET_S)."""
        for i in range(n):
            self.s.emit(t + i * gap, "message", self, **{"from": self.id, "to": [to.id], "channel": "note", "chars": 120})
            self.s.emit(t + i * gap + gap / 2, "message", to, **{"from": to.id, "to": [self.id], "channel": "note", "chars": 80})
        return self


def tok(k=1.0):
    """One message's usage, `k` times a typical one: ~2,350 new tokens and ~$0.032 at MODEL's price (most of it the cache
    read). Sized against the layers' own scales, so a scene has a gradient: overlay 8 is amber from $0.90/h and red from
    $4.30/h at a station (power-scale.json), overlay 7 runs from 40 to 60,000 tokens a minute (heat-scale.json); a first
    cut at ~$0.07 a message put every station near $60/h and every tint at the top (seen in shots)."""
    return {"input": int(50 * k), "output": int(300 * k), "cache_read": int(80_000 * k), "cache_write_5m": int(2000 * k), "cache_write_1h": 0}


def work(scene, a, station, every=20.0, k=1.0, start=None, until=0.0):
    """The agent's work at one station from `start` (the history's, by default) to `until`: a call every `every` s (jittered).
    A station is ("r"|"e", path) or ("x", (cmd, sub))."""
    t = (-HISTORY_S + 30 if start is None else start) + scene.rand.uniform(0, every)
    while t < until:
        call(a, station, t, k=k)
        t += every * scene.rand.uniform(0.6, 1.4)


def call(a, station, t, k=1.0):
    """One call at `station`, ("r"|"e", path) or ("x", (cmd, sub)), at `t`."""
    kind, what = station
    if kind == "r":
        a.read(t, what, k=k)
    elif kind == "e":
        a.edit(t, what, k=k)
    else:
        a.run(t, *what, k=k)


def history(scene, a, stations, every=20.0, k=1.0, until=0.0, weights=None):
    """The agent's work in the window before the scene: a call every `every` s (jittered) at one of `stations` (by `weights`
    where given, so some stations draw more than others)."""
    t = -HISTORY_S + 30 + scene.rand.uniform(0, every)
    while t < until:
        call(a, scene.rand.choices(stations, weights)[0] if weights else scene.rand.choice(stations), t, k=k)
        t += every * scene.rand.uniform(0.6, 1.4)


def day_commits(scene, floor, n=9, span=8 * 3600, until=0.0):
    """A floor's commits, spread over the `span` before `until`: the git chart's bars before the scene."""
    for i in range(n):
        t = until - span + (i + 0.5) * span / n + scene.rand.uniform(-600, 600)
        scene.commit(t, scene.rand.randint(20, 260), scene.rand.randint(5, 120), floor)


def stations_of(repos):
    """Every file station of `repos`, read or edit (alternating), one per file, in order."""
    return [("r" if i % 2 == 0 else "e", path(r, f)) for r in repos for i, f in enumerate(FILES[r])]


def colony(name, about, seed, repos, working, idle, commands, moves, briefs, length=20):
    """A whole colony at work: `working` agents each at its own station (files of `repos`, then `commands`), `idle` agents in
    the cafeteria, `moves` (lane index, scene time) an agent going to a free station, `briefs` (from, to, scene time) a pair
    meeting. Its spend weighted so the stations run from green to red."""
    s = Scene(name, about, length, repos, seed=seed)
    free = stations_of(repos) + [("x", c) for c in commands]
    assert working + len(moves) <= len(free), "one station each"
    lanes = CAST[:working + idle]
    agents = [s.agent(lane, used=40_000 + 5_000 * i) for i, lane in enumerate(lanes[:working])]
    # (the idle: idle since before the history, so the cafeteria is where the first document has them)
    for i, lane in enumerate(lanes[working:]):
        s.agent(lane, used=30_000 + 4_000 * i, state="idle")
    # (one station each, dealt round the floors in turn so every floor has its share, each floor's own shuffled; a few
    # heavy so the layers have a red end, most light)
    piles = [[st for st in free if st[0] != "x" and st[1].startswith(f"{ROOT}/{r}/")] for r in repos] + [[("x", c) for c in commands]]
    for p in piles:
        s.rand.shuffle(p)
    order = [p[i] for i in range(max(map(len, piles))) for p in piles if i < len(p)]
    mine = order[:working]
    spare = order[working:]
    # (log-uniform from a trickle to a steady draw: overlay 7 is a log scale from 40 tokens a minute, and a first cut at 0.05
    # and up started every station at ~4,000 a minute, 60% up it, so the whole building glowed red in the stills)
    ks = [math.exp(s.rand.uniform(math.log(0.002), math.log(0.3))) for _ in agents]
    for i in s.rand.sample(range(working), 3):
        ks[i] = s.rand.uniform(1.2, 1.8)
    moved = dict(moves)
    for i, a in enumerate(agents):
        to = moved.get(i)
        work(s, a, mine[i], every=s.rand.uniform(12, 30), k=ks[i], until=s.length if to is None else to)
        if to is not None:
            # (its first call there at `to`, then one every ~4 s)
            there = spare.pop(0)
            call(a, there, to, k=ks[i])
            work(s, a, there, every=4, k=ks[i], start=to + 0.5, until=s.length)
    for frm, to, t in briefs:
        agents[frm].brief(t, agents[to])
    for r in repos:
        day_commits(s, r, s.rand.randint(6, 12))
    return s


# ---- the scenes (JJ's second cut; times, follows and cues are the recording page's own) ----
# THE COLONY IS THE FRAME'S SHAPE (JJ: "reduce the amount of floors and increase the
# amount of stations ... so that the size of the colony fits or describes the ratio of the resolution we're aiming for"):
# 16:9 holds about three stations a wing at four floors (cafeteria and bunks included) and four at five, so each scene keeps
# to two repo floors (busy, three: its bunks), its stations packed onto them; the page stretches the far walls for the rest
# (layout.ts frameFit).
# (one sub each, so they share the `$ commands` floor: a command with two subs is promoted to a floor of its own)
COMMANDS = [("pytest", None), ("npm", "test"), ("git", "status"), ("ruff", "check"), ("pyright", None), ("tsc", None),
            ("uv", "sync"), ("gh", "pr")]


def busy():
    """1: the whole colony busy: three repo floors and the commands, twenty agents each at its own station, three in the
    cafeteria, pairs meeting and two moving to another station. (Three, not two: twenty-three agents need eight bunks,
    four a wing, which at five floors already make the building wider than 16:9; a sixth floor brings it back under, and
    the page stretches the rest.)"""
    return colony("overlay-busy", "Twenty agents across four floors, each at its own station, three at coffee: the overlays one after another.",
                  11, ["command-bridge", "tokens-not-included", "ccburn"], working=20, idle=3, commands=COMMANDS,
                  moves=[(4, 3), (11, 12)], briefs=[(0, 7, 1), (9, 15, 7), (2, 18, 13)])


def usual():
    """2: the usual colony: one repo floor and the commands, six agents at their own stations, two in the cafeteria, one
    pair meeting."""
    return colony("overlay-usual", "Six agents across two floors and two at coffee: the overlays one after another.",
                  12, ["tokens-not-included"], working=6, idle=2, commands=COMMANDS[:3],
                  moves=[(3, 9)], briefs=[(0, 2, 4)])


def heat():
    """3: token heat. One agent reads a run of files, one runs a long test; the heat pools where they work, and the camera
    holds on the reader with its heat card open."""
    cb = lambda rel: path("command-bridge", rel)
    s = Scene("overlay-heat", "One agent reads a run of files while another runs a long test: the heat pools at their stations.", 25,
              ["command-bridge", "tokens-not-included"], seed=13)
    reader, tester = s.agent("sirius", used=70_000), s.agent("dexter", used=90_000)
    others = [s.agent(n, used=50_000) for n in ("magnus", "vega", "orion", "rigel", "capella", "atlas")]
    run = [cb("README.md"), cb("command_bridge/fleet.py"), cb("command_bridge/cli.py")]
    history(s, reader, [("r", f) for f in run], every=18, k=1.2)
    history(s, tester, [("x", ("pytest", None))], every=40, k=1.0)
    # (the others each at its own station on the second floor, touched now and then, so the layer has a cool end)
    for a, f in zip(others, FILES["tokens-not-included"]):
        work(s, a, ("r", path("tokens-not-included", f)), every=60, k=0.05, until=s.length)
    for i, f in enumerate(run * 5):             # the run of reads, one every ~1.5 s, each a big context
        reader.read(1 + i * 1.5, f, k=2.5)
    tester.run(2, "pytest", None, dur=20, k=1.5)
    tester.run(22.5, "pytest", None, dur=1.5, k=2.0)
    day_commits(s, "command-bridge")
    return s


def power():
    """4: spend as power. One station draws far more than the rest, so its cable runs green to yellow to red; the camera
    holds on it with its socket card open."""
    cb = lambda rel: path("command-bridge", rel)
    s = Scene("overlay-power", "One station drawing far more than the rest: the cable's colour rising toward it.", 25,
              ["command-bridge", "tokens-not-included"], seed=14)
    big, mid = s.agent("orion", used=120_000), s.agent("sirius", used=70_000)
    others = [s.agent(n, used=55_000) for n in ("magnus", "vega", "rigel", "capella", "atlas", "kepler")]
    # (the three colours on one cable: orion's server.py red, ~$6/h; sirius's fleet.py amber, ~$2/h; the rest green)
    history(s, big, [("e", cb("command_bridge/server.py"))], every=19, k=1.0)
    work(s, mid, ("r", cb("command_bridge/fleet.py")), every=60, k=1.0, until=s.length)
    for a, f in zip(others, FILES["tokens-not-included"]):
        work(s, a, ("r", path("tokens-not-included", f)), every=45, k=0.25, until=s.length)
    for i in range(10):                         # the big station keeps drawing through the scene
        big.edit(1 + i * 2.3, cb("command_bridge/server.py"), k=1.5)
    day_commits(s, "command-bridge")
    return s


# the git scene's time-lapse: world seconds a second on screen (the page's &lapse=), its moments a minute apart
GIT_LAPSE, GIT_EVERY = 600, 60


def git():
    """5: the git chart, a time-lapse. Two repo floors with a reader and a writer each, and the commits made where they are
    made: git's own floor, its committer running `git commit` for every commit as it lands and three more at add, diff and
    status. Three hours of a busy day pass at ten minutes a second: green bars up and red down, stacked close along each
    floor's 8 hours. (JJ: "If we're showing those commits in real time, the agents should be
    operating like commit scripts, right, or the git commit." In a time-lapse an agent never gets from a file to git and
    back between two moments, so the committers stay at git and the file agents at their files.)"""
    repos = ["command-bridge", "tokens-not-included"]
    span = 20 * GIT_LAPSE                       # 20 s on screen
    s = Scene("overlay-git", "A busy day's commits as a time-lapse: bars rising and falling, stacked close, each one a git commit at git's floor.",
              span, repos, seed=15, every=GIT_EVERY, preroll=2 * GIT_LAPSE, preroll_every=GIT_EVERY)
    # EVERY BAR IS A COMMIT THE AGENTS MADE, IN ORDER (JJ: "I see commits appear but I don't
    # see the commit station being activated. And I see the other git commands being briefly activated, but it doesn't make
    # sense. I'd like to make sure that the stats and the gatherer output make sense"): each commit of the chart, the
    # morning's included, is one run of git's floor, a step at each station in order, status, diff, add, then the commit,
    # each long enough to span a moment (a minute apart), and the bar lands as the commit's call ends. One agent at each
    # station, so the steps light up in turn, and nothing runs at git between commits.
    since, start = -8 * 3600, -2 * GIT_LAPSE
    # (the file agents, two a floor, each at its own file: a call every ~90 s keeps a floor in the building, LINGER_S 120)
    files = stations_of(repos)
    for lane, st in zip(["orion", "capella", "atlas", "kepler"], [files[0], files[1], files[len(FILES[repos[0]])], files[len(FILES[repos[0]]) + 1]]):
        work(s, s.agent(lane, used=80_000, since=since), st, every=90, k=0.3, start=start, until=span)
    step = {sub: s.agent(lane, used=80_000, since=since) for lane, sub in
            [("sirius", "status"), ("vega", "diff"), ("castor", "add"), ("rigel", "commit")]}
    landing: list[tuple[float, str]] = []
    # (the morning before, so the chart has bars from the start: six a floor over five hours, the last in the pre-roll)
    # (the floors' half an interval apart, so no two of the morning's commits are closer than a station's step)
    for f, r in enumerate(repos):
        for i in range(6):
            landing.append((-5 * 3600 + (i + 0.25 + 0.5 * f) * 5 * 3600 / 6 + s.rand.uniform(-600, 600), r))
    landing.append((-GIT_LAPSE / 2, repos[0]))
    # (then the scene's run: a commit every 3 to 7 minutes, on either floor, so no station's steps overlap: GIT_STEPS)
    t = s.rand.uniform(60, 180)
    while t < span:
        landing.append((t, s.rand.choice(repos)))
        t += s.rand.uniform(180, 420)
    for t, r in sorted(landing):
        refactor = s.rand.random() < 0.25
        added = s.rand.randint(10, 120) if refactor else s.rand.randint(40, 400)
        removed = s.rand.randint(80, 360) if refactor else s.rand.randint(2, 60)
        s.commit(t, added, removed, r)
        for sub, (at, dur) in GIT_STEPS.items():
            if sub == "commit":
                step[sub].run(t + at, "git", sub, dur=dur, k=0.4, commit=True, repo=r)
            else:
                step[sub].run(t + at, "git", sub, dur=dur, k=0.2)
    return s


# (a commit's steps: each one's start before the commit lands, and how long it runs. Each spans two moments (a minute apart),
# since the first moment of a call is its agent stepping into its pose (`arrive` a fraction ahead) and its station starts
# working on the next, and the commit, its hook running, ends as the bar lands. Each shorter than the least gap between
# commits, 180 s, so one commit's status may start while the one before it commits, as a script run per commit would)
GIT_STEPS = {"status": (-515, 125), "diff": (-385, 125), "add": (-255, 125), "commit": (-125, 125)}


# EVERY DONUT IS A MIX (JJ: "All the doughnuts have just one partition, like the whole donut is the same colour ... It is hard
# to understand the purpose of the donut if we only show one color per donut."): a first cut gave each station one pace, so
# each donut was one band's colour. A station's runs are never one length: a test command is mostly a file's quick run with
# the whole suite now and then, a sync mostly a no-op with one cold install. A donut's slices are its SECONDS in each band
# (src/server/runs.ts runsOf), so a mix shows only when its bands are near each other in seconds: twenty runs under a second
# beside one of five minutes are a sliver. Each station's mix, as (how many, shortest s, longest s), sized so every band
# it names is a slice to see.
RUNS_MIX = {
    # a dependency sync: a cold install over ten minutes, a warm one of a few minutes, a no-op that only checks the lock
    ("uv", "sync"): [(1, 615, 640), (1, 120, 150), (2, 25, 45)],
    # the test suite: mostly one file's tests in half a minute, the whole suite a few times, a watch-mode rerun in seconds
    ("npm", "test"): [(6, 25, 50), (2, 130, 220), (9, 3, 9)],
    # pytest: one module in seconds most of the time, the package in half a minute, the slow tier once
    ("pytest", None): [(26, 3, 9), (9, 20, 45), (1, 70, 110)],
    # a typecheck: a warm incremental check in a few seconds, a cold one over ten, a no-change check under one
    ("tsc", None): [(28, 3, 9), (6, 11, 18), (22, 0.5, 0.95)],
    # a lint: under a second on the files changed, a few seconds on the whole tree
    ("ruff", "check"): [(140, 0.3, 0.9), (12, 1.5, 3.5)],
}
# a file read: most under a second, a big file a few seconds (each read's share of the two, so a file's donut has both)
READ_MIX = [(3, 0.3, 0.8), (1, 1.5, 3.5)]
# a `git status` before the work begins, shortest s and longest s: under a second, beside the breaks' one second each
GIT_STATUS_QUICK = (0.3, 0.9)


def runs():
    """6: how long the calls run (overlay 6, five bands green to red, JJ: "Yeah, I like five"). Each station a mix of
    its own (RUNS_MIX), so every donut has slices, and between them the five bands: reads and a lint mostly under a second,
    a typecheck mostly a few seconds, the tests from seconds to minutes, and a dependency sync from a no-op to over ten
    minutes. The runs are the history's (the layer reads a week, and a run counts once it has ended), every agent still at
    its station when the scene opens."""
    cb, tni = (lambda rel: path("command-bridge", rel)), (lambda rel: path("tokens-not-included", rel))
    s = Scene("overlay-runs", "Each station a mix of quick and slow runs, from reads under a second to a sync over ten minutes.", 25,
              ["command-bridge", "tokens-not-included"], seed=16)
    syncer, suite, tester, checker, linter = (s.agent(n, used=60_000) for n in ("dexter", "vega", "sirius", "orion", "capella"))
    readers = [s.agent(n, used=50_000) for n in ("magnus", "atlas", "kepler")]

    def mixed(a, cmd, sub, start=-HISTORY_S + 20, until=-40.0):
        """`a`'s runs of one command, its mix shuffled and laid one after another from `start`, the time left over shared out
        between them, the last ending by `until`."""
        durs = [round(s.rand.uniform(lo, hi), 1) for n, lo, hi in RUNS_MIX[(cmd, sub)] for _ in range(n)]
        s.rand.shuffle(durs)
        spare = until - start - sum(durs)
        assert spare > 0, f"{cmd}: its mix runs {sum(durs):.0f} s, longer than the history has"
        t = start
        for dur in durs:
            t += spare / len(durs) * s.rand.uniform(0.6, 1.0)
            a.run(t, cmd, sub, dur=dur, k=0.3)
            t += dur

    def reads(a, files, every, start, until):
        """`a` reading `files` in turn, a read every `every` s (jittered), each a quick one or a big file's (READ_MIX)."""
        pool = [(lo, hi) for n, lo, hi in READ_MIX for _ in range(n)]
        t, i = start + s.rand.uniform(0, every), 0
        while t < until:
            lo, hi = pool[i % len(pool)]
            a.read(t, files[(i // len(pool) + i) % len(files)], dur=round(s.rand.uniform(lo, hi), 1), k=0.3)
            t += every * s.rand.uniform(0.6, 1.4)
            i += 1

    # (each looked at the tree before it began, a quick `git status` on a clean one: its break in the pre-roll (Scene.breaks)
    # is a `git status` of a second, and with only those the commands floor's git donut would be the one of a single colour)
    for i, a in enumerate(s.working):
        a.run(-HISTORY_S - 50 + 5 * i, "git", "status", dur=round(s.rand.uniform(*GIT_STATUS_QUICK), 1), k=0.05)
    for a, (cmd, sub) in zip((syncer, suite, tester, checker, linter), RUNS_MIX):
        mixed(a, cmd, sub)
    # (each reader's files, the one it stands at in the scene among them, so that station is a mix from second 0 too)
    theirs = [[cb(f) for f in FILES["command-bridge"][:3]],
              [tni(f) for f in FILES["tokens-not-included"][:3]] + [tni(FILES["tokens-not-included"][7])],
              [tni(f) for f in FILES["tokens-not-included"][3:6]] + [tni(FILES["tokens-not-included"][6])]]
    for a, files in zip(readers, theirs):
        reads(a, files, every=7, start=-HISTORY_S + 30, until=0.0)
    # (at their stations from second 0, each with one more call begun before it: the sync and the suite still running
    # through the scene, so their stations are in the building from the first moment, the world furnishing a command only
    # while it is touched or stood at; the rest ending inside the scene, each in a band its station already has)
    syncer.run(-14, "uv", "sync", dur=700, k=0.4)
    suite.run(-30, "npm", "test", dur=240, k=0.3)
    tester.run(-8, "pytest", None, dur=30, k=0.3)
    checker.run(-5, "tsc", None, dur=6, k=0.3)
    linter.run(-3, "ruff", "check", dur=0.6, k=0.3)
    for a, st in zip(readers, [cb("README.md"), tni(FILES["tokens-not-included"][7]), tni(FILES["tokens-not-included"][6])]):
        reads(a, [st], every=6, start=1, until=s.length)
    day_commits(s, "command-bridge")
    return s


SCENES = {f.__name__: f for f in (busy, usual, heat, power, runs, git)}


def measurer(tmp):
    """scripts/scene_clocks_cli.ts as one node script in `tmp`: which clocks clash in a scene, read through the transform."""
    out = Path(tmp) / "scene-clocks.mjs"
    subprocess.run([*esbuild(REPO), str(REPO / "scripts" / "scene_clocks_cli.ts"), "--bundle", "--platform=node", "--format=esm",
                    f"--outfile={out}", "--log-level=warning"], check=True, cwd=REPO)
    return out


def clashes(cli, name):
    """The scene's clock clashes, as scene_clocks.ts reads its written fixture."""
    r = subprocess.run(["node", str(cli), name], capture_output=True, text=True, check=True, cwd=REPO)
    return json.loads(r.stdout)[name]


def settle(make, cli):
    """WRITE THE SCENE UNTIL NO TWO CLOCKS CLASH (scripts/scene_clocks.ts: no two held alike, no two running in step):
    measured through the transform, never estimated, since a stay's clock hangs on its agent's walk back. A climb: each
    write tries one move on one clash, picked by settle's own seeded draw, and keeps it only when no more clashes follow.
    The move is on one of the pair that can move (a station with nobody at it, a job's clock, or an agent with no room for
    a break can't be): its break another candidate, a draw away; or, for two running clocks first in step inside the
    scene, its calls there nudged later (Scene.nudge), NUDGES times before its break moves instead, since the two may have
    begun in the pre-roll. Moving every clash's lane at once, and always the later lane, both cycled in busy's twenty
    clocks. The same scene settles the same way, so its bytes stay its own. Stops clean, with no move left, or after
    SETTLE_ROUNDS writes, the scene then written as it stood, and returns what still clashes."""
    pick = random.Random(SETTLE_SEED)

    def write(ch, nu):
        s = make()
        s.choices, s.nudges = dict(ch), dict(nu)
        s.write(say=False)
        return s

    choices, nudges = {}, {}
    s = write(choices, nudges)
    if s.every != 1:
        return s, []
    left, n = clashes(cli, s.name), 1
    while left and n < SETTLE_ROUNDS:
        order = [a.lane for a in s.agents]
        nudgeable = lambda l, c: c["kind"] == "step" and c["at"] >= 0 and nudges.get(l, 0) < NUDGES * NUDGE_S - 1e-9
        moves = [(l, c) for c in left for side in c["lanes"] for l in side if l in order and (s.movable.get(l, 0) > 1 or nudgeable(l, c))]
        if not moves:
            break
        lane, c = pick.choice(moves)
        ch, nu = dict(choices), dict(nudges)
        if nudgeable(lane, c):
            nu[lane] = round(nu.get(lane, 0) + NUDGE_S, 3)
        else:
            ch[lane] = ch.get(lane, 0) + pick.randint(1, s.movable[lane] - 1)
        tried = write(ch, nu)
        now, n = clashes(cli, tried.name), n + 1
        if len(now) <= len(left):
            s, left, choices, nudges = tried, now, ch, nu
    # (the last write may be a move not kept: the scene as it stood, written again)
    s = write(choices, nudges)
    s.rounds, s.unsettled = n, len(left)
    return s, left


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        cli = measurer(tmp)
        bad = 0
        for name in sys.argv[1:] or SCENES:
            s, left = settle(SCENES[name], cli)
            s.say()
            for c in left:
                bad += 1
                who = " / ".join(",".join(f"{l}({s.movable.get(l, 0)})" for l in side) or "nobody" for side in c["lanes"])
                print(f"  {name}: {c['kind']} clash at {c['at']} s, {c['keys'][0]} and {c['keys'][1]} at {c['reading']} s: {who}", file=sys.stderr)
    sys.exit(1 if bad else 0)
