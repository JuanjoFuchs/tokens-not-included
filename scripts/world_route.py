"""A page rig's world, handed to the page by the browser (Playwright's page.route), as the live page now reads it.

The live page reads its world from /world/stream, pushed (src/server/push.ts), never from /world: a rig that routed only
**/world drew nobody, since that glob doesn't match the stream and the page read the rig server's own. `route_world`
answers both: /world as before, and /world/stream with one event as TNI's server writes it (push.ts worldEvent) and a
short `retry`, so the page's EventSource opens again soon after the answer ends and takes the rig's world as it is then;
a rig that changes its world mid-run is seen within RETRY_MS, as the poll saw it.
"""
import json
import time

RETRY_MS = 150


def world_event(now, world):
    """One /world/stream event as TNI's server writes it (src/server/push.ts worldEvent), after the retry line."""
    compact = lambda v: json.dumps(v, separators=(",", ":"))
    return f"retry: {RETRY_MS}\n" + 'data: {"now":' + compact(now) + ',"world":' + compact(world) + "}\n\n"


def route_world(page, world_now):
    """Hand `page` the world `world_now()` returns at each ask: on /world, and on /world/stream as one event, its time now."""
    page.route("**/world", lambda r: r.fulfill(json=world_now()))
    page.route("**/world/stream", lambda r: r.fulfill(status=200, content_type="text/event-stream",
                                                     body=world_event(time.time(), world_now())))
