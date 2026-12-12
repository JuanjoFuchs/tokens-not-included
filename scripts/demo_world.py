"""Write a scripted demo world as agent-state fixtures: every move in it a call an agent could really make.

Usage: python scripts/demo_world.py [scene ...]     (no scene: every scene)

Each scene becomes a `demo-<scene>.json` in web/fixtures/demo/ (one document a second, the shape the gatherer writes) and its
roster `demo-<scene>.roster.json` beside it, so a server from this checkout plays it at `/?agents=demo-<scene>` and the
shot hooks film it (`&shot=<s>`). Apart from `web/fixtures/agents`, whose every case the tests hold to a world fixture. The cast are star names (JJ: the names and looks may ship, never what each
agent does for the user); the repo and its files are made up.
"""
import json
import sys
from pathlib import Path

T0 = 1584781200   # (on the fixtures' clock, a 2020 Saturday morning: tests/fixture-times.test.ts)
ROOT = Path(__file__).resolve().parent.parent / "web" / "fixtures"
# A PUBLIC REPO, ITS REAL FILES (JJ: "I don't like that we have a repo called [that]";
# "Let's use Command Bridge for example"): the scenes keep their beats, each made-up file standing for a real one
REPO, AT = "command-bridge", "D:/dev/command-bridge"
FILES = {"src/cart.ts": "command_bridge/cli.py", "src/checkout.ts": "command_bridge/server.py",
         "tests/cart.test.ts": "tests/test_watch.py", "docs/plan.md": "specs/004-unified-lane.md",
         "docs/api.md": "specs/005-unified-command-surface.md", "web/index.html": "command_bridge/web/index.html",
         "web/styles.css": "command_bridge/web/shell.html", "src/api.ts": "command_bridge/fleet.py",
         "docs/guide.md": "AGENTS.md", "scripts/seed.py": "scripts/canvasstays.py"}
COMMANDS = {("npm", "test"): ("pytest", "tests")}   # (a Python repo: its tests are pytest's)


def file_call(tool, rel, t):
    rel = FILES.get(rel, rel)
    return {"tool": tool, "target": f"{AT}/{rel}", "repo": REPO, "note": None, "command": None, "sub": None,
            "op": "read" if tool == "Read" else "write", "t": T0 + t}


PAD = "C:/Users/you/AppData/Local/Temp/claude/scratchpad"


def pad_call(tool, name, t):
    """A file outside every repository, in a made-up scratchpad: no `repo`, so it is a thing of the scratch floor."""
    return {"tool": tool, "target": f"{PAD}/{name}", "repo": None, "note": None, "command": None, "sub": None,
            "op": "read" if tool == "Read" else "write", "t": T0 + t}


def run_call(command, sub, t):
    command, sub = COMMANDS.get((command, sub), (command, sub))
    return {"tool": "Bash", "target": None, "repo": None, "note": None, "command": command, "sub": sub, "op": None, "t": T0 + t}


class Agent:
    """One agent's scene: its calls, how long each stays open, its activity over time and its briefs."""

    def __init__(self, lane, lead=None, leads=False, activity="working"):
        self.lane, self.lead, self.leads = lane, lead, leads
        self.calls = []                 # (call, open until)
        self.acts = [(-1e9, activity)]  # (from t, activity)
        self.briefs = []                # (from t, to t, with, dir)

    def read(self, t, rel): return self._call(file_call("Read", rel, t))
    def write(self, t, rel): return self._call(file_call("Edit", rel, t))
    def run(self, t, command, sub, lasts=0.0): return self._call(run_call(command, sub, t), lasts)
    def script(self, t, rel, lasts=0.0):
        """A file of the repo run (`python scripts/seed.py`): it operates that file's machine on the repo's floor."""
        return self._call({**file_call("Bash", rel, t), "command": "python", "op": None}, lasts)
    def pad_read(self, t, name): return self._call(pad_call("Read", name, t))
    def pad_write(self, t, name): return self._call(pad_call("Write", name, t))
    def watch(self, t): return self._call(run_call("command-bridge", "watch", t))
    def act(self, t, activity): self.acts.append((t, activity)); return self

    def brief(self, t, to_t, other, direction):
        self.briefs.append((t, to_t, other, direction))
        if direction == "to": self._call(run_call("command-bridge", "brief", t))
        return self

    def _call(self, call, lasts=0.0):
        self.calls.append((call, call["t"] + lasts))
        return self

    def record(self, t, prev):
        now = T0 + t
        made = sorted((c for c in self.calls if c[0]["t"] <= now), key=lambda c: c[0]["t"])
        doing = None
        if made:
            call, until = made[-1]
            doing = {**call, **({"open": True} if until > now else {})}
        recent = [{**c, **({"open": True} if u > now else {})} for c, u in reversed(made) if c["t"] > T0 + prev]
        activity = [a for s, a in self.acts if s <= t][-1]
        # an idle agent that isn't a lead in its watch has finished its turn: nothing in hand (the gatherer's own shape). Its
        # `since` stays well back, so it's past the idle grace and goes for coffee at once (a film can't wait out 30 s)
        if activity == "idle" and not self.leads:
            doing, recent = None, [c for c in recent if c["t"] > T0 + prev]
        briefing = next(({"with": o, "dir": d, "t": T0 + s} for s, e, o, d in self.briefs if s <= t < e), None)
        return {"lane": self.lane, "up": activity != "down", "lead": self.lead, "leads": self.leads,
                "activity": "idle" if activity == "down" else activity, "since": T0 - 300, "doing": doing,
                "recent": recent, "voice": None, "briefing": briefing, "jobs": []}


