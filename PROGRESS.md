# Progress

## Milestones

- [x] **1. Movement, touch joystick, follow camera, FPS and error display.** Floating joystick, look drag,
  jump, double jump and glide, sprint, camera that avoids terrain, FPS and draw-call readout, on-screen
  error panel, pause menu with low-quality toggle. Keyboard and mouse work too.
- [x] **2. Water with giant waves and buoyancy.** One wave function, written once and compiled for both the
  shader and physics. A test renders it on the GPU and compares: largest difference under 1 mm. Trochoidal swell,
  travelling giant waves, sheltered shallows, foam, shoreline wash, depth colour, light through crests. Crates,
  barrels, logs and buoys float, tilt and get carried. The player skims at speed and swims when slow.
- [x] **3. Four powers.** Surge raises a real wave that sweeps the sea and carries bodies, or drenches a cone on
  land. Gale shoves things and lifts the caster. Frost freezes a walkable floe and calms the water under it. Bolt
  seeks a target, blasts it, and spreads through water. Cooldowns show on the buttons.
- [x] **4. Destructible ruins.** 116 blocks on two islands. three-pinata cuts four block shapes at load; pieces become
  Rapier convex hulls. Blocks know what holds them up, so knocking out a column drops its lintel. Frost makes
  stone brittle. Hard landings shatter. All stone is one draw call; debris is capped and recycled.
- [x] **5. Creature and island challenge.** An original skinned model built from code: one mesh, 24 bones, ink outline,
  simulated scarf. Idle, run, sprint, skim, swim, jump, glide, four casts and a victory pose, all cross-faded.
  Challenge: light three beacons (Bolt, Frost, Gale) while gloomlings drain the Heartstone, then break a giant
  wave with Surge. Win, lose, rank, best time, replay. An automated run wins it with the real powers; another
  confirms that doing nothing loses in about two minutes.
- [ ] 6. Polish and performance

## Problems met and what was done

- three-pinata leaves small holes in the caps of cylinders. Each piece is convex, so its surface is rebuilt from the
  convex hull of its points. A test checks that pieces add up to the whole block.

- The first finale was too hard: three hits were needed on one wave, and the automated player lost. Damage to the wave
  now carries over to its next attempt, and gloomlings drain more slowly.

## Could not test

- **Real phones.** Everything here ran in desktop Chromium emulating a phone, with a software renderer. Touch
  events are real browser touch events, but frame rate, heat, GPU driver quirks and thumb comfort are unknown.
