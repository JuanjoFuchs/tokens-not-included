"""THE E2E'S TIMING CHECKS, JUDGED FROM THE PAGE'S OWN FRAMES ("a reply and new work
don't start a chase" slept a fixed 4 s against a 4.8 s meeting minimum, and "radio goes to its ear within a second" failed
at 1.0 s on the bound: each read the page at a poll, so a late poll moved the answer). The page records every frame
(`RECORDER`, a requestAnimationFrame loop stamping Date.now(), the machine's clock that Python's time.time() also reads),
and these pure functions judge the record: a poll's lateness can't move a frame's own stamp.

A sample: {"t": ms since the epoch, "n": worlds drawn so far, "w": {lane: {"meet", "walking", "x", "radio", "drawn",
"place", "goal"}}}, `goal` its walk's {"x", "floor"} or None, `place` the station the page's own model has it at, `n` how
many worlds the page had drawn by that frame (the set-off check counts in those: stale_worlds, frames_to_move).
"""

# (in the page: every frame's workers, stamped, while `window.__rec.on`; `window.__rec.s` the samples. The worlds drawn
# are counted on every frame, recording or not, by the world the page says it drew last: a new one is a new object)
RECORDER = """(() => { const r = window.__rec = { on: false, s: [], n: 0, last: null };
  const tick = () => { if (window.__tniWorld !== r.last) { r.last = window.__tniWorld; r.n++; }
    if (r.on && window.__tni) r.s.push({ t: Date.now(), n: r.n, w: Object.fromEntries(window.__tni.snapshot().workers
    .map((x) => [x.lane, { meet: x.meet, walking: x.walking, x: x.x, radio: x.radio, drawn: x.drawn, place: x.place,
                           goal: x.goal ? { x: x.goal.x, floor: x.goal.floor } : null }])) });
    requestAnimationFrame(tick); };
  requestAnimationFrame(tick); })();"""


def first_at(samples, t0_ms, pred):
    """Milliseconds from `t0_ms` to the first frame at or after it whose workers satisfy `pred`, or None if none did. A
    frame the lane is not drawn in does not satisfy it (`holds`)."""
    for s in samples:
        if s["t"] >= t0_ms and holds(pred, Workers(s["w"])):
            return s["t"] - t0_ms
    return None


class NotDrawn(KeyError):
    """A lane the page has not drawn (yet): the one missing key that is no fault of the check that reads it."""


class Workers(dict):
    """The page's workers by lane. A lane not among them raises NotDrawn, its own error, so a wait can tell "not drawn
    yet" from a wrong key inside a worker that is there, which stays a plain KeyError and a fault."""
    def __missing__(self, lane):
        raise NotDrawn(lane)


def holds(pred, workers):
    """Whether `pred` holds of `workers` (a Workers), A LANE THE PAGE HAS NOT DRAWN YET COUNTING AS NOT YET: the page
    draws an agent only once its own art has loaded, so on a slow machine three workers are up while a fourth is still to
    come, and a wait that read `w["vega"]` then ended the whole run on a KeyError instead of waiting (four runs of five on
    a cloud machine). Only that: any other error, a wrong key inside a worker among them, is the check's own and is raised."""
    try:
        return bool(pred(workers))
    except NotDrawn:
        return False


def _knew(after, lane, key):
    """The index of the first frame of `after` whose model has `lane` at `key`, or None. A frame the lane is not drawn in
    does not have it."""
    return next((i for i, s in enumerate(after) if lane in s["w"] and s["w"][lane].get("place") == key), None)


def stale_worlds(samples, t0_ms, lane, key):
    """A SET-OFF COUNTED IN WORK, NOT TIME, FIRST HALF: how many worlds the page drew after `t0_ms` (when /world first
    named the new station) before the one whose model has `lane` at `key`. The server pushes the world when it changes,
    so a world made after the change has it; one already on its way when the change was seen may not, and that is all
    the page may draw without it. The world showing at `t0_ms` is not one drawn after it. None if no frame ever had it
    there: nothing to count against."""
    after = [s for s in samples if s["t"] >= t0_ms]
    knew = _knew(after, lane, key)
    if knew is None:
        return None
    before = [s for s in samples if s["t"] < t0_ms]
    n0 = before[-1]["n"] if before else after[0]["n"]
    return max(0, after[knew]["n"] - n0 - 1)


def frames_to_move(samples, t0_ms, lane, key, goes):
    """...SECOND HALF: the frames from the first whose model has `lane` at `key` to the first whose walk `goes` there, from
    `t0_ms`. 0: the take that put it on the model set it walking, the promise (the walk begins in that take, so no frame
    can show the one without the other). Under 0: it walked there before its model had the place, an order the page never
    makes, so it is counted as it is and fails the promise too, never read as 0. None if either was never seen."""
    after = [s for s in samples if s["t"] >= t0_ms]
    knew = _knew(after, lane, key)
    moved = next((i for i, s in enumerate(after) if holds(goes, Workers(s["w"]))), None)
    return None if knew is None or moved is None else moved - knew


def setoff_split(samples, t0_ms, lane, key, goes):
    """A SET-OFF'S TIME IN ITS TWO PARTS, for the line every run prints (the counts hold the check; the ms say how near a
    busy machine came): from `t0_ms`, (ms until the page's own model has `lane` at `key`, ms from then until the first
    frame whose walk `goes` there). The first is the page learning of it, the second the page acting on what it knows.
    None for a part never seen."""
    knows = first_at(samples, t0_ms, lambda w: w[lane].get("place") == key)
    moves = first_at(samples, t0_ms, goes)
    return knows, (None if knows is None or moves is None else moves - knows)


def no_chase(samples, host, walker, start_ms, landed_ms, moved=2):
    """A reply and new work start no chase: from `start_ms` (the reply sent) for as long as the meeting holds (`walker` at
    side 0, `host` at side 1), neither walks and neither moves `moved` px from where it stood at `start_ms`. Judged only if
    the meeting still held on some frame at or after `landed_ms` (both the reply and the host's new call in the world):
    else the record never saw what the check is about. Returns (ok, why)."""
    window = [s for s in samples if s["t"] >= start_ms]
    if not window:
        return False, "no frame after the reply"
    x0 = {lane: window[0]["w"][lane]["x"] for lane in (host, walker)}
    held = [s for s in window if s["w"][walker]["meet"] == 0 and s["w"][host]["meet"] == 1]
    if not any(s["t"] >= landed_ms for s in held):
        return False, "unjudged: the meeting had ended before the reply and the new work were in the world"
    for s in held:
        for lane in (host, walker):
            a = s["w"][lane]
            if a["walking"] or abs(a["x"] - x0[lane]) >= moved:
                return False, f"{lane} {'walking' if a['walking'] else 'moved'} at +{s['t'] - start_ms} ms, in the meeting"
    return True, f"{len(held)} frames in the meeting, none moving"