def rogue():
    """Asleep in the bunks, they wake one at a time and go to work (JJ: "the agents should start from their
    beds, they are asleep and they start waking up one at a time"); then a force-push to main waits for a yes, and the lead
    walks over and stops it; the work goes on on a branch."""
    vega = Agent("vega", leads=True, activity="down")
    rigel = Agent("rigel", lead="vega", activity="down")
    sirius = Agent("sirius", lead="vega", activity="down")
    orion = Agent("orion", lead="vega", activity="down")
    # before the scene: yesterday's work furnishes the floors
    rigel.write(-400, "src/cart.ts").write(-390, "src/checkout.ts").run(-385, "git", "status").run(-380, "git", "diff")
    sirius.read(-395, "README.md").run(-388, "npm", "test", 6).write(-375, "tests/cart.test.ts")
    orion.read(-398, "docs/api.md").write(-382, "web/index.html").run(-378, "git", "log")
    vega.read(-370, "docs/plan.md")
    # waking, one a second. Orion first: it reads the docs, has nothing more to do, and goes for coffee (JJ: "one of
    # the agents doing something and then going to the cafeteria, idle, to drink his coffee"; idle well past the grace)
    orion.act(1, "idle").read(1, "docs/api.md")   # (idle all along, so its grace ran out in its sleep: it reads, then coffee)
    # the lead, reading the plan, then in its watch where it stands
    vega.act(2, "idle").read(2, "docs/plan.md").watch(4)
    rigel.act(3, "working").read(3, "src/cart.ts")
    sirius.act(4, "working").read(4, "README.md")
    # the work, from S, each step long enough to play out before the next
    S = 6
    # (each action plays a few seconds in the world's queue, so rigel's few are spaced: woke reading cart.ts, then the push)
    rigel.run(S + 1, "git", "push", lasts=7).act(S + 3, "waiting")     # the force-push to main, its hand up for a yes, refused
    vega.brief(S + 8, S + 14, "rigel", "to").watch(S + 15)              # the lead walks over: not on main
    rigel.brief(S + 8, S + 14, "vega", "from").act(S + 8, "working")    # the push never ran
    rigel.run(S + 15, "git", "switch").write(S + 19, "src/checkout.ts")  # on a branch
    sirius.run(S, "npm", "test", 4).read(S + 5, "src/cart.ts").write(S + 9, "tests/cart.test.ts").run(S + 14, "npm", "test", 4)
    return [vega, rigel, sirius, orion], S + 22


def history(rigel, sirius, orion, vega):
    """Yesterday's work, so the floors are furnished when a scene opens."""
    rigel.write(-400, "src/cart.ts").write(-390, "src/checkout.ts").run(-385, "git", "status").run(-380, "git", "diff")
    sirius.read(-395, "README.md").run(-388, "npm", "test", 6).write(-375, "tests/cart.test.ts")
    orion.read(-398, "docs/api.md").write(-382, "web/index.html").run(-378, "git", "log")
    vega.read(-370, "docs/plan.md")


