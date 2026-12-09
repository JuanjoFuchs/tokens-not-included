"""Where a browser check aims before it zooms: the page zooms about the pointer (colony.ts zoomAt), so a zoom aimed at a
fixed spot on the screen lands wherever the camera happens to be, and a check whose agents are elsewhere has nothing to
measure. Aiming at the agents it measures keeps the zoom on them whatever the camera does.

No browser here: the caller reads the page's drawn agents (window.__tni.drawnDebug()) and moves the pointer.

And how many frames a sprite was drawn in while it moved: a check that counted requestAnimationFrame callbacks in a fixed
window counted how fast the browser ran (a lowered headless browser gave about 2 a second, and the walk check failed with
its tint on the walker in every frame); the frames that drew the walker somewhere new are the work the page did."""


def drawn_steps(samples: list) -> int:
    """How many times the sprite was drawn somewhere new: samples are each frame's [x, y, ...] (None where it wasn't
    drawn), and a sample at the same place as the one before is the same drawing, not a step of the walk."""
    steps, last = 0, None
    for s in samples:
        if s is None:
            continue
        here = (round(s[0], 1), round(s[1], 1))
        if last is not None and here != last:
            steps += 1
        last = here
    return steps


def aim_point(drawn: list[dict], lanes, w: float, h: float) -> tuple[float, float]:
    """The screen point to zoom about: one of the given lanes' agents drawn on screen, the middle one by height (so agents
    spread over several floors aim at a floor that has them, and at an agent on it, never at the empty floor between
    two); the screen's centre when none of them is on screen."""
    on = sorted((o for o in drawn if o.get("inScene") and o.get("visible") and o.get("lane") in lanes
                 and 0 <= o["x"] <= w and 0 <= o["y"] <= h), key=lambda o: (o["y"], o["x"]))
    if not on:
        return w / 2, h / 2
    mid = on[len(on) // 2]
    return mid["x"], mid["y"]
