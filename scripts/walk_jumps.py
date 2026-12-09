"""AC11's jump rule (spec 002): which frame-to-frame moves of a drawn sprite are larger than one walking step.

Each frame is agents_check's sample: `t` (ms), `order` (the floors on the page) and `w`, each sprite as drawn: lane `l`, its
floor `on`, `dl` against the ladder, `df` against its own floor line, `wx` and `wb` its place in the building, and `moved`,
the page's own report of how far it walked that frame (colony.ts: 0 unless it walked). Pure, so
tests/agents-check-jumps.test.ts holds it to frames written by hand. Returns (lane, from floor, to floor, from dl, to dl) for
each jump.
"""
import math

LADDER = 3    # within this of the ladder's line, a sprite is at the ladder
SLACK = 4     # units of drawing slack (a quad's centre against a walked point)
RUN = 1020    # colony.ts: the page's run, world units a second
HURRY = 4     # layout.ts walkPace: a walk the world timed goes up to four times the run


def jumps(frames: list) -> list:
    """A MOVE THE PAGE DIDN'T WALK IS A JUMP (a reading of the deploy list's step 7): the sprite's
    move between two frames is held to how far the page says it walked in the second (`moved`), not to a pace and the
    frame's length, which read a stale 680 a second where the page runs 1,020 and a hurried walk four times that, and let a
    teleport hide in a long frame. On one floor (or one gone from under it), the move against its own floor: at most
    `moved`, times 1.5 for a move measured along both axes, plus slack. Across floors, which is only ever on the ladder: the
    last frame at the ladder, and the new one at most `moved` from it (a step left over at the climb's corner carries on
    into the new floor's leg in the same frame, colony.ts).
    ...AND NEITHER HOLE LEFT: across floors the whole move counts, by the sprite's place in the
    building (`wx`, `wb`), not dl alone, which let a sprite go ladder to ladder several floors apart unwalked; and `moved` is
    the page's word, so it is held to the most a walk can be, four times the run for the frame's own length, which a
    teleport in the walk code itself would pass."""
    out, prev = [], {}
    for f in frames:
        for x in f["w"]:
            q = prev.get(x["l"])
            if q:
                t0, a = q
                dt = max((f["t"] - t0) / 1000, 0)
                step = min(x.get("moved", 0) or 0, HURRY * RUN * dt * 1.5 + SLACK)
                if x["on"] == a["on"] or a["on"] not in f["order"]:
                    far = abs(x["dl"] - a["dl"]) + abs(x["df"] - a["df"]) > step * 1.5 + SLACK
                else:
                    far = abs(a["dl"]) >= LADDER or math.hypot(x["wx"] - a["wx"], x["wb"] - a["wb"]) > step + SLACK
                if far:
                    out.append((x["l"], a["on"], x["on"], round(a["dl"]), round(x["dl"])))
            prev[x["l"]] = (f["t"], x)
    return out