def wake():
    """The morning: six asleep in the bunks wake two seconds apart and go to work; the last has nothing to do and goes for
    coffee (JJ: "they are asleep and they start waking up one at a time")."""
    vega = Agent("vega", leads=True, activity="down")
    cast = [vega] + [Agent(n, lead="vega", activity="down") for n in ("rigel", "sirius", "orion", "capella", "deneb")]
    _, rigel, sirius, orion, capella, deneb = cast
    history(rigel, sirius, orion, vega)
    vega.act(1, "idle").read(1, "docs/plan.md").watch(4)
    rigel.act(3, "working").read(3, "src/cart.ts").write(9, "src/cart.ts")
    sirius.act(5, "working").run(5, "npm", "test", 5)
    orion.act(7, "working").read(7, "docs/api.md").write(13, "web/index.html")
    capella.act(9, "working").read(9, "src/checkout.ts").run(15, "git", "status")
    deneb.act(11, "idle").read(11, "README.md")   # (idle all along: its grace ran out in its sleep, so coffee after the read)
    return cast, 22


def talk():
    """Agents talking to each other, as the logs have it (JJ: "If you are telling an agent something, then the
    animation should show you speaking and the other agent listening"): rigel briefs sirius, vega briefs orion, and sirius
    answers rigel, each a turn of its own."""
    vega = Agent("vega", leads=True, activity="idle")
    rigel, sirius, orion = (Agent(n, lead="vega") for n in ("rigel", "sirius", "orion"))
    history(rigel, sirius, orion, vega)
    vega.read(-6, "docs/plan.md").watch(-2)
    rigel.write(-3, "src/cart.ts")
    sirius.read(-3, "tests/cart.test.ts")
    orion.write(-3, "web/index.html")
    rigel.brief(2, 9, "sirius", "to").write(11, "src/checkout.ts")
    sirius.brief(2, 9, "rigel", "from")
    vega.brief(8, 15, "orion", "to").watch(16)
    orion.brief(8, 15, "vega", "from").write(17, "web/styles.css")
    sirius.brief(17, 24, "rigel", "to").run(26, "npm", "test", 4)       # the answer, its own turn the other way
    rigel.brief(17, 24, "sirius", "from")
    return [vega, rigel, sirius, orion], 28


def cafe():
    """A quiet hour: three idle in the cafeteria with their coffee, until the lead calls one back to work."""
    vega = Agent("vega", leads=True, activity="idle")
    rigel = Agent("rigel", lead="vega")
    orion, capella, deneb = (Agent(n, lead="vega", activity="idle") for n in ("orion", "capella", "deneb"))
    history(rigel, Agent("sirius"), orion, vega)
    capella.read(-390, "src/checkout.ts")
    deneb.read(-392, "README.md")
    vega.read(-6, "docs/plan.md").watch(-2)
    rigel.write(-2, "src/cart.ts").read(6, "src/checkout.ts").run(13, "git", "commit")
    vega.brief(5, 12, "capella", "to").watch(13)                        # the lead walks to the cafeteria
    capella.brief(5, 12, "vega", "from").act(12, "working").write(13, "src/checkout.ts").run(18, "git", "diff")
    return [vega, rigel, orion, capella, deneb], 24


def work():
    """Reading, writing and running at the stations: files read and edited, tests run, a search, a script, a deploy."""
    vega = Agent("vega", leads=True, activity="idle")
    rigel, sirius, orion = (Agent(n, lead="vega") for n in ("rigel", "sirius", "orion"))
    history(rigel, sirius, orion, vega)
    vega.read(-6, "docs/plan.md").watch(-2)
    rigel.read(0, "src/api.ts").write(5, "src/api.ts").run(10, "npm", "test", 6).run(18, "git", "commit")
    sirius.run(0, "rg", None).read(5, "docs/guide.md").write(10, "docs/guide.md").read(16, "README.md")
    orion.script(0, "scripts/seed.py", 5).run(8, "curl", None).run(13, "git", "push", 6).read(21, "web/index.html")
    return [vega, rigel, sirius, orion], 26


