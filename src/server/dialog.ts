// A CLAUDE CODE DIALOG ON A PANE (a folder to trust, a permission, a usage limit) is read off the pane's SCREEN: herdr's
// status is no guide there, since an agent sat on the trust dialog while herdr said idle, and was drawn idle (JJ: "stuck on
// a prompt ... improve your tooling to realize that faster."). Every such dialog ends on an "Enter to
// confirm" or "Esc to exit" / "Esc to cancel" footer. Only the word leaves this module: the screen's text is read, tested
// and dropped, never kept or written.

/** The footer every Claude Code dialog ends on. A working agent's "esc to interrupt" is not one. */
const FOOTER = /Enter to confirm|Esc to (exit|cancel)/;

/** Whether a pane's visible screen ends on a dialog: its last non-blank line is the footer. The words higher up (an agent
 *  quoting them, a scrolled transcript) say nothing. */
export function onDialog(screen: string): boolean {
  const lines = screen.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.length > 0 && FOOTER.test(lines[lines.length - 1]);
}

/** herdr's word for a lane whose screen shows a dialog. A word of its own, not herdr's "blocked": a dialog is a hand up even
 *  after the turn is recorded over (a resumed session waits on its trust dialog before writing anything). */
export const DIALOG = "dialog";

/** A pane read is a process, and herdr's idle or done covers most of a fleet most of the time: a screen is read when its
 *  pane moves into idle or done, then at most this often while it stays there (every unneeded CPU use cut). */
export const SCREEN_EVERY_S = 30;

/** `id`: the pane's, to read its screen; null when herdr gave none, and then herdr's word stands unread. */
export interface Pane { id: string | null; label: string; status: string }

/** Each labelled agent pane from `herdr pane list`, the first of each label (as `parseHerdr`). */
export function panesOf(data: any): Pane[] {
  const out: Pane[] = [], seen = new Set<string>();
  for (const p of data?.result?.panes ?? []) {
    if (!p.agent || !p.label || !p.agent_status || seen.has(p.label)) continue;
    seen.add(p.label);
    out.push({ id: p.pane_id || null, label: p.label, status: p.agent_status });
  }
  return out;
}

const quiet = (status: string) => status === "idle" || status === "done";

/** herdr's word per lane, with a quiet pane whose screen ends on a dialog said as `DIALOG`. `reads` counts the screens read
 *  (each a herdr call), so the cost can be seen. */
export class Screens {
  reads = 0;
  private seen = new Map<string, { status: string; at: number; dialog: boolean }>();
  constructor(private read: (paneId: string) => Promise<string | null>, private everyS = SCREEN_EVERY_S) {}

  async words(panes: Pane[], now: number): Promise<Record<string, string>> {
    const out: Record<string, string> = {}, next = new Map<string, { status: string; at: number; dialog: boolean }>();
    for (const p of panes) {
      if (p.id === null) { out[p.label] = p.status; continue; }
      const was = this.seen.get(p.id);
      let mem = { status: p.status, at: was?.at ?? -Infinity, dialog: false };
      if (quiet(p.status)) {
        const due = !was || !quiet(was.status) || now - was.at >= this.everyS;
        if (due) {
          const screen = await this.read(p.id);
          this.reads++;
          mem = { status: p.status, at: now, dialog: screen !== null && onDialog(screen) };
        } else mem = { ...was, status: p.status };
      }
      next.set(p.id, mem);
      out[p.label] = mem.dialog ? DIALOG : p.status;
    }
    this.seen = next;
    return out;
  }
}
