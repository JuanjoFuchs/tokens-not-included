// A STAGED SCENE'S OVERLAYS, CUED ON ITS CLOCK (src/web/power.ts overlayCuesOf, overlayCue; JJ:
// the busy colony's panel switching heat, power and git about 2 s each). As `&follow=` cues the camera.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { overlayCue, overlayCuesOf } from "../src/web/power";

const COLONY = readFileSync(join(__dirname, "..", "src", "web", "colony.ts"), "utf8");

describe("&overlay= cues", () => {
  it("reads each overlay and its time, in time order; off for none; a key not built, or a bad time, is passed by", () => {
    expect(overlayCuesOf("?contract=x&overlay=8@2,7@0,off@6,9@4,5@1,7@x")).toEqual([
      { overlay: "7", at: 0 }, { overlay: "8", at: 2 }, { overlay: "9", at: 4 }, { overlay: null, at: 6 },
    ]);
    expect(overlayCuesOf("?contract=x")).toEqual([]);
    expect(overlayCuesOf("?overlay=8")).toEqual([{ overlay: "8", at: 0 }]);
    expect(overlayCuesOf("?overlay=7@,8@3")).toEqual([{ overlay: "8", at: 3 }]);
  });

  it("colony.ts applies them: a staged scene's cues read once, each due cue shown on the scene's clock", () => {
    expect(COLONY).toMatch(/const shotOverlays = staged \? overlayCuesOf\(location\.search\) : \[\];/);
    expect(COLONY).toMatch(/const staged = [^\n]*\/\[\?&\]\(agents\|state\|contract\)=\//);
    expect(COLONY).toMatch(/const cue = shotOverlays\.length && sceneT0 !== null \? overlayCue\(shotOverlays, now - sceneT0, overlayApplied\) : null;\r?\n\s*if \(cue\) \{ overlayApplied = cue\.i; showOverlay\(cue\.overlay\); \}/);
  });

  it("each cue applies once, when its time comes; between cues nothing is applied, so a key the user presses holds", () => {
    const cues = overlayCuesOf("?overlay=7@0,8@2,off@4");
    expect(overlayCue(cues, 0, -1)).toEqual({ i: 0, overlay: "7" });
    expect(overlayCue(cues, 1.5, 0)).toBeNull();
    expect(overlayCue(cues, 2, 0)).toEqual({ i: 1, overlay: "8" });
    expect(overlayCue(cues, 3, 1)).toBeNull();
    // (a slow frame past two cues: the newest due)
    expect(overlayCue(cues, 5, 0)).toEqual({ i: 2, overlay: null });
    expect(overlayCue(cues, 9, 2)).toBeNull();
  });
});
