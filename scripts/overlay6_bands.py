"""OVERLAY 6'S DONUTS ON REAL DATA, BY LOG DURATION BANDS (JJ: "I would like to see first what if we do a ton
more dimensions, like for milliseconds, then seconds, then minutes, then hours" · "is that logarithmic scale ... makes
sense?" · "Yeah, I like five"): each donut a station, its slices the share of its HOURS by how long its runs
took, the ring sized by hours, the hours in the centre, in five log-scale bands, each ~10x the one before.

Reads the gatherer's own stream (`~/.agent-state/events/*.jsonl`, spec 005): every `call` and its `result`'s `duration_s`
in the window, nothing excluded (JJ: "just measure and display"). A call with a command stands at its command's
floor, at its subcommand's station (the command's own when it has none); any other tool on a floor "tools", at the tool's.
The six floors with the most hours, their five busiest stations each. Writes one self-contained HTML frame.

Usage: python scripts/overlay6_bands.py <out.html> [--days 7] [--events <dir>]
"""
import argparse
import html
import json
import math
import time
from collections import defaultdict
from pathlib import Path

# (each band's upper edge in seconds; the last band is open)
BANDS = {
    10: [(0.001, "<1 ms"), (0.01, "1-10 ms"), (0.1, "10-100 ms"), (1, "0.1-1 s"), (10, "1-10 s"), (60, "10 s-1 min"),
         (600, "1-10 min"), (3600, "10 min-1 h"), (36000, "1-10 h"), (math.inf, ">10 h")],
    5: [(1, "<1 s"), (10, "1-10 s"), (60, "10 s-1 min"), (600, "1-10 min"), (math.inf, ">10 min")],
}
# FIVE SOLID TRAFFIC-LIGHT COLOURS, FASTEST GREEN TO SLOWEST RED (JJ: "Yeah, I like five, but why [do not] we do
# like ... red, yellow, green and two colors in the middle." · "So green is the fastest." · "then something in between green
# and yellow, [that is] a solid color ... And then something between yellow and red."): green, green-yellow, yellow, orange,
# red, each lightness a visible step darker than the one before, so the order still reads in greyscale and for a red-green
# colour-blind reader. Checked with the dataviz validator, --ordinal on the frame's #05070b: lightness monotone, every
# adjacent step at least 0.06 apart, the darkest (the red) 3.28:1 on the surface. Its one-hue check fails by design: the user
# asked for distinct colours.
RAMPS = {
    5: ["#a6f5b4", "#c2d230", "#d99a00", "#df5d18", "#bb2621"],
}
SURFACE = "#05070b"


def ramp(n):
    return RAMPS[n]


def band_of(s, bands):
    return next(i for i, (hi, _) in enumerate(bands) if s < hi)


def read(events_dir, since):
    """{(floor, station): [duration_s, ...]} for every call with a result in the window."""
    calls, out = {}, defaultdict(list)
    for f in sorted(Path(events_dir).glob("*.jsonl")):
        with f.open(encoding="utf8") as fh:
            for line in fh:
                if '"kind":"call"' not in line and '"kind":"result"' not in line:
                    continue
                e = json.loads(line)
                if e["t"] < since:
                    continue
                if e["kind"] == "call":
                    cmd = e.get("cmd")
                    calls[e["call"]] = (cmd, e.get("sub") or cmd) if cmd else ("tools", e.get("tool") or "?")
                elif e["call"] in calls and e.get("duration_s") is not None:
                    out[calls.pop(e["call"])].append(float(e["duration_s"]))
    return out


def donut(cx, cy, r, w, shares, colors):
    """A ring of slices, each `share` of the turn from 12 o'clock, a 2 px surface gap between them."""
    parts, a = [], -math.pi / 2
    for share, c in zip(shares, colors):
        if share <= 0:
            continue
        b = a + share * 2 * math.pi
        if share >= 0.9999:
            parts.append(f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r - w / 2:.1f}" fill="none" stroke="{c}" stroke-width="{w:.1f}"/>')
        else:
            large = 1 if b - a > math.pi else 0
            p = lambda ang, rr: f"{cx + rr * math.cos(ang):.1f} {cy + rr * math.sin(ang):.1f}"
            parts.append(f'<path d="M{p(a, r)} A{r:.1f} {r:.1f} 0 {large} 1 {p(b, r)} L{p(b, r - w)} A{r - w:.1f} {r - w:.1f} 0 {large} 0 {p(a, r - w)}Z" '
                         f'fill="{c}" stroke="{SURFACE}" stroke-width="2"/>')
        a = b
    return "".join(parts)


