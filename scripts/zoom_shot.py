"""The live page zoomed all the way in on one agent, for checking fringe and sharpness.

Usage: python scripts/zoom_shot.py <out.png> [lane]
"""
import sys

from playwright.sync_api import sync_playwright

from browser_low import launch_browser

out, lane = sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None
with sync_playwright() as p:
    b = launch_browser(p)
    pg = b.new_page(viewport={"width": 1600, "height": 900}, device_scale_factor=2)
    pg.goto("http://127.0.0.1:8790/")
    pg.wait_for_function("window.__tni && window.__tni.snapshot().workers.length > 0", timeout=30000)
    pg.wait_for_timeout(3000)
    ws = pg.evaluate("window.__tni.snapshot().workers")
    w = next((x for x in ws if x["lane"] == lane), None) or next(x for x in ws if not x["walking"] and x["pose"] != "sleep")
    pg.mouse.click(w["x"], w["y"] - 20)
    pg.wait_for_timeout(500)
    pg.mouse.move(800, 450)
    for _ in range(40):
        pg.mouse.wheel(0, -300)
    pg.wait_for_timeout(1500)
    pg.screenshot(path=out)
    print(w["lane"], pg.evaluate("window.__tni.snapshot().view"))
    b.close()
