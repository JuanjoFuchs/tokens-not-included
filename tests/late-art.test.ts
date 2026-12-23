// A RUNNING COLONY WITH ONE ART FILE HELD BACK (scripts/late_art.py): the relay the load-order checks open a page
// through, to see what it draws when a sheet comes late or not at all. Checked here against a stand-in server in the same
// Python process: a held path waits its hold and a path beside it does not, a failed one is a 503 the server never
// hears of, a page's posted frames stop at the relay, and `--web` serves the page's own files from another folder.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

const CODE = `
import json, sys, tempfile, threading, urllib.request, urllib.error
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import late_art

seen = []
class Up(BaseHTTPRequestHandler):
    def log_message(self, *_): pass
    def do_GET(self):
        seen.append(("GET", self.path)); body = ("up:" + self.path).encode()
        self.send_response(200); self.send_header("Content-Type", "text/plain"); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_POST(self):
        seen.append(("POST", self.path)); self.send_response(204); self.end_headers()

def serve(handler):
    s = ThreadingHTTPServer(("127.0.0.1", 0), handler); s.daemon_threads = True
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s, f"http://127.0.0.1:{s.server_address[1]}"

up, up_url = serve(Up)
slept = []
web = Path(tempfile.mkdtemp()); (web / "app.js").write_text("other build"); (web / "index.html").write_text("<p>other</p>")
late, late_url = serve(late_art.make_handler(up_url, ["art/prop-bunk.webp"], 35.0, False, web, sleep=slept.append))
fail, fail_url = serve(late_art.make_handler(up_url, ["/art/prop-bunk.webp"], 35.0, True, None))

def get(url):
    try:
        with urllib.request.urlopen(url, timeout=10) as r: return [r.status, r.read().decode()]
    except urllib.error.HTTPError as e: return [e.code, ""]

out = {}
out["beside"] = get(late_url + "/art/prop-cot.webp?x=1"); out["slept_beside"] = list(slept)
out["held"] = get(late_url + "/art/prop-bunk.webp"); out["slept_held"] = list(slept)
out["page"] = get(late_url + "/app.js"); out["index"] = get(late_url + "/")
out["failed"] = get(fail_url + "/art/prop-bunk.webp"); out["own_page"] = get(fail_url + "/app.js")
req = urllib.request.Request(late_url + "/frames", data=b"{}", method="POST")
with urllib.request.urlopen(req, timeout=10) as r: out["post"] = r.status
out["seen"] = seen
out["held_fn"] = [late_art.held("/art/prop-bunk.webp", ["art/prop-bunk.webp"]), late_art.held("/art/prop-bunk-bare.webp", ["art/prop-bunk.webp"])]
out["no_web"] = late_art.main(["--upstream", up_url, "--port", "1", "--web", str(web / "missing")])
print(json.dumps(out))
`;

describe("late_art.py: a running colony with one art file held back", () => {
  const r = spawnSync(PYTHON, ["-c", CODE], { cwd: join(__dirname, "..", "scripts"), encoding: "utf8", timeout: 30_000 });
  const out = r.status === 0 ? JSON.parse(r.stdout) : { error: r.stderr };
  it("ran", () => expect(out.error).toBeUndefined());
  it("a held path waits its hold, then answers as the server does; a path beside it does not wait", () => {
    expect(out.beside).toEqual([200, "up:/art/prop-cot.webp?x=1"]);
    expect(out.slept_beside).toEqual([]);
    expect(out.held).toEqual([200, "up:/art/prop-bunk.webp"]);
    expect(out.slept_held).toEqual([35.0]);
    expect(out.held_fn).toEqual([true, false]);
  });
  it("--fail: a held path is a 503, and the server never hears of it", () => {
    expect(out.failed).toEqual([503, ""]);
    expect(out.seen.filter(([, p]: string[]) => p === "/art/prop-bunk.webp")).toHaveLength(1);
  });
  it("--web: the page's own files come from that folder, and without it from the server", () => {
    expect(out.page).toEqual([200, "other build"]);
    expect(out.index).toEqual([200, "<p>other</p>"]);
    expect(out.own_page).toEqual([200, "up:/app.js"]);
    expect(out.no_web).toBe(2);
  });
  it("a page's posted frames stop at the relay: answered, never passed on", () => {
    expect(out.post).toBe(204);
    expect(out.seen.filter(([m]: string[]) => m === "POST")).toEqual([]);
  });
});