def panel(data, n, title):
    bands, colors = BANDS[n], ramp(n)
    floors = defaultdict(dict)
    for (fl, st), ds in data.items():
        floors[fl][st] = ds
    hours = lambda ds: sum(ds) / 3600
    top = sorted(floors, key=lambda fl: -sum(hours(d) for d in floors[fl].values()))[:6]
    biggest = max(hours(d) for fl in top for d in floors[fl].values()) or 1
    W, ROW, COL, R = 1000, 150, 180, 58
    svg = []
    for i, fl in enumerate(top):
        y = 40 + i * ROW
        svg.append(f'<text x="12" y="{y + 4}" class="fl">{html.escape(fl[:14] + ("…" if len(fl) > 14 else ""))}</text>')
        for j, st in enumerate(sorted(floors[fl], key=lambda s: -hours(floors[fl][s]))[:5]):
            ds = floors[fl][st]
            h = hours(ds)
            per = [0.0] * n
            for d in ds:
                per[band_of(d, bands)] += d
            tot = sum(per) or 1
            # (a floor of 34, so the centre holds its hours: sized by area above it, by sqrt of hours)
            r = max(34, R * math.sqrt(h / biggest))
            cx, cy = 190 + j * COL, y + 50
            svg.append(donut(cx, cy, r, max(9, r * 0.3), [p / tot for p in per], colors))
            svg.append(f'<text x="{cx}" y="{cy + 5}" class="c">{h:.1f}h</text>')
            svg.append(f'<text x="{cx}" y="{cy + R + 22}" class="st">{html.escape(st[:16])}</text>')
    allh = [0.0] * n
    alln = [0] * n
    for ds in data.values():
        for d in ds:
            k = band_of(d, bands)
            allh[k] += d / 3600
            alln[k] += 1
    key = "".join(f'<div class="k"><span style="background:{c}"></span>{html.escape(lab)}<em>{h:,.1f} h · {c_:,} calls</em></div>'
                  for (_, lab), c, h, c_ in zip(bands, colors, allh, alln))
    return (f'<h2>{html.escape(title)}</h2><svg viewBox="0 0 {W} {40 + 6 * ROW}" role="img" aria-label="{html.escape(title)}">'
            + "".join(svg) + f'</svg><div class="key">{key}</div>')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--days", type=float, default=7)
    ap.add_argument("--events", default=str(Path.home() / ".agent-state" / "events"))
    a = ap.parse_args()
    data = read(a.events, time.time() - a.days * 86400)
    n = sum(len(d) for d in data.values())
    head = (f'<!doctype html><meta charset="utf-8"><style>body{{margin:0;background:{SURFACE};color:#e6edf5;font:16px system-ui,sans-serif}}'
            '.w{max-width:1000px;padding:12px}h1{font-size:20px;margin:4px 0}h2{font-size:18px;margin:18px 0 4px}'
            'p{color:#9fb3c8;margin:4px 0}svg{width:100%;height:auto;display:block}.fl{fill:#9fb3c8;font-size:15px}'
            '.c{fill:#e6edf5;font-size:15px;font-weight:700;text-anchor:middle}.st{fill:#9fb3c8;font-size:13px;text-anchor:middle}'
            '.key{display:flex;flex-wrap:wrap;gap:6px 18px;color:#e6edf5;font-size:15px}.k{display:flex;align-items:center;gap:6px}'
            '.k span{width:16px;height:16px;border-radius:4px;display:inline-block}.k em{color:#9fb3c8;font-style:normal}</style><div class="w">')
    body = (f'<h1>Overlay 6 on real data, five duration bands</h1><p>Last {a.days:g} days, {n:,} finished calls, nothing excluded. '
            'Each donut a station: its slices the share of its hours by how long each run took, ring sized by hours, hours in the centre. '
            'Green is the fastest, red the slowest. The key gives each band\'s week total, hours and calls.</p>'
            + panel(data, 5, "Five bands, green fastest to red slowest"))
    Path(a.out).write_text(head + body + "</div>", encoding="utf8")
    print(json.dumps({"calls": n, "stations": len(data), "out": a.out}))


if __name__ == "__main__":
    main()
