"""WORKER AGAINST MAIN THREAD, AS WEBGL RECEIVES THEM (a pre-read of fringe-worker: the node test
fakes the worker's decode, and premultiplied alpha or colour conversion can differ from the page's image-on-canvas path on
exactly the semi-transparent edge pixels the clean touches). In a real headless Chromium: each sheet cleaned the page's two
ways, by src/web/fringe.ts itself (bundled here), and each result uploaded to WebGL as three.js uploads it, then read back:
  main thread  the bitmap drawn on a canvas, cleanPixels, put back; the canvas uploaded with flipY (a CanvasTexture)
  worker       fringeWorker().clean: the worker's bytes put on a canvas the page holds; uploaded with flipY (a CanvasTexture)
Both with premultiplied alpha off and no colour conversion, as the page's textures are. Prints one JSON line per sheet
(`differing_bytes`, `differing_visible_px`: those with alpha above 0 in either) and exits 1 if any sheet differs.

Usage: python scripts/fringe_pixels.py [sheet[:keep] ...]   (paths under web/cast; default: three real sheets, one plain,
one whose suit keeps its magenta, the dirtiest HD strip). A browser run: on a slot, below normal (launch_browser).
"""
import json
import pathlib
import subprocess
import sys

from playwright.sync_api import sync_playwright

from browser_low import launch_browser
from esbuild_cli import esbuild

REPO = pathlib.Path(__file__).resolve().parents[1]
CAST = REPO / "web" / "cast"
DEFAULT = ["char-vega.webp", "char-deneb.webp:keep", "hd/bellatrix/acts-4.webp:keep"]
ORIGIN = "http://fringe.test"

PAGE_JS = """async ([sheet, keep]) => {
  const blob = await (await fetch('/sheet/' + sheet)).blob();
  // main thread, as colony.ts cleanFringe: bitmap -> canvas -> cleanPixels -> canvas (a CanvasTexture, flipY)
  const bm = await createImageBitmap(blob, { imageOrientation: 'from-image', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const c = document.createElement('canvas'); c.width = bm.width; c.height = bm.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bm, 0, 0);
  const im = g.getImageData(0, 0, c.width, c.height);
  FringeLib.cleanPixels(im.data, c.width, keep);
  g.putImageData(im, 0, 0);
  // the worker: its bitmap, upside down (a Texture, no flipY)
  const w = FringeLib.fringeWorker();
  if (!w) return { error: 'no worker in this browser' };
  const out = await w.clean(blob, keep);
  // each uploaded as three.js uploads it, then read back off the GPU
  const gl = document.createElement('canvas').getContext('webgl2');
  const read = (src, flipY) => {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flipY);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    const px = new Uint8Array(c.width * c.height * 4);
    gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.deleteFramebuffer(fb); gl.deleteTexture(t);
    return px;
  };
  // (the worker's sheet comes back as a canvas the page holds, a CanvasTexture like the main thread's: flipY both)
  const a = read(c, true), b = read(out, true);
  let bytes = 0, visible = 0;
  for (let i = 0; i < a.length; i += 4) {
    let d = 0;
    for (let k = 0; k < 4; k++) if (a[i + k] !== b[i + k]) d++;
    bytes += d;
    if (d && (a[i + 3] > 0 || b[i + 3] > 0)) visible++;
  }
  return { w: c.width, h: c.height, differing_bytes: bytes, differing_visible_px: visible };
}"""


def bundle() -> str:
    """src/web/fringe.ts as one script, its exports on `FringeLib`."""
    r = subprocess.run([*esbuild(REPO), str(REPO / "src" / "web" / "fringe.ts"), "--bundle", "--format=iife", "--global-name=FringeLib"],
                       capture_output=True, text=True, check=True)
    return r.stdout


def main(args: list[str]) -> int:
    sheets = [(s.split(":")[0], s.endswith(":keep")) for s in (args or DEFAULT)]
    lib = bundle()
    bad = 0
    with sync_playwright() as pw:
        b = launch_browser(pw)
        page = b.new_page()
        def serve(route):
            path = route.request.url[len(ORIGIN):]
            if path == "/":
                route.fulfill(status=200, content_type="text/html", body=f"<!doctype html><script>{lib}</script>")
            elif path.startswith("/sheet/"):
                route.fulfill(status=200, content_type="image/webp", body=(CAST / path[len("/sheet/"):]).read_bytes())
            else:
                route.fulfill(status=404, body="")
        page.route(f"{ORIGIN}/**", serve)
        page.goto(f"{ORIGIN}/")
        for sheet, keep in sheets:
            got = page.evaluate(PAGE_JS, [sheet, keep])
            print(json.dumps({"sheet": sheet, "keep_magenta": keep, **got}), flush=True)
            if got.get("error") or got["differing_bytes"]:
                bad += 1
        b.close()
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
