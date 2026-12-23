// A BROWSER CHECK'S OWN SCENE (scripts/scene.py) TEARS DOWN ON EVERY WAY OUT: the programs it started stopped, last first,
// with what they left listening on its ports, its made-up home removed and its ports free again, after a clean end and
// after an error thrown inside it; and a port
// already taken stops it before anything starts. The programs here are made-up Python listeners, no server.
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PYTHON } from "./python";

const SCRIPTS = join(__dirname, "..", "scripts");
// (a scene that starts a listener on one free port, and a program that starts a listener on the other and leaves it
// behind, as a server leaves the gatherer it started detached; then ends as told)
const RUN = `
import json, os, socket, subprocess, sys, pathlib
sys.path.insert(0, sys.argv[1])
from scene import Scene, port_free
def free():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p
a, b = free(), free()
LISTEN = "import socket, sys, time; s = socket.socket(); s.bind(('127.0.0.1', int(sys.argv[1]))); s.listen(); print('up', flush=True); time.sleep(120)"
LEAVE = ("import subprocess, sys; c = subprocess.Popen([sys.executable, '-c', sys.argv[1], sys.argv[2]], stdout=subprocess.PIPE, text=True,"
         " creationflags=getattr(subprocess, 'DETACHED_PROCESS', 0), start_new_session=True); c.stdout.readline(); print('up', flush=True)")
s = Scene(pathlib.Path(sys.argv[2]))
out = {}
try:
    with s:
        s.need_free(a, b)
        # (started as a scene's programs are, its home as theirs: what they leave behind is known as the scene's by it)
        env = dict(os.environ, HOME=str(s.home), USERPROFILE=str(s.home))
        s.start([sys.executable, "-c", LISTEN, str(a)], env, ready=True)
        s.start([sys.executable, "-c", LEAVE, LISTEN, str(b)], env, ready=True)
        (s.home / "made").mkdir()
        out["up"] = [not port_free(a), not port_free(b)]
        out["home"] = s.home.exists()
        if sys.argv[3] == "throw":
            raise RuntimeError("a check threw")
except RuntimeError as e:
    out["error"] = str(e)
out["gone"] = s.gone()
out["codes"] = [p.returncode is not None for p in s.procs]
print(json.dumps(out))
`;

const scene = (how: string) => {
  const r = spawnSync(PYTHON, ["-c", RUN, SCRIPTS, mkdtempSync(join(tmpdir(), "tni-scene-")), how], { encoding: "utf8", timeout: 60_000 });
  expect(r.status, r.stderr).toBe(0);
  return JSON.parse(r.stdout.trim().split("\n").at(-1)!);
};

describe("a browser check's own scene", () => {
  it("after a clean end: both programs stopped, the listener one left behind too, the home gone, the ports free", () => {
    const o = scene("clean");
    expect(o).toMatchObject({ up: [true, true], home: true, gone: true, codes: [true, true] });
    expect(o.error).toBeUndefined();
  });
  it("after an error thrown inside it: the same teardown, and the error still reaches the caller", () => {
    expect(scene("throw")).toMatchObject({ up: [true, true], home: true, error: "a check threw", gone: true, codes: [true, true] });
  });
  it("a stranger that takes one of its ports during the scene is left running and named, and the scene is not gone", () => {
    // (another run's test on the same port: started by this test, not the scene, with the machine's own home)
    const r = spawnSync(PYTHON, ["-c", `
import json, os, socket, subprocess, sys, pathlib
sys.path.insert(0, sys.argv[1])
from scene import Scene, port_free
s0 = socket.socket(); s0.bind(("127.0.0.1", 0)); port = s0.getsockname()[1]; s0.close()
LISTEN = "import socket, sys, time; s = socket.socket(); s.bind(('127.0.0.1', int(sys.argv[1]))); s.listen(); print('up', flush=True); time.sleep(120)"
sc = Scene(pathlib.Path(sys.argv[2]))
with sc:
    sc.need_free(port)
    stranger = subprocess.Popen([sys.executable, "-c", LISTEN, str(port)], stdout=subprocess.PIPE, text=True)
    stranger.stdout.readline()
out = {"alive": stranger.poll() is None, "named": [p for p, _ in sc.strangers], "gone": sc.gone()}
stranger.kill(); stranger.wait()
print(json.dumps(out | {"port": port}))
`, SCRIPTS, mkdtempSync(join(tmpdir(), "tni-scene-"))], { encoding: "utf8", timeout: 60_000 });
    expect(r.status, r.stderr).toBe(0);
    const o = JSON.parse(r.stdout.trim().split("\n").at(-1)!);
    expect(o).toMatchObject({ alive: true, named: [o.port], gone: false });
  });
  it("a port already taken stops it before anything starts", () => {
    const r = spawnSync(PYTHON, ["-c", `
import socket, sys, pathlib
sys.path.insert(0, sys.argv[1])
from scene import Scene
s = socket.socket(); s.bind(("127.0.0.1", 0)); s.listen(); port = s.getsockname()[1]
sc = Scene(pathlib.Path(sys.argv[2]))
try:
    with sc:
        sc.need_free(port)
        print("started")
except RuntimeError as e:
    print("refused:", e, "| programs", len(sc.procs), "| home", sc.home.exists())
`, SCRIPTS, mkdtempSync(join(tmpdir(), "tni-scene-"))], { encoding: "utf8", timeout: 60_000 });
    expect(r.stdout).toMatch(/^refused: ports \[\d+\] are taken: .* \| programs 0 \| home False/);
  });
});
