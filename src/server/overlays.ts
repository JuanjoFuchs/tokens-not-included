// ONCE PER WORLD: what is made from a stepped world and stated as of its own moment (`world.t`) is the same for every ask
// of that world, so it is made at the first ask and kept with the world. The page asks four times a second and a world is
// stepped about once a second: made per ask, the overlays were the largest part of what answering costs.

/** `make`, run once for each world it is given (by identity) and kept while that world is: a world no longer held is let go. */
export function onceEach<W extends object, O>(make: (world: W) => O): (world: W) => O {
  const kept = new WeakMap<W, O>();
  return (world) => {
    if (!kept.has(world)) kept.set(world, make(world));
    return kept.get(world)!;
  };
}
