// E2E ENDS CLEAN (a review: "--walker leaves via sys.exit at e2e.py:450, skipping vs.shutdown at
// :570, so the finally closes the voice stub socket under serve_forever"; every walker run ended in WinError 10038 after its
// result). The voice stub is stopped once, its loop before its socket, wherever e2e.py stops it.
// BOTH LOSSES (the review again: the check "now sees a refused port (crashed), no longer a bound but silent one
// (hung). Cover both: shutdown first, run the check, then close and check again").
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const E2E = readFileSync(join(__dirname, "..", "scripts", "e2e.py"), "utf8");

describe("e2e.py's voice stub, stopped", () => {
  it("hung once: its serve_forever loop shut down, its socket left bound", () => {
    expect(E2E).toMatch(/def hang_voice\(\):[\s\S]{0,400}?if voice_hung:\r?\n\s*return\r?\n\s*voice_hung = True\r?\n\s*vs\.shutdown\(\)\r?\n/);
  });
  it("stopped once: hung first if it isn't, then its socket closed", () => {
    expect(E2E).toMatch(/def stop_voice\(\):[\s\S]{0,800}?if voice_stopped:\r?\n\s*return\r?\n\s*hang_voice\(\)\r?\n\s*voice_stopped = True\r?\n\s*vs\.server_close\(\)/);
  });
  it("every stop goes through them: the voice-loss checks and the finally, which a sys.exit also reaches", () => {
    expect(E2E.match(/vs\.shutdown\(\)/g)).toHaveLength(1);
    expect(E2E.match(/vs\.server_close\(\)/g)).toHaveLength(1);
    expect(E2E).toMatch(/\nfinally:\r?\n[\s\S]{0,200}?stop_voice\(\)/);
  });
});

describe("e2e.py's voice-loss check", () => {
  it("sees both losses in turn: hung (bound, silent), then crashed (refused), checking after each", () => {
    expect(E2E).toMatch(/\n\s*hang_voice\(\)\r?\n\s*voice_lost\("hung[^"]*"\)\r?\n\s*stop_voice\(\)\r?\n\s*voice_lost\("crashed[^"]*"\)/);
  });
  it("names which loss in each check, so a red says which one the reader did not survive", () => {
    expect(E2E).toMatch(/def voice_lost\(how\):[\s\S]{0,400}?check\([^\n]*\(\{how\}\)/);
  });
});
