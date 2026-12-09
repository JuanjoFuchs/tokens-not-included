// THE GENERIC LOOKS, ASKED FOR AS THEY ARE NEEDED (tests/looks.test.ts; JJ: "why does the colony take so long to
// render? Initially, when I switched tabs ... I have noticed it in the phone and in the computer"). Every look's worker, move
// and talk atlases (2.2 MB of the 3.2 MB the floors used to wait for) were fetched before anyone was drawn, though the fleet
// is all named characters. A look is asked for the first time an agent is drawn as it, and only once the floors are drawn
// (the rooms come first, on a phone too). The page holds one book and reads from it alone: whether an agent can be drawn
// (asking for what it lacks), each look's sheets, and whether a shot can be taken; so every decision here is tested, and the
// page's wiring is only reads (wiring the page did itself went unguarded twice).
import { canDraw, looksNeeded } from "./clock";
import { characterOf, lookOf } from "./world";

/** `face`: the cast character the world gave an agent with none of its own; it is then drawn as that character, and as its
 *  look only if the character's sheet fails. */
export interface Agent { lane: string; look: string; face?: string }
/** An agent as the sheet rules read it (./clock.ts): by the character it is drawn as, its look its own lane's. */
const drawnAs = (a: Agent): Agent => ({ lane: characterOf(a), look: a.look });

export class LookBook {
  /** each look's sheets as they land: its still atlas, its run, its talk sheet (a failed one is null) */
  readonly looks: Record<string, unknown> = {};
  readonly moves: Record<string, unknown> = {};
  readonly talks: Record<string, unknown> = {};
  private floors = false;
  private readonly asked = new Set<string>();

  /** `tex`: the page's texture table, a key's value once landed, `null` failed; `named`: the named cast; `load`: fetches a
   *  file (its texture, or null); `landed`: called after each look sheet lands, so the page redraws */
  constructor(private readonly tex: Record<string, unknown>, private readonly named: ReadonlySet<string>,
              private readonly cells: { move: boolean; talk: boolean }, private readonly load: (file: string) => Promise<unknown>,
              private readonly landed: () => void) {}

  private read = (k: string) => (k in this.tex ? this.tex[k] : undefined);

  /** A look's sheets, key to file: its still atlas, and its run and talk sheet where the art has them. */
  sheetsOf(look: string): [string, string][] {
    return [[`w-${look}`, `workers-${look}.webp`], ...(this.cells.move ? [[`m-${look}`, `move-${look}.webp`] as [string, string]] : []),
            ...(this.cells.talk ? [[`t-${look}`, `talk-${look}.webp`] as [string, string]] : [])];
  }

  /** The floors are drawn: from now on the looks the world's agents are drawn as are asked for. */
  floorsDrawn(agents: readonly Agent[]): void {
    this.floors = true;
    this.want(agents);
  }

  /** Whether `a` can be drawn now; if it is drawn as a look not yet asked for (and the floors are drawn), asks for it. */
  drawable(a: Agent): boolean {
    if (canDraw(characterOf(a), a.look, this.named, this.read)) return true;
    this.want([a]);
    return false;
  }

  /** Every look the world's agents are drawn as has all its sheets settled (landed or failed): a shot waits for this. */
  settled(agents: readonly Agent[]): boolean {
    return looksNeeded(agents.map(drawnAs), this.named, this.read).every((look) => this.sheetsOf(look).every(([k]) => k in this.tex));
  }

  /** A STAGED SCENE'S CAST: asks for the looks it is drawn as, and answers whether they have all settled. Each member's look
   *  is the one its lane fixes (`lookOf`), so a cast with one generic member asks for one look, never all of them: every look
   *  (12 sheets) raced the named sheets and lost in 3 of 5 cold boots (scripts/cold_boot.py). Asked again at
   *  each check, so a named member whose own sheet then fails has its look asked for too. */
  forCast(cast: readonly { lane: string }[]): () => boolean {
    const agents = cast.map((c) => ({ lane: c.lane, look: lookOf(c.lane) }));
    const needed = () => { const looks = looksNeeded(agents, this.named, this.read); for (const look of looks) this.ask(look); return looks; };
    needed();
    return () => needed().every((look) => this.sheetsOf(look).every(([k]) => k in this.tex));
  }

  private want(agents: readonly Agent[]): void {
    if (!this.floors) return;
    for (const look of looksNeeded(agents.map(drawnAs), this.named, this.read)) this.ask(look);
  }

  private ask(look: string): void {
    for (const [k, file] of this.sheetsOf(look)) {
      if (this.asked.has(k)) continue;
      this.asked.add(k);
      void this.load(file).then((t) => {
        this.tex[k] = t ?? null;
        if (k.startsWith("w-")) this.looks[look] = t ?? null;
        else if (k.startsWith("m-")) this.moves[look] = t ?? null;
        else if (t) this.talks[look] = t;
        this.landed();
      });
    }
  }
}
