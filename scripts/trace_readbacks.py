"""What read pixels back from the GPU on the page's thread, and when, from a cold_boot --trace file.

The cold boot's readbacks (to find the source, a proper fix and not a workaround): a
`RasterImplementation::ReadbackImagePixels` on the renderer's main thread stalls the page until the GPU hands the pixels
back (325 ms before the first agent, under a 4x CPU). This reads one trace and says, for each such readback: when it
started and how long it took, in ms from the page's `tni:run` mark; whether it came before the first agent was placed
(`tni:agent`); what task held it (a timer, a worker's message, a frame); and the JavaScript that was running, from the
trace's own sampling profile (`disabled-by-default-v8.cpu_profiler`). Nothing is guessed: a readback with no samples
inside it says so.

    python scripts/trace_readbacks.py <trace.json> [--min-ms 5]

Prints one JSON document: {"marks": {stage: ms}, "readbacks": [...], "before_agent": {"count", "ms"}}.
"""
import collections
import json
import sys

READBACK = "RasterImplementation::ReadbackImagePixels"


def events(doc):
    return doc["traceEvents"] if isinstance(doc, dict) else doc


def main_thread(evs):
    """The renderer's main thread: the one named CrRendererMain that holds the page's tni: marks."""
    names = {(e["pid"], e["tid"]): e["args"]["name"] for e in evs if e.get("ph") == "M" and e.get("name") == "thread_name"}
    marked = collections.Counter((e.get("pid"), e.get("tid")) for e in evs if str(e.get("name", "")).startswith("tni:"))
    mains = [k for k, n in names.items() if n == "CrRendererMain"]
    if not mains:
        return None
    return max(mains, key=lambda k: marked.get(k, 0)) if marked else mains[0]


def stacks(evs, thread):
    """Every sample of `thread`'s sampling profile (a worker has its own, at the same times): (time in trace us, profile id,
    function names from the running one out, the root left off)."""
    nodes, parent, starts, out = {}, {}, {}, []
    chunks = []
    for e in evs:
        if e.get("name") == "Profile" and (e.get("pid"), e.get("tid")) == thread:
            starts[e["id"]] = e["args"]["data"]["startTime"]
        elif e.get("name") == "ProfileChunk":
            data = e["args"]["data"]
            cp = data.get("cpuProfile", {})
            for n in cp.get("nodes", []):
                nodes[(e["id"], n["id"])] = n
                if "parent" in n:
                    parent[(e["id"], n["id"])] = (e["id"], n["parent"])
            chunks.append((e["id"], cp.get("samples", []), data.get("timeDeltas", [])))
    clock = dict(starts)
    for pid, samples, deltas in chunks:
        if pid not in clock:
            continue
        for nid, dt in zip(samples, deltas):
            clock[pid] += dt
            frames, k = [], (pid, nid)
            while k in nodes:
                frames.append(nodes[k]["callFrame"].get("functionName") or "(anonymous)")
                k = parent.get(k)
            out.append((clock[pid], pid, frames[:-1] if frames and frames[-1] == "(root)" else frames))
    return out


def readbacks(doc, min_ms=5.0):
    evs = events(doc)
    main = main_thread(evs)
    marks = {}
    for e in evs:
        n = str(e.get("name", ""))
        if n.startswith("tni:") and (e.get("pid"), e.get("tid")) == main:
            marks.setdefault(n[4:], e["ts"])
    run = marks.get("run")
    if run is None:
        raise SystemExit("no tni:run mark on the page's thread: a trace from cold_boot.py --trace is needed")
    ms = lambda ts: round((ts - run) / 1000, 1)
    agent = marks.get("agent")
    on_main = [e for e in evs if (e.get("pid"), e.get("tid")) == main and e.get("ph") == "X"]
    samples = stacks(evs, main)
    found = []
    for r in sorted((e for e in on_main if e.get("name") == READBACK), key=lambda e: e["ts"]):
        dur = r.get("dur", 0) / 1000
        if dur < min_ms:
            continue
        t0, t1 = r["ts"], r["ts"] + r.get("dur", 0)
        held_by = [e["name"] for e in sorted(on_main, key=lambda e: e["ts"]) if e is not r and e["ts"] <= t0 and e["ts"] + e.get("dur", 0) >= t1]
        js = collections.Counter(" < ".join(s[:6]) for t, _pid, s in samples if t0 <= t <= t1 and s and s[0] not in ("(program)", "(idle)", "(garbage collector)"))
        found.append({"at_ms": ms(t0), "ms": round(dur, 1), "before_agent": agent is not None and t0 < agent,
                      "held_by": held_by, "js": [{"stack": k, "samples": v} for k, v in js.most_common(3)]})
    before = [r for r in found if r["before_agent"]]
    return {"marks": {k: ms(v) for k, v in sorted(marks.items(), key=lambda kv: kv[1])}, "readbacks": found,
            "before_agent": {"count": len(before), "ms": round(sum(r["ms"] for r in before), 1)}}


if __name__ == "__main__":
    if len(sys.argv) < 2 or sys.argv[1] in ("-h", "--help"):
        print(__doc__)
        sys.exit(0 if len(sys.argv) >= 2 else 2)
    min_ms = float(sys.argv[sys.argv.index("--min-ms") + 1]) if "--min-ms" in sys.argv else 5.0
    with open(sys.argv[1], encoding="utf-8") as f:
        print(json.dumps(readbacks(json.load(f), min_ms), indent=1))
