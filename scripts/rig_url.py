"""THE PAGE A CHECK DRIVES IS A RIG'S, NEVER THE LIVE ONE (8790). A check that needs "a server from this checkout" read 8790 by
default, so the server it was run against was often one started by hand from the main checkout on 8790, beside the live
gatherer's agents port: a check then drove the live page, and a server started from a rebuilt main checkout asks the live
gatherer to leave (src/server/replace.ts). A rig server runs on ports of its own (`--port`, TNI_AGENTS_PORT) with a state of
its own (TNI_AGENT_STATE); its URL is required, and the live port refused, before anything is opened."""
import re
import sys

LIVE_PORT = 8790


def rig_url(url):
    """`url` with a trailing slash; with none given, or the live server's port, says why and exits 2."""
    if not url or re.search(rf":{LIVE_PORT}(/|$)", url):
        print(f"a rig server's URL is required, never the live server ({LIVE_PORT}): start one from this checkout on ports of its own "
              "(node dist/main.js --port <p>, with TNI_AGENTS_PORT and TNI_AGENT_STATE of its own)", file=sys.stderr)
        sys.exit(2)
    return url if url.endswith("/") else url + "/"
