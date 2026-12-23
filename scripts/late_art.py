"""A RUNNING COLONY WITH ONE ART FILE HELD BACK: a relay in front of a server, for the load-order checks.

    python scripts/late_art.py --upstream http://127.0.0.1:8790 --port 8789 --hold art/prop-bunk.webp --hold-s 35

Open http://127.0.0.1:<port>/ and the page loads as from the server itself, except that each `--hold` path answers
`--hold-s` seconds late (or never arrives, `--fail`: a 503). A page must still draw that art once it comes; one that gave
the file up for good draws the building without it for as long as it stays open.

`--web <folder>` serves the page's own files (index.html, app.js and its map) from another build's `web` folder, so a fix
to the page is seen against the same running server without rebuilding it.

The relay only reads the server: a page behind it posts its frames here, and they are answered and dropped, so the
server's record of what its own pages showed stays its own. It binds 127.0.0.1, as the server does.
"""
from __future__ import annotations

import argparse
import http.client
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

PAGE_FILES = {"/": "index.html", "/index.html": "index.html", "/app.js": "app.js", "/app.js.map": "app.js.map"}
TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".map": "application/json"}
HOP = {"connection", "keep-alive", "transfer-encoding", "content-length"}


def held(path: str, holds: list[str]) -> bool:
    """Whether `path` (a request's path, no query) is one of the held files."""
    return path.lstrip("/") in {h.lstrip("/") for h in holds}


def make_handler(upstream: str, holds: list[str], hold_s: float, fail: bool, web: Path | None, sleep=time.sleep):
    up = urlsplit(upstream)

    class Relay(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *_):  # (quiet: the held requests are the only news, printed below)
            pass

        def _plain(self, status: int, body: bytes = b"", ctype: str = "text/plain"):
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self):
            # a page's frames stop here
            self.rfile.read(int(self.headers.get("Content-Length") or 0))
            self._plain(204)

        def do_GET(self):
            path = urlsplit(self.path).path
            if held(path, holds):
                print(f"held {path} {'(failed)' if fail else f'{hold_s:g} s'}", file=sys.stderr, flush=True)
                if fail:
                    self._plain(503)
                    return
                sleep(hold_s)
            if web is not None and path in PAGE_FILES:
                f = web / PAGE_FILES[path]
                self._plain(200, f.read_bytes(), TYPES.get(f.suffix, "application/octet-stream"))
                return
            conn = http.client.HTTPConnection(up.hostname, up.port, timeout=120)
            try:
                conn.request("GET", self.path, headers={"Accept": self.headers.get("Accept", "*/*")})
                r = conn.getresponse()
                self.send_response(r.status)
                for k, v in r.getheaders():
                    if k.lower() not in HOP:
                        self.send_header(k, v)
                # (a stream has no length: its bytes go on as they come, the connection closing at its end)
                self.send_header("Connection", "close")
                self.end_headers()
                self.close_connection = True
                while True:
                    chunk = r.read1(65536)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    self.wfile.flush()
            except (BrokenPipeError, ConnectionError, TimeoutError):
                pass
            finally:
                conn.close()

    return Relay


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--upstream", required=True, help="the running server, e.g. http://127.0.0.1:8790")
    ap.add_argument("--port", type=int, required=True)
    ap.add_argument("--hold", action="append", default=[], help="a path to answer late, e.g. art/prop-bunk.webp (repeatable)")
    ap.add_argument("--hold-s", type=float, default=35.0)
    ap.add_argument("--fail", action="store_true", help="answer each held path 503 instead of late")
    ap.add_argument("--web", type=Path, default=None, help="another build's web folder, for the page's own files")
    a = ap.parse_args(argv)
    if a.web is not None and not (a.web / "app.js").is_file():
        print(f"no app.js in {a.web}", file=sys.stderr)
        return 2
    srv = ThreadingHTTPServer(("127.0.0.1", a.port), make_handler(a.upstream, a.hold, a.hold_s, a.fail, a.web))
    srv.daemon_threads = True
    print(f"http://127.0.0.1:{a.port}/ -> {a.upstream}", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
