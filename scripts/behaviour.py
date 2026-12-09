"""Judge the page over time, read-only: samples it four times a second and counts the behaviours JJ reported.
- trip: an agent's floor -> cafeteria -> floor, each one reported with its timing:
    walk_s (leaving to reaching the coffee), stay_s (leaving to being sent back: what `toModel` times), back_s (the walk back)
- coffee dash: a working agent leaving and coming back: it left under IDLE_GRACE_S of idle behind it (`early`). /state
  carries Command Bridge's word, so an agent it called idle for the whole grace had a real break, however short the
  stay, with the work that ended it already running when it's sent back. How long
  it stayed proves nothing, which is why a trip is judged by the idle behind it (`idle_s_before`; null: none seen working
  in this run, so nothing says it left early). A trip to or from a meeting isn't a dash: the meeting sent it there.
- chase: in one meeting, an agent walks again after it had stopped, its goal moves, or the one being briefed walks at all
- relayouts: the floors changed, which puts everyone back where they stand
Exits 1 on any dash or chase, so a planted one fails.

Usage: python scripts/behaviour.py <seconds> [--url http://127.0.0.1:8790/] [--grace <s>, the build's IDLE_GRACE_S]
"""
import json
import sys
import time

from playwright.sync_api import sync_playwright

from browser_low import launch_browser

seconds = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 300
url = sys.argv[sys.argv.index("--url") + 1] if "--url" in sys.argv else "http://127.0.0.1:8790/"
STEP_S, STATE_EVERY_S = 0.25, 1
IDLE_GRACE_S = float(sys.argv[sys.argv.index("--grace") + 1]) if "--grace" in sys.argv else 30   # src/web/model.ts
SLACK_S = 2                                         # /state is polled once a second, here and by the page, and they aren't in step
MEET_AFTER_S = 5                                     # walking back from a meeting is still the meeting's
WORK = lambda floor: floor not in ("cafe", "sleep", None)
trips, chases, meetings, walked, ticks, relayouts, last_order, last_busy = [], [], set(), {}, 0, 0, None, {}
STATE = "() => fetch('./state', { cache: 'no-store' }).then((r) => r.json()).then((s) => (s.workers || []).map((w) => [w.name || w.id.slice(0, 6), w.status]))"


def finish(lane, trip, now):
    """The agent is on a floor again, or has left for its bed: what kind of trip was that?"""
    if trip["back_at"] is None or trip["reached"] is None:
        return
    stay = trip["back_at"] - trip["left"]
    busy = trip["busy"]
    why = "meeting" if trip["meet"] else "early" if busy is not None and trip["left"] - busy < IDLE_GRACE_S - SLACK_S else None
    trips.append({"lane": lane, "walk_s": round(trip["reached"] - trip["left"], 1), "stay_s": round(stay, 1), "back_s": round(now - trip["back_at"], 1),
                  "idle_s_before": None if busy is None else round(trip["left"] - busy, 1), "why": why})


with sync_playwright() as p:
    b = launch_browser(p)
    try:
        pg = b.new_page(viewport={"width": 480, "height": 270})
        pg.goto(url.rstrip("/") + "/?frames=0")
        pg.wait_for_function("() => window.__tni && window.__tni.snapshot().workers.length > 0", timeout=60000)
        state = {}
        start, polled = time.time(), 0
        while time.time() - start < seconds:
            now = time.time()
            snap = pg.evaluate("() => window.__tni ? window.__tni.snapshot() : null")   # null: a new build reloading it
            if snap is None:
                time.sleep(STEP_S)
                continue
            if now - polled >= STATE_EVERY_S:
                polled = now
                for lane, status in pg.evaluate(STATE):
                    if status not in ("idle", "off"):
                        last_busy[lane] = now
            order = snap["order"]
            if last_order is not None and order != last_order:
                relayouts += 1
                for s in state.values():     # world x moved with the building: that's no new goal
                    s["meet_goal"] = None
            last_order = order
            ticks += 1
            for w in snap["workers"]:
                s = state.setdefault(w["lane"], {"goal": None, "trip": None, "stopped": False, "was_meet": None, "meet_goal": None, "met": 0})
                if w["meet"] is not None:
                    s["met"] = now
                walked[w["lane"]] = walked.get(w["lane"], 0) + (1 if w["walking"] else 0)
                raw = w["goal"] or {}
                goal = order[raw["floor"]] if raw.get("floor") is not None and raw["floor"] < len(order) else None
                t = s["trip"]
                if t and t["reached"] is None and goal == "cafe" and not w["walking"]:
                    t["reached"] = now
                if t and t["back_at"] is not None and not w["walking"]:
                    finish(w["lane"], t, now)
                    s["trip"] = t = None
                if goal is not None and goal != s["goal"]:
                    if goal == "cafe" and WORK(s["goal"]):
                        s["trip"] = {"left": now, "reached": None, "back_at": None, "busy": last_busy.get(w["lane"]), "meet": now - s["met"] < MEET_AFTER_S}
                    elif t and s["goal"] == "cafe" and WORK(goal):
                        t.update(back_at=now, reached=t["reached"] or now, meet=t["meet"] or now - s["met"] < MEET_AFTER_S)
                    elif t and t["back_at"] is None and goal == "sleep":
                        s["trip"] = None     # it stopped for the night: that was no trip back to work
                    s["goal"] = goal
                m = w["meet"]
                if m != s["was_meet"]:
                    s.update(stopped=False, was_meet=m, meet_goal=None)
                    if m is not None:
                        meetings.add((w["lane"], round(now)))
                if m is not None:
                    spot = (round(raw.get("x", 0)), goal)
                    s["meet_goal"] = s["meet_goal"] or spot
                    if m == 0 and spot != s["meet_goal"]:
                        chases.append((w["lane"], "goal moved", round(now - start)))
                        s["meet_goal"] = spot
                    if not w["walking"]:
                        s["stopped"] = True
                    elif s["stopped"] or m == 1:
                        chases.append((w["lane"], "host" if m == 1 else "sender", round(now - start)))
            time.sleep(max(0, STEP_S - (time.time() - now)))
        for lane, s in state.items():        # sent back and still walking when the time ran out: that trip is over too
            if s["trip"]:
                finish(lane, s["trip"], time.time())
    finally:
        b.close()
busiest = sorted(walked.items(), key=lambda kv: -kv[1])[:3]
dashes = [t for t in trips if t["why"] == "early"]
on_coffee = sum(1 for s in state.values() if s["trip"] and s["trip"]["back_at"] is None)
print(json.dumps({"seconds": seconds, "agents": len(state), "meeting_starts": len(meetings), "trips": trips, "coffee_dashes": len(dashes), "still_on_coffee": on_coffee, "chases": chases[:20], "chase_samples": len(chases),
                  "relayouts": relayouts, "most_walking_pct": {k: round(100 * v / max(1, ticks)) for k, v in busiest}}))
sys.exit(1 if dashes or chases else 0)
