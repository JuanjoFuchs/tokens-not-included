// A CLAUDE CODE DIALOG READ OFF A PANE'S SCREEN (src/server/dialog.ts): herdr said idle while an agent sat on the trust
// dialog. The screens below are the real dialogs' shapes, their paths made up.
import { describe, expect, it } from "vitest";
import { DIALOG, onDialog, panesOf, Screens, SCREEN_EVERY_S, type Pane } from "../src/server/dialog";

const TRUST = `
 Adding a new directory:

 C:\\work\\repo\\sessions

 This directory is part of the repository at C:\\work\\repo.
 Trusting it trusts that whole repository, including its other worktrees
 and subdirectories.

 This session hasn't worked here before. Is this a directory you created
 or one you trust?
 Claude Code'll be able to read, edit, and execute files here. Its skills,
 commands, and agents load and can run commands, and so can the git
 settings of its repository. Your answer holds for this session.

 Security guide

 \u276f No, start without it
   Yes, add it

 Enter to confirm \u00b7 Esc to exit


`;
const PERMISSION = `
 Bash command

   npm run build

 Do you want to proceed?
 \u276f 1. Yes
   2. No, and tell Claude what to do differently (esc)

 Esc to cancel
`;
const IDLE = `
\u25cf Done: the build is green.

\u256d\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u256e
\u2502 >            \u2502
\u2570\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u256f
  ? for shortcuts
`;

describe("a dialog on the screen: its last line is the footer", () => {
  it("the trust dialog, trailing blank lines and all", () => expect(onDialog(TRUST)).toBe(true));
  it("a permission dialog, CRLF line ends too", () => {
    expect(onDialog(PERMISSION)).toBe(true);
    expect(onDialog(PERMISSION.replaceAll("\n", "\r\n"))).toBe(true);
  });
  it("an idle prompt is not one", () => expect(onDialog(IDLE)).toBe(false));
  it("the footer's words higher up say nothing: a transcript quoting it, an answered dialog scrolled up", () => {
    expect(onDialog(`${TRUST}\n\u25cf Trusted. Starting.\n${IDLE}`)).toBe(false);
  });
  it("a working agent's esc to interrupt is not a footer", () => expect(onDialog("\u273b Building\u2026 (12s \u00b7 esc to interrupt)\n")).toBe(false));
  it("an empty screen is not one", () => {
    expect(onDialog("")).toBe(false);
    expect(onDialog("\n  \n")).toBe(false);
  });
});

describe("the labelled agent panes herdr lists", () => {
  it("each label once, the first; a pane with no agent, label or status left out, one with no id kept unread", () => {
    const list = { result: { panes: [
      { pane_id: "w:p1", agent: "claude", label: "vega", agent_status: "idle" },
      { pane_id: "w:p2", agent: "claude", label: "vega", agent_status: "working" },
      { pane_id: "w:p3", label: "shell", agent_status: "unknown" },
      { pane_id: "w:p4", agent: "claude", agent_status: "idle" },
      { agent: "claude", label: "orion", agent_status: "idle" },
      { pane_id: "w:p6", agent: "claude", label: "lyra", agent_status: "done" },
    ] } };
    expect(panesOf(list)).toEqual([{ id: "w:p1", label: "vega", status: "idle" }, { id: null, label: "orion", status: "idle" },
                                   { id: "w:p6", label: "lyra", status: "done" }]);
    expect(panesOf(null)).toEqual([]);
  });
  it("a pane herdr gave no id keeps herdr's word, never read", async () => {
    const asked: string[] = [];
    const s = new Screens(async (id) => { asked.push(id); return TRUST; });
    expect(await s.words([{ id: null, label: "orion", status: "idle" }], 100)).toEqual({ orion: "idle" });
    expect(asked).toEqual([]);
  });
});

describe("a quiet pane's screen, read when it goes quiet and at most every SCREEN_EVERY_S after", () => {
  const rig = (screen: (id: string) => string | null) => {
    const asked: string[] = [];
    const s = new Screens(async (id) => { asked.push(id); return screen(id); });
    return { s, asked };
  };
  const pane = (status: string, id = "w:p1", label = "vega"): Pane => ({ id, label, status });

  it("a pane on a dialog while herdr says idle is said as a dialog; one on its prompt keeps herdr's word", async () => {
    const { s } = rig((id) => (id === "w:p1" ? TRUST : IDLE));
    expect(await s.words([pane("idle"), pane("done", "w:p2", "lyra")], 100)).toEqual({ vega: DIALOG, lyra: "done" });
  });
  it("a working or blocked pane is never read: herdr's word stands", async () => {
    const { s, asked } = rig(() => TRUST);
    expect(await s.words([pane("working"), pane("blocked", "w:p2", "lyra")], 100)).toEqual({ vega: "working", lyra: "blocked" });
    expect(asked).toEqual([]);
  });
  it("read once on going quiet, the answer held, then read again only once SCREEN_EVERY_S has passed", async () => {
    let screen = IDLE;
    const { s, asked } = rig(() => screen);
    expect((await s.words([pane("idle")], 100)).vega).toBe("idle");
    screen = TRUST;
    for (let t = 101; t < 100 + SCREEN_EVERY_S; t += 5) expect((await s.words([pane("idle")], t)).vega).toBe("idle");
    expect(asked.length).toBe(1);
    expect((await s.words([pane("idle")], 100 + SCREEN_EVERY_S)).vega).toBe(DIALOG);
    expect(asked.length).toBe(2);
    // (and the dialog held between reads as well)
    expect((await s.words([pane("idle")], 101 + SCREEN_EVERY_S)).vega).toBe(DIALOG);
    expect(s.reads).toBe(2);
  });
  it("a pane that works and goes quiet again is read again at once", async () => {
    const { s } = rig(() => TRUST);
    await s.words([pane("idle")], 100);
    expect((await s.words([pane("working")], 102)).vega).toBe("working");
    expect((await s.words([pane("done")], 104)).vega).toBe(DIALOG);
    expect(s.reads).toBe(2);
  });
  it("idle to done is still quiet: no new read", async () => {
    const { s } = rig(() => IDLE);
    await s.words([pane("idle")], 100);
    await s.words([pane("done")], 105);
    expect(s.reads).toBe(1);
  });
  it("a screen that can't be read keeps herdr's word", async () => {
    const { s } = rig(() => null);
    expect((await s.words([pane("idle")], 100)).vega).toBe("idle");
  });
  it("a pane gone and back is new: read at once", async () => {
    const { s } = rig(() => IDLE);
    await s.words([pane("idle")], 100);
    await s.words([], 102);
    await s.words([pane("idle")], 104);
    expect(s.reads).toBe(2);
  });
  // THE COST (every unneeded CPU use cut): a fleet of twenty quiet panes over ten minutes, asked each HERDR_TTL_S (5 s):
  // one list per ask, and each screen once a SCREEN_EVERY_S, about 0.67 extra herdr calls a second against 4 a second read
  // every ask
  it("twenty quiet panes for ten minutes: each screen once per SCREEN_EVERY_S", async () => {
    const { s } = rig(() => IDLE);
    const fleet = Array.from({ length: 20 }, (_, i) => pane("idle", `w:p${i}`, `a${i}`));
    for (let t = 0; t < 600; t += 5) await s.words(fleet, t);
    expect(s.reads).toBe(20 * (600 / SCREEN_EVERY_S));
  });
});