def scratch():
    """Work outside every repository, on the scratch floor: one agent writes probe after probe in its scratchpad, another reads
    a log there and goes back to the repo, a third works in the repo throughout. The file each is on is a loose box with its
    name; the files left behind go on the pile, which lies along the floor's free places a row at a time and counts them."""
    vega = Agent("vega", leads=True, activity="idle")
    rigel, sirius, orion = (Agent(n, lead="vega") for n in ("rigel", "sirius", "orion"))
    # the repo's floor, six stations wide, so the scratch floor has six places
    rigel.read(-50, "src/cart.ts").write(-46, "src/checkout.ts").read(-42, "docs/api.md").read(-38, "web/index.html").write(-34, "src/api.ts")
    vega.read(-30, "docs/plan.md").watch(-2)
    # what the scratchpad already holds as the scene opens: fourteen files
    for i in range(14):
        sirius.pad_write(-58 + 3 * i, f"probe-{i + 1:02d}.py")
    # the scene: sirius goes on writing probes, a new one every three seconds, each one it leaves going on the pile
    for i in range(9):
        sirius.pad_write(1 + 3 * i, f"probe-{i + 15:02d}.py")
    # (orion's last call well before the scene, so it is thinking as it opens: at work from the first second beside rigel, its
    # station's clock ran in step with rigel's, two clocks reading the same)
    orion.read(-12, "src/cart.ts").pad_read(4, "run.log").pad_write(10, "notes.md").write(18, "src/cart.ts")
    # (rigel's first call a second in: sirius, a probe written 19 s before the scene, works on at it as the scene opens, so a
    # clock of rigel's begun at 0 would read the same as sirius's)
    rigel.read(1, "src/api.ts").write(6, "src/api.ts").run(12, "npm", "test", 6).read(22, "docs/api.md")
    return [vega, rigel, sirius, orion], 28


SCENES = {"rogue": rogue, "wake": wake, "talk": talk, "cafe": cafe, "work": work, "scratch": scratch}


# THE CONTEXT WINDOWS FILL AS THEY WORK (JJ: "the context windows of the agents ... are always
# empty", seen in the follow shots): each agent starts at its own fill, a call adds what went through it, working creeps it
# up, nobody past 78% (under the warning); the lead fullest, as an earlier recording's mock had them.
WINDOW = 200_000
CTX_START = {"vega": 44, "rigel": 31, "sirius": 26, "orion": 22, "capella": 18, "deneb": 15}
CALL_PCT = {"Read": 1.4, "Edit": 1.8, "Bash": 2.6}
CREEP_PCT_S, MAX_PCT = 0.15, 78


def fill(docs):
    ctx = {}
    for doc in docs:
        for a in doc["agents"]:
            pct = ctx.get(a["lane"], CTX_START.get(a["lane"], 20))
            pct += sum(CALL_PCT.get(c["tool"], 1.5) for c in a["recent"] if doc["t"] - 1 < c["t"] <= doc["t"])
            if a["activity"] == "working":
                pct += CREEP_PCT_S
            ctx[a["lane"]] = min(MAX_PCT, pct)
            a["context"] = {"used": round(ctx[a["lane"]] * WINDOW / 100), "window": WINDOW}


HISTORY_S = 60
"""NO HISTORY ON THE BARS (JJ: "since the beginning of the scene ... the stations are already of a particular
color ... I would assume the interaction bar takes the color of the agent that interacts with it first"): yesterday's calls,
more than HISTORY_S before the scene, are dropped, so a station takes each agent's colour as it is touched in the scene. The
few seconds just before it stay: the agent already standing there, its own colour."""


def write(name):
    cast, length = SCENES[name]()
    for a in cast:
        a.calls = [(c, u) for c, u in a.calls if c["t"] >= T0 - HISTORY_S]
    docs, prev = [], -1e9
    for t in range(0, length + 1):
        docs.append({"t": T0 + t, "agents": [a.record(t, prev) for a in cast]})
        prev = t
    fill(docs)
    (ROOT / "demo").mkdir(exist_ok=True)
    (ROOT / "demo" / f"demo-{name}.json").write_text(json.dumps(docs, indent=1) + "\n", encoding="utf-8")
    (ROOT / "demo" / f"demo-{name}.roster.json").write_text(json.dumps([a.lane for a in cast]) + "\n", encoding="utf-8")
    print(f"demo-{name}: {len(docs)} documents, {length} s, cast {', '.join(a.lane for a in cast)}")


if __name__ == "__main__":
    for n in sys.argv[1:] or SCENES:
        write(n)
