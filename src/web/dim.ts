// ONE DIM FOR EVERY OVERLAY (JJ, on overlay 6: "It is not readable because it does not black out like the rest, and I think
// all the overlays should behave like that, like overlay seven, because it darkens everything else, so that the overlay is
// more readable"). Overlays 6, 7, 8 and 9 lay the same black layer over the colony, overlay 7's: over the rooms, the
// stations, the agents and what they hold, so the overlay reads as light in a dark room; under the names (raised over it
// while it shows, ./heat.ts labelOrder), a raised hand, the tip and the name tags, which stay read; and under every overlay's
// own pieces. The page draws it once, from here, whichever overlay is on. Overlay 0, the worms, keeps its own darker veil
// (./worm.ts WORM_VEIL), its lit stations raised over it.

/** How dark: the black layer's opacity. */
export const OVERLAY_DIM = 0.6;
/** Its drawing order: over the agents and their props (to 10.7), under a raised name (10.9), a hand (11), the tip and the tags. */
export const OVERLAY_DIM_ORDER = 10.8;

/** Whether the dim shows: while any of overlays 6, 7, 8 and 9 shows (each overlay's own view says whether it draws). */
export const dimShown = (views: { runs?: boolean; heat?: boolean; power?: boolean; git?: boolean }) =>
  !!(views.runs || views.heat || views.power || views.git);
